// Cross-platform binary bundler for Siphon (Windows, macOS, Linux).
// Downloads official yt-dlp (preferring --onedir zip on Windows, standalone on macOS/Linux)
// and stages ffmpeg + ffprobe into resources/bin for electron-builder extraResources.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const root = path.resolve(import.meta.dirname, '..');
const binDir = path.join(root, 'resources', 'bin');
fs.mkdirSync(binDir, { recursive: true });

const platform = process.platform;
const arch = process.arch;
const ext = platform === 'win32' ? '.exe' : '';

async function downloadFile(url, dest) {
  console.log(`[prepare-binaries] Downloading ${url}`);
  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok) throw new Error(`HTTP ${res.status} fetching ${url}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < 2_000_000) throw new Error(`Downloaded file looks truncated (${buf.length} bytes)`);
  fs.writeFileSync(dest, buf);
}

async function prepareYtDlp() {
  if (platform === 'win32') {
    const onedirDir = path.join(binDir, 'yt-dlp');
    const onedirExe = path.join(onedirDir, 'yt-dlp.exe');
    if (fs.existsSync(onedirExe)) {
      console.log('[prepare-binaries] Windows yt-dlp (--onedir) already staged.');
      return;
    }
    const zipPath = path.join(binDir, 'yt-dlp_win.zip');
    await downloadFile(
      'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_win.zip',
      zipPath
    );
    fs.mkdirSync(onedirDir, { recursive: true });
    execFileSync('tar.exe', ['-xf', zipPath, '-C', onedirDir], { stdio: 'inherit' });
    fs.rmSync(zipPath, { force: true });
    const ver = execFileSync(onedirExe, ['--version'], { encoding: 'utf8' }).trim();
    console.log(`[prepare-binaries] Staged Windows yt-dlp (--onedir) ${ver}`);
    return;
  }

  const target = path.join(binDir, 'yt-dlp');
  if (fs.existsSync(target)) {
    console.log(`[prepare-binaries] ${platform} yt-dlp already staged.`);
    return;
  }

  const url =
    platform === 'darwin'
      ? 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_macos'
      : arch === 'arm64'
        ? 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux_aarch64'
        : 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux';

  await downloadFile(url, target);
  fs.chmodSync(target, 0o755);
  const ver = execFileSync(target, ['--version'], { encoding: 'utf8' }).trim();
  console.log(`[prepare-binaries] Staged ${platform}/${arch} yt-dlp ${ver}`);
}

function stageFfmpegAndFfprobe() {
  const ffmpegSrc = path.join(root, 'node_modules', 'ffmpeg-static', `ffmpeg${ext}`);
  const ffmpegDst = path.join(binDir, `ffmpeg${ext}`);
  if (fs.existsSync(ffmpegSrc) && !fs.existsSync(ffmpegDst)) {
    fs.copyFileSync(ffmpegSrc, ffmpegDst);
    if (platform !== 'win32') fs.chmodSync(ffmpegDst, 0o755);
    console.log(`[prepare-binaries] Staged ffmpeg${ext}`);
  }

  const ffprobeSrc = path.join(
    root,
    'node_modules',
    'ffprobe-static',
    'bin',
    platform,
    arch,
    `ffprobe${ext}`
  );
  const ffprobeDst = path.join(binDir, `ffprobe${ext}`);
  if (fs.existsSync(ffprobeSrc) && !fs.existsSync(ffprobeDst)) {
    fs.copyFileSync(ffprobeSrc, ffprobeDst);
    if (platform !== 'win32') fs.chmodSync(ffprobeDst, 0o755);
    console.log(`[prepare-binaries] Staged ffprobe${ext}`);
  }
}

await prepareYtDlp();
stageFfmpegAndFfprobe();
console.log('[prepare-binaries] Done.');
