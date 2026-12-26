$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
$ElectronExe = Join-Path $Root "node_modules\electron\dist\electron.exe"
$IconPath = Join-Path $Root "build\icon.ico"

if (-not (Test-Path $ElectronExe)) {
  throw "Electron runtime not found at $ElectronExe. Run npm install first."
}

$WshShell = New-Object -ComObject WScript.Shell
$Targets = @(
  (Join-Path $Root "Siphon.lnk"),
  (Join-Path $Root "release\Launch-Siphon-SmartAppControl.lnk")
)

foreach ($lnkPath in $Targets) {
  $dir = Split-Path -Parent $lnkPath
  if (-not (Test-Path $dir)) { continue }
  $sc = $WshShell.CreateShortcut($lnkPath)
  $sc.TargetPath = $ElectronExe
  $sc.Arguments = "`"$Root`""
  $sc.WorkingDirectory = $Root
  if (Test-Path $IconPath) { $sc.IconLocation = "$IconPath,0" }
  $sc.Description = "Siphon — Universal 3-Tier Video & Music Downloader"
  $sc.Save()
  Write-Host "[launcher] Created $lnkPath"
}
