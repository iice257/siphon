import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  isPlaylistOrCollectionUrl,
  readTextCapped,
  runThreeTierProbe,
} from '../electron/main/extractor';
import { createDefaultSettings } from '../electron/main/store';

describe('Extractor Optimizations: readTextCapped, Concurrent Multi-URL, HTML-First 1-Hop & Flat Playlist', () => {
  let server: http.Server;
  let baseUrl: string;
  const openSockets = new Set<import('node:net').Socket>();
  let episodeHits = 0;
  let bigHtmlBytesSent = 0;

  beforeAll(async () => {
    const chunk64k = Buffer.alloc(64 * 1024, 'x');
    const fakeMp4 = Buffer.alloc(4096, 0);

    server = http.createServer((req, res) => {
      const u = new URL(req.url || '/', 'http://127.0.0.1').pathname;

      if (u.startsWith('/hang/')) {
        // TCP blackhole: intentionally never responds
        return;
      }

      if (u.startsWith('/drop/')) {
        req.socket.destroy();
        return;
      }

      if (u.startsWith('/media/')) {
        res.writeHead(200, {
          'Content-Type': 'video/mp4',
          'Content-Length': String(fakeMp4.length),
        });
        if (req.method === 'HEAD') res.end();
        else res.end(fakeMp4);
        return;
      }

      if (u === '/extensionless-stream') {
        res.writeHead(200, {
          'Content-Type': 'video/mp4',
          'Content-Length': String(fakeMp4.length),
        });
        if (req.method === 'HEAD') res.end();
        else res.end(fakeMp4);
        return;
      }

      const slowPage = u.match(/^\/slow-page\/(\d+)$/);
      if (slowPage) {
        const id = slowPage[1];
        setTimeout(() => {
          if (res.destroyed) return;
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(
            `<!doctype html><html><head><title>Slow Page ${id}</title></head><body><video src="/media/slow-${id}.mp4"></video></body></html>`
          );
        }, 120);
        return;
      }

      if (u === '/onehop-hub') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(`
          <!doctype html>
          <html>
            <head><title>1-Hop Hub</title></head>
            <body>
              <a href="/watch/h1">Watch Clip 1</a>
              <a href="/watch/h2">Watch Clip 2</a>
              <a href="/watch/h3">Watch Clip 3</a>
              <a href="/watch/h4">Watch Clip 4</a>
              <a href="/watch/multi">Watch Multi Embed</a>
              <a href="/drop/watch/dead">Watch Dead Link</a>
            </body>
          </html>
        `);
        return;
      }

      const watchMatch = u.match(/^\/watch\/(h\d+)$/);
      if (watchMatch) {
        const id = watchMatch[1];
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(
          `<html><head><title>Clip ${id}</title></head><body><video src="/media/${id}.mp4"></video></body></html>`
        );
        return;
      }

      if (u === '/watch/multi') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(`
          <html><head><title>Multi</title></head><body>
            <video src="/media/multi-a.mp4"></video>
            <video src="/media/multi-b.mp4"></video>
          </body></html>
        `);
        return;
      }

      if (u === '/podcast.rss') {
        const host = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
        const items = Array.from({ length: 8 }, (_, idx) => {
          const n = idx + 1;
          return `<item><title>Episode ${n}</title><link>${host}/episode/${n}</link><guid>${host}/episode/${n}</guid></item>`;
        }).join('\n');
        res.writeHead(200, { 'Content-Type': 'application/rss+xml; charset=utf-8' });
        res.end(
          `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>Test Feed</title><link>${host}</link><description>Test</description>${items}</channel></rss>`
        );
        return;
      }

      if (u.startsWith('/episode/')) {
        episodeHits++;
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(`<html><body><video src="/media/ep.mp4"></video></body></html>`);
        return;
      }

      if (u === '/huge-html') {
        bigHtmlBytesSent = 0;
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        const head = `<!doctype html><html><head><title>Huge HTML</title></head><body><video src="/media/huge.mp4"></video><p>`;
        res.write(head);
        bigHtmlBytesSent += Buffer.byteLength(head);
        let sent = 0;
        let stopped = false;
        req.on('close', () => {
          stopped = true;
        });
        const pump = () => {
          while (!stopped && !res.destroyed && sent < 200) {
            // 200 * 64KB = ~12.8 MB
            sent++;
            bigHtmlBytesSent += chunk64k.length;
            if (!res.write(chunk64k)) {
              res.once('drain', pump);
              return;
            }
          }
          if (!stopped && !res.destroyed && sent >= 200) {
            res.end('</p></body></html>');
          }
        };
        pump();
        return;
      }

      res.writeHead(404);
      res.end('Not found');
    });

    server.on('connection', (sock) => {
      openSockets.add(sock);
      sock.on('close', () => openSockets.delete(sock));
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
  });

  afterAll(async () => {
    for (const s of openSockets) s.destroy();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('readTextCapped stops reading at maxBytes and cancels upstream stream early', async () => {
    let chunksProduced = 0;
    let streamCanceled = false;
    const chunk = new Uint8Array(16 * 1024).fill(65); // 16 KB of 'A'

    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (chunksProduced >= 256) {
          controller.close();
          return;
        }
        chunksProduced++;
        controller.enqueue(chunk);
      },
      cancel() {
        streamCanceled = true;
      },
    });

    const res = new Response(stream, { headers: { 'Content-Type': 'text/html' } });
    const text = await readTextCapped(res, 50_000);

    expect(text.length).toBe(50_000);
    expect(streamCanceled).toBe(true);
    expect(chunksProduced).toBeLessThanOrEqual(8);
  });

  it('readTextCapped returns complete UTF-8 text for small responses and handles maxBytes=0', async () => {
    const sample = 'Hello Siphon 🎬 — 日本語テスト';
    const smallRes = new Response(sample);
    expect(await readTextCapped(smallRes, 1024)).toBe(sample);

    const zeroRes = new Response(sample);
    expect(await readTextCapped(zeroRes, 0)).toBe('');
  });

  it('isPlaylistOrCollectionUrl detects playlists/collections while preserving full probe for single videos', () => {
    // Should use --flat-playlist
    expect(isPlaylistOrCollectionUrl('https://www.youtube.com/playlist?list=PL123456')).toBe(true);
    expect(isPlaylistOrCollectionUrl('https://music.youtube.com/playlist?list=PL123456')).toBe(true);
    expect(isPlaylistOrCollectionUrl('https://www.youtube.com/@mkbhd/videos')).toBe(true);
    expect(isPlaylistOrCollectionUrl('https://www.youtube.com/watch?v=abc123&list=PL123', 'deep-1hop')).toBe(true);
    expect(isPlaylistOrCollectionUrl('https://soundcloud.com/artist/sets/my-album')).toBe(true);
    expect(isPlaylistOrCollectionUrl('https://artist.bandcamp.com/album/great-lp')).toBe(true);
    expect(isPlaylistOrCollectionUrl('https://vimeo.com/album/1234567')).toBe(true);
    expect(isPlaylistOrCollectionUrl('http://127.0.0.1:8080/podcast.rss')).toBe(true);

    // Single videos must keep full format extraction for 4K/1080p/fps dropdowns
    expect(isPlaylistOrCollectionUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ')).toBe(false);
    expect(isPlaylistOrCollectionUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=RD123', 'auto')).toBe(false);
    expect(isPlaylistOrCollectionUrl('https://youtu.be/dQw4w9WgXcQ')).toBe(false);
    expect(isPlaylistOrCollectionUrl('https://www.youtube.com/shorts/abc123')).toBe(false);
    expect(isPlaylistOrCollectionUrl('https://artist.bandcamp.com/track/single-song')).toBe(false);
    expect(isPlaylistOrCollectionUrl('https://example.com/watch/alpha')).toBe(false);
  });

  it('probes pasted multi-URL batches concurrently, deduplicates safely, and isolates dropped URLs', async () => {
    const settings = createDefaultSettings(path.join(os.tmpdir(), 'siphon-opt-multi'));
    const ctrl = new AbortController();

    const urls = [
      `${baseUrl}/slow-page/1`,
      `${baseUrl}/slow-page/2`,
      `${baseUrl}/drop/3`,
      `${baseUrl}/slow-page/4`,
      `${baseUrl}/slow-page/1?utm_source=dup`, // duplicate of /slow-page/1
      `${baseUrl}/drop/5`,
      `${baseUrl}/slow-page/6`,
      `${baseUrl}/extensionless-stream`,
    ];

    const t0 = Date.now();
    const batch = await runThreeTierProbe(urls.join('\n'), 'auto', settings, ctrl.signal, {
      onUpdate: () => {},
    });
    const elapsedMs = Date.now() - t0;

    expect(batch.status).toBe('completed');
    // 4 unique slow-pages + 1 extensionless direct stream = 5 unique items
    expect(batch.items).toHaveLength(5);
    // 2 dropped URLs recorded cleanly as errors without blocking the 5 healthy items
    expect(batch.errors).toHaveLength(2);
    // Zero yt-dlp spawns needed for HTML pages or dropped sockets
    expect(batch.traceLog.some((l) => l.includes('Running yt-dlp probe'))).toBe(false);
    // Should complete well under serial time (even on loaded CI machines)
    expect(elapsedMs).toBeLessThan(3000);
  });

  it('Tier 2 1-hop uses HTML-first for non-known-video links without spawning yt-dlp and tolerates drops', async () => {
    const settings = createDefaultSettings(path.join(os.tmpdir(), 'siphon-opt-1hop'));
    const ctrl = new AbortController();

    const batch = await runThreeTierProbe(`${baseUrl}/onehop-hub`, 'deep-1hop', settings, ctrl.signal, {
      onUpdate: () => {},
    });

    expect(batch.status).toBe('completed');
    // 4 single clips + 2 embeds on /watch/multi = 6 items (dead dropped link skipped cleanly)
    expect(batch.items).toHaveLength(6);
    expect(batch.items.every((i) => i.tier === 'tier2-1hop')).toBe(true);
    expect(batch.traceLog.some((l) => l.includes('Running yt-dlp probe'))).toBe(false);
  });

  it('caps large streaming HTML pages via readTextCapped without downloading the full response', async () => {
    const settings = createDefaultSettings(path.join(os.tmpdir(), 'siphon-opt-huge'));
    const ctrl = new AbortController();

    const batch = await runThreeTierProbe(`${baseUrl}/huge-html`, 'auto', settings, ctrl.signal, {
      onUpdate: () => {},
    });

    expect(batch.status).toBe('completed');
    expect(batch.items).toHaveLength(1);
    expect(batch.items[0].downloadUrl).toBe(`${baseUrl}/media/huge.mp4`);
    // Should have canceled the stream well before the full ~12.8 MB was transmitted
    expect(bigHtmlBytesSent).toBeLessThan(4 * 1024 * 1024);
  });

  it('uses --flat-playlist for RSS/playlist probes without fetching individual episode pages', async () => {
    episodeHits = 0;
    const settings = createDefaultSettings(path.join(os.tmpdir(), 'siphon-opt-rss'));
    const ctrl = new AbortController();

    const batch = await runThreeTierProbe(`${baseUrl}/podcast.rss`, 'auto', settings, ctrl.signal, {
      onUpdate: () => {},
    });

    expect(batch.status).toBe('completed');
    expect(batch.items).toHaveLength(8);
    expect(batch.items.every((i) => i.isPlaylistEntry === true)).toBe(true);
    expect(batch.traceLog.some((l) => l.includes('flat-playlist'))).toBe(true);
    expect(episodeHits).toBe(0);
  }, 45_000);
});
