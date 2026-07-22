import { invoke, convertFileSrc } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { open } from "@tauri-apps/plugin-dialog";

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
