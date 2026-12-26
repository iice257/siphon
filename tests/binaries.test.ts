import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { afterEach, describe, expect, it } from 'vitest';
import { resolveBinary, setUserBinOverrideDir } from '../electron/main/binaries';

const require = createRequire(import.meta.url);
const ext = process.platform === 'win32' ? '.exe' : '';
const ytDlpFilename = `yt-dlp${ext}`;

function touchFile(filePath: string): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, 'stub');
}

describe('resolveBinary (--onedir yt-dlp preference & --onefile fallback)', () => {
  const tempDirs: string[] = [];
  const origResourcesDesc = Object.getOwnPropertyDescriptor(process, 'resourcesPath');

  function setFakeResourcesPath(value: string): void {
    Object.defineProperty(process, 'resourcesPath', {
      value,
      configurable: true,
      writable: true,
    });
  }

  function makeTempDir(prefix: string): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
    tempDirs.push(dir);
    return dir;
  }

  afterEach(() => {
    setUserBinOverrideDir(null);
    if (origResourcesDesc) {
      Object.defineProperty(process, 'resourcesPath', origResourcesDesc);
    } else {
      Reflect.deleteProperty(process, 'resourcesPath');
    }
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop()!;
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('prefers pre-extracted --onedir yt-dlp/yt-dlp.exe over --onefile yt-dlp.exe in user override dir', async () => {
    const overrideDir = makeTempDir('siphon-user-bin-');
    const onefilePath = path.join(overrideDir, ytDlpFilename);
    const onedirPath = path.join(overrideDir, 'yt-dlp', ytDlpFilename);

    touchFile(onefilePath);
    touchFile(onedirPath);
    setUserBinOverrideDir(overrideDir);

    const resolved = await resolveBinary('yt-dlp');
    expect(resolved.exists).toBe(true);
    expect(resolved.bundled).toBe(true);
    expect(resolved.path).toBe(onedirPath);
  });

  it('falls back cleanly to --onefile yt-dlp.exe in user override dir when --onedir is absent', async () => {
    const overrideDir = makeTempDir('siphon-user-bin-fallback-');
    const onefilePath = path.join(overrideDir, ytDlpFilename);

    touchFile(onefilePath);
    setUserBinOverrideDir(overrideDir);

    const resolved = await resolveBinary('yt-dlp');
    expect(resolved.exists).toBe(true);
    expect(resolved.bundled).toBe(true);
    expect(resolved.path).toBe(onefilePath);
  });

  it('prefers pre-extracted --onedir yt-dlp/yt-dlp.exe over --onefile yt-dlp.exe in bundled resources/bin', async () => {
    const fakeResources = makeTempDir('siphon-resources-');
    const binDir = path.join(fakeResources, 'bin');
    const onefilePath = path.join(binDir, ytDlpFilename);
    const onedirPath = path.join(binDir, 'yt-dlp', ytDlpFilename);

    touchFile(onefilePath);
    touchFile(onedirPath);
    setFakeResourcesPath(fakeResources);

    const resolved = await resolveBinary('yt-dlp');
    expect(resolved.exists).toBe(true);
    expect(resolved.bundled).toBe(true);
    expect(resolved.path).toBe(onedirPath);
  });

  it('falls back cleanly to --onefile yt-dlp.exe in bundled resources/bin when --onedir is absent', async () => {
    const fakeResources = makeTempDir('siphon-resources-fallback-');
    const binDir = path.join(fakeResources, 'bin');
    const onefilePath = path.join(binDir, ytDlpFilename);

    touchFile(onefilePath);
    setFakeResourcesPath(fakeResources);

    const resolved = await resolveBinary('yt-dlp');
    expect(resolved.exists).toBe(true);
    expect(resolved.bundled).toBe(true);
    expect(resolved.path).toBe(onefilePath);
  });

  it('gives user override --onedir priority over bundled resources/bin', async () => {
    const fakeResources = makeTempDir('siphon-res-prio-');
    const bundledOnedir = path.join(fakeResources, 'bin', 'yt-dlp', ytDlpFilename);
    touchFile(bundledOnedir);
    setFakeResourcesPath(fakeResources);

    const overrideDir = makeTempDir('siphon-user-prio-');
    const userOnedir = path.join(overrideDir, 'yt-dlp', ytDlpFilename);
    touchFile(userOnedir);
    setUserBinOverrideDir(overrideDir);

    const resolved = await resolveBinary('yt-dlp');
    expect(resolved.path).toBe(userOnedir);
  });

  it('preserves upstream hashes in eb-sign.cjs for yt-dlp --onedir exe and _internal DLLs', async () => {
    const ebSign = require('../scripts/eb-sign.cjs').default as (cfg: { path: string }) => Promise<void>;
    const prevSignBins = process.env.SIPHON_SIGN_BINS;
    delete process.env.SIPHON_SIGN_BINS;

    try {
      // Should return cleanly without invoking PowerShell sign-single.ps1
      await expect(
        ebSign({ path: 'C:\\app\\win-unpacked\\resources\\bin\\yt-dlp\\yt-dlp.exe' })
      ).resolves.toBeUndefined();
      await expect(
        ebSign({ path: 'C:\\app\\win-unpacked\\resources\\bin\\yt-dlp\\_internal\\python313.dll' })
      ).resolves.toBeUndefined();
      await expect(
        ebSign({ path: 'C:\\app\\win-unpacked\\resources\\bin\\yt-dlp\\_internal\\libcrypto-3.dll' })
      ).resolves.toBeUndefined();
    } finally {
      if (prevSignBins !== undefined) {
        process.env.SIPHON_SIGN_BINS = prevSignBins;
      }
    }
  });
});
