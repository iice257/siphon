$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
$CertDir = Join-Path $Root "certs"
$ReleaseDir = Join-Path $Root "release"
New-Item -ItemType Directory -Force -Path $CertDir | Out-Null

$Subject = "CN=Siphon Local Code Signing, O=Siphon Desktop, OU=Personal Release"
$Cert = Get-ChildItem Cert:\CurrentUser\My -CodeSigningCert | Where-Object { $_.Subject -like "CN=Siphon Local Code Signing*" -and $_.NotAfter -gt (Get-Date).AddDays(30) } | Sort-Object NotAfter -Descending | Select-Object -First 1

if (-not $Cert) {
  Write-Host "[sign-release] Creating local Authenticode code-signing certificate..."
  $Cert = New-SelfSignedCertificate `
    -Type CodeSigningCert `
    -Subject $Subject `
    -FriendlyName "Siphon Local Code Signing" `
    -CertStoreLocation "Cert:\CurrentUser\My" `
    -KeyAlgorithm RSA `
    -KeyLength 3072 `
    -HashAlgorithm SHA256 `
    -NotAfter (Get-Date).AddYears(5)
}
Write-Host "[sign-release] Using certificate Thumbprint: $($Cert.Thumbprint)"

# Export public .cer into certs/ and release/ so any Windows PC can trust it
$CerPath = Join-Path $CertDir "Siphon-CodeSigning.cer"
Export-Certificate -Cert $Cert -FilePath $CerPath -Force | Out-Null
if (Test-Path $ReleaseDir) {
  Copy-Item $CerPath (Join-Path $ReleaseDir "Siphon-Trust-Cert.cer") -Force
}

# Sign every .exe in release/ (including win-unpacked/Siphon.exe, Siphon-Portable-*.exe, Siphon-*-nsis.exe)
$Targets = @()
if (Test-Path $ReleaseDir) {
  $Targets += Get-ChildItem $ReleaseDir -Filter "*.exe" -File
  $UnpackedExe = Join-Path $ReleaseDir "win-unpacked\Siphon.exe"
  if (Test-Path $UnpackedExe) {
    $Targets += Get-Item $UnpackedExe
  }
}

if ($Targets.Count -eq 0) {
  throw "No .exe artifacts found in $ReleaseDir to sign."
}

$TimestampServers = @(
  "http://timestamp.digicert.com",
  "http://timestamp.sectigo.com",
  "http://timestamp.globalsign.com/tsa/r6advanced1"
)

foreach ($exe in $Targets) {
  Write-Host "[sign-release] Signing $($exe.Name)..."
  $signed = $false
  foreach ($ts in $TimestampServers) {
    try {
      $res = Set-AuthenticodeSignature -FilePath $exe.FullName -Certificate $Cert -HashAlgorithm SHA256 -TimestampServer $ts
      if ($res.Status -eq 'Valid' -or $res.Status -eq 'UnknownError') {
        Write-Host "  -> Signed with timestamp ($ts): Status=$($res.Status), Signer=$($res.SignerCertificate.Subject)"
        $signed = $true
        break
      }
    } catch {
      Write-Host "  -> Timestamp server $ts failed, trying next..."
    }
  }
  if (-not $signed) {
    $res = Set-AuthenticodeSignature -FilePath $exe.FullName -Certificate $Cert -HashAlgorithm SHA256
    Write-Host "  -> Signed (no timestamp): Status=$($res.Status)"
  }
}

# Write 1-click trust helper script into release/ so the user can trust the cert on this or any other PC
$TrustScript = @'
# Run this script once (as Administrator for all users, or normal user for CurrentUser) to trust Siphon's local Authenticode certificate.
$ErrorActionPreference = 'Stop'
$Cer = Join-Path $PSScriptRoot "Siphon-Trust-Cert.cer"
if (-not (Test-Path $Cer)) { throw "Missing Siphon-Trust-Cert.cer next to this script." }
$IsAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if ($IsAdmin) {
  Import-Certificate -FilePath $Cer -CertStoreLocation Cert:\LocalMachine\Root | Out-Null
  Import-Certificate -FilePath $Cer -CertStoreLocation Cert:\LocalMachine\TrustedPublisher | Out-Null
  Write-Host "Trusted Siphon certificate machine-wide (LocalMachine\Root & TrustedPublisher)."
} else {
  Import-Certificate -FilePath $Cer -CertStoreLocation Cert:\CurrentUser\Root | Out-Null
  Import-Certificate -FilePath $Cer -CertStoreLocation Cert:\CurrentUser\TrustedPublisher | Out-Null
  Write-Host "Trusted Siphon certificate for your Windows account (CurrentUser\Root & TrustedPublisher)."
}
'@
Set-Content -Path (Join-Path $ReleaseDir "Trust-Siphon-Certificate.ps1") -Value $TrustScript -Encoding UTF8

# If we are running elevated right now, trust locally automatically without GUI prompt
$IsAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if ($IsAdmin) {
  Import-Certificate -FilePath $CerPath -CertStoreLocation Cert:\LocalMachine\Root | Out-Null
  Import-Certificate -FilePath $CerPath -CertStoreLocation Cert:\LocalMachine\TrustedPublisher | Out-Null
  Write-Host "[sign-release] Installed Siphon certificate into LocalMachine\Root & TrustedPublisher."
}

Write-Host "[sign-release] Verification summary:"
foreach ($exe in $Targets) {
  $sig = Get-AuthenticodeSignature $exe.FullName
  Write-Host "  $($exe.Name): Status=$($sig.Status) | Hash=$($sig.SignerCertificate.Thumbprint) | Timestamp=$($sig.TimeStamperCertificate.Subject)"
}
