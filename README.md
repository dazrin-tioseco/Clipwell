# Clipwell

Turn long OBS recordings into short-form vertical clips — transcribe, find the
best moments, caption them, and export TikTok/Shorts-ready video. Desktop app
built with **Tauri v2 + React + TypeScript**.

This repository is at **Phase 0**: the app shell, the design system, and a
working Import screen (drag-drop + file picker + local video preview). The
heavier pipeline lands in later phases (see [Roadmap](#roadmap)).

---

## One-time setup

None of the toolchain is assumed to be installed. Do these once.

### 1. Node.js (LTS)

Install Node 20+ (includes `npm`).

```bash
winget install OpenJS.NodeJS.LTS
```

### 2. Rust

```bash
winget install Rustlang.Rustup
```

Then open a **new** terminal so `cargo` is on your PATH (`cargo --version` to check).

### 3. Tauri system prerequisites (Windows)

Tauri needs the **Microsoft C++ Build Tools** and **WebView2**:

- WebView2 ships with Windows 10/11 — usually already present.
- Install the C++ build tools (pick "Desktop development with C++" in the installer):

```bash
winget install Microsoft.VisualStudio.2022.BuildTools
```

If `winget` isn't available, download the installers manually:
Node <https://nodejs.org>, Rust <https://rustup.rs>, Build Tools
<https://visualstudio.microsoft.com/visual-studio-build-tools/>.

---

## Run it

From the project root (`C:\Users\tgs\Documents\clipwell`):

```bash
npm install
```

Generate the app icons **once** from the placeholder source (creates
`src-tauri/icons/`, which the build needs):

```bash
npm run tauri icon src-tauri/app-icon.png
```

Fetch the local media/AI binaries **once** — ffmpeg, ffprobe, whisper.cpp, and a
Whisper model (this downloads a few hundred MB; it does not run anything):

```bash
powershell -ExecutionPolicy Bypass -File scripts/fetch-tools.ps1
```

Then launch the app in dev mode (hot-reloads on save):

```bash
npm run tauri dev
```

The first run compiles the Rust side and can take a few minutes; later runs are
fast. To produce a distributable installer later:

```bash
npm run tauri build
```

> Replace `src-tauri/app-icon.png` with your own 1024×1024 artwork anytime, then
> re-run the `tauri icon` command to regenerate every size.

---

## What works in Phase 1

- Drag a video onto the window **or** click to browse (native picker).
- `probe_media` reports real duration, resolution, fps, and codec via `ffprobe`
  (falls back to name + size if the binary is missing, so import never breaks).
- The clip plays inline via Tauri's asset protocol.
- **Transcribe**: `extract_audio` (ffmpeg → 16 kHz mono WAV) then `transcribe`
  (local whisper.cpp) produces a timestamped transcript, with live progress.
- Dark/light glass theme toggle.

The local binaries are wired as Tauri **sidecars** (`src-tauri/bin/…`). Whisper's
DLLs must sit beside `whisper-cli`; `fetch-tools.ps1` handles that, and mirrors
them into `src-tauri/target/{debug,release}` for dev runs.

## Project layout

```
clipwell/
├─ index.html              # Vite entry
├─ vite.config.ts          # dev server on fixed port 1420 (Tauri expects this)
├─ src/                    # React front-end
│  ├─ App.tsx              # window chrome + theme toggle
│  ├─ screens/ImportScreen.tsx
│  ├─ components/icons.tsx # inline SVG icons (no webfont dependency)
│  ├─ lib/media.ts         # invoke() wrappers + file helpers
│  └─ styles/theme.css     # dark-glass design system (CSS variables)
└─ src-tauri/              # Rust back-end
   ├─ Cargo.toml
   ├─ tauri.conf.json      # window, asset-protocol, bundle config
   ├─ capabilities/        # v2 permissions
   ├─ app-icon.png         # 1024×1024 source for `tauri icon`
   └─ src/lib.rs           # probe_file command + app bootstrap
```

## Roadmap

- **Phase 0 — Import shell** ✅
- **Phase 1 — Transcription** ✅ — bundled `ffmpeg`/`ffprobe`, audio extraction, local Whisper transcription with timestamps.
- **Phase 2 — Editor + export** ✅ — trim in/out on a timeline, 9:16 reframe, karaoke captions burned from word timestamps, export to MP4 (`export_clip`), a preview proxy for smooth editing, "New clip" navigation, and save/resume `.clipwell.json` project files. Split-to-remove-middle is a planned follow-up.
- **Phase 3 — Auto-highlights** ✅ — Claude (`claude-opus-4-8`) reads the transcript and ranks clip-worthy moments (`find_highlights`); pick one to open the editor pre-trimmed. API key stored locally via Settings. Audio-energy/scene-detection signals and batch export are planned follow-ups.
- **Phase 4** — auto-reframe (face tracking), media library, music/voice-over tracks, polish.

## Design

The UI language (dark glass, glossy aquamarine accents) is captured in the
concept mockups the app is built to match. `src/styles/theme.css` is the source
of truth for tokens.
