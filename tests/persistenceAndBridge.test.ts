import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LocalBridgeServer } from '../electron/main/bridgeServer';
import { EngineStore } from '../electron/main/store';
import type { DownloadOptions, EnqueueItemRequest } from '../shared/types';
import { WebCompanionClient } from '../src/lib/siphonClient';

function rawHttpRequest(opts: {
  port: number;
  method?: string;
  path: string;
  headers?: Record<string, string | number>;
  body?: string | Buffer;
  chunked?: boolean;
}): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: Buffer }> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const req = http.request(
      {
        host: '127.0.0.1',
        port: opts.port,
        method: opts.method || 'GET',
        path: opts.path,
        headers: opts.headers,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
        res.on('end', () => {
          if (settled) return;
          settled = true;
          resolve({
            status: res.statusCode || 0,
            headers: res.headers,
            body: Buffer.concat(chunks),
          });
        });
      }
    );
    req.on('error', (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    });
    if (opts.body !== undefined) {
      if (opts.chunked) {
        const buf = Buffer.isBuffer(opts.body) ? opts.body : Buffer.from(opts.body);
        const step = 32_768;
        let off = 0;
        const pump = () => {
          if (settled || req.destroyed) return;
          if (off >= buf.length) {
            req.end();
            return;
          }
          const slice = buf.subarray(off, Math.min(buf.length, off + step));
          off += step;
          req.write(slice);
          setImmediate(pump);
        };
        pump();
      } else {
        req.end(opts.body);
      }
    } else {
      req.end();
    }
  });
}

async function waitForHealth(port: number): Promise<void> {
  for (let i = 0; i < 60; i++) {
    try {
      const res = await rawHttpRequest({ port, path: '/api/health' });
      if (res.status === 200) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 30));
  }
  throw new Error(`Bridge server on port ${port} did not start`);
}

function makeEnqueueRequest(index: number, options: DownloadOptions): EnqueueItemRequest {
  const url = `https://cdn.example.test/video-${index}.mp4`;
  return {
    item: {
      id: `item_${index}`,
      sourceUrl: url,
      downloadUrl: url,
      canonicalUrl: url,
      title: `Sample Video ${index}`,
      platform: 'Direct',
      tier: 'tier1-direct',
      discoveredVia: 'Direct MP4',
      formats: [],
      availableHeights: [1080],
      isDirectStream: true,
      isHlsOrDash: false,
    },
    options,
  };
}

describe('Bridge Hardening (ETag/304, Gzip, Batch Enqueue, 413, Slowloris) & Crash-Safe Persistence', () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    vi.restoreAllMocks();
    while (cleanups.length > 0) {
      const fn = cleanups.pop()!;
      await fn();
    }
  });

  async function createBridgeFixture(port: number) {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'siphon-hardening-'));
    const stateFile = path.join(tmpDir, 'siphon-state.json');
    const engine = new EngineStore({
      stateFilePath: stateFile,
      version: '1.2.3',
      defaultDownloadDir: path.join(tmpDir, 'dl'),
      callbacks: { onSnapshot: () => {} },
    });
    // Prevent tests from spawning external download processes
    (engine as unknown as { pumpQueue: () => void }).pumpQueue = () => {};
    engine.updateSettings({ bridgeEnabled: true, bridgePort: port });
    const token = engine.getSettings().bridgeToken;

    const bridge = new LocalBridgeServer(engine);
    bridge.syncWithSettings();
    await waitForHealth(port);

    cleanups.push(async () => {
      bridge.stop();
      await engine.shutdown();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    });

    return { tmpDir, stateFile, engine, bridge, token, port };
  }

  it('serves /api/health without calling getSnapshot() and exposes CORS ETag headers', async () => {
    const { engine, port } = await createBridgeFixture(47941);
    const snapSpy = vi.spyOn(engine, 'getSnapshot');

    const res = await rawHttpRequest({ port, path: '/api/health' });
    expect(res.status).toBe(200);
    expect(snapSpy).not.toHaveBeenCalled();

    const body = JSON.parse(res.body.toString('utf8')) as {
      ok: boolean;
      version: string;
      activeDownloads: number;
    };
    expect(body.ok).toBe(true);
    expect(body.version).toBe('1.2.3');
    expect(body.activeDownloads).toBe(0);

    // CORS headers allow browser web companion to send If-None-Match and read ETag
    expect(String(res.headers['access-control-allow-headers'])).toContain('If-None-Match');
    expect(String(res.headers['access-control-expose-headers'])).toContain('ETag');
  });

  it('caches /api/snapshot by revision, returns 304 on matching ETag, invalidates on mutation, and serves pre-gzipped payloads', async () => {
    const { engine, token, port } = await createBridgeFixture(47942);

    // Enqueue 30 items so snapshot is non-trivial for gzip compression check
    const opts = engine.getActivePresetOptions();
    engine.enqueueItems(Array.from({ length: 30 }, (_, i) => makeEnqueueRequest(i, opts)));

    const plainRes = await rawHttpRequest({
      port,
      path: '/api/snapshot',
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(plainRes.status).toBe(200);
    const etag1 = plainRes.headers.etag as string;
    expect(etag1).toMatch(/^"rev-\d+"$/);
    expect(plainRes.headers['content-encoding']).toBeUndefined();

    // Gzip request returns smaller compressed body with identical ETag and valid JSON
    const gzipRes = await rawHttpRequest({
      port,
      path: '/api/snapshot',
      headers: {
        Authorization: `Bearer ${token}`,
        'Accept-Encoding': 'gzip, deflate',
      },
    });
    expect(gzipRes.status).toBe(200);
    expect(gzipRes.headers['content-encoding']).toBe('gzip');
    expect(gzipRes.headers.etag).toBe(etag1);
    expect(gzipRes.body.length).toBeLessThan(plainRes.body.length / 4);
    const decoded = JSON.parse(zlib.gunzipSync(gzipRes.body).toString('utf8')) as {
      jobs: unknown[];
    };
    expect(decoded.jobs).toHaveLength(30);

    // Matching If-None-Match returns 304 Not Modified with 0 body bytes and skips getSnapshot()
    const snapSpy = vi.spyOn(engine, 'getSnapshot');
    const notModRes = await rawHttpRequest({
      port,
      path: '/api/snapshot',
      headers: {
        Authorization: `Bearer ${token}`,
        'If-None-Match': etag1,
      },
    });
    expect(notModRes.status).toBe(304);
    expect(notModRes.body.length).toBe(0);
    expect(notModRes.headers.etag).toBe(etag1);
    expect(snapSpy).not.toHaveBeenCalled();

    // Mutate state -> revision bumps -> old ETag now returns 200 with new ETag
    engine.enqueueItems([makeEnqueueRequest(999, opts)]);
    const updatedRes = await rawHttpRequest({
      port,
      path: '/api/snapshot',
      headers: {
        Authorization: `Bearer ${token}`,
        'If-None-Match': etag1,
      },
    });
    expect(updatedRes.status).toBe(200);
    expect(updatedRes.headers.etag).not.toBe(etag1);
    const updatedSnap = JSON.parse(updatedRes.body.toString('utf8')) as { jobs: unknown[] };
    expect(updatedSnap.jobs).toHaveLength(31);
  });

  it('supports batch POST /api/enqueue in one request and falls back to /api/grab on 404 from older bridge', async () => {
    const { engine, token, port } = await createBridgeFixture(47943);
    const opts = engine.getActivePresetOptions();
    const items = Array.from({ length: 10 }, (_, i) => makeEnqueueRequest(i, opts));

    // Direct HTTP POST /api/enqueue
    const res = await rawHttpRequest({
      port,
      method: 'POST',
      path: '/api/enqueue',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(items),
    });
    expect(res.status).toBe(200);
    const created = JSON.parse(res.body.toString('utf8')) as Array<{ id: string }>;
    expect(created).toHaveLength(10);
    expect(engine.getActiveCount()).toBe(10);

    // Malformed payload returns 400
    const badRes = await rawHttpRequest({
      port,
      method: 'POST',
      path: '/api/enqueue',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ notAnArray: true }),
    });
    expect(badRes.status).toBe(400);

    // WebCompanionClient.enqueueItems() fallback when legacy server returns 404 for /api/enqueue
    const legacyHits: string[] = [];
    const legacyServer = http.createServer((req, res) => {
      legacyHits.push(`${req.method} ${req.url}`);
      if (req.url === '/api/snapshot') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(engine.getSnapshot()));
        return;
      }
      if (req.url === '/api/enqueue') {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Not found' }));
        return;
      }
      if (req.url === '/api/grab') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ queuedCount: 1, openedPicker: false }));
        return;
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise<void>((resolve) => legacyServer.listen(0, '127.0.0.1', () => resolve()));
    const legacyPort = (legacyServer.address() as { port: number }).port;
    cleanups.push(async () => {
      legacyServer.closeAllConnections?.();
      await new Promise<void>((resolve) => legacyServer.close(() => resolve()));
    });

    const client = new WebCompanionClient();
    cleanups.push(() => client.disconnectBridge());
    const conn = await client.connectBridge(`http://127.0.0.1:${legacyPort}`, 'tok');
    expect(conn.ok).toBe(true);

    legacyHits.length = 0;
    await client.enqueueItems(items.slice(0, 3));
    expect(legacyHits[0]).toBe('POST /api/enqueue');
    expect(legacyHits.filter((h) => h === 'POST /api/grab')).toHaveLength(3);
  });

  it('enforces Slowloris socket caps/timeouts and returns 413 Payload Too Large on >256KB bodies', async () => {
    const { bridge, token, port } = await createBridgeFixture(47944);
    const srv = (bridge as unknown as { server: http.Server }).server;
    expect(srv.requestTimeout).toBe(10_000);
    expect(srv.headersTimeout).toBe(5_000);
    expect(srv.keepAliveTimeout).toBe(5_000);
    expect(srv.maxConnections).toBe(32);

    const bigPayload = JSON.stringify({ input: 'x'.repeat(270_000) });

    // 1. Declared Content-Length > 256KB -> immediate 413
    const resDeclared = await rawHttpRequest({
      port,
      method: 'POST',
      path: '/api/grab',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(bigPayload),
      },
      body: bigPayload,
    });
    expect(resDeclared.status).toBe(413);

    // 2. Chunked streaming > 256KB (no Content-Length) -> 413
    const resChunked = await rawHttpRequest({
      port,
      method: 'POST',
      path: '/api/grab',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        'Transfer-Encoding': 'chunked',
      },
      body: bigPayload,
      chunked: true,
    });
    expect(resChunked.status).toBe(413);
  });

  it('WebCompanionClient polling uses If-None-Match (304) and never overlaps in-flight requests', async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    let sawIfNoneMatch = false;
    let requestIndex = 0;

    const mockServer = http.createServer((req, res) => {
      if (req.url === '/api/snapshot') {
        requestIndex++;
        if (requestIndex === 1) {
          res.writeHead(200, { 'Content-Type': 'application/json', ETag: '"rev-10"' });
          res.end(
            JSON.stringify({
              version: '1.0.0',
              platform: 'win32',
              activeSurface: { workspaceOpen: true, miniOpen: false },
              settings: {},
              health: {},
              activeProbe: null,
              jobs: [],
              clipboardPrompt: null,
            })
          );
          return;
        }
        inFlight++;
        if (inFlight > maxInFlight) maxInFlight = inFlight;
        if (req.headers['if-none-match'] === '"rev-10"') {
          sawIfNoneMatch = true;
        }
        // Hold response for 350ms to verify chained single-flight behavior
        setTimeout(() => {
          inFlight--;
          if (!res.destroyed) {
            res.writeHead(304, { ETag: '"rev-10"' });
            res.end();
          }
        }, 350);
        return;
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise<void>((resolve) => mockServer.listen(0, '127.0.0.1', () => resolve()));
    const mockPort = (mockServer.address() as { port: number }).port;
    cleanups.push(async () => {
      mockServer.closeAllConnections?.();
      await new Promise<void>((resolve) => mockServer.close(() => resolve()));
    });

    const client = new WebCompanionClient();
    (client as unknown as { pollIntervalMs: number }).pollIntervalMs = 80;
    cleanups.push(() => client.disconnectBridge());

    let emits = 0;
    client.onSnapshot(() => {
      emits++;
    });

    const conn = await client.connectBridge(`http://127.0.0.1:${mockPort}`, 'tok');
    expect(conn.ok).toBe(true);
    expect(emits).toBe(1);

    // Wait long enough for multiple poll intervals while responses take 350ms
    await new Promise((r) => setTimeout(r, 950));
    client.disconnectBridge();

    expect(sawIfNoneMatch).toBe(true);
    expect(maxInFlight).toBe(1);
    // 304 responses must not trigger extra snapshot emits
    expect(emits).toBe(2); // 1 on connect, 1 on disconnect
  });

  it('WebCompanionClient pauses polling while document.hidden and immediately catches up on visibilitychange', async () => {
    let snapshotHits = 0;
    const mockServer = http.createServer((req, res) => {
      if (req.url === '/api/snapshot') {
        snapshotHits++;
        res.writeHead(200, { 'Content-Type': 'application/json', ETag: `"rev-${snapshotHits}"` });
        res.end(
          JSON.stringify({
            version: '1.0.0',
            platform: 'win32',
            activeSurface: { workspaceOpen: true, miniOpen: false },
            settings: {},
            health: {},
            activeProbe: null,
            jobs: [],
            clipboardPrompt: null,
          })
        );
        return;
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise<void>((resolve) => mockServer.listen(0, '127.0.0.1', () => resolve()));
    const mockPort = (mockServer.address() as { port: number }).port;
    cleanups.push(async () => {
      mockServer.closeAllConnections?.();
      await new Promise<void>((resolve) => mockServer.close(() => resolve()));
    });

    // Install lightweight fake document with hidden + visibilitychange listeners
    const listeners = new Set<() => void>();
    const fakeDoc = {
      hidden: false,
      addEventListener: (_evt: string, fn: () => void) => listeners.add(fn),
      removeEventListener: (_evt: string, fn: () => void) => listeners.delete(fn),
    };
    const origDoc = (globalThis as Record<string, unknown>).document;
    (globalThis as Record<string, unknown>).document = fakeDoc;
    cleanups.push(() => {
      if (origDoc === undefined) delete (globalThis as Record<string, unknown>).document;
      else (globalThis as Record<string, unknown>).document = origDoc;
    });

    const client = new WebCompanionClient();
    (client as unknown as { pollIntervalMs: number }).pollIntervalMs = 80;
    cleanups.push(() => client.disconnectBridge());

    const conn = await client.connectBridge(`http://127.0.0.1:${mockPort}`, 'tok');
    expect(conn.ok).toBe(true);
    expect(snapshotHits).toBe(1);

    // Hide tab -> polling must pause (0 hits while hidden)
    fakeDoc.hidden = true;
    listeners.forEach((fn) => fn());
    const hitsAtHide = snapshotHits;
    await new Promise((r) => setTimeout(r, 260));
    expect(snapshotHits).toBe(hitsAtHide);

    // Unhide tab -> immediate catch-up poll fires without waiting for pollIntervalMs
    fakeDoc.hidden = false;
    listeners.forEach((fn) => fn());
    await new Promise((r) => setTimeout(r, 40));
    expect(snapshotHits).toBeGreaterThan(hitsAtHide);

    client.disconnectBridge();
    expect(listeners.size).toBe(0);
  });

  it('persists compact JSON, retries EPERM/EBUSY renames without data loss, cleans up orphan .tmp, and serializes 12 concurrent saves', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'siphon-persist-'));
    const stateFile = path.join(tmpDir, 'siphon-state.json');
    const engine = new EngineStore({
      stateFilePath: stateFile,
      version: '1.0.0',
      defaultDownloadDir: path.join(tmpDir, 'dl'),
      callbacks: { onSnapshot: () => {} },
    });
    cleanups.push(async () => {
      await engine.shutdown();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    });

    // 1. Compact JSON check
    engine.updateSettings({ globalHotkey: 'Alt+Shift+A' });
    await engine.flushPersist();
    const rawCompact = fs.readFileSync(stateFile, 'utf8');
    expect(rawCompact).not.toContain('\n  "settings"');
    expect(JSON.parse(rawCompact).settings.globalHotkey).toBe('Alt+Shift+A');

    // 2. Simulated transient EPERM/EBUSY rename failure (3 failures, succeeds on 4th)
    const origRename = fs.promises.rename.bind(fs.promises);
    let renameAttempts = 0;
    const renameSpy = vi.spyOn(fs.promises, 'rename').mockImplementation(async (oldPath, newPath) => {
      renameAttempts++;
      if (renameAttempts <= 3) {
        const err = new Error('Simulated AV lock') as NodeJS.ErrnoException;
        err.code = renameAttempts === 2 ? 'EBUSY' : 'EPERM';
        throw err;
      }
      return origRename(oldPath, newPath);
    });

    engine.updateSettings({ globalHotkey: 'Ctrl+Alt+RetryOK' });
    await engine.flushPersist();
    expect(renameAttempts).toBe(4);
    expect(JSON.parse(fs.readFileSync(stateFile, 'utf8')).settings.globalHotkey).toBe('Ctrl+Alt+RetryOK');
    expect(fs.readdirSync(tmpDir).filter((f) => f.includes('.tmp'))).toHaveLength(0);
    renameSpy.mockRestore();

    // 3. Exhausting all retries cleans up orphan .tmp without crashing
    const failSpy = vi.spyOn(fs.promises, 'rename').mockImplementation(async () => {
      const err = new Error('Permanent EPERM') as NodeJS.ErrnoException;
      err.code = 'EPERM';
      throw err;
    });
    engine.updateSettings({ globalHotkey: 'Ctrl+Alt+WillFail' });
    await engine.flushPersist();
    expect(fs.readdirSync(tmpDir).filter((f) => f.includes('.tmp'))).toHaveLength(0);
    failSpy.mockRestore();

    // 4. 12 concurrent persistence bursts -> 0 errors, 0 orphan .tmp, latest state persisted
    const burstPromises = Array.from({ length: 12 }, (_, i) => {
      engine.updateSettings({ maxOneHopLinks: 1 + i });
      return engine.flushPersist();
    });
    await Promise.all(burstPromises);
    expect(fs.readdirSync(tmpDir).filter((f) => f.includes('.tmp'))).toHaveLength(0);
    expect(JSON.parse(fs.readFileSync(stateFile, 'utf8')).settings.maxOneHopLinks).toBe(12);

    // 5. Real Windows FileShare.Read AV lock test on win32
    if (process.platform === 'win32') {
      const psScript = `
        $fs = [System.IO.File]::Open('${stateFile.replace(/'/g, "''")}', [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, [System.IO.FileShare]::Read);
        [Console]::Out.WriteLine('LOCKED');
        [Console]::Out.Flush();
        Start-Sleep -Milliseconds 180;
        $fs.Close();
        $fs.Dispose();
      `;
      const locker = spawn('powershell.exe', ['-NoProfile', '-Command', psScript], {
        windowsHide: true,
      });
      const lockerExited = new Promise<void>((resolve) => {
        locker.once('exit', () => resolve());
      });
      await new Promise<void>((resolve, reject) => {
        locker.stdout.on('data', (chunk) => {
          if (chunk.toString('utf8').includes('LOCKED')) resolve();
        });
        locker.on('error', reject);
      });

      engine.updateSettings({ globalHotkey: 'Ctrl+Shift+WinAVSurvived' });
      await engine.flushPersist();
      await lockerExited;

      expect(JSON.parse(fs.readFileSync(stateFile, 'utf8')).settings.globalHotkey).toBe(
        'Ctrl+Shift+WinAVSurvived'
      );
      expect(fs.readdirSync(tmpDir).filter((f) => f.includes('.tmp'))).toHaveLength(0);
    }
  }, 20_000);
});
