<#
  fetch-tools.ps1 — download the local binaries Clipwell shells out to.

  Places, under the project:
    src-tauri/bin/ffmpeg-<triple>.exe
    src-tauri/bin/ffprobe-<triple>.exe
    src-tauri/bin/whisper-cli-<triple>.exe   (+ its DLLs)
  and a Whisper model under:
    %LOCALAPPDATA%\com.clipwell.app\models\ggml-base.en.bin

  Run once from the project root:
    powershell -ExecutionPolicy Bypass -File scripts/fetch-tools.ps1

  Nothing here runs the binaries — it only downloads and unpacks them.
#>

$ErrorActionPreference = "Stop"
$root   = Split-Path -Parent $PSScriptRoot
$bin    = Join-Path $root "src-tauri\bin"
$tmp    = Join-Path $env:TEMP "clipwell-tools"
New-Item -ItemType Directory -Force -Path $bin, $tmp | Out-Null

# Host target triple (Clipwell targets 64-bit MSVC Windows by default).
$triple = "x86_64-pc-windows-msvc"
try {
  $hostLine = (& rustc -Vv | Select-String "^host:")
  if ($hostLine) { $triple = ($hostLine -split ":")[1].Trim() }
} catch { Write-Host "rustc not found; assuming $triple" }

function Get-File($url, $out) {
  Write-Host "  downloading $url"
  Invoke-WebRequest -Uri $url -OutFile $out
}

# --- ffmpeg + ffprobe (static single-exe build) ----------------------------
Write-Host "== ffmpeg / ffprobe =="
$ffZip = Join-Path $tmp "ffmpeg.zip"
Get-File "https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip" $ffZip
$ffDir = Join-Path $tmp "ffmpeg"
Remove-Item -Recurse -Force $ffDir -ErrorAction SilentlyContinue
Expand-Archive -Path $ffZip -DestinationPath $ffDir -Force
$ffExe = Get-ChildItem -Path $ffDir -Recurse -Filter "ffmpeg.exe"  | Select-Object -First 1
$fpExe = Get-ChildItem -Path $ffDir -Recurse -Filter "ffprobe.exe" | Select-Object -First 1
Copy-Item $ffExe.FullName (Join-Path $bin "ffmpeg-$triple.exe")  -Force
Copy-Item $fpExe.FullName (Join-Path $bin "ffprobe-$triple.exe") -Force
Write-Host "  ok -> ffmpeg-$triple.exe, ffprobe-$triple.exe"

# --- whisper.cpp (latest release, x64 build with DLLs) ---------------------
Write-Host "== whisper.cpp =="
$rel = Invoke-RestMethod "https://api.github.com/repos/ggml-org/whisper.cpp/releases/latest" -Headers @{ "User-Agent" = "clipwell" }
$asset = $rel.assets | Where-Object { $_.name -match "bin-x64" } | Select-Object -First 1
if (-not $asset) { throw "Couldn't find a whisper.cpp x64 binary asset in the latest release." }
$wZip = Join-Path $tmp "whisper.zip"
Get-File $asset.browser_download_url $wZip
$wDir = Join-Path $tmp "whisper"
Remove-Item -Recurse -Force $wDir -ErrorAction SilentlyContinue
Expand-Archive -Path $wZip -DestinationPath $wDir -Force
# Prefer the real CLI (whisper-cli.exe); only fall back to the legacy `main.exe`
# stub if it's genuinely absent — never let `main` win by sort order.
$wExe = Get-ChildItem -Path $wDir -Recurse -Filter "whisper-cli.exe" | Select-Object -First 1
if (-not $wExe) { $wExe = Get-ChildItem -Path $wDir -Recurse -Filter "main.exe" | Select-Object -First 1 }
if (-not $wExe) { throw "whisper-cli.exe not found in the downloaded archive." }
Copy-Item $wExe.FullName (Join-Path $bin "whisper-cli-$triple.exe") -Force
# whisper.cpp ships shared DLLs (ggml*, whisper, SDL2) — keep them beside the exe.
Get-ChildItem -Path $wDir -Recurse -Filter "*.dll" | ForEach-Object { Copy-Item $_.FullName $bin -Force }
Write-Host "  ok -> whisper-cli-$triple.exe (+ DLLs)"

# Dev convenience: sidecars run from the build output dir, so mirror the DLLs
# there too if it already exists (harmless if it doesn't yet).
foreach ($cfg in @("debug", "release")) {
  $outDir = Join-Path $root "src-tauri\target\$cfg"
  if (Test-Path $outDir) {
    Get-ChildItem -Path $bin -Filter "*.dll" | ForEach-Object { Copy-Item $_.FullName $outDir -Force }
  }
}

# --- Whisper model ---------------------------------------------------------
Write-Host "== Whisper model (base.en) =="
$modelDir = Join-Path $env:LOCALAPPDATA "com.clipwell.app\models"
New-Item -ItemType Directory -Force -Path $modelDir | Out-Null
$model = Join-Path $modelDir "ggml-base.en.bin"
if (Test-Path $model) {
  Write-Host "  already present -> $model"
} else {
  Get-File "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.en.bin" $model
  Write-Host "  ok -> $model"
}

Write-Host ""
Write-Host "Done. You can now run:  npm run tauri dev"
