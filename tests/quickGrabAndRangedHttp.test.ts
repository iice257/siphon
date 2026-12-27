import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { isFastQuickGrabUrl } from '../shared/urlUtils';
import { DownloadExecutor, moveFileSafe } from '../electron/main/downloader';
import { EngineStore } from '../electron/main/store';
import type { AppSettings, DownloadJob } from '../shared/types';

describe('Wave-2 QuickGrab Fast-Path & Ranged Parallel HTTP', () => {
  let server: http.Server;
  let baseUrl = '';
  let tmpDir = '';
  const payload = Buffer.alloc(6 * 1024 * 1024);
  let rangeHits = 0;
  let dropOnceDone = false;

  beforeAll(async () => {
    for (let i = 0; i < payload.length; i += 4096) {
      payload.writeUInt32BE(i, i);
    }
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'siphon-ranged-test-'));

    server = http.createServer((req, res) => {
      if (req.url === '/ranged.mp4' || req.url === '/ranged-flaky.mp4') {
        const range = req.headers.range;
        if (req.method === 'HEAD') {
          res.writeHead(200, {
            'Accept-Ranges': 'bytes',
            'Content-Length': String(payload.length),
            'Content-Type': 'video/mp4',
          });
          res.end();
          return;
        }
        if (range) {
          rangeHits++;
          const m = /bytes=(\d+)-(\d*)/.exec(range);
          if (m) {
            const start = Number(m[1]);
            const end = m[2] ? Math.min(payload.length - 1, Number(m[2])) : payload.length - 1;
            const slice = payload.subarray(start, end + 1);
            // Simulate a mid-stream dropped TCP connection once on flaky endpoint
            if (req.url === '/ranged-flaky.mp4' && !dropOnceDone && start > 0) {
              dropOnceDone = true;
              res.writeHead(206, {
                'Accept-Ranges': 'bytes',
                'Content-Range': `bytes ${start}-${end}/${payload.length}`,
                'Content-Length': String(slice.length),
                'Content-Type': 'video/mp4',
              });
              res.write(slice.subarray(0, 64 * 1024));
              res.destroy();
              return;
            }
            res.writeHead(206, {
              'Accept-Ranges': 'bytes',
              'Content-Range': `bytes ${start}-${end}/${payload.length}`,
              'Content-Length': String(slice.length),
              'Content-Type': 'video/mp4',
            });
            res.end(slice);
            return;
          }
        }
        res.writeHead(200, {
          'Content-Length': String(payload.length),
          'Content-Type': 'video/mp4',
        });
        res.end(payload);
        return;
      }

      if (req.url === '/no-range.mp4') {
        if (req.method === 'HEAD') {
          res.writeHead(200, { 'Content-Length': String(payload.length), 'Content-Type': 'video/mp4' });
          res.end();
          return;
        }
        res.writeHead(200, { 'Content-Length': String(payload.length), 'Content-Type': 'video/mp4' });
        res.end(payload);
        return;
      }

      res.writeHead(404);
      res.end();
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address();
    if (addr && typeof addr === 'object') {
      baseUrl = `http://127.0.0.1:${addr.port}`;
    }
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('classifies unambiguous direct & single-video URLs safely while excluding playlists & carousels', () => {
    expect(isFastQuickGrabUrl('https://cdn.example.com/demo/clip.mp4').fast).toBe(true);
    expect(isFastQuickGrabUrl('https://cdn.example.com/song.wav').isAudioOnly).toBe(true);
    expect(isFastQuickGrabUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ').fast).toBe(true);
    expect(isFastQuickGrabUrl('https://youtu.be/dQw4w9WgXcQ').fast).toBe(true);
    expect(isFastQuickGrabUrl('https://www.youtube.com/shorts/abc123XYZ').fast).toBe(true);
    expect(isFastQuickGrabUrl('https://www.tiktok.com/@creator/video/7321098765432109876').fast).toBe(true);
    expect(isFastQuickGrabUrl('https://vimeo.com/123456789').fast).toBe(true);

    // Must NOT fast-path ambiguous or multi-item URLs
    expect(isFastQuickGrabUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=PL123').fast).toBe(false);
    expect(isFastQuickGrabUrl('https://x.com/user/status/1234567890').fast).toBe(false);
    expect(isFastQuickGrabUrl('https://open.spotify.com/track/4cOdK2wGLETKBW3PvgPWqT').fast).toBe(false);
    expect(isFastQuickGrabUrl('https://example.com/gallery').fast).toBe(false);
    expect(isFastQuickGrabUrl('https://cdn.example.com/master.m3u8').fast).toBe(false);
  });

  it('quickGrab fast-path enqueues direct media immediately without redundant pre-probe', async () => {
    const stateFile = path.join(tmpDir, 'state.json');
    const dlDir = path.join(tmpDir, 'dl-fast');
    const store = new EngineStore({
      stateFilePath: stateFile,
      version: '1.0.0',
      defaultDownloadDir: dlDir,
      callbacks: { onSnapshot: () => {} },
    });

    const t0 = performance.now();
    const res = await store.quickGrab({ input: `${baseUrl}/ranged.mp4`, fromSurface: 'hotkey' });
    const elapsedMs = performance.now() - t0;

    expect(res.queuedCount).toBe(1);
    expect(res.openedPicker).toBe(false);
    expect(elapsedMs).toBeLessThan(200);

    // Wait for download to finish and verify byte-for-byte accuracy
    await new Promise<void>((resolve, reject) => {
      const deadline = Date.now() + 15_000;
      const iv = setInterval(() => {
        const j = store.getSnapshot().jobs[0];
        if (j?.status === 'completed') {
          clearInterval(iv);
          resolve();
        } else if (j?.status === 'failed' || Date.now() > deadline) {
          clearInterval(iv);
          reject(new Error(j?.error || 'Download timed out'));
        }
      }, 50);
    });

    const job = store.getSnapshot().jobs[0];
    expect(job.primaryFilePath).toBeTruthy();
    const written = fs.readFileSync(job.primaryFilePath!);
    expect(written.equals(payload)).toBe(true);
    expect(rangeHits).toBeGreaterThanOrEqual(8);
    await store.shutdown();
  });

  it('recovers from mid-chunk TCP drops during ranged download and falls back cleanly when Accept-Ranges is absent', async () => {
    const dlDir = path.join(tmpDir, 'dl-exec');
    fs.mkdirSync(dlDir, { recursive: true });
    const exec = new DownloadExecutor({ onJobUpdated: () => {} });
    const settings = {
      downloadDir: dlDir,
      maxConcurrentDownloads: 2,
      activePresetId: 'default',
      presets: [],
      extractionDepth: 'auto',
      maxOneHopLinks: 5,
      cookieSource: 'none',
      cookiesFilePath: '',
      clipboardWatcherEnabled: false,
      clipboardAutoDownload: false,
      globalHotkey: '',
      minimizeToTray: false,
      perSiteSubfolder: false,
      embedThumbnail: false,
      downloadSubtitles: false,
      bridgeEnabled: false,
      bridgePort: 0,
      bridgeToken: '',
    } as AppSettings;

    const mkJob = (id: string, url: string, title: string): DownloadJob => ({
      id,
      sourceUrl: url,
      downloadUrl: url,
      canonicalUrl: url,
      title,
      platform: 'Direct Media',
      tier: 'tier1-direct',
      discoveredVia: 'test',
      options: {
        outputMode: 'video+audio',
        resolution: 'best',
        videoContainer: 'mp4',
        audioFormat: 'm4a',
        audioBitrate: '256k',
        embedThumbnail: false,
        downloadSubtitles: false,
        perSiteSubfolder: false,
        extractionDepth: 'auto',
      },
      status: 'queued',
      phaseLabel: 'Queued',
      progress: 0,
      outputDir: dlDir,
      outputPaths: [],
      traceLog: [],
      createdAt: Date.now(),
    });

    const flakyJob = mkJob('flaky1', `${baseUrl}/ranged-flaky.mp4`, 'flaky');
    await exec.executeJob(flakyJob, settings);
    expect(flakyJob.status).toBe('completed');
    expect(fs.readFileSync(flakyJob.primaryFilePath!).equals(payload)).toBe(true);

    const noRangeJob = mkJob('norange1', `${baseUrl}/no-range.mp4`, 'norange');
    await exec.executeJob(noRangeJob, settings);
    expect(noRangeJob.status).toBe('completed');
    expect(fs.readFileSync(noRangeJob.primaryFilePath!).equals(payload)).toBe(true);
  });

  it('moveFileSafe moves files asynchronously without leaving source behind', async () => {
    const src = path.join(tmpDir, 'src-move.bin');
    const dest = path.join(tmpDir, 'dest-move.bin');
    fs.writeFileSync(src, 'hello-siphon');
    await moveFileSafe(src, dest);
    expect(fs.existsSync(src)).toBe(false);
    expect(fs.readFileSync(dest, 'utf8')).toBe('hello-siphon');
  });
});
