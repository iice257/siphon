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

# Register per-user Windows AppUserModelId so Action Center notifications show "Siphon" + icon (never raw IDs)
$AumidRegPath = "HKCU:\Software\Classes\AppUserModelId\Siphon"
$PngIconPath = Join-Path $Root "build\icon.png"
New-Item -Path $AumidRegPath -Force | Out-Null
Set-ItemProperty -Path $AumidRegPath -Name "DisplayName" -Value "Siphon" -Type String
if (Test-Path $PngIconPath) {
  Set-ItemProperty -Path $AumidRegPath -Name "IconUri" -Value $PngIconPath -Type String
}
if (Test-Path "HKCU:\Software\Classes\AppUserModelId\com.siphon.desktop") {
  Remove-Item -Path "HKCU:\Software\Classes\AppUserModelId\com.siphon.desktop" -Recurse -Force -ErrorAction SilentlyContinue
}
Write-Host "[launcher] Registered Windows notification DisplayName='Siphon'"
