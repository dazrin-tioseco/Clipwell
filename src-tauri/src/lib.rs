use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_shell::process::CommandEvent;
use tauri_plugin_shell::ShellExt;

// ---------------------------------------------------------------------------
// Types shared with the front-end (serde <-> JSON).
// ---------------------------------------------------------------------------

#[derive(Serialize, Clone)]
struct MediaInfo {
    name: String,
    path: String,
    size_bytes: u64,
    duration_secs: Option<f64>,
    width: Option<u64>,
    height: Option<u64>,
    fps: Option<f64>,
    codec: Option<String>,
}

#[derive(Serialize, Clone)]
struct Word {
    start: f64,
    end: f64,
    text: String,
}

#[derive(Serialize, Clone)]
struct Segment {
    start: f64,
    end: f64,
    text: String,
    words: Vec<Word>,
}

#[derive(Serialize, Clone)]
struct Transcript {
    language: String,
    segments: Vec<Segment>,
}

#[derive(Deserialize, Clone)]
struct CaptionWord {
    start: f64,
    end: f64,
    text: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ExportParams {
    src_path: String,
    out_path: String,
    start: f64,
    end: f64,
    // Explicit crop rectangle in source pixels (even numbers, 9:16 aspect).
    crop_x: u32,
    crop_y: u32,
    crop_w: u32,
    crop_h: u32,
    captions: bool,
    words: Vec<CaptionWord>,
    highlight_color: String, // "#RRGGBB"
    font_scale: f64,         // ~0.7..1.4
}

// ---------------------------------------------------------------------------
// probe_media — real container metadata via bundled ffprobe.
// ---------------------------------------------------------------------------

#[tauri::command]
async fn probe_media(app: AppHandle, path: String) -> Result<MediaInfo, String> {
    let p = Path::new(&path);
    let meta = fs::metadata(p).map_err(|e| format!("Couldn't read that file: {e}"))?;
    if !meta.is_file() {
        return Err("That path isn't a file.".into());
    }
    let name = p
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("recording")
        .to_string();

    let mut info = MediaInfo {
        name,
        path: path.clone(),
        size_bytes: meta.len(),
        duration_secs: None,
        width: None,
        height: None,
        fps: None,
        codec: None,
    };

    if let Ok(cmd) = app.shell().sidecar("ffprobe") {
        let args = [
            "-v", "error", "-select_streams", "v:0", "-show_entries",
            "stream=width,height,avg_frame_rate,codec_name", "-show_entries",
            "format=duration", "-of", "json", &path,
        ];
        if let Ok(out) = cmd.args(args).output().await {
            if out.status.success() {
                if let Ok(json) = serde_json::from_slice::<serde_json::Value>(&out.stdout) {
                    if let Some(s) = json["streams"].get(0) {
                        info.width = s["width"].as_u64();
                        info.height = s["height"].as_u64();
                        info.codec = s["codec_name"].as_str().map(str::to_string);
                        if let Some(fr) = s["avg_frame_rate"].as_str() {
                            info.fps = parse_fraction(fr);
                        }
                    }
                    info.duration_secs = json["format"]["duration"]
                        .as_str()
                        .and_then(|d| d.parse::<f64>().ok());
                }
            }
        }
    }

    Ok(info)
}

fn parse_fraction(s: &str) -> Option<f64> {
    let (num, den) = s.split_once('/')?;
    let num: f64 = num.parse().ok()?;
    let den: f64 = den.parse().ok()?;
    if den == 0.0 {
        None
    } else {
        Some(num / den)
    }
}

// ---------------------------------------------------------------------------
// extract_audio — ffmpeg to 16 kHz mono PCM WAV (what Whisper expects).
// ---------------------------------------------------------------------------

#[tauri::command]
async fn extract_audio(app: AppHandle, path: String) -> Result<String, String> {
    let src = Path::new(&path);
    let stem = src.file_stem().and_then(|s| s.to_str()).unwrap_or("clip");
    let out = std::env::temp_dir().join(format!("clipwell_{stem}.wav"));
    let out_str = out.to_string_lossy().to_string();

    app.emit("pipeline:stage", "extracting-audio").ok();

    let cmd = app
        .shell()
        .sidecar("ffmpeg")
        .map_err(|e| format!("Couldn't locate the bundled ffmpeg: {e}"))?;

    let output = cmd
        .args([
            "-y", "-i", &path, "-vn", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", &out_str,
        ])
        .output()
        .await
        .map_err(|e| format!("ffmpeg failed to start: {e}"))?;

    if !output.status.success() {
        let err = String::from_utf8_lossy(&output.stderr);
        return Err(format!("ffmpeg couldn't extract audio: {}", err.trim()));
    }

    Ok(out_str)
}

// ---------------------------------------------------------------------------
// transcribe — whisper.cpp on the extracted WAV, streaming progress events.
// ---------------------------------------------------------------------------

fn default_model_path(app: &AppHandle) -> Option<PathBuf> {
    let dir = app.path().app_local_data_dir().ok()?;
    Some(dir.join("models").join("ggml-base.en.bin"))
}

#[tauri::command]
async fn transcribe(
    app: AppHandle,
    audio_path: String,
    model_path: Option<String>,
) -> Result<Transcript, String> {
    let model = model_path
        .map(PathBuf::from)
        .or_else(|| default_model_path(&app))
        .ok_or("Couldn't determine where the Whisper model lives.")?;

    if !model.exists() {
        return Err(format!(
            "Whisper model not found at {}. Run scripts/fetch-tools.ps1 first.",
            model.display()
        ));
    }

    let audio = Path::new(&audio_path);
    let out_base = audio.with_extension("");
    let out_base_str = out_base.to_string_lossy().to_string();
    let json_path = audio.with_extension("json");

    app.emit("pipeline:stage", "transcribing").ok();

    let cmd = app
        .shell()
        .sidecar("whisper-cli")
        .map_err(|e| format!("Couldn't locate the bundled whisper-cli: {e}"))?;

    let (mut rx, _child) = cmd
        .args([
            "-m", &model.to_string_lossy(), "-f", &audio_path, "-oj", "-ojf", "-of",
            &out_base_str, "-pp", "--split-on-word",
        ])
        .spawn()
        .map_err(|e| format!("whisper-cli failed to start: {e}"))?;

    let mut stderr_tail = String::new();
    while let Some(event) = rx.recv().await {
        match event {
            CommandEvent::Stderr(bytes) => {
                let line = String::from_utf8_lossy(&bytes);
                if let Some(pct) = parse_progress(&line) {
                    app.emit("transcribe:progress", pct).ok();
                }
                stderr_tail.push_str(&line);
                if stderr_tail.len() > 4000 {
                    stderr_tail = stderr_tail.split_off(stderr_tail.len() - 2000);
                }
            }
            CommandEvent::Terminated(payload) => {
                if payload.code != Some(0) {
                    return Err(format!(
                        "whisper-cli exited with an error: {}",
                        stderr_tail.trim()
                    ));
                }
            }
            _ => {}
        }
    }

    let raw = fs::read(&json_path)
        .map_err(|e| format!("Couldn't read the transcript Whisper wrote: {e}"))?;
    let transcript = parse_whisper_json(&raw)?;
    app.emit("transcribe:progress", 100u32).ok();
    Ok(transcript)
}

fn parse_progress(line: &str) -> Option<u32> {
    let idx = line.find("progress =")?;
    let rest = &line[idx + "progress =".len()..];
    let digits: String = rest.trim_start().chars().take_while(|c| c.is_ascii_digit()).collect();
    digits.parse::<u32>().ok()
}

fn parse_whisper_json(raw: &[u8]) -> Result<Transcript, String> {
    let json: serde_json::Value =
        serde_json::from_slice(raw).map_err(|e| format!("Transcript JSON was malformed: {e}"))?;

    let language = json["result"]["language"].as_str().unwrap_or("en").to_string();

    let mut segments = Vec::new();
    if let Some(items) = json["transcription"].as_array() {
        for item in items {
            let start = item["offsets"]["from"].as_f64().unwrap_or(0.0) / 1000.0;
            let end = item["offsets"]["to"].as_f64().unwrap_or(0.0) / 1000.0;
            let text = item["text"].as_str().unwrap_or("").trim().to_string();

            // Whisper emits sub-word tokens; word-initial tokens carry a leading
            // space. Merge tokens into whole words, keeping first/last timings.
            let mut words: Vec<Word> = Vec::new();
            if let Some(tokens) = item["tokens"].as_array() {
                let mut cur_text = String::new();
                let mut cur_start = 0.0;
                let mut cur_end = 0.0;
                let mut have = false;
                for tok in tokens {
                    let t = tok["text"].as_str().unwrap_or("");
                    if t.trim().is_empty() || t.starts_with("[_") {
                        continue;
                    }
                    let from = tok["offsets"]["from"].as_f64().unwrap_or(0.0) / 1000.0;
                    let to = tok["offsets"]["to"].as_f64().unwrap_or(0.0) / 1000.0;
                    let starts_word = t.starts_with(' ') || t.starts_with('\u{2581}');
                    if starts_word && have && !cur_text.trim().is_empty() {
                        words.push(Word { start: cur_start, end: cur_end, text: cur_text.trim().to_string() });
                        cur_text.clear();
                        have = false;
                    }
                    if !have {
                        cur_start = from;
                        have = true;
                    }
                    cur_text.push_str(t);
                    cur_end = to;
                }
                if have && !cur_text.trim().is_empty() {
                    words.push(Word { start: cur_start, end: cur_end, text: cur_text.trim().to_string() });
                }
            }

            if !text.is_empty() {
                segments.push(Segment { start, end, text, words });
            }
        }
    }

    Ok(Transcript { language, segments })
}

// ---------------------------------------------------------------------------
// export_clip — trim + 9:16 crop + burned karaoke captions -> MP4.
// ---------------------------------------------------------------------------

#[tauri::command]
async fn export_clip(app: AppHandle, params: ExportParams) -> Result<String, String> {
    let dur = (params.end - params.start).max(0.1);
    let (cw, ch, cx, cy) = (params.crop_w, params.crop_h, params.crop_x, params.crop_y);
    if cw < 2 || ch < 2 {
        return Err("The crop region is invalid.".into());
    }

    let temp = std::env::temp_dir();
    let mut vf = format!("crop={cw}:{ch}:{cx}:{cy},scale=1080:1920:flags=lanczos");

    if params.captions && !params.words.is_empty() {
        let rel: Vec<CaptionWord> = params
            .words
            .iter()
            .filter(|w| w.end > params.start && w.start < params.end)
            .map(|w| CaptionWord {
                start: w.start.max(params.start) - params.start,
                end: w.end.min(params.end) - params.start,
                text: w.text.clone(),
            })
            .collect();

        if !rel.is_empty() {
            let ass = build_ass(&rel, &params.highlight_color, params.font_scale);
            let ass_path = temp.join("clipwell_captions.ass");
            fs::write(&ass_path, ass).map_err(|e| format!("Couldn't write captions: {e}"))?;
            vf.push_str(",subtitles=clipwell_captions.ass");
        }
    }

    let cmd = app
        .shell()
        .sidecar("ffmpeg")
        .map_err(|e| format!("Couldn't locate the bundled ffmpeg: {e}"))?
        .current_dir(&temp);

    let (mut rx, _child) = cmd
        .args([
            "-y",
            "-ss", &format!("{}", params.start),
            "-i", &params.src_path,
            "-t", &format!("{}", dur),
            "-vf", &vf,
            "-c:v", "libx264",
            "-preset", "veryfast",
            "-crf", "20",
            "-pix_fmt", "yuv420p",
            "-c:a", "aac",
            "-b:a", "160k",
            "-movflags", "+faststart",
            &params.out_path,
        ])
        .spawn()
        .map_err(|e| format!("ffmpeg failed to start: {e}"))?;

    let mut tail = String::new();
    while let Some(event) = rx.recv().await {
        match event {
            CommandEvent::Stderr(bytes) => {
                let line = String::from_utf8_lossy(&bytes);
                if let Some(t) = parse_ffmpeg_time(&line) {
                    let pct = ((t / dur) * 100.0).clamp(0.0, 100.0) as u32;
                    app.emit("export:progress", pct).ok();
                }
                tail.push_str(&line);
                if tail.len() > 4000 {
                    tail = tail.split_off(tail.len() - 2000);
                }
            }
            CommandEvent::Terminated(payload) => {
                if payload.code != Some(0) {
                    return Err(format!("ffmpeg export failed: {}", tail.trim()));
                }
            }
            _ => {}
        }
    }

    app.emit("export:progress", 100u32).ok();
    Ok(params.out_path.clone())
}

// ---------------------------------------------------------------------------
// make_proxy — a small H.264 MP4 the webview can actually play, for editing.
// The original file is still used for export; this is preview-only.
// ---------------------------------------------------------------------------

#[tauri::command]
async fn make_proxy(app: AppHandle, path: String) -> Result<String, String> {
    let src = Path::new(&path);
    let stem = src.file_stem().and_then(|s| s.to_str()).unwrap_or("clip");
    let out = std::env::temp_dir().join(format!("clipwell_proxy_{stem}.mp4"));
    let out_str = out.to_string_lossy().to_string();

    let cmd = app
        .shell()
        .sidecar("ffmpeg")
        .map_err(|e| format!("Couldn't locate the bundled ffmpeg: {e}"))?;

    let (mut rx, _child) = cmd
        .args([
            "-y", "-i", &path,
            "-vf", "scale=-2:540",
            "-c:v", "libx264", "-preset", "ultrafast", "-crf", "30",
            "-c:a", "aac", "-b:a", "128k",
            "-movflags", "+faststart",
            &out_str,
        ])
        .spawn()
        .map_err(|e| format!("ffmpeg failed to start: {e}"))?;

    let mut total = 0.0;
    let mut tail = String::new();
    while let Some(event) = rx.recv().await {
        match event {
            CommandEvent::Stderr(bytes) => {
                let line = String::from_utf8_lossy(&bytes);
                if total == 0.0 {
                    if let Some(d) = parse_duration(&line) {
                        total = d;
                    }
                }
                if total > 0.0 {
                    if let Some(t) = parse_ffmpeg_time(&line) {
                        let pct = ((t / total) * 100.0).clamp(0.0, 100.0) as u32;
                        app.emit("proxy:progress", pct).ok();
                    }
                }
                tail.push_str(&line);
                if tail.len() > 4000 {
                    tail = tail.split_off(tail.len() - 2000);
                }
            }
            CommandEvent::Terminated(payload) => {
                if payload.code != Some(0) {
                    return Err(format!("Couldn't build the preview: {}", tail.trim()));
                }
            }
            _ => {}
        }
    }

    app.emit("proxy:progress", 100u32).ok();
    Ok(out_str)
}

fn parse_ffmpeg_time(line: &str) -> Option<f64> {
    let idx = line.find("time=")?;
    let rest = &line[idx + 5..];
    let ts: String = rest.chars().skip_while(|c| c.is_whitespace())
        .take_while(|c| !c.is_whitespace()).collect();
    let parts: Vec<&str> = ts.split(':').collect();
    if parts.len() != 3 {
        return None;
    }
    let h: f64 = parts[0].parse().ok()?;
    let m: f64 = parts[1].parse().ok()?;
    let s: f64 = parts[2].parse().ok()?;
    Some(h * 3600.0 + m * 60.0 + s)
}

fn parse_duration(line: &str) -> Option<f64> {
    let idx = line.find("Duration:")?;
    let rest = &line[idx + "Duration:".len()..];
    let ts: String = rest.trim_start().chars().take_while(|c| *c != ',').collect();
    let parts: Vec<&str> = ts.trim().split(':').collect();
    if parts.len() != 3 {
        return None;
    }
    let h: f64 = parts[0].parse().ok()?;
    let m: f64 = parts[1].parse().ok()?;
    let s: f64 = parts[2].parse().ok()?;
    Some(h * 3600.0 + m * 60.0 + s)
}

fn ass_time(t: f64) -> String {
    let cs = (t.max(0.0) * 100.0).round() as u64;
    let h = cs / 360000;
    let m = (cs % 360000) / 6000;
    let s = (cs % 6000) / 100;
    let c = cs % 100;
    format!("{h}:{m:02}:{s:02}.{c:02}")
}

/// "#RRGGBB" -> ASS "&HBBGGRR&".
fn hex_to_ass(hex: &str) -> String {
    let h = hex.trim_start_matches('#');
    if h.len() != 6 || !h.chars().all(|c| c.is_ascii_hexdigit()) {
        return "&H0033D6E0&".to_string();
    }
    format!(
        "&H00{}{}{}&",
        h[4..6].to_uppercase(),
        h[2..4].to_uppercase(),
        h[0..2].to_uppercase()
    )
}

/// Build a karaoke .ass file: short bottom-centered lines whose words fill
/// with the highlight colour as they're spoken (native ASS `\k`).
fn build_ass(words: &[CaptionWord], highlight_hex: &str, font_scale: f64) -> String {
    let font_size = (58.0 * font_scale).round().max(20.0) as u32;
    let outline = (3.0 * font_scale).round().max(1.0) as u32;
    let primary = hex_to_ass(highlight_hex); // sung colour
    let secondary = "&H00FFFFFF&"; // unsung colour (white)

    let mut ass = String::new();
    ass.push_str("[Script Info]\nScriptType: v4.00+\nPlayResX: 1080\nPlayResY: 1920\nWrapStyle: 2\nScaledBorderAndShadow: yes\n\n");
    ass.push_str("[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\n");
    ass.push_str(&format!(
        "Style: Karaoke,Arial,{font_size},{primary},{secondary},&H00000000&,&H64000000&,-1,0,0,0,100,100,0,0,1,{outline},1,2,80,80,260,1\n\n"
    ));
    ass.push_str("[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n");

    for line in chunk_lines(words) {
        let first = line[0];
        let last = *line.last().unwrap();
        let line_start = words[first].start;
        let line_end = words[last].end.max(line_start + 0.1);

        let mut text = String::new();
        let mut prev_end = line_start;
        for &i in &line {
            let w = &words[i];
            let k = (((w.end - prev_end) * 100.0).round().max(0.0)) as u64;
            prev_end = w.end;
            let safe = w.text.replace('{', "(").replace('}', ")").replace('\n', " ");
            text.push_str(&format!("{{\\k{k}}}{} ", safe.trim()));
        }

        ass.push_str(&format!(
            "Dialogue: 0,{},{},Karaoke,,0,0,0,,{}\n",
            ass_time(line_start),
            ass_time(line_end),
            text.trim_end()
        ));
    }

    ass
}

/// Group words into short caption lines (by count, length, or a speech gap).
fn chunk_lines(words: &[CaptionWord]) -> Vec<Vec<usize>> {
    let mut lines: Vec<Vec<usize>> = Vec::new();
    let mut cur: Vec<usize> = Vec::new();
    let mut chars = 0usize;

    for (i, w) in words.iter().enumerate() {
        let gap = if let Some(&p) = cur.last() {
            w.start - words[p].end
        } else {
            0.0
        };
        let wlen = w.text.trim().len() + 1;

        if !cur.is_empty() && (cur.len() >= 5 || chars + wlen > 22 || gap > 0.6) {
            lines.push(std::mem::take(&mut cur));
            chars = 0;
        }
        cur.push(i);
        chars += wlen;
    }
    if !cur.is_empty() {
        lines.push(cur);
    }
    lines
}

// ---------------------------------------------------------------------------
// Project files — plain text (JSON) read/write for save/resume.
// ---------------------------------------------------------------------------

#[tauri::command]
fn save_text_file(path: String, contents: String) -> Result<(), String> {
    std::fs::write(&path, contents).map_err(|e| format!("Couldn't save the file: {e}"))
}

#[tauri::command]
fn read_text_file(path: String) -> Result<String, String> {
    std::fs::read_to_string(&path).map_err(|e| format!("Couldn't open the file: {e}"))
}

// ---------------------------------------------------------------------------
// Settings — a small JSON config in the app data dir (holds the API key).
// ---------------------------------------------------------------------------

fn config_file(app: &AppHandle) -> Option<PathBuf> {
    let dir = app.path().app_local_data_dir().ok()?;
    Some(dir.join("config.json"))
}

fn read_config(app: &AppHandle) -> serde_json::Value {
    config_file(app)
        .and_then(|p| std::fs::read_to_string(p).ok())
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_else(|| serde_json::json!({}))
}

#[tauri::command]
fn set_api_key(app: AppHandle, key: String) -> Result<(), String> {
    let mut cfg = read_config(&app);
    cfg["anthropic_api_key"] = serde_json::Value::String(key);
    let p = config_file(&app).ok_or("Couldn't find the config directory.")?;
    if let Some(dir) = p.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    std::fs::write(p, serde_json::to_string_pretty(&cfg).unwrap_or_default())
        .map_err(|e| format!("Couldn't save settings: {e}"))
}

#[tauri::command]
fn has_api_key(app: AppHandle) -> bool {
    read_config(&app)["anthropic_api_key"]
        .as_str()
        .map(|s| !s.is_empty())
        .unwrap_or(false)
}

// ---------------------------------------------------------------------------
// find_highlights — Claude reads the transcript and picks clip-worthy moments.
// ---------------------------------------------------------------------------

#[derive(Serialize, Clone)]
struct Highlight {
    start: f64,
    end: f64,
    title: String,
    tag: String,
    score: i64,
    reason: String,
}

#[derive(Deserialize)]
struct SegIn {
    start: f64,
    end: f64,
    text: String,
}

#[tauri::command]
async fn find_highlights(
    app: AppHandle,
    segments: Vec<SegIn>,
    duration: f64,
) -> Result<Vec<Highlight>, String> {
    let key = read_config(&app)["anthropic_api_key"]
        .as_str()
        .map(|s| s.to_string())
        .filter(|s| !s.is_empty())
        .ok_or("Add your Claude API key in Settings first.")?;

    let mut lines = String::new();
    for s in &segments {
        lines.push_str(&format!("{:.0}-{:.0}: {}\n", s.start, s.end, s.text.trim()));
    }
    let user = format!(
        "The recording is {:.0} seconds long. Each transcript line is `startSeconds-endSeconds: text`.\n\n{}",
        duration, lines
    );

    let system = "You are an expert short-form video editor. From this transcript, pick the most engaging moments to cut into vertical TikTok / YouTube Shorts / Instagram Reels clips. \
Choose 4-8 non-overlapping highlights, each 15-60 seconds long, whose start and end are second values within the recording. \
For each: a punchy title that works as a hook (under 8 words, no quotes), a tag (one of Talking, Gameplay, Reaction, Insight, Mixed), a hook score from 0-100 for how well it would perform, and a one-sentence reason it will land. Rank by score, best first.";

    let schema = serde_json::json!({
        "type": "object",
        "properties": {
            "highlights": {
                "type": "array",
                "items": {
                    "type": "object",
                    "properties": {
                        "start": { "type": "number" },
                        "end": { "type": "number" },
                        "title": { "type": "string" },
                        "tag": { "type": "string", "enum": ["Talking", "Gameplay", "Reaction", "Insight", "Mixed"] },
                        "score": { "type": "integer" },
                        "reason": { "type": "string" }
                    },
                    "required": ["start", "end", "title", "tag", "score", "reason"],
                    "additionalProperties": false
                }
            }
        },
        "required": ["highlights"],
        "additionalProperties": false
    });

    let body = serde_json::json!({
        "model": "claude-opus-4-8",
        "max_tokens": 8000,
        "system": system,
        "messages": [{ "role": "user", "content": user }],
        "output_config": { "format": { "type": "json_schema", "schema": schema } }
    });

    let client = reqwest::Client::new();
    let resp = client
        .post("https://api.anthropic.com/v1/messages")
        .header("x-api-key", key)
        .header("anthropic-version", "2023-06-01")
        .header("content-type", "application/json")
        .json(&body)
        .send()
        .await
        .map_err(|e| format!("Couldn't reach Claude: {e}"))?;

    let status = resp.status();
    let val: serde_json::Value = resp
        .json()
        .await
        .map_err(|e| format!("Claude sent an unreadable response: {e}"))?;

    if !status.is_success() {
        let msg = val["error"]["message"].as_str().unwrap_or("unknown error");
        return Err(format!("Claude API error: {msg}"));
    }

    let text = val["content"]
        .as_array()
        .and_then(|arr| arr.iter().find(|b| b["type"] == "text"))
        .and_then(|b| b["text"].as_str())
        .ok_or("Claude returned no highlights.")?;

    let parsed: serde_json::Value = serde_json::from_str(text)
        .map_err(|e| format!("Couldn't parse the highlights: {e}"))?;

    let mut out: Vec<Highlight> = Vec::new();
    if let Some(arr) = parsed["highlights"].as_array() {
        for h in arr {
            let start = h["start"].as_f64().unwrap_or(0.0).max(0.0);
            let end = h["end"].as_f64().unwrap_or(0.0).min(duration.max(start + 1.0));
            if end <= start {
                continue;
            }
            out.push(Highlight {
                start,
                end,
                title: h["title"].as_str().unwrap_or("Clip").to_string(),
                tag: h["tag"].as_str().unwrap_or("Mixed").to_string(),
                score: h["score"].as_i64().unwrap_or(0),
                reason: h["reason"].as_str().unwrap_or("").to_string(),
            });
        }
    }
    out.sort_by(|a, b| b.score.cmp(&a.score));
    Ok(out)
}

// ---------------------------------------------------------------------------

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_shell::init())
        .invoke_handler(tauri::generate_handler![
            probe_media,
            extract_audio,
            transcribe,
            export_clip,
            make_proxy,
            save_text_file,
            read_text_file,
            set_api_key,
            has_api_key,
            find_highlights
        ])
        .run(tauri::generate_context!())
        .expect("error while running Clipwell");
}
