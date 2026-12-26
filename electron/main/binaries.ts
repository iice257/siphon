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

export function setUserBinOverrideDir(dir: string): void {
  userOverrideBinDir = dir;
}

export async function resolveBinary(name: 'yt-dlp' | 'ffmpeg' | 'ffprobe'): Promise<ResolvedBinary> {
  const ext = process.platform === 'win32' ? '.exe' : '';
  const filename = `${name}${ext}`;

  // 0. User-updated override binary (e.g. after 1-click yt-dlp self-update)
  if (userOverrideBinDir) {
    const userPath = path.join(userOverrideBinDir, filename);
    if (fs.existsSync(userPath)) {
      return { path: userPath, bundled: true, exists: true };
    }
  }

  // 1. Packaged / resources/bin (highest priority — standalone bundled binaries)
  const binDir = getBundledBinDir();
  if (binDir) {
    const bundledPath = path.join(binDir, filename);
    if (fs.existsSync(bundledPath)) {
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

/**
 * Downloads the latest official standalone yt-dlp.exe release into a user-writable directory
 * and verifies execution before atomically swapping it into place.
 */
export async function updateYtDlpBinary(targetDir: string): Promise<{
  ok: boolean;
  version?: string;
  error?: string;
}> {
  const ext = process.platform === 'win32' ? '.exe' : '';
  const url =
    process.platform === 'win32'
      ? 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe'
      : 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp';

  fs.mkdirSync(targetDir, { recursive: true });
  const tmpPath = path.join(targetDir, `yt-dlp.download${ext}`);
  const finalPath = path.join(targetDir, `yt-dlp${ext}`);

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
