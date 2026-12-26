// Custom electron-builder Windows signing hook using native Windows PowerShell Authenticode signing
// (zero winCodeSign symlink issues on non-admin Windows machines, signs inner Siphon.exe, uninstaller,
// NSIS installer, and Portable .exe with SHA-256 + RFC3161 timestamp).
const { execFileSync } = require('node:child_process');
const path = require('node:path');

exports.default = async function sign(configuration) {
  const filePath = configuration.path;
  if (!filePath || !/\.(exe|dll|msi)$/i.test(filePath)) return;

  // Preserve upstream Microsoft ISG reputation hashes of bundled yt-dlp (--onedir yt-dlp.exe
  // and _internal/*.dll, or fallback standalone yt-dlp.exe), ffmpeg.exe, and ffprobe.exe
  // unless explicitly signing with a commercial/Azure Trusted Signing cert.
  if (
    /[\\/]resources[\\/]bin[\\/]/i.test(filePath) &&
    process.env.SIPHON_SIGN_BINS !== '1'
  ) {
    console.log(`[eb-sign] Preserving upstream hash for ${path.basename(filePath)}`);
    return;
  }

  const psScript = path.resolve(__dirname, 'sign-single.ps1');
  console.log(`[eb-sign] Authenticode signing ${path.basename(filePath)}...`);
  execFileSync(
    'powershell.exe',
    ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', psScript, '-TargetPath', filePath],
    { stdio: 'inherit' }
  );
};
