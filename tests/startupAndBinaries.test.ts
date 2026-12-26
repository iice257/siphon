import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { EngineSnapshot } from '../shared/types';
import { findInPath } from '../electron/main/binaries';
import { EngineStore } from '../electron/main/store';

describe('Startup Optimizations: findInPath & Async EngineStore.init', () => {
  const tempDirs: string[] = [];

  function makeTempDir(prefix: string): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
    tempDirs.push(dir);
    return dir;
  }

  afterEach(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop()!;
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('findInPath resolves executables across PATH, PATHEXT, quoted dirs, and skips directories', () => {
    const root = makeTempDir('siphon-path-test-');
    const dirA = path.join(root, 'dir a with spaces');
    const dirB = path.join(root, 'dirB');
    fs.mkdirSync(dirA, { recursive: true });
    fs.mkdirSync(dirB, { recursive: true });

    // Create a directory with the same name as a binary in dirA to ensure directories are skipped
    fs.mkdirSync(path.join(dirA, 'mytool.exe'));
    // Real executable in dirB
    const realExe = path.join(dirB, 'mytool.exe');
    fs.writeFileSync(realExe, 'binary-placeholder', 'utf8');

    // Extensionless shim + .cmd in dirA (PATHEXT should prefer .cmd on win32)
    const cmdShim = path.join(dirA, 'runner.cmd');
    fs.writeFileSync(path.join(dirA, 'runner'), '#!/bin/sh', 'utf8');
    fs.writeFileSync(cmdShim, '@echo off', 'utf8');

    const pathEnv = `"${dirA}";${dirB}`;
    const winOpts = { pathEnv, pathExt: '.COM;.EXE;.BAT;.CMD', platform: 'win32' as const };

    expect(findInPath('mytool.exe', winOpts)).toBe(realExe);
    expect(findInPath('mytool', winOpts)).toBe(realExe);
    expect(findInPath('runner', winOpts)).toBe(cmdShim);
    expect(findInPath('definitely-missing-binary-xyz.exe', winOpts)).toBeNull();
    expect(findInPath('', winOpts)).toBeNull();
    expect(findInPath('mytool.exe', { pathEnv: '', platform: 'win32' })).toBeNull();

    // Direct path lookup with separator
    expect(findInPath(realExe, { pathEnv: '', platform: 'win32' })).toBe(realExe);
  });

  it('findInPath respects PATH ordering and finds real system binaries on host PATH', () => {
    const root = makeTempDir('siphon-path-order-');
    const first = path.join(root, 'first');
    const second = path.join(root, 'second');
    fs.mkdirSync(first, { recursive: true });
    fs.mkdirSync(second, { recursive: true });

    const firstBin = path.join(first, 'dup.exe');
    const secondBin = path.join(second, 'dup.exe');
    fs.writeFileSync(firstBin, '1', 'utf8');
    fs.writeFileSync(secondBin, '2', 'utf8');

    expect(
      findInPath('dup.exe', {
        pathEnv: `${first};${second}`,
        pathExt: '.EXE',
        platform: 'win32',
      })
    ).toBe(firstBin);

    if (process.platform === 'win32') {
      const foundCmd = findInPath('cmd.exe');
      expect(foundCmd).not.toBeNull();
      expect(foundCmd!.toLowerCase().endsWith('cmd.exe')).toBe(true);
      expect(fs.existsSync(foundCmd!)).toBe(true);
    }
  });

  it('EngineStore exposes initial checking... health immediately and updates live when background init() resolves', async () => {
    const root = makeTempDir('siphon-init-test-');
    const dlDir = path.join(root, 'downloads');
    const stateFile = path.join(root, 'state.json');
    const snapshots: EngineSnapshot[] = [];

    const engine = new EngineStore({
      stateFilePath: stateFile,
      version: '1.0.0',
      defaultDownloadDir: dlDir,
      callbacks: {
        onSnapshot: (snap) => snapshots.push(snap),
      },
    });

    // Download dir can be ensured synchronously before window/bridge creation
    expect(fs.existsSync(dlDir)).toBe(false);
    engine.ensureDownloadDir();
    expect(fs.existsSync(dlDir)).toBe(true);

    // Before init() finishes, snapshot is immediately usable with checking... health
    const initial = engine.getSnapshot();
    expect(initial.health.ytDlp.version).toBe('checking...');
    expect(initial.health.ffmpeg.version).toBe('checking...');
    expect(initial.health.ffprobe.version).toBe('checking...');

    // Fire init() asynchronously (non-blocking) and verify it updates live once done
    const initPromise = engine.init();
    expect(engine.getSnapshot().health.ffmpeg.version).toBe('checking...');

    await initPromise;
    expect(snapshots.length).toBeGreaterThanOrEqual(1);
    const updated = engine.getSnapshot();
    expect(updated.health.ffmpeg.version).not.toBe('checking...');
    expect(updated.health.ffprobe.version).not.toBe('checking...');
    expect(updated.health.ytDlp.version).not.toBe('checking...');

    await engine.shutdown();
  });

  it('EngineStore suppresses late init() snapshot emissions if shutdown() runs first', async () => {
    const root = makeTempDir('siphon-shutdown-race-');
    const dlDir = path.join(root, 'downloads');
    const stateFile = path.join(root, 'state.json');
    let emitCountAfterShutdown = 0;
    let shutDownCalled = false;

    const engine = new EngineStore({
      stateFilePath: stateFile,
      version: '1.0.0',
      defaultDownloadDir: dlDir,
      callbacks: {
        onSnapshot: () => {
          if (shutDownCalled) emitCountAfterShutdown++;
        },
      },
    });

    const initPromise = engine.init();
    shutDownCalled = true;
    await engine.shutdown();
    await initPromise;

    expect(emitCountAfterShutdown).toBe(0);
  });
});
