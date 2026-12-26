param(
  [Parameter(Mandatory = $true)]
  [string]$TargetPath
)

$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
$CertDir = Join-Path $Root "certs"
New-Item -ItemType Directory -Force -Path $CertDir | Out-Null

$Subject = "CN=Siphon Local Code Signing, O=Siphon Desktop, OU=Personal Release"
$Cert = Get-ChildItem Cert:\CurrentUser\My -CodeSigningCert |
  Where-Object { $_.Subject -like "CN=Siphon Local Code Signing*" -and $_.NotAfter -gt (Get-Date).AddDays(30) } |
  Sort-Object NotAfter -Descending |
  Select-Object -First 1

if (-not $Cert) {
  Write-Host "[sign-single] Creating local SHA-256 Authenticode code-signing certificate..."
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

$CerPath = Join-Path $CertDir "Siphon-CodeSigning.cer"
if (-not (Test-Path $CerPath)) {
  Export-Certificate -Cert $Cert -FilePath $CerPath -Force | Out-Null
}

$TimestampServers = @(
  "http://timestamp.digicert.com",
  "http://timestamp.sectigo.com",
  "http://timestamp.globalsign.com/tsa/r6advanced1"
)

$signed = $false
foreach ($ts in $TimestampServers) {
  try {
    $res = Set-AuthenticodeSignature -FilePath $TargetPath -Certificate $Cert -HashAlgorithm SHA256 -TimestampServer $ts
    if ($res.SignerCertificate) {
      Write-Host "[sign-single] Signed $(Split-Path -Leaf $TargetPath) (SHA256 + timestamp $ts) Status=$($res.Status)"
      $signed = $true
      break
    }
  } catch {
    # try next TSA
  }
}

if (-not $signed) {
  $res = Set-AuthenticodeSignature -FilePath $TargetPath -Certificate $Cert -HashAlgorithm SHA256
  if (-not $res.SignerCertificate) {
    throw "Authenticode signing failed for $TargetPath"
  }
  Write-Host "[sign-single] Signed $(Split-Path -Leaf $TargetPath) (SHA256) Status=$($res.Status)"
}
