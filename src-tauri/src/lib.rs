use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_shell::process::CommandEvent;
use tauri_plugin_shell::ShellExt;

// ---------------------------------------------------------------------------
// Types shared with the front-end (serde -> JSON).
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

// ---------------------------------------------------------------------------
// probe_media — real container metadata via bundled ffprobe.
// Falls back to name + size if ffprobe isn't present, so import never breaks.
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
            "-v",
            "error",
            "-select_streams",
            "v:0",
            "-show_entries",
            "stream=width,height,avg_frame_rate,codec_name",
            "-show_entries",
            "format=duration",
            "-of",
            "json",
            &path,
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

    // whisper-cli writes <out_base>.json next to the audio.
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
            "-m",
            &model.to_string_lossy(),
            "-f",
            &audio_path,
            "-oj",
            "-of",
            &out_base_str,
            "-pp",
            "--split-on-word",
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

/// Pull a percentage out of a whisper.cpp progress line, e.g.
/// "whisper_print_progress_callback: progress = 42%".
fn parse_progress(line: &str) -> Option<u32> {
    let idx = line.find("progress =")?;
    let rest = &line[idx + "progress =".len()..];
    let digits: String = rest.trim_start().chars().take_while(|c| c.is_ascii_digit()).collect();
    digits.parse::<u32>().ok()
}

/// Parse whisper.cpp `-oj` output into our transcript shape. Times in the
/// JSON are milliseconds under `offsets`; we convert to seconds.
fn parse_whisper_json(raw: &[u8]) -> Result<Transcript, String> {
    let json: serde_json::Value =
        serde_json::from_slice(raw).map_err(|e| format!("Transcript JSON was malformed: {e}"))?;

    let language = json["result"]["language"]
        .as_str()
        .unwrap_or("en")
        .to_string();

    let mut segments = Vec::new();
    if let Some(items) = json["transcription"].as_array() {
        for item in items {
            let start = item["offsets"]["from"].as_f64().unwrap_or(0.0) / 1000.0;
            let end = item["offsets"]["to"].as_f64().unwrap_or(0.0) / 1000.0;
            let text = item["text"].as_str().unwrap_or("").trim().to_string();

            // Best-effort word timings from token offsets when present.
            let mut words = Vec::new();
            if let Some(tokens) = item["tokens"].as_array() {
                for tok in tokens {
                    let t = tok["text"].as_str().unwrap_or("");
                    if t.trim().is_empty() || t.starts_with("[_") {
                        continue;
                    }
                    words.push(Word {
                        start: tok["offsets"]["from"].as_f64().unwrap_or(0.0) / 1000.0,
                        end: tok["offsets"]["to"].as_f64().unwrap_or(0.0) / 1000.0,
                        text: t.trim().to_string(),
                    });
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

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_shell::init())
        .invoke_handler(tauri::generate_handler![
            probe_media,
            extract_audio,
            transcribe
        ])
        .run(tauri::generate_context!())
        .expect("error while running Clipwell");
}
