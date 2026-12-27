$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$Root = Split-Path -Parent $PSScriptRoot
$BinDir = Join-Path $Root "resources\bin"
New-Item -ItemType Directory -Force -Path $BinDir | Out-Null

# 1. Official yt-dlp PyInstaller --onedir bundle (yt-dlp_win.zip -> resources\bin\yt-dlp\)
# Pre-extracted yt-dlp.exe + _internal\ avoids the multi-second per-spawn --onefile temp unpack tax.
# Falls back automatically to standalone yt-dlp.exe if zip download or extraction fails.
$YtDlpOnedirDir = Join-Path $BinDir "yt-dlp"
$YtDlpOnedirExe = Join-Path $YtDlpOnedirDir "yt-dlp.exe"
$YtDlpOnedirInternal = Join-Path $YtDlpOnedirDir "_internal"
$YtDlpOnefileDest = Join-Path $BinDir "yt-dlp.exe"
$YtDlpDest = $null

if ((Test-Path $YtDlpOnedirExe) -and (Test-Path $YtDlpOnedirInternal)) {
  $size = (Get-Item $YtDlpOnedirExe).Length
  if ($size -gt 5000000) {
    Write-Host "[prepare-binaries] Pre-extracted yt-dlp (--onedir) already present ($([math]::Round($size/1MB, 1)) MB exe + _internal)"
    $YtDlpDest = $YtDlpOnedirExe
  }
}

if (-not $YtDlpDest) {
  $ZipTmp = Join-Path $BinDir "yt-dlp_win.download.zip"
  $StageDir = Join-Path $BinDir "yt-dlp.staging"
  try {
    if (Test-Path $ZipTmp) { Remove-Item -Force $ZipTmp }
    if (Test-Path $StageDir) { Remove-Item -Recurse -Force $StageDir }

    Write-Host "[prepare-binaries] Downloading official yt-dlp_win.zip (--onedir bundle)..."
    $zipUrl = "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_win.zip"
    Invoke-WebRequest -Uri $zipUrl -OutFile $ZipTmp -UseBasicParsing
    $zipSize = (Get-Item $ZipTmp).Length
    if ($zipSize -lt 5000000) {
      throw "Downloaded yt-dlp_win.zip looks truncated ($zipSize bytes)"
    }

    New-Item -ItemType Directory -Force -Path $StageDir | Out-Null
    $tarCmd = Get-Command tar.exe -ErrorAction SilentlyContinue
    if ($tarCmd) {
      & tar.exe -xf $ZipTmp -C $StageDir
      if ($LASTEXITCODE -ne 0) {
        Expand-Archive -LiteralPath $ZipTmp -DestinationPath $StageDir -Force
      }
    } else {
      Expand-Archive -LiteralPath $ZipTmp -DestinationPath $StageDir -Force
    }

    $StagedRoot = $StageDir
    $StagedExe = Join-Path $StageDir "yt-dlp.exe"
    if (-not (Test-Path $StagedExe)) {
      $NestedRoot = Join-Path $StageDir "yt-dlp"
      $NestedExe = Join-Path $NestedRoot "yt-dlp.exe"
      if (Test-Path $NestedExe) {
        $StagedRoot = $NestedRoot
        $StagedExe = $NestedExe
      } else {
        throw "Extracted yt-dlp_win.zip does not contain yt-dlp.exe"
      }
    }

    # Verify extracted binary executes cleanly before swapping into resources\bin\yt-dlp
    $verOut = & $StagedExe --version 2>&1
    $ver = (($verOut | Out-String).Trim() -split "`r?`n")[0]
    if ($LASTEXITCODE -ne 0 -or -not $ver) {
      throw "Extracted yt-dlp (--onedir) failed --version check (exit=$LASTEXITCODE)"
    }

    if (Test-Path $YtDlpOnedirDir) {
      Remove-Item -Recurse -Force $YtDlpOnedirDir
    }
    Move-Item -Path $StagedRoot -Destination $YtDlpOnedirDir -Force

    # Avoid bundling duplicate legacy single-file yt-dlp.exe alongside --onedir
    if (Test-Path $YtDlpOnefileDest) {
      Remove-Item -Force $YtDlpOnefileDest
    }

    $YtDlpDest = $YtDlpOnedirExe
    Write-Host "[prepare-binaries] Installed yt-dlp (--onedir) $ver from yt-dlp_win.zip ($([math]::Round($zipSize/1MB, 1)) MB zip)"
  } catch {
    Write-Warning "[prepare-binaries] yt-dlp_win.zip (--onedir) setup failed ($($_.Exception.Message)); falling back to standalone yt-dlp.exe..."
  } finally {
    if (Test-Path $ZipTmp) { Remove-Item -Force $ZipTmp -ErrorAction SilentlyContinue }
    if (Test-Path $StageDir) { Remove-Item -Recurse -Force $StageDir -ErrorAction SilentlyContinue }
  }
}

if (-not $YtDlpDest) {
  $NeedOnefile = $true
  if (Test-Path $YtDlpOnefileDest) {
    $size = (Get-Item $YtDlpOnefileDest).Length
    if ($size -gt 10000000) {
      Write-Host "[prepare-binaries] Fallback standalone yt-dlp.exe already present ($([math]::Round($size/1MB, 1)) MB)"
      $NeedOnefile = $false
    }
  }
  if ($NeedOnefile) {
    Write-Host "[prepare-binaries] Downloading fallback standalone yt-dlp.exe..."
    $url = "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe"
    Invoke-WebRequest -Uri $url -OutFile $YtDlpOnefileDest -UseBasicParsing
    $size = (Get-Item $YtDlpOnefileDest).Length
    Write-Host "[prepare-binaries] Downloaded fallback yt-dlp.exe ($([math]::Round($size/1MB, 1)) MB)"
  }
  $YtDlpDest = $YtDlpOnefileDest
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
