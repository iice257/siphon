$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$Root = Split-Path -Parent $PSScriptRoot
$BinDir = Join-Path $Root "resources\bin"
New-Item -ItemType Directory -Force -Path $BinDir | Out-Null

# 1. Standalone yt-dlp.exe (official PyInstaller standalone binary — works on any Windows PC without Python)
$YtDlpDest = Join-Path $BinDir "yt-dlp.exe"
$NeedYtDlp = $true
if (Test-Path $YtDlpDest) {
  $size = (Get-Item $YtDlpDest).Length
  if ($size -gt 10000000) {
    Write-Host "[prepare-binaries] Standalone yt-dlp.exe already present ($([math]::Round($size/1MB, 1)) MB)"
    $NeedYtDlp = $false
  }
}
if ($NeedYtDlp) {
  Write-Host "[prepare-binaries] Downloading official standalone yt-dlp.exe..."
  $url = "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe"
  Invoke-WebRequest -Uri $url -OutFile $YtDlpDest -UseBasicParsing
  $size = (Get-Item $YtDlpDest).Length
  Write-Host "[prepare-binaries] Downloaded yt-dlp.exe ($([math]::Round($size/1MB, 1)) MB)"
}

# 2. Lean ffmpeg.exe from ffmpeg-static (falls back to system ffmpeg if needed)
$FfmpegDest = Join-Path $BinDir "ffmpeg.exe"
$FfmpegSrc = Join-Path $Root "node_modules\ffmpeg-static\ffmpeg.exe"
if (-not (Test-Path $FfmpegSrc)) {
  $cmd = Get-Command ffmpeg -ErrorAction SilentlyContinue
  if ($cmd) { $FfmpegSrc = $cmd.Source }
}
if ((Test-Path $FfmpegSrc) -and (-not (Test-Path $FfmpegDest))) {
  Copy-Item -Path $FfmpegSrc -Destination $FfmpegDest -Force
  Write-Host "[prepare-binaries] Bundled ffmpeg.exe ($([math]::Round((Get-Item $FfmpegDest).Length/1MB, 1)) MB)"
} elseif (Test-Path $FfmpegDest) {
  Write-Host "[prepare-binaries] ffmpeg.exe already present ($([math]::Round((Get-Item $FfmpegDest).Length/1MB, 1)) MB)"
} else {
  throw "Could not locate ffmpeg.exe in ffmpeg-static or PATH"
}

# 3. Lean ffprobe.exe from ffprobe-static (falls back to system ffprobe)
$FfprobeDest = Join-Path $BinDir "ffprobe.exe"
$FfprobeSrc = Join-Path $Root "node_modules\ffprobe-static\bin\win32\x64\ffprobe.exe"
if (-not (Test-Path $FfprobeSrc)) {
  $cmd = Get-Command ffprobe -ErrorAction SilentlyContinue
  if ($cmd) { $FfprobeSrc = $cmd.Source }
}
if ((Test-Path $FfprobeSrc) -and (-not (Test-Path $FfprobeDest))) {
  Copy-Item -Path $FfprobeSrc -Destination $FfprobeDest -Force
  Write-Host "[prepare-binaries] Bundled ffprobe.exe ($([math]::Round((Get-Item $FfprobeDest).Length/1MB, 1)) MB)"
} elseif (Test-Path $FfprobeDest) {
  Write-Host "[prepare-binaries] ffprobe.exe already present ($([math]::Round((Get-Item $FfprobeDest).Length/1MB, 1)) MB)"
} else {
  throw "Could not locate ffprobe.exe in ffprobe-static or PATH"
}

# Verify binaries execute
Write-Host "[prepare-binaries] Verifying bundled binaries..."
& $YtDlpDest --version
& $FfmpegDest -version | Select-Object -First 1
& $FfprobeDest -version | Select-Object -First 1
Write-Host "[prepare-binaries] All bundled binaries verified."
