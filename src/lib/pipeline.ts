import { invoke, convertFileSrc } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { open, save } from "@tauri-apps/plugin-dialog";

export interface MediaInfo {
  name: string;
  path: string;
  size_bytes: number;
  duration_secs: number | null;
  width: number | null;
  height: number | null;
  fps: number | null;
  codec: string | null;
}

export interface Word {
  start: number;
  end: number;
  text: string;
}

export interface Segment {
  start: number;
  end: number;
  text: string;
  words: Word[];
}

export interface Transcript {
  language: string;
  segments: Segment[];
}

export type Stage = "extracting-audio" | "transcribing";

export async function probeMedia(path: string): Promise<MediaInfo> {
  return await invoke<MediaInfo>("probe_media", { path });
}

/** Open the native file picker filtered to common video containers. */
export async function pickVideo(): Promise<string | null> {
  const selected = await open({
    multiple: false,
    directory: false,
    filters: [{ name: "Video", extensions: ["mkv", "mp4", "mov", "flv", "webm", "avi"] }],
  });
  return typeof selected === "string" ? selected : null;
}

/** Turn an absolute file path into a URL the webview can load (asset protocol). */
export function fileSrc(path: string): string {
  return convertFileSrc(path);
}

/**
 * Build a small, webview-playable H.264 MP4 for editing preview. The webview
 * can't demux many capture formats (e.g. .mkv), so we preview a proxy while
 * still exporting from the original file.
 */
export async function makeProxy(path: string): Promise<string> {
  return await invoke<string>("make_proxy", { path });
}

export function onProxyProgress(cb: (pct: number) => void): Promise<UnlistenFn> {
  return listen<number>("proxy:progress", (e) => cb(e.payload));
}

export async function extractAudio(path: string): Promise<string> {
  return await invoke<string>("extract_audio", { path });
}

export async function transcribe(audioPath: string): Promise<Transcript> {
  return await invoke<Transcript>("transcribe", { audioPath });
}

/** Fires 0–100 as Whisper works through the audio. */
export function onTranscribeProgress(cb: (pct: number) => void): Promise<UnlistenFn> {
  return listen<number>("transcribe:progress", (e) => cb(e.payload));
}

/** Fires when the pipeline moves between stages. */
export function onStage(cb: (stage: Stage) => void): Promise<UnlistenFn> {
  return listen<Stage>("pipeline:stage", (e) => cb(e.payload));
}

// --- export -----------------------------------------------------------------

export interface ExportParams {
  srcPath: string;
  outPath: string;
  start: number;
  end: number;
  cropX: number;
  cropY: number;
  cropW: number;
  cropH: number;
  captions: boolean;
  words: Word[];
  highlightColor: string; // "#RRGGBB"
  fontScale: number;
}

export async function exportClip(params: ExportParams): Promise<string> {
  return await invoke<string>("export_clip", { params });
}

export function onExportProgress(cb: (pct: number) => void): Promise<UnlistenFn> {
  return listen<number>("export:progress", (e) => cb(e.payload));
}

/** Native "save as" dialog for the exported MP4. */
export async function pickSavePath(defaultName: string): Promise<string | null> {
  const selected = await save({
    defaultPath: defaultName,
    filters: [{ name: "Video", extensions: ["mp4"] }],
  });
  return selected ?? null;
}

/** Flatten every word across the transcript's segments, in order. */
export function allWords(t: Transcript): Word[] {
  return t.segments.flatMap((s) => s.words);
}

/** The word (if any) being spoken at time `t`, for live caption preview. */
export function activeWordIndex(words: Word[], t: number): number {
  for (let i = 0; i < words.length; i++) {
    if (t >= words[i].start && t < words[i].end) return i;
  }
  return -1;
}

// --- projects ---------------------------------------------------------------

export interface EditState {
  inPt: number;
  outPt: number;
  zoom: number; // 0.3..1 — fraction of the max 9:16 crop (smaller = zoomed in)
  cx: number; // 0..1 crop center X in the source
  cy: number; // 0..1 crop center Y in the source
  captionsOn: boolean;
  color: string;
  fontScale: number;
}

export interface Project {
  version: number;
  media: MediaInfo;
  transcript: Transcript;
  edit: EditState;
}

async function saveTextFile(path: string, contents: string): Promise<void> {
  await invoke("save_text_file", { path, contents });
}

async function readTextFile(path: string): Promise<string> {
  return await invoke<string>("read_text_file", { path });
}

export async function saveProject(defaultName: string, project: Project): Promise<string | null> {
  const path = await save({
    defaultPath: defaultName,
    filters: [{ name: "Clipwell project", extensions: ["json"] }],
  });
  if (!path) return null;
  await saveTextFile(path, JSON.stringify(project, null, 2));
  return path;
}

export async function openProject(): Promise<Project | null> {
  const selected = await open({
    multiple: false,
    directory: false,
    filters: [{ name: "Clipwell project", extensions: ["json"] }],
  });
  if (typeof selected !== "string") return null;
  const text = await readTextFile(selected);
  return JSON.parse(text) as Project;
}

// --- settings + auto-highlights ---------------------------------------------

export async function setApiKey(key: string): Promise<void> {
  await invoke("set_api_key", { key });
}

export async function hasApiKey(): Promise<boolean> {
  return await invoke<boolean>("has_api_key");
}

export interface Highlight {
  start: number;
  end: number;
  title: string;
  tag: string;
  score: number;
  reason: string;
}

/** Ask Claude to pick clip-worthy moments from the transcript. */
export async function findHighlights(t: Transcript, duration: number): Promise<Highlight[]> {
  const segments = t.segments.map((s) => ({ start: s.start, end: s.end, text: s.text }));
  return await invoke<Highlight[]>("find_highlights", { segments, duration });
}

// --- formatting helpers -----------------------------------------------------

export function formatSize(bytes: number): string {
  const gb = bytes / 1e9;
  if (gb >= 1) return `${gb.toFixed(2)} GB`;
  return `${Math.max(1, Math.round(bytes / 1e6))} MB`;
}

export function formatDuration(secs: number | null): string {
  if (secs == null) return "—";
  const s = Math.round(secs);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${pad(m)}:${pad(sec)}` : `${m}:${pad(sec)}`;
}

export function formatTimecode(secs: number): string {
  const s = Math.max(0, Math.floor(secs));
  const m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, "0")}`;
}

export function resolutionLabel(info: MediaInfo): string {
  if (info.width && info.height) {
    const fps = info.fps ? ` · ${Math.round(info.fps)}fps` : "";
    return `${info.width}×${info.height}${fps}`;
  }
  return "resolution unknown";
}
