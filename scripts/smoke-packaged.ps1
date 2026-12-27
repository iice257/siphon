$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
$ReleaseDir = Join-Path $Root "release"
$UnpackedExe = Join-Path $ReleaseDir "win-unpacked\Siphon.exe"
$ElectronExe = Join-Path $Root "node_modules\electron\dist\electron.exe"

Write-Host "[smoke] 1. Verifying Authenticode signatures on packaged release executables..."
$AllExes = @()
if (Test-Path $ReleaseDir) {
  $AllExes += Get-ChildItem $ReleaseDir -Filter "*.exe" -File
}
if (Test-Path $UnpackedExe) {
  $AllExes += Get-Item $UnpackedExe
}
if ($AllExes.Count -eq 0) {
  throw "No packaged .exe artifacts found in $ReleaseDir"
}

foreach ($f in $AllExes) {
  $sig = Get-AuthenticodeSignature $f.FullName
  if (-not $sig.SignerCertificate) {
    throw "Missing Authenticode signature on $($f.FullName)"
  }
  Write-Host "  OK: $($f.Name) | Signer=$($sig.SignerCertificate.Subject) | Timestamp=$($sig.TimeStamperCertificate.Subject)"
}

Write-Host "[smoke] 2. Checking bundled resources/bin inside win-unpacked..."
$YtDlpOnedir = Join-Path $ReleaseDir "win-unpacked\resources\bin\yt-dlp\yt-dlp.exe"
$YtDlpOnefile = Join-Path $ReleaseDir "win-unpacked\resources\bin\yt-dlp.exe"
if (Test-Path $YtDlpOnedir) {
  Write-Host "  OK: resources\bin\yt-dlp\yt-dlp.exe ($([math]::Round((Get-Item $YtDlpOnedir).Length/1MB, 1)) MB, --onedir)"
} elseif (Test-Path $YtDlpOnefile) {
  Write-Host "  OK: resources\bin\yt-dlp.exe ($([math]::Round((Get-Item $YtDlpOnefile).Length/1MB, 1)) MB, --onefile fallback)"
} else {
  throw "Missing bundled yt-dlp binary (checked resources\bin\yt-dlp\yt-dlp.exe and resources\bin\yt-dlp.exe)"
}
foreach ($bin in @("ffmpeg.exe", "ffprobe.exe")) {
  $p = Join-Path $ReleaseDir "win-unpacked\resources\bin\$bin"
  if (-not (Test-Path $p)) { throw "Missing bundled binary: $p" }
  Write-Host "  OK: resources\bin\$bin ($([math]::Round((Get-Item $p).Length/1MB, 1)) MB)"
}

# Check Windows 11 Smart App Control state
$sacState = (Get-ItemProperty -Path "HKLM:\SYSTEM\CurrentControlSet\Control\CI\Policy" -Name "VerifiedAndReputablePolicyState" -ErrorAction SilentlyContinue).VerifiedAndReputablePolicyState
if ($sacState -eq 1) {
  Write-Host "[smoke] Note: Windows 11 Smart App Control is ON (Enforce). Testing live app via Microsoft-reputable Electron runtime."
  $LaunchExe = $ElectronExe
  $LaunchArgs = "`"$Root`""
} else {
  $LaunchExe = $UnpackedExe
  $LaunchArgs = ""
}

Write-Host "[smoke] 3. Booting live Siphon Desktop App & verifying Engine + Bundled Binaries..."
$proc = if ($LaunchArgs) {
  Start-Process -FilePath $LaunchExe -ArgumentList $LaunchArgs -WorkingDirectory $Root -PassThru
} else {
  Start-Process -FilePath $LaunchExe -WorkingDirectory (Split-Path -Parent $LaunchExe) -PassThru
}

try {
  $healthy = $false
  for ($i = 0; $i -lt 30; $i++) {
    Start-Sleep -Milliseconds 500
    if ($proc.HasExited) {
      throw "Siphon exited prematurely with code $($proc.ExitCode)"
    }
    try {
      $resp = Invoke-RestMethod -Uri "http://127.0.0.1:47821/api/health" -TimeoutSec 2
      if ($resp.ok -eq $true -and $resp.app -eq "Siphon") {
        Write-Host "[smoke] LIVE HEALTH CHECK PASSED: $($resp | ConvertTo-Json -Compress)"
        $healthy = $true
        break
      }
    } catch {
      # Still booting
    }
  }
  if (-not $healthy) {
    throw "Timed out waiting for Siphon bridge health check on 127.0.0.1:47821"
  }
} finally {
  if (-not $proc.HasExited) {
    Write-Host "[smoke] Stopping smoke-test instance cleanly..."
    & taskkill /PID $proc.Id /T /F | Out-Null
  }
}

Write-Host "[smoke] All packaged & live runtime smoke checks PASSED."
