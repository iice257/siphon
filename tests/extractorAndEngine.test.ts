import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { resolveBinary } from '../electron/main/binaries';
import { parseHtmlForMedia, runThreeTierProbe } from '../electron/main/extractor';
import { createDefaultSettings, EngineStore } from '../electron/main/store';

const execFileAsync = promisify(execFile);

async function probeStreams(ffprobePath: string, filePath: string): Promise<{ video: number; audio: number }> {
  const { stdout } = await execFileAsync(
    ffprobePath,
    ['-v', 'quiet', '-print_format', 'json', '-show_streams', filePath],
    { windowsHide: true }
  );
  const parsed = JSON.parse(stdout) as { streams?: Array<{ codec_type?: string }> };
  const streams = parsed.streams || [];
  return {
    video: streams.filter((s) => s.codec_type === 'video').length,
    audio: streams.filter((s) => s.codec_type === 'audio').length,
  };
}

describe('Siphon 3-Tier Extractor, FFmpeg Modes & Breaking Tests', () => {
  let tmpRoot: string;
  let sampleMp4Path: string;
  let server: http.Server;
  let baseUrl: string;
  let ffmpegPath: string;
  let ffprobePath: string;

  beforeAll(async () => {
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'siphon-test-'));
    sampleMp4Path = path.join(tmpRoot, 'fixture.mp4');

    const ff = await resolveBinary('ffmpeg');
    const fp = await resolveBinary('ffprobe');
    expect(ff.exists).toBe(true);
    expect(fp.exists).toBe(true);
    ffmpegPath = ff.path;
    ffprobePath = fp.path;

    // Synthesize a real 1.5-second 640x360 MP4 containing BOTH video + stereo AAC audio
    await execFileAsync(
      ffmpegPath,
      [
        '-y',
        '-f', 'lavfi', '-i', 'testsrc=duration=1.5:size=640x360:rate=24',
        '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1.5',
        '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
        '-c:a', 'aac', '-b:a', '128k',
        '-movflags', '+faststart',
        sampleMp4Path,
      ],
      { windowsHide: true, timeout: 25_000 }
    );

    const mp4Bytes = fs.readFileSync(sampleMp4Path);

    server = http.createServer((req, res) => {
      const u = req.url || '/';

      if (u.startsWith('/direct/clip.mp4') || u.startsWith('/direct/embed1.mp4') || u.startsWith('/direct/embed2.mp4') || u.startsWith('/direct/hop1.mp4') || u.startsWith('/direct/hop2.mp4')) {
        res.writeHead(200, {
          'Content-Type': 'video/mp4',
          'Content-Length': String(mp4Bytes.length),
        });
        if (req.method === 'HEAD') {
          res.end();
        } else {
          res.end(mp4Bytes);
        }
        return;
      }

      if (u === '/direct/slow.mp4') {
        res.writeHead(200, {
          'Content-Type': 'video/mp4',
          'Content-Length': String(mp4Bytes.length * 100),
        });
        if (req.method === 'HEAD') {
          res.end();
          return;
        }
        let sent = 0;
        const interval = setInterval(() => {
          if (res.destroyed || sent >= 20) {
            clearInterval(interval);
            res.end();
            return;
          }
          res.write(mp4Bytes.subarray(0, 4096));
          sent++;
        }, 120);
        req.on('close', () => clearInterval(interval));
        return;
      }

      if (u === '/direct/master.m3u8') {
        const playlist = [
          '#EXTM3U',
          '#EXT-X-STREAM-INF:BANDWIDTH=5200000,RESOLUTION=1920x1080,FRAME-RATE=60.000',
          '1080p.m3u8',
          '#EXT-X-STREAM-INF:BANDWIDTH=2400000,RESOLUTION=1280x720,FRAME-RATE=30.000',
          '720p.m3u8',
        ].join('\n');
        res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl' });
        res.end(playlist);
        return;
      }

      if (u === '/gallery') {
        const html = `
          <!doctype html>
          <html>
            <head><title>Multi-Video Showcase</title></head>
            <body>
              <video src="/direct/embed1.mp4"></video>
              <video><source src="/direct/embed2.mp4" type="video/mp4" /></video>
              <a href="/watch/alpha">Watch Alpha Clip</a>
              <a href="/watch/beta">Watch Beta Video</a>
              <a href="/privacy">Privacy Policy</a>
              <a href="/login">Sign In</a>
            </body>
          </html>
        `;
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(html);
        return;
      }

      if (u === '/watch/alpha') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(`<html><head><title>Alpha Clip</title></head><body><video src="/direct/hop1.mp4"></video></body></html>`);
        return;
      }

      if (u === '/watch/beta') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(`<html><head><title>Beta Video</title></head><body><video src="/direct/hop2.mp4"></video></body></html>`);
        return;
      }

      if (u === '/js-spa') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(`<html><head><title>JS Player</title></head><body><div id="root"></div><script type="application/javascript">console.log('spa')</script></body></html>`);
        return;
      }

      res.writeHead(404);
      res.end('Not found');
    });

    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        if (addr && typeof addr === 'object') {
          baseUrl = `http://127.0.0.1:${addr.port}`;
        }
        resolve();
      });
    });
  }, 60_000);

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  });

  it('parses HTML embeds and filters candidate 1-hop links cleanly', () => {
    const html = `
      <html><head><title>Demo</title><meta property="og:video" content="https://cdn.test/v.mp4" /></head>
      <body>
        <video src="/a.mp4"></video>
        <iframe src="https://player.vimeo.com/video/12345"></iframe>
        <a href="/watch/one">Watch video</a>
        <a href="/privacy">Privacy</a>
      </body></html>
    `;
    const parsed = parseHtmlForMedia(html, 'https://demo.test/page');
    expect(parsed.directMediaUrls).toContain('https://cdn.test/v.mp4');
    expect(parsed.directMediaUrls).toContain('https://demo.test/a.mp4');
    expect(parsed.iframeUrls).toContain('https://player.vimeo.com/video/12345');
    expect(parsed.candidateLinks.map((c) => c.href)).toContain('https://demo.test/watch/one');
    expect(parsed.candidateLinks.map((c) => c.href)).not.toContain('https://demo.test/privacy');
  });

  it('Tier 1A probes direct MP4 and parses HLS .m3u8 master playlist resolutions', async () => {
    const settings = createDefaultSettings(path.join(tmpRoot, 'dl-t1'));
    const ctrl = new AbortController();

    const mp4Batch = await runThreeTierProbe(`${baseUrl}/direct/clip.mp4`, 'auto', settings, ctrl.signal, {
      onUpdate: () => {},
    });
    expect(mp4Batch.status).toBe('completed');
    expect(mp4Batch.items).toHaveLength(1);
    expect(mp4Batch.items[0].tier).toBe('tier1-direct');

    const hlsBatch = await runThreeTierProbe(`${baseUrl}/direct/master.m3u8`, 'auto', settings, ctrl.signal, {
      onUpdate: () => {},
    });
    expect(hlsBatch.status).toBe('completed');
    expect(hlsBatch.items).toHaveLength(1);
    expect(hlsBatch.items[0].availableHeights).toEqual([1080, 720]);
  });

  it('Tier 2 discovers multi-video embeds AND follows 1-hop links without duplicates', async () => {
    const settings = createDefaultSettings(path.join(tmpRoot, 'dl-t2'));
    const ctrl = new AbortController();

    const batch = await runThreeTierProbe(`${baseUrl}/gallery`, 'deep-1hop', settings, ctrl.signal, {
      onUpdate: () => {},
    });

    expect(batch.status).toBe('completed');
    expect(batch.items).toHaveLength(4);
    const pageEmbeds = batch.items.filter((i) => i.tier === 'tier2-page');
    const oneHopItems = batch.items.filter((i) => i.tier === 'tier2-1hop');
    expect(pageEmbeds).toHaveLength(2);
    expect(oneHopItems).toHaveLength(2);
    expect(oneHopItems.every((i) => i.parentPageUrl === `${baseUrl}/gallery`)).toBe(true);
  }, 60_000);

  it('Tier 3 falls back to browser network sniffer on JS SPA pages and preserves Referer', async () => {
    const settings = createDefaultSettings(path.join(tmpRoot, 'dl-t3'));
    const ctrl = new AbortController();
    let snifferCalled = false;

    const batch = await runThreeTierProbe(`${baseUrl}/js-spa`, 'auto', settings, ctrl.signal, {
      onUpdate: () => {},
      sniffFn: async (u) => {
        snifferCalled = true;
        return {
          pageTitle: 'Sniffed SPA Stream',
          media: [
            {
              url: `${baseUrl}/direct/clip.mp4`,
              canonicalUrl: `${baseUrl}/direct/clip.mp4`,
              kind: 'video',
              ext: 'mp4',
              referer: u,
              userAgent: 'TestAgent/1.0',
              source: 'network',
            },
          ],
          iframeUrls: [],
          candidateLinks: [],
          trace: ['[Tier 3] Mock captured stream'],
        };
      },
    });

    expect(snifferCalled).toBe(true);
    expect(batch.status).toBe('completed');
    expect(batch.items).toHaveLength(1);
    expect(batch.items[0].tier).toBe('tier3-sniffer');
    expect(batch.items[0].referer).toBe(`${baseUrl}/js-spa`);
  }, 60_000);

  it('executes video+audio, audio-only, separate V+A split, silent video-only, deduplication, and clean cancel', async () => {
    const dlDir = path.join(tmpRoot, 'dl-engine');
    const stateFile = path.join(tmpRoot, 'state.json');

    let latestSnap = null as ReturnType<EngineStore['getSnapshot']> | null;
    const engine = new EngineStore({
      stateFilePath: stateFile,
      version: '1.0.0',
      defaultDownloadDir: dlDir,
      callbacks: {
        onSnapshot: (s) => {
          latestSnap = s;
        },
      },
    });
    await engine.init();

    const waitForJob = async (jobId: string, timeoutMs = 20_000) => {
      const start = Date.now();
      while (Date.now() - start < timeoutMs) {
        const job = engine.getSnapshot().jobs.find((j) => j.id === jobId);
        if (job && ['completed', 'failed', 'canceled'].includes(job.status)) return job;
        await new Promise((r) => setTimeout(r, 80));
      }
      throw new Error(`Timed out waiting for job ${jobId}`);
    };

    const probe = await engine.inspectInput(`${baseUrl}/direct/clip.mp4`);
    const item = probe.items[0];
    expect(item).toBeDefined();

    // 1. Separate Video + Audio mode -> produces TWO clean files (pure video MP4 + pure audio WAV)
    const sepJobs = engine.enqueueItems([
      {
        item,
        options: {
          ...engine.getActivePresetOptions(),
          outputMode: 'separate',
          resolution: '1080',
          videoContainer: 'mp4',
          audioFormat: 'wav',
        },
      },
      // Duplicate of exact same item+mode should be ignored cleanly!
      {
        item,
        options: {
          ...engine.getActivePresetOptions(),
          outputMode: 'separate',
          resolution: '1080',
          videoContainer: 'mp4',
          audioFormat: 'wav',
        },
      },
    ]);
    expect(sepJobs).toHaveLength(1);

    const sepDone = await waitForJob(sepJobs[0].id);
    expect(sepDone.status).toBe('completed');
    expect(sepDone.outputPaths).toHaveLength(2);
    expect(sepDone.primaryFilePath && fs.existsSync(sepDone.primaryFilePath)).toBe(true);
    expect(sepDone.audioFilePath && fs.existsSync(sepDone.audioFilePath)).toBe(true);

    const vidStreams = await probeStreams(ffprobePath, sepDone.primaryFilePath!);
    const audStreams = await probeStreams(ffprobePath, sepDone.audioFilePath!);
    expect(vidStreams.video).toBeGreaterThanOrEqual(1);
    expect(vidStreams.audio).toBe(0);
    expect(audStreams.video).toBe(0);
    expect(audStreams.audio).toBeGreaterThanOrEqual(1);

    // 2. Audio-only MP3 extraction
    const audJobs = engine.enqueueItems([
      {
        item,
        options: {
          ...engine.getActivePresetOptions(),
          outputMode: 'audio-only',
          audioFormat: 'mp3',
          audioBitrate: '192k',
        },
      },
    ]);
    const audDone = await waitForJob(audJobs[0].id);
    expect(audDone.status).toBe('completed');
    expect(audDone.primaryFilePath?.endsWith('.mp3')).toBe(true);
    const mp3Streams = await probeStreams(ffprobePath, audDone.primaryFilePath!);
    expect(mp3Streams.audio).toBeGreaterThanOrEqual(1);
    expect(mp3Streams.video).toBe(0);

    // 3. Silent Video-only mode
    const silentJobs = engine.enqueueItems([
      {
        item,
        options: {
          ...engine.getActivePresetOptions(),
          outputMode: 'video-only',
          videoContainer: 'mp4',
        },
      },
    ]);
    const silentDone = await waitForJob(silentJobs[0].id);
    expect(silentDone.status).toBe('completed');
    const silentStreams = await probeStreams(ffprobePath, silentDone.primaryFilePath!);
    expect(silentStreams.video).toBeGreaterThanOrEqual(1);
    expect(silentStreams.audio).toBe(0);

    // 4. Breaking Test: Cancel mid-stream leaves ZERO .siphon-tmp-* or .part files
    const slowProbe = await engine.inspectInput(`${baseUrl}/direct/slow.mp4`);
    const slowJobs = engine.enqueueItems([
      {
        item: slowProbe.items[0],
        options: engine.getActivePresetOptions({ outputMode: 'video+audio' }),
      },
    ]);
    await new Promise((r) => setTimeout(r, 260));
    await engine.cancelJob(slowJobs[0].id);
    const slowDone = await waitForJob(slowJobs[0].id);
    expect(slowDone.status).toBe('canceled');

    const leftoverEntries = fs.readdirSync(dlDir);
    expect(leftoverEntries.some((f) => f.startsWith('.siphon-tmp-') || f.endsWith('.part'))).toBe(false);
    expect(latestSnap).not.toBeNull();

    await engine.shutdown();
  }, 90_000);
});
