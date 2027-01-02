import fs from 'node:fs';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import type { BinaryHealth } from '../../shared/types';

const execFileAsync = promisify(execFile);

export interface ResolvedBinary {
  path: string;
  bundled: boolean;
  exists: boolean;
}

function getRepoRoot(): string {
  // Works from both dist-electron/electron/main and electron/main
  const candidate1 = path.resolve(__dirname, '..', '..', '..');
  if (fs.existsSync(path.join(candidate1, 'package.json'))) return candidate1;
  const candidate2 = path.resolve(__dirname, '..', '..');
  if (fs.existsSync(path.join(candidate2, 'package.json'))) return candidate2;
  return process.cwd();
}

function getBundledBinDir(): string | null {
  const resourcesPath = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath;
  if (resourcesPath) {
    const packagedDir = path.join(resourcesPath, 'bin');
    if (fs.existsSync(packagedDir)) return packagedDir;
  }
  const devDir = path.join(getRepoRoot(), 'resources', 'bin');
  if (fs.existsSync(devDir)) return devDir;
  return null;
}

export interface FindInPathOptions {
  pathEnv?: string;
  pathExt?: string;
  platform?: NodeJS.Platform;
}

function isRegularFile(filePath: string, checkExecutable: boolean): boolean {
  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile()) return false;
    if (checkExecutable) {
      fs.accessSync(filePath, fs.constants.X_OK);
    }
    return true;
  } catch {
    return false;
  }
}

export function findInPath(exeName: string, opts?: FindInPathOptions): string | null {
  const trimmed = exeName.trim();
  if (!trimmed) return null;

  const platform = opts?.platform ?? process.platform;
  const isWin = platform === 'win32';
  const pathLib = isWin ? path.win32 : path.posix;
  const pathEnv =
    opts?.pathEnv !== undefined
      ? opts.pathEnv
      : isWin
        ? process.env.PATH ?? process.env.Path ?? process.env.path ?? ''
        : process.env.PATH ?? '';

  const winExts = isWin
    ? (opts?.pathExt ?? process.env.PATHEXT ?? process.env.Pathext ?? '.COM;.EXE;.BAT;.CMD')
        .split(';')
        .map((ext) => ext.trim().toLowerCase())
        .filter((ext) => ext.length > 0)
        .map((ext) => (ext.startsWith('.') ? ext : `.${ext}`))
    : [];

  const lowerName = trimmed.toLowerCase();
  const hasWinExt = isWin && winExts.some((ext) => lowerName.endsWith(ext.toLowerCase()));
  const candidateNames = isWin
    ? hasWinExt
      ? [trimmed]
      : [...winExts.map((ext) => `${trimmed}${ext}`), trimmed]
    : [trimmed];

  // Handle explicit path separators directly without scanning PATH
  if (trimmed.includes('/') || (isWin && trimmed.includes('\\'))) {
    for (const candidate of candidateNames) {
      if (isRegularFile(candidate, !isWin)) return candidate;
    }
    return null;
  }

  if (!pathEnv) return null;

  const delimiter = isWin ? ';' : ':';
  const dirs = pathEnv.split(delimiter);

  for (const rawDir of dirs) {
    const dir = rawDir.trim().replace(/^"+|"+$/g, '');
    if (!dir) continue;

    for (const name of candidateNames) {
      const candidate = pathLib.join(dir, name);
      if (isRegularFile(candidate, !isWin)) {
        return candidate;
      }
    }
  }

  return null;
}

let userOverrideBinDir: string | null = null;

export function setUserBinOverrideDir(dir: string | null): void {
  userOverrideBinDir = dir;
}

/**
 * Resolves a binary inside a directory.
 * For `yt-dlp`, prefers the pre-extracted PyInstaller `--onedir` layout
 * (`<dir>/yt-dlp/yt-dlp[.exe]`) before falling back to the legacy single-file
 * `--onefile` binary (`<dir>/yt-dlp[.exe]`) so existing installs and tests stay
 * 100% backward-compatible while avoiding the per-spawn `--onefile` temp unpack tax.
 */
function resolveCandidateInDir(
  dir: string,
  name: 'yt-dlp' | 'ffmpeg' | 'ffprobe',
  filename: string
): string | null {
  if (name === 'yt-dlp') {
    const onedirPath = path.join(dir, 'yt-dlp', filename);
    if (fs.existsSync(onedirPath)) {
      return onedirPath;
    }
  }
  const singleFilePath = path.join(dir, filename);
  if (fs.existsSync(singleFilePath)) {
    return singleFilePath;
  }
  return null;
}

export async function resolveBinary(name: 'yt-dlp' | 'ffmpeg' | 'ffprobe'): Promise<ResolvedBinary> {
  const ext = process.platform === 'win32' ? '.exe' : '';
  const filename = `${name}${ext}`;

  // 0. User-updated override binary (e.g. after 1-click yt-dlp self-update)
  if (userOverrideBinDir) {
    const userPath = resolveCandidateInDir(userOverrideBinDir, name, filename);
    if (userPath) {
      return { path: userPath, bundled: true, exists: true };
    }
  }

  // 1. Packaged / resources/bin (highest priority — standalone bundled binaries)
  const binDir = getBundledBinDir();
  if (binDir) {
    const bundledPath = resolveCandidateInDir(binDir, name, filename);
    if (bundledPath) {
      return { path: bundledPath, bundled: true, exists: true };
    }
  }

  // 2. node_modules static packages for ffmpeg/ffprobe during dev
  const root = getRepoRoot();
  if (name === 'ffmpeg') {
    const p = path.join(root, 'node_modules', 'ffmpeg-static', filename);
    if (fs.existsSync(p)) return { path: p, bundled: true, exists: true };
  }
  if (name === 'ffprobe') {
    const p = path.join(root, 'node_modules', 'ffprobe-static', 'bin', process.platform, process.arch, filename);
    if (fs.existsSync(p)) return { path: p, bundled: true, exists: true };
  }

  // 3. System PATH fallback
  const sysPath = findInPath(filename);
  if (sysPath) {
    return { path: sysPath, bundled: false, exists: true };
  }

  return { path: filename, bundled: false, exists: false };
}

async function probeVersion(binPath: string, args: string[]): Promise<string> {
  try {
    const { stdout } = await execFileAsync(binPath, args, {
      timeout: 15000,
      windowsHide: true,
    });
    const firstLine = stdout.split(/\r?\n/)[0]?.trim() || 'unknown';
    return firstLine.slice(0, 80);
  } catch {
    return 'unavailable';
  }
}

let cachedHealth: BinaryHealth | null = null;

export async function checkBinaryHealth(forceRefresh = false): Promise<BinaryHealth> {
  if (cachedHealth && !forceRefresh) return cachedHealth;

  const [yt, ff, fp] = await Promise.all([
    resolveBinary('yt-dlp'),
    resolveBinary('ffmpeg'),
    resolveBinary('ffprobe'),
  ]);

  const [ytVer, ffVer, fpVer] = await Promise.all([
    yt.exists ? probeVersion(yt.path, ['--version']) : Promise.resolve('missing'),
    ff.exists ? probeVersion(ff.path, ['-version']) : Promise.resolve('missing'),
    fp.exists ? probeVersion(fp.path, ['-version']) : Promise.resolve('missing'),
  ]);

  cachedHealth = {
    ytDlp: {
      available: yt.exists && ytVer !== 'unavailable',
      path: yt.path,
      version: ytVer,
      bundled: yt.bundled,
    },
    ffmpeg: {
      available: ff.exists && ffVer !== 'unavailable',
      path: ff.path,
      version: ffVer.replace(/^ffmpeg version\s+/i, '').split(' ')[0] || ffVer,
      bundled: ff.bundled,
    },
    ffprobe: {
      available: fp.exists && fpVer !== 'unavailable',
      path: fp.path,
      version: fpVer.replace(/^ffprobe version\s+/i, '').split(' ')[0] || fpVer,
      bundled: fp.bundled,
    },
    snifferReady: true,
  };
  return cachedHealth;
}

async function extractZipArchive(zipPath: string, destDir: string): Promise<void> {
  fs.mkdirSync(destDir, { recursive: true });
  try {
    // Windows 10/11 includes native bsdtar (tar.exe), which extracts .zip archives much faster than Expand-Archive.
    await execFileAsync('tar.exe', ['-xf', zipPath, '-C', destDir], {
      timeout: 60_000,
      windowsHide: true,
    });
    return;
  } catch {
    // Fallback to PowerShell Expand-Archive if tar.exe is unavailable or rejects the archive.
  }

  const escapedZip = zipPath.replace(/'/g, "''");
  const escapedDest = destDir.replace(/'/g, "''");
  await execFileAsync(
    'powershell.exe',
    [
      '-NoProfile',
      '-NonInteractive',
      '-ExecutionPolicy',
      'Bypass',
      '-Command',
      `Expand-Archive -LiteralPath '${escapedZip}' -DestinationPath '${escapedDest}' -Force`,
    ],
    {
      timeout: 90_000,
      windowsHide: true,
    }
  );
}

async function installYtDlpOnedirZip(targetDir: string): Promise<string> {
  const zipUrl = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_win.zip';
  const zipTmpPath = path.join(targetDir, 'yt-dlp_win.download.zip');
  const stageDir = path.join(targetDir, 'yt-dlp.staging');
  const finalDir = path.join(targetDir, 'yt-dlp');
  const backupDir = path.join(targetDir, 'yt-dlp.prev');
  const legacySingleFile = path.join(targetDir, 'yt-dlp.exe');

  const cleanupTemp = () => {
    try {
      if (fs.existsSync(zipTmpPath)) fs.rmSync(zipTmpPath, { force: true });
    } catch {
      // ignore
    }
    try {
      if (fs.existsSync(stageDir)) fs.rmSync(stageDir, { recursive: true, force: true });
    } catch {
      // ignore
    }
  };

  try {
    cleanupTemp();
    const res = await fetch(zipUrl, { redirect: 'follow' });
    if (!res.ok || !res.body) {
      throw new Error(`GitHub release returned HTTP ${res.status} for yt-dlp_win.zip`);
    }
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length < 5_000_000) {
      throw new Error('Downloaded yt-dlp_win.zip looks truncated');
    }
    fs.writeFileSync(zipTmpPath, buf);

    await extractZipArchive(zipTmpPath, stageDir);

    // Official yt-dlp_win.zip places yt-dlp.exe + _internal/ at archive root; handle nested yt-dlp/ defensively too.
    let stagedRoot = stageDir;
    let stagedExe = path.join(stageDir, 'yt-dlp.exe');
    if (!fs.existsSync(stagedExe)) {
      const nestedRoot = path.join(stageDir, 'yt-dlp');
      const nestedExe = path.join(nestedRoot, 'yt-dlp.exe');
      if (fs.existsSync(nestedExe)) {
        stagedRoot = nestedRoot;
        stagedExe = nestedExe;
      } else {
        throw new Error('Extracted yt-dlp_win.zip is missing yt-dlp.exe');
      }
    }

    const ver = await probeVersion(stagedExe, ['--version']);
    if (ver === 'unavailable') {
      throw new Error('Extracted yt-dlp (--onedir) failed version check');
    }

    // Atomic directory swap with rollback if the rename fails (e.g. file lock).
    try {
      if (fs.existsSync(backupDir)) fs.rmSync(backupDir, { recursive: true, force: true });
    } catch {
      // ignore
    }

    let movedExisting = false;
    try {
      if (fs.existsSync(finalDir)) {
        fs.renameSync(finalDir, backupDir);
        movedExisting = true;
      }
      fs.renameSync(stagedRoot, finalDir);
    } catch (swapErr) {
      if (movedExisting && !fs.existsSync(finalDir) && fs.existsSync(backupDir)) {
        try {
          fs.renameSync(backupDir, finalDir);
        } catch {
          // ignore
        }
      }
      throw swapErr;
    }

    // Best-effort cleanup of previous backup, staging artifacts, and legacy single-file binary.
    try {
      if (fs.existsSync(backupDir)) fs.rmSync(backupDir, { recursive: true, force: true });
    } catch {
      // ignore
    }
    try {
      if (fs.existsSync(legacySingleFile)) fs.rmSync(legacySingleFile, { force: true });
    } catch {
      // ignore
    }
    cleanupTemp();
    return ver;
  } catch (err) {
    cleanupTemp();
    throw err;
  }
}

/**
 * Downloads the latest official yt-dlp release into a user-writable directory
 * and verifies execution before atomically swapping it into place.
 * On Windows, prefers the PyInstaller `--onedir` bundle (`yt-dlp_win.zip`) to eliminate
 * the per-spawn `--onefile` temp unpack penalty, with automatic fallback to standalone `yt-dlp.exe`.
 */
export async function updateYtDlpBinary(targetDir: string): Promise<{
  ok: boolean;
  version?: string;
  error?: string;
}> {
  fs.mkdirSync(targetDir, { recursive: true });

  // On Windows, prefer official --onedir bundle (yt-dlp_win.zip) with clean fallback to yt-dlp.exe.
  if (process.platform === 'win32') {
    try {
      const ver = await installYtDlpOnedirZip(targetDir);
      userOverrideBinDir = targetDir;
      cachedHealth = null;
      await checkBinaryHealth(true);
      return { ok: true, version: ver };
    } catch {
      // Fall through cleanly to single-file yt-dlp.exe download below.
    }
  }

  const ext = process.platform === 'win32' ? '.exe' : '';
  const url =
    process.platform === 'win32'
      ? 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe'
      : process.platform === 'darwin'
        ? 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_macos'
        : process.arch === 'arm64'
          ? 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux_aarch64'
          : 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux';

  const tmpPath = path.join(targetDir, `yt-dlp.download${ext}`);
  const finalPath = path.join(targetDir, `yt-dlp${ext}`);
  const staleOnedirDir = path.join(targetDir, 'yt-dlp');

  try {
    const res = await fetch(url, { redirect: 'follow' });
    if (!res.ok || !res.body) {
      throw new Error(`GitHub release returned HTTP ${res.status}`);
    }
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length < 5_000_000) {
      throw new Error('Downloaded yt-dlp binary looks truncated');
    }
    fs.writeFileSync(tmpPath, buf);
    if (process.platform !== 'win32') {
      fs.chmodSync(tmpPath, 0o755);
    }

    const ver = await probeVersion(tmpPath, ['--version']);
    if (ver === 'unavailable') {
      throw new Error('Downloaded yt-dlp failed version check');
    }

    fs.renameSync(tmpPath, finalPath);
    // Remove any older --onedir directory so resolveBinary picks up the freshly updated single-file binary.
    try {
      if (fs.existsSync(staleOnedirDir)) {
        fs.rmSync(staleOnedirDir, { recursive: true, force: true });
      }
    } catch {
      // ignore
    }
    userOverrideBinDir = targetDir;
    cachedHealth = null;
    await checkBinaryHealth(true);
    return { ok: true, version: ver };
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {
      // ignore
    }
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

/**
 * Deterministically kills a child process and all of its descendant processes (e.g. ffmpeg spawned by yt-dlp).
 * Essential on Windows where child.kill() leaves grandchild processes running as orphans.
 */
export function killProcessTree(pid: number | undefined): Promise<void> {
  if (!pid || pid <= 0) return Promise.resolve();
  return new Promise((resolve) => {
    if (process.platform === 'win32') {
      const killer = spawn('taskkill', ['/PID', String(pid), '/T', '/F'], {
        windowsHide: true,
        stdio: 'ignore',
      });
      killer.on('close', () => resolve());
      killer.on('error', () => {
        try {
          process.kill(pid, 'SIGKILL');
        } catch {
          // ignore
        }
        resolve();
      });
    } else {
      try {
        process.kill(-pid, 'SIGKILL');
      } catch {
        try {
          process.kill(pid, 'SIGKILL');
        } catch {
          // ignore
        }
      }
      resolve();
    }
  });
}
