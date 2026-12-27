import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanupTempCookieFile } from '../electron/main/cookies';
import {
  buildSeparateFormatSelector,
  buildSinglePassSplitArgs,
  buildYtDlpMetadataPostprocessorArg,
  canStreamCopyAudio,
} from '../electron/main/downloader';
import {
  matchMusicTrackToYoutube,
  parseDurationText,
  parseInnertubeSearchCandidates,
  readTextCapped,
  scoreAndSelectBestCandidate,
} from '../electron/main/musicResolver';
import {
  attachSnifferWebRequestHandlers,
  type ActiveSniffTracker,
  type SnifferWebRequestLike,
} from '../electron/main/sniffer';

describe('Downloader Fast-Path Helpers & Temp Cookie Cleanup', () => {
  it('detects lossless audio stream-copy compatibility across containers', () => {
    expect(canStreamCopyAudio('aac', 'm4a')).toBe(true);
    expect(canStreamCopyAudio('AAC', 'm4a')).toBe(true);
    expect(canStreamCopyAudio('alac', 'm4a')).toBe(true);
    expect(canStreamCopyAudio('opus', 'opus')).toBe(true);
    expect(canStreamCopyAudio('mp3', 'mp3')).toBe(true);
    expect(canStreamCopyAudio('flac', 'flac')).toBe(true);
    expect(canStreamCopyAudio('pcm_s16le', 'wav')).toBe(true);

    // Incompatible codecs must re-encode cleanly
    expect(canStreamCopyAudio('aac', 'mp3')).toBe(false);
    expect(canStreamCopyAudio('aac', 'wav')).toBe(false);
    expect(canStreamCopyAudio('opus', 'm4a')).toBe(false);
    expect(canStreamCopyAudio(undefined, 'm4a')).toBe(false);
  });

  it('builds single-pass multi-output FFmpeg split args with lossless copy for AAC -> M4A', () => {
    const res = buildSinglePassSplitArgs({
      inputPath: '/tmp/in.mp4',
      videoOutPath: '/out/clip [1080p video].mp4',
      audioOutPath: '/out/clip [audio].m4a',
      audioFormat: 'm4a',
      audioBitrate: '192k',
      sourceAudioCodec: 'aac',
    });

    expect(res.audioCopied).toBe(true);
    expect(res.args).toEqual([
      '-y',
      '-i',
      '/tmp/in.mp4',
      '-map',
      '0:v:0',
      '-c:v',
      'copy',
      '-an',
      '/out/clip [1080p video].mp4',
      '-map',
      '0:a:0',
      '-c:a',
      'copy',
      '-vn',
      '/out/clip [audio].m4a',
    ]);
  });

  it('builds single-pass multi-output FFmpeg split args with encoding for AAC -> WAV and trim args', () => {
    const res = buildSinglePassSplitArgs({
      inputPath: '/tmp/in.mp4',
      videoOutPath: '/out/clip [1080p video].mp4',
      audioOutPath: '/out/clip [audio].wav',
      audioFormat: 'wav',
      audioBitrate: '320k',
      sourceAudioCodec: 'aac',
      trimInputArgs: ['-ss', '5', '-to', '20'],
    });

    expect(res.audioCopied).toBe(false);
    expect(res.args).toEqual([
      '-y',
      '-ss',
      '5',
      '-to',
      '20',
      '-i',
      '/tmp/in.mp4',
      '-map',
      '0:v:0',
      '-c:v',
      'copy',
      '-an',
      '/out/clip [1080p video].mp4',
      '-map',
      '0:a:0',
      '-c:a',
      'pcm_s16le',
      '-vn',
      '/out/clip [audio].wav',
    ]);
  });

  it('quotes yt-dlp metadata postprocessor args safely for spaces, apostrophes, and quotes', () => {
    expect(buildYtDlpMetadataPostprocessorArg(undefined, undefined)).toBeNull();
    expect(buildYtDlpMetadataPostprocessorArg("Don't Stop \"Now\"", 'Queen')).toBe(
      'ffmpeg:-metadata "title=Don\'t Stop \\"Now\\"" -metadata "artist=Queen"'
    );
  });

  it('builds single-invocation separate format selectors preferring native container audio', () => {
    const baseOpts = {
      outputMode: 'separate' as const,
      resolution: '1080' as const,
      videoContainer: 'mp4' as const,
      audioFormat: 'm4a' as const,
      audioBitrate: '192k' as const,
      embedThumbnail: false,
      downloadSubtitles: false,
      perSiteSubfolder: false,
      extractionDepth: 'auto' as const,
    };
    expect(buildSeparateFormatSelector(baseOpts)).toBe(
      'bestvideo[height<=1080]/best[height<=1080]/best,bestaudio[ext=m4a]/bestaudio/best'
    );
    expect(buildSeparateFormatSelector({ ...baseOpts, audioFormat: 'opus' })).toBe(
      'bestvideo[height<=1080]/best[height<=1080]/best,bestaudio[acodec=opus]/bestaudio/best'
    );
    expect(buildSeparateFormatSelector({ ...baseOpts, audioFormat: 'wav' })).toBe(
      'bestvideo[height<=1080]/best[height<=1080]/best,bestaudio/best'
    );
  });

  it('cleans up temp cookie files safely without throwing on missing paths', () => {
    const tmpFile = path.join(os.tmpdir(), `siphon-cookie-test-${Date.now()}.txt`);
    fs.writeFileSync(tmpFile, '# Netscape HTTP Cookie File\n', 'utf8');
    expect(fs.existsSync(tmpFile)).toBe(true);
    cleanupTempCookieFile(tmpFile);
    expect(fs.existsSync(tmpFile)).toBe(false);
    // Idempotent on already-deleted or undefined path
    expect(() => cleanupTempCookieFile(tmpFile)).not.toThrow();
    expect(() => cleanupTempCookieFile(undefined)).not.toThrow();
  });
});

describe('Music Resolver Innertube Parser, Byte Cap & Automatic yt-dlp Fallback', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('parses MM:SS and HH:MM:SS duration strings cleanly', () => {
    expect(parseDurationText('3:33')).toBe(213);
    expect(parseDurationText('1:02:05')).toBe(3725);
    expect(parseDurationText('LIVE')).toBeUndefined();
    expect(parseDurationText(undefined)).toBeUndefined();
  });

  it('extracts top videoRenderer candidates from YouTube Innertube search payload and scores official Topic tracks highest', () => {
    const payload = {
      contents: {
        twoColumnSearchResultsRenderer: {
          primaryContents: {
            sectionListRenderer: {
              contents: [
                {
                  itemSectionRenderer: {
                    contents: [
                      {
                        videoRenderer: {
                          videoId: 'slowed123',
                          title: { runs: [{ text: 'Daft Punk - Get Lucky (Slowed + Reverb)' }] },
                          ownerText: { runs: [{ text: 'Random Edits' }] },
                          lengthText: { simpleText: '4:40' },
                        },
                      },
                      {
                        videoRenderer: {
                          videoId: 'official456',
                          title: { runs: [{ text: 'Get Lucky (Official Audio)' }] },
                          ownerText: { runs: [{ text: 'Daft Punk - Topic' }] },
                          lengthText: { simpleText: '4:08' },
                        },
                      },
                    ],
                  },
                },
              ],
            },
          },
        },
      },
    };

    const candidates = parseInnertubeSearchCandidates(payload, 5);
    expect(candidates).toHaveLength(2);
    expect(candidates[1]).toEqual({
      id: 'official456',
      webpage_url: 'https://www.youtube.com/watch?v=official456',
      title: 'Get Lucky (Official Audio)',
      channel: 'Daft Punk - Topic',
      uploader: 'Daft Punk - Topic',
      duration: 248,
    });

    const best = scoreAndSelectBestCandidate(candidates, 'Daft Punk - Get Lucky', 248);
    expect(best?.watchUrl).toBe('https://www.youtube.com/watch?v=official456');
  });

  it('caps streaming response reads at maxBytes without buffering oversized payloads', async () => {
    let chunksRead = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        chunksRead++;
        controller.enqueue(new Uint8Array(1024).fill(65)); // 'A'
      },
    });
    const res = new Response(stream);
    const text = await readTextCapped(res, 2500);
    expect(text.length).toBe(2500);
    expect(chunksRead).toBeLessThanOrEqual(4);
  });

  it('falls back seamlessly to yt-dlp when Innertube fails with HTTP 503', async () => {
    const origFetch = globalThis.fetch;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('youtubei/v1/search')) {
        return new Response('Service Unavailable', { status: 503 });
      }
      return origFetch(input, init);
    });

    const ctrl = new AbortController();
    const logs: string[] = [];
    const matched = await matchMusicTrackToYoutube(
      'Rick Astley - Never Gonna Give You Up',
      213,
      ctrl.signal,
      (m) => logs.push(m)
    );

    expect(logs.some((l) => l.includes('Innertube returned HTTP 503; falling back to yt-dlp'))).toBe(true);
    expect(matched).not.toBeNull();
    expect(matched?.watchUrl).toMatch(/youtube\.com\/watch\?v=/i);
    expect(logs.some((l) => l.includes('yt-dlp'))).toBe(true);
  }, 45_000);
});

describe('Sniffer WebRequest Asset Blocking & 0% Header Leak Cleanup', () => {
  function createMockWebRequest() {
    let beforeReq!: Parameters<SnifferWebRequestLike['onBeforeRequest']>[0];
    let beforeSend!: Parameters<SnifferWebRequestLike['onBeforeSendHeaders']>[0];
    let headersRecv!: Parameters<SnifferWebRequestLike['onHeadersReceived']>[0];
    let completed!: Parameters<SnifferWebRequestLike['onCompleted']>[0];
    let errored!: Parameters<SnifferWebRequestLike['onErrorOccurred']>[0];

    const mock: SnifferWebRequestLike = {
      onBeforeRequest: (fn) => {
        beforeReq = fn;
      },
      onBeforeSendHeaders: (fn) => {
        beforeSend = fn;
      },
      onHeadersReceived: (fn) => {
        headersRecv = fn;
      },
      onCompleted: (fn) => {
        completed = fn;
      },
      onErrorOccurred: (fn) => {
        errored = fn;
      },
    };

    return {
      mock,
      fireBeforeRequest: (details: Parameters<typeof beforeReq>[0]) => {
        let result: { cancel?: boolean } = {};
        beforeReq(details, (r) => {
          result = r;
        });
        return result;
      },
      fireBeforeSendHeaders: (details: Parameters<typeof beforeSend>[0]) => {
        beforeSend(details, () => {});
      },
      fireHeadersReceived: (details: Parameters<typeof headersRecv>[0]) => {
        headersRecv(details, () => {});
      },
      fireCompleted: (details: Parameters<typeof completed>[0]) => {
        completed(details);
      },
      fireErrorOccurred: (details: Parameters<typeof errored>[0]) => {
        errored(details);
      },
    };
  }

  it('blocks image, font, and stylesheet only for active sniffer windows and never for login windows', () => {
    const wr = createMockWebRequest();
    const trackers = new Map<number, ActiveSniffTracker>();
    const snifferWcId = 101;
    const loginWcId = 202;

    trackers.set(snifferWcId, {
      pageUrl: 'https://example.test/watch',
      userAgent: 'TestUA',
      captured: new Map(),
      requestReferers: new Map(),
    });

    attachSnifferWebRequestHandlers(wr.mock, trackers);

    // Blocked for active sniffer window
    expect(wr.fireBeforeRequest({ id: 1, url: 'https://cdn.test/a.jpg', resourceType: 'image', webContentsId: snifferWcId }).cancel).toBe(true);
    expect(wr.fireBeforeRequest({ id: 2, url: 'https://cdn.test/a.woff2', resourceType: 'font', webContentsId: snifferWcId }).cancel).toBe(true);
    expect(wr.fireBeforeRequest({ id: 3, url: 'https://cdn.test/a.css', resourceType: 'stylesheet', webContentsId: snifferWcId }).cancel).toBe(true);

    // Allowed for active sniffer window (media, scripts, XHR, documents)
    expect(wr.fireBeforeRequest({ id: 4, url: 'https://cdn.test/v.mp4', resourceType: 'media', webContentsId: snifferWcId }).cancel).toBe(false);
    expect(wr.fireBeforeRequest({ id: 5, url: 'https://cdn.test/app.js', resourceType: 'script', webContentsId: snifferWcId }).cancel).toBe(false);
    expect(wr.fireBeforeRequest({ id: 6, url: 'https://cdn.test/manifest.m3u8', resourceType: 'xhr', webContentsId: snifferWcId }).cancel).toBe(false);

    // NEVER blocked for login window (not in activeTrackers)
    expect(wr.fireBeforeRequest({ id: 7, url: 'https://login.test/logo.png', resourceType: 'image', webContentsId: loginWcId }).cancel).toBe(false);
    expect(wr.fireBeforeRequest({ id: 8, url: 'https://login.test/app.css', resourceType: 'stylesheet', webContentsId: loginWcId }).cancel).toBe(false);
    expect(wr.fireBeforeRequest({ id: 9, url: 'https://login.test/ui.woff2', resourceType: 'font', webContentsId: loginWcId }).cancel).toBe(false);
  });

  it('leaks 0/40 requestReferers entries across 404, 500, ignored telemetry, and aborted/errored requests while preserving Referer on media', () => {
    const wr = createMockWebRequest();
    const trackers = new Map<number, ActiveSniffTracker>();
    const wcId = 55;
    let candidateHits = 0;

    const tracker: ActiveSniffTracker = {
      pageUrl: 'https://site.test/page',
      userAgent: 'TestUA',
      captured: new Map(),
      requestReferers: new Map(),
      onCandidate: () => {
        candidateHits++;
      },
    };
    trackers.set(wcId, tracker);
    attachSnifferWebRequestHandlers(wr.mock, trackers);

    // 15x 404 responses
    for (let id = 1; id <= 15; id++) {
      wr.fireBeforeSendHeaders({
        id,
        url: `https://site.test/missing-${id}`,
        webContentsId: wcId,
        requestHeaders: { Referer: 'https://site.test/page', Cookie: 'secret=1' },
      });
      wr.fireHeadersReceived({ id, url: `https://site.test/missing-${id}`, statusCode: 404, webContentsId: wcId });
      wr.fireCompleted({ id, webContentsId: wcId });
    }

    // 15x 500 responses
    for (let id = 16; id <= 30; id++) {
      wr.fireBeforeSendHeaders({
        id,
        url: `https://site.test/err-${id}`,
        webContentsId: wcId,
        requestHeaders: { Referer: 'https://site.test/page' },
      });
      wr.fireHeadersReceived({ id, url: `https://site.test/err-${id}`, statusCode: 500, webContentsId: wcId });
      wr.fireCompleted({ id, webContentsId: wcId });
    }

    // 10x aborted/network-error requests (never reach onHeadersReceived)
    for (let id = 31; id <= 40; id++) {
      wr.fireBeforeSendHeaders({
        id,
        url: `https://site.test/aborted-${id}`,
        webContentsId: wcId,
        requestHeaders: { Referer: 'https://site.test/page' },
      });
      wr.fireErrorOccurred({ id, webContentsId: wcId });
    }

    // Also test a real media stream detected by Content-Type in onHeadersReceived
    wr.fireBeforeSendHeaders({
      id: 41,
      url: 'https://cdn.test/stream/opaque-id',
      webContentsId: wcId,
      requestHeaders: { Referer: 'https://player.test/embed' },
    });
    expect(tracker.requestReferers.get(41)).toBe('https://player.test/embed');

    wr.fireHeadersReceived({
      id: 41,
      url: 'https://cdn.test/stream/opaque-id',
      statusCode: 200,
      webContentsId: wcId,
      responseHeaders: { 'Content-Type': ['video/mp4'], 'Content-Length': ['1048576'] },
    });

    expect(tracker.requestReferers.size).toBe(0);
    expect(candidateHits).toBe(1);
    const captured = Array.from(tracker.captured.values());
    expect(captured).toHaveLength(1);
    expect(captured[0].referer).toBe('https://player.test/embed');
  });
});
