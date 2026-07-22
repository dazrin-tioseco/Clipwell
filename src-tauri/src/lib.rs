use serde::Serialize;
use std::fs;
use std::path::Path;

/// Basic information about an imported media file.
///
/// Phase 0 reports only what the standard library can see (name + size).
/// Duration, resolution, and frame rate arrive in Phase 1, when a bundled
/// `ffprobe` binary is available to inspect the container.
#[derive(Serialize)]
struct MediaInfo {
    name: String,
    path: String,
    size_bytes: u64,
}

#[tauri::command]
fn probe_file(path: String) -> Result<MediaInfo, String> {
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

    Ok(MediaInfo {
        name,
        path: path.clone(),
        size_bytes: meta.len(),
    })
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![probe_file])
        .run(tauri::generate_context!())
        .expect("error while running Clipwell");
}
