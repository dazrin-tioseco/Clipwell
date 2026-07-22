import { invoke, convertFileSrc } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";

export interface MediaInfo {
  name: string;
  path: string;
  size_bytes: number;
}

/** Ask the Rust side for basic info about a file on disk. */
export async function probeFile(path: string): Promise<MediaInfo> {
  return await invoke<MediaInfo>("probe_file", { path });
}

/** Open the native file picker filtered to common video containers. */
export async function pickVideo(): Promise<string | null> {
  const selected = await open({
    multiple: false,
    directory: false,
    filters: [
      { name: "Video", extensions: ["mkv", "mp4", "mov", "flv", "webm", "avi"] },
    ],
  });
  return typeof selected === "string" ? selected : null;
}

/** Turn an absolute file path into a URL the webview can load (asset protocol). */
export function fileSrc(path: string): string {
  return convertFileSrc(path);
}

export function formatSize(bytes: number): string {
  const gb = bytes / 1e9;
  if (gb >= 1) return `${gb.toFixed(2)} GB`;
  const mb = bytes / 1e6;
  return `${Math.max(1, Math.round(mb))} MB`;
}
