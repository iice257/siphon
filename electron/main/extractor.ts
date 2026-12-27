import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import type {
  AppSettings,
  ExtractionDepth,
  ExtractionTier,
  MediaFormatOption,
  ProbeBatch,
  ResolvedMediaItem,
} from '../../shared/types';
import {
  canonicalizeUrl,
  classifyMediaContentType,
  classifyPlatform,
  extractUrlsFromText,
  isDirectMediaUrl,
  isKnownVideoHost,
  isMusicPlatform,
  normalizeSocialUrl,
  scoreCandidateLink,
} from '../../shared/urlUtils';
import { killProcessTree, resolveBinary } from './binaries';
import { isCookieAccessError, resolveCookieArgs } from './cookies';
import {
  isAppleMusicUrl,
  parseSpotifyUrl,
  resolveAppleMusicMedia,
  resolveSpotifyMedia,
} from './musicResolver';
import { DEFAULT_USER_AGENT, type SniffResult } from './sniffer';

export type SniffFunction = (
  url: string,
  opts: { timeoutMs?: number; settleMs?: number; signal?: AbortSignal; onLog?: (msg: string) => void }
) => Promise<SniffResult>;

export interface ProbeProgressCallbacks {
  onUpdate: (batch: ProbeBatch) => void;
  sniffFn?: SniffFunction;
}

const SHORTLINK_HOSTS = new Set([
  't.co',
  'vm.tiktok.com',
  'vt.tiktok.com',
  'bit.ly',
  'tinyurl.com',
  'fb.watch',
  'redd.it',
  'dai.ly',
  'b23.tv',
  'instagr.am',
  'youtu.be',
  'ow.ly',
  'buff.ly',
  'rb.gy',
  'is.gd',
  'shorturl.at',
  'spotify.link',
  'spoti.fi',
  'on.soundcloud.com',
  'snd.sc',
]);

function makeId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(6).toString('hex')}`;
}

function titleFromUrl(rawUrl: string): string {
  try {
    const u = new URL(rawUrl);
    const seg = decodeURIComponent(u.pathname.split('/').filter(Boolean).pop() || '');
    const cleaned = seg.replace(/\.[a-z0-9]{2,5}$/i, '').replace(/[-_+]+/g, ' ').trim();
    return cleaned && cleaned.length >= 2 ? cleaned.slice(0, 96) : `${u.hostname} video`;
  } catch {
    return 'Untitled Video';
  }
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit & { timeoutMs?: number } = {}
): Promise<Response> {
  const { timeoutMs = 9000, signal: outerSignal, ...rest } = init;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  const onOuterAbort = () => ctrl.abort();
  outerSignal?.addEventListener('abort', onOuterAbort, { once: true });

  try {
    return await fetch(url, {
      ...rest,
      signal: ctrl.signal,
      headers: {
        'User-Agent': DEFAULT_USER_AGENT,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
        ...(rest.headers || {}),
      },
    });
  } finally {
    clearTimeout(timer);
    outerSignal?.removeEventListener('abort', onOuterAbort);
  }
}

async function expandShortUrl(
  rawUrl: string,
  signal: AbortSignal,
  log: (m: string) => void
): Promise<string> {
  try {
    const u = new URL(rawUrl);
    const host = u.hostname.toLowerCase().replace(/^www\./, '');
    if (!SHORTLINK_HOSTS.has(host)) return normalizeSocialUrl(rawUrl);

    log(`[Pre] Expanding shortlink ${rawUrl}`);
    const res = await fetchWithTimeout(rawUrl, {
      method: 'GET',
      redirect: 'follow',
      timeoutMs: 6500,
      signal,
      headers: { Range: 'bytes=0-0' },
    });
    const finalUrl = res.url || rawUrl;
    res.body?.cancel().catch(() => {});
    const normalized = normalizeSocialUrl(finalUrl);
    if (normalized !== rawUrl) {
      log(`[Pre] Resolved redirect -> ${normalized}`);
    }
    return normalized;
  } catch {
    return normalizeSocialUrl(rawUrl);
  }
}

const MAX_YTDLP_STDOUT_BYTES = 16 * 1024 * 1024;
const MAX_YTDLP_STDERR_CHARS = 16 * 1024;
const OUTER_URL_CONCURRENCY = 4;

/**
 * Streams a fetch Response body up to maxBytes UTF-8 bytes and cancels the stream
 * immediately once the cap is reached, avoiding buffering huge mislabeled responses.
 */
export async function readTextCapped(
  res: Response,
  maxBytes: number,
  opts?: { timeoutMs?: number; signal?: AbortSignal }
): Promise<string> {
  if (maxBytes <= 0) {
    res.body?.cancel().catch(() => {});
    return '';
  }
  if (!res.body) {
    return (await res.text()).slice(0, maxBytes);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: false });
  const parts: string[] = [];
  let bytesRead = 0;
  let canceled = false;
  let timedOut = false;

  const cancelReader = () => {
    if (!canceled) {
      canceled = true;
      reader.cancel().catch(() => {});
    }
  };

  let timer: NodeJS.Timeout | null = null;
  if (opts?.timeoutMs && opts.timeoutMs > 0) {
    timer = setTimeout(() => {
      timedOut = true;
      cancelReader();
    }, opts.timeoutMs);
  }

  const onOuterAbort = () => {
    cancelReader();
  };
  if (opts?.signal) {
    if (opts.signal.aborted) {
      cancelReader();
    } else {
      opts.signal.addEventListener('abort', onOuterAbort, { once: true });
    }
  }

  try {
    while (bytesRead < maxBytes) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;

      const remaining = maxBytes - bytesRead;
      if (value.byteLength >= remaining) {
        parts.push(decoder.decode(value.subarray(0, remaining), { stream: false }));
        bytesRead += remaining;
        canceled = true;
        await reader.cancel().catch(() => {});
        break;
      }

      parts.push(decoder.decode(value, { stream: true }));
      bytesRead += value.byteLength;
    }

    if (!canceled) {
      const tail = decoder.decode();
      if (tail) parts.push(tail);
    }

    if (opts?.signal?.aborted && bytesRead === 0) {
      const abortErr = new Error('The operation was aborted.');
      abortErr.name = 'AbortError';
      throw abortErr;
    }
    if (timedOut && bytesRead === 0) {
      const timeoutErr = new Error('Response body read timed out.');
      timeoutErr.name = 'AbortError';
      throw timeoutErr;
    }
  } finally {
    if (timer) clearTimeout(timer);
    opts?.signal?.removeEventListener('abort', onOuterAbort);
    try {
      reader.releaseLock();
    } catch {
      // Already released/closed
    }
  }

  return parts.join('');
}

function getErrorCode(err: unknown): string | undefined {
  if (!err || typeof err !== 'object') return undefined;
  const e = err as { code?: unknown; cause?: { code?: unknown } };
  if (typeof e.code === 'string') return e.code;
  if (e.cause && typeof e.cause.code === 'string') return e.cause.code;
  return undefined;
}

function isFetchUnreachableOrDropped(err: unknown, outerSignal: AbortSignal): boolean {
  if (outerSignal.aborted) return true;
  if (err && typeof err === 'object' && (err as { name?: string }).name === 'AbortError') {
    return true;
  }
  const code = getErrorCode(err);
  if (!code) return false;
  return (
    code === 'ECONNREFUSED' ||
    code === 'ENOTFOUND' ||
    code === 'EHOSTUNREACH' ||
    code === 'ENETUNREACH' ||
    code === 'ETIMEDOUT' ||
    code === 'ECONNRESET' ||
    code === 'EPIPE' ||
    code === 'UND_ERR_SOCKET' ||
    code === 'UND_ERR_CONNECT_TIMEOUT' ||
    code === 'UND_ERR_HEADERS_TIMEOUT' ||
    code === 'UND_ERR_BODY_TIMEOUT'
  );
}

/**
 * Identifies playlist, channel, album, set, or RSS feed URLs where yt-dlp's
 * `--flat-playlist` avoids expensive per-entry format extraction during probing,
 * while preserving full format probes on single-video URLs.
 */
export function isPlaylistOrCollectionUrl(rawUrl: string, depth: ExtractionDepth = 'auto'): boolean {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    const pathname = parsed.pathname.toLowerCase();

    if (host.includes('youtube.com') || host === 'youtu.be') {
      if (pathname === '/playlist') return true;
      if (/^\/(@[^/]+|channel\/[^/]+|c\/[^/]+|user\/[^/]+|feed\/[^/]+)/i.test(pathname)) {
        return true;
      }
      if (parsed.searchParams.has('list')) {
        const isSingleVideoWithList =
          (pathname === '/watch' && parsed.searchParams.has('v')) ||
          (host === 'youtu.be' && pathname.length > 1);
        return isSingleVideoWithList ? depth === 'deep-1hop' : true;
      }
      return false;
    }

    if (host.includes('soundcloud.com')) {
      return /\/(sets|albums|tracks|likes|popular-tracks|reposts)(\/|$)/i.test(pathname);
    }

    if (host === 'bandcamp.com' || host.endsWith('.bandcamp.com')) {
      if (/\/track\//i.test(pathname)) return false;
      return pathname === '/' || pathname === '' || /\/(album|music|releases)(\/|$)/i.test(pathname);
    }

    if (host.includes('vimeo.com')) {
      return /\/(album|showcase|channels|groups)\//i.test(pathname);
    }

    if (host.includes('twitch.tv')) {
      return /\/(collections|videos|clips)(\/|$)/i.test(pathname) && !/\/videos\/\d+/.test(pathname);
    }

    if (host.includes('dailymotion.com')) {
      return /\/playlist\//i.test(pathname);
    }

    if (host.includes('bilibili.com')) {
      return /\/(list|medialist|space)\//i.test(pathname);
    }

    if (/\.(rss|xml|atom)$/i.test(pathname)) return true;
    if (/\/(playlist|playlists|rss|feed|feeds|podcast|podcasts|albums)(\/|$)/i.test(pathname)) {
      return true;
    }

    return false;
  } catch {
    return false;
  }
}

function parseHlsVariantsFromText(text: string): { formats: MediaFormatOption[]; heights: number[] } {
  if (!text.includes('#EXT-X-STREAM-INF')) return { formats: [], heights: [] };

  const lines = text.split(/\r?\n/);
  const formats: MediaFormatOption[] = [];
  const heightSet = new Set<number>();

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line.startsWith('#EXT-X-STREAM-INF:')) continue;
    const resMatch = line.match(/RESOLUTION=(\d+)x(\d+)/i);
    const bwMatch = line.match(/BANDWIDTH=(\d+)/i);
    const fpsMatch = line.match(/FRAME-RATE=([\d.]+)/i);
    const height = resMatch ? Number(resMatch[2]) : undefined;
    const width = resMatch ? Number(resMatch[1]) : undefined;
    const tbr = bwMatch ? Math.round(Number(bwMatch[1]) / 1000) : undefined;
    const fps = fpsMatch ? Math.round(Number(fpsMatch[1])) : undefined;

    if (height && height > 0) {
      heightSet.add(height);
      formats.push({
        formatId: `hls-${height}p`,
        label: `${height}p${fps && fps >= 48 ? fps : ''} · HLS${tbr ? ` · ${tbr}k` : ''}`,
        ext: 'mp4',
        height,
        width,
        fps,
        tbr,
        hasVideo: true,
        hasAudio: true,
      });
    }
  }

  const heights = Array.from(heightSet).sort((a, b) => b - a);
  formats.sort((a, b) => (b.height || 0) - (a.height || 0));
  return { formats, heights };
}

/**
 * Parses an HLS master playlist (.m3u8) for variant resolutions so direct/sniffed HLS
 * streams expose real resolution options in the picker.
 */
async function probeHlsVariants(
  m3u8Url: string,
  referer: string | undefined,
  signal: AbortSignal
): Promise<{ formats: MediaFormatOption[]; heights: number[] }> {
  try {
    const res = await fetchWithTimeout(m3u8Url, {
      method: 'GET',
      timeoutMs: 6500,
      signal,
      headers: referer ? { Referer: referer } : undefined,
    });
    if (!res.ok) {
      res.body?.cancel().catch(() => {});
      return { formats: [], heights: [] };
    }
    const text = await readTextCapped(res, 260_000, { timeoutMs: 6500, signal });
    return parseHlsVariantsFromText(text);
  } catch {
    return { formats: [], heights: [] };
  }
}

interface DirectMediaOpts {
  referer?: string;
  titleHint?: string;
  tier?: ExtractionTier;
  discoveredVia?: string;
  parentPageUrl?: string;
}

function buildDirectMediaItem(
  url: string,
  detectedKind: 'video' | 'audio' | 'hls' | 'dash',
  detectedExt: string,
  contentLength: number | undefined,
  hlsInfo: { formats: MediaFormatOption[]; heights: number[] } | null,
  log: (m: string) => void,
  opts?: DirectMediaOpts
): ResolvedMediaItem {
  const isHlsOrDash = detectedKind === 'hls' || detectedKind === 'dash';
  const formats: MediaFormatOption[] = hlsInfo ? [...hlsInfo.formats] : [];
  const availableHeights: number[] = hlsInfo ? [...hlsInfo.heights] : [];

  if (formats.length === 0) {
    formats.push({
      formatId: 'direct-source',
      label:
        detectedKind === 'audio'
          ? `Direct Audio · ${detectedExt.toUpperCase()}`
          : isHlsOrDash
            ? `Adaptive Stream · ${detectedExt.toUpperCase()}`
            : `Source Video · ${detectedExt.toUpperCase()}`,
      ext: detectedExt,
      filesize: contentLength,
      hasVideo: detectedKind !== 'audio',
      hasAudio: true,
    });
  }

  const tier = opts?.tier ?? 'tier1-direct';
  log(`[Tier 1A] Direct ${detectedKind.toUpperCase()} confirmed (${detectedExt}) -> ${url}`);

  return {
    id: makeId('media'),
    sourceUrl: url,
    downloadUrl: url,
    canonicalUrl: canonicalizeUrl(url),
    title: opts?.titleHint || titleFromUrl(url),
    platform: classifyPlatform(opts?.parentPageUrl || url),
    tier,
    discoveredVia: opts?.discoveredVia || `Direct ${detectedKind.toUpperCase()} stream`,
    parentPageUrl: opts?.parentPageUrl,
    referer: opts?.referer,
    userAgent: DEFAULT_USER_AGENT,
    formats,
    availableHeights,
    isDirectStream: !isHlsOrDash,
    isHlsOrDash,
    isAudioOnly: detectedKind === 'audio',
    filesizeEstimate: contentLength,
  };
}

/**
 * Tier 1A: Fast probe for direct video/audio files and HLS/DASH manifests.
 */
async function probeDirectMedia(
  url: string,
  signal: AbortSignal,
  log: (m: string) => void,
  opts?: DirectMediaOpts
): Promise<ResolvedMediaItem | null> {
  const byExt = isDirectMediaUrl(url);
  let detectedKind = byExt.kind;
  let detectedExt = byExt.ext;
  let contentLength: number | undefined;
  let confirmedDirect = byExt.isDirect;

  if (!confirmedDirect) {
    try {
      const head = await fetchWithTimeout(url, {
        method: 'HEAD',
        redirect: 'follow',
        timeoutMs: 2500,
        signal,
        headers: opts?.referer ? { Referer: opts.referer } : undefined,
      });
      const ct = head.headers.get('content-type');
      const cl = head.headers.get('content-length');
      head.body?.cancel().catch(() => {});
      const byCt = classifyMediaContentType(ct);
      if (byCt.isDirect && byCt.kind && byCt.ext) {
        confirmedDirect = true;
        detectedKind = byCt.kind;
        detectedExt = byCt.ext;
        if (cl && Number.isFinite(Number(cl))) contentLength = Number(cl);
      }
    } catch {
      // HEAD might be rejected; if not direct by extension, let HTML/yt-dlp handle it
    }
  } else if (detectedKind !== 'hls') {
    // Opportunistically fetch Content-Length for confirmed non-HLS files with a tight timeout
    try {
      const head = await fetchWithTimeout(url, {
        method: 'HEAD',
        redirect: 'follow',
        timeoutMs: 2500,
        signal,
        headers: opts?.referer ? { Referer: opts.referer } : undefined,
      });
      const cl = head.headers.get('content-length');
      head.body?.cancel().catch(() => {});
      if (cl && Number.isFinite(Number(cl))) contentLength = Number(cl);
    } catch {
      // Non-fatal
    }
  }

  if (!confirmedDirect || !detectedKind || !detectedExt) return null;

  const hlsInfo =
    detectedKind === 'hls' ? await probeHlsVariants(url, opts?.referer, signal) : null;

  return buildDirectMediaItem(url, detectedKind, detectedExt, contentLength, hlsInfo, log, opts);
}

interface RawYtDlpFormat {
  format_id?: string;
  url?: string;
  ext?: string;
  height?: number | null;
  width?: number | null;
  fps?: number | null;
  vcodec?: string;
  acodec?: string;
  tbr?: number | null;
  filesize?: number | null;
  filesize_approx?: number | null;
}

interface RawYtDlpEntry {
  _type?: string;
  id?: string;
  title?: string;
  fulltitle?: string;
  uploader?: string;
  channel?: string;
  webpage_url?: string;
  original_url?: string;
  url?: string;
  duration?: number;
  thumbnail?: string;
  thumbnails?: Array<{ url?: string }>;
  formats?: RawYtDlpFormat[];
  entries?: RawYtDlpEntry[];
  extractor?: string;
  extractor_key?: string;
  ie_key?: string;
  is_live?: boolean;
  filesize?: number;
  filesize_approx?: number;
}

function parseYtDlpFormats(rawFormats: RawYtDlpFormat[] = []): {
  formats: MediaFormatOption[];
  heights: number[];
} {
  const byHeight = new Map<number, MediaFormatOption>();
  let bestAudio: MediaFormatOption | null = null;
  const heightSet = new Set<number>();

  for (const f of rawFormats) {
    if (!f.format_id) continue;
    const hasVideo = Boolean(f.vcodec && f.vcodec !== 'none');
    const hasAudio = Boolean(f.acodec && f.acodec !== 'none');
    if (!hasVideo && !hasAudio) continue;

    const size = f.filesize || f.filesize_approx || undefined;

    if (hasVideo && f.height && f.height >= 144) {
      heightSet.add(f.height);
      const existing = byHeight.get(f.height);
      const score = (hasAudio ? 2 : 1) * 10000 + (f.ext === 'mp4' ? 500 : 0) + (f.tbr || 0);
      const existingScore = existing
        ? (existing.hasAudio ? 2 : 1) * 10000 + (existing.ext === 'mp4' ? 500 : 0) + (existing.tbr || 0)
        : -1;
      if (!existing || score > existingScore) {
        const fpsVal = f.fps ? Math.round(f.fps) : undefined;
        const codecShort = f.vcodec ? f.vcodec.split('.')[0].toUpperCase() : '';
        byHeight.set(f.height, {
          formatId: f.format_id,
          label: `${f.height}p${fpsVal && fpsVal >= 48 ? fpsVal : ''} · ${(f.ext || 'mp4').toUpperCase()}${codecShort ? ` (${codecShort})` : ''}`,
          ext: f.ext || 'mp4',
          height: f.height,
          width: f.width || undefined,
          fps: fpsVal,
          vcodec: f.vcodec,
          acodec: f.acodec,
          tbr: f.tbr || undefined,
          filesize: size,
          hasVideo: true,
          hasAudio,
        });
      }
    } else if (!hasVideo && hasAudio) {
      if (!bestAudio || (f.tbr || 0) > (bestAudio.tbr || 0)) {
        bestAudio = {
          formatId: f.format_id,
          label: `Audio Only · ${(f.ext || 'm4a').toUpperCase()}${f.tbr ? ` · ${Math.round(f.tbr)}k` : ''}`,
          ext: f.ext || 'm4a',
          acodec: f.acodec,
          tbr: f.tbr || undefined,
          filesize: size,
          hasVideo: false,
          hasAudio: true,
        };
      }
    }
  }

  const heights = Array.from(heightSet).sort((a, b) => b - a);
  const formats = heights.map((h) => byHeight.get(h)!);
  if (bestAudio) formats.push(bestAudio);
  return { formats, heights };
}

async function runYtDlpJson(
  url: string,
  settings: AppSettings,
  signal: AbortSignal,
  log: (m: string) => void,
  useCookies: boolean,
  depth: ExtractionDepth = 'auto'
): Promise<{ ok: boolean; data?: RawYtDlpEntry; stderr: string }> {
  const yt = await resolveBinary('yt-dlp');
  if (!yt.exists) {
    return { ok: false, stderr: 'yt-dlp binary is missing.' };
  }

  const cookieRes = useCookies
    ? await resolveCookieArgs(settings.cookieSource, settings.cookiesFilePath)
    : { ytDlpArgs: [], label: 'No cookies' };

  // Avoid hanging on 40-video YouTube Mix/Radio playlists when pasting a single watch?v=... URL in Auto mode
  let isSingleYouTubeWatchWithList = false;
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    if (
      (host.includes('youtube.com') || host === 'youtu.be') &&
      ((parsed.pathname === '/watch' && parsed.searchParams.has('v')) ||
        (host === 'youtu.be' && parsed.pathname.length > 1)) &&
      parsed.searchParams.has('list') &&
      depth !== 'deep-1hop'
    ) {
      isSingleYouTubeWatchWithList = true;
    }
  } catch {
    // ignore
  }

  const useFlatPlaylist = !isSingleYouTubeWatchWithList && isPlaylistOrCollectionUrl(url, depth);

  const args = [
    '--dump-single-json',
    '--no-warnings',
    '--ignore-errors',
    '--no-call-home',
    '--socket-timeout',
    '15',
    ...(isSingleYouTubeWatchWithList
      ? ['--no-playlist']
      : [...(useFlatPlaylist ? ['--flat-playlist'] : []), '--playlist-end', '40']),
    ...cookieRes.ytDlpArgs,
    url,
  ];

  log(`[Tier 1B] Running yt-dlp probe (${cookieRes.label}${useFlatPlaylist ? ', flat-playlist' : ''}) -> ${url}`);

  return new Promise((resolve) => {
    const child = spawn(yt.path, args, {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    const stdoutChunks: Buffer[] = [];
    let stdoutBytes = 0;
    let stderr = '';
    let settled = false;

    const finish = (result: { ok: boolean; data?: RawYtDlpEntry; stderr: string }) => {
      if (settled) return;
      settled = true;
      signal.removeEventListener('abort', onAbort);
      clearTimeout(timer);
      resolve(result);
    };

    const onAbort = () => {
      killProcessTree(child.pid).catch(() => {});
      finish({ ok: false, stderr: 'Probe aborted' });
    };
    signal.addEventListener('abort', onAbort, { once: true });

    const timer = setTimeout(() => {
      log('[Tier 1B] yt-dlp probe timed out after 35s');
      killProcessTree(child.pid).catch(() => {});
      finish({ ok: false, stderr: 'yt-dlp timed out' });
    }, 35_000);

    child.stdout.on('data', (chunk: Buffer) => {
      if (settled) return;
      stdoutBytes += chunk.byteLength;
      if (stdoutBytes > MAX_YTDLP_STDOUT_BYTES) {
        log('[Tier 1B] yt-dlp JSON output exceeded 16 MB safety limit; aborting probe');
        killProcessTree(child.pid).catch(() => {});
        finish({ ok: false, stderr: 'yt-dlp JSON output exceeded 16 MB limit' });
        return;
      }
      stdoutChunks.push(chunk);
    });
    child.stderr.on('data', (chunk: Buffer) => {
      if (settled) return;
      stderr += chunk.toString('utf8');
      if (stderr.length > MAX_YTDLP_STDERR_CHARS) {
        stderr = stderr.slice(-MAX_YTDLP_STDERR_CHARS);
      }
    });

    child.on('error', (err) => {
      finish({ ok: false, stderr: err.message });
    });

    child.on('close', (code) => {
      if (settled) return;
      const trimmed = Buffer.concat(stdoutChunks, stdoutBytes).toString('utf8').trim();
      if (trimmed.startsWith('{')) {
        try {
          const parsed = JSON.parse(trimmed) as RawYtDlpEntry;
          finish({ ok: true, data: parsed, stderr });
          return;
        } catch {
          // Fall through
        }
      }
      // Handle NDJSON fallback if yt-dlp printed multiple lines
      const lines = trimmed.split(/\r?\n/).filter((l) => l.trim().startsWith('{'));
      if (lines.length > 0) {
        try {
          const entries = lines.map((l) => JSON.parse(l) as RawYtDlpEntry);
          if (entries.length === 1) {
            finish({ ok: true, data: entries[0], stderr });
          } else {
            finish({ ok: true, data: { _type: 'playlist', entries }, stderr });
          }
          return;
        } catch {
          // ignore
        }
      }
      finish({ ok: false, stderr: stderr || `yt-dlp exited with code ${code}` });
    });
  });
}

async function probeYtDlp(
  url: string,
  settings: AppSettings,
  signal: AbortSignal,
  log: (m: string) => void,
  meta?: { tierOverride?: ExtractionTier; discoveredVia?: string; parentPageUrl?: string; depth?: ExtractionDepth }
): Promise<{ items: ResolvedMediaItem[]; extractorUsed?: string; error?: string }> {
  let result = await runYtDlpJson(url, settings, signal, log, settings.cookieSource !== 'none', meta?.depth);

  // Graceful recovery if Edge/Chrome App-Bound Encryption locks the cookie DB on Windows
  if (!result.ok && settings.cookieSource !== 'none' && isCookieAccessError(result.stderr)) {
    log(
      `[Tier 1B] Browser cookie DB locked (${settings.cookieSource}). Retrying without browser cookies — tip: use Siphon Site Login or cookies.txt in Settings.`
    );
    result = await runYtDlpJson(url, settings, signal, log, false, meta?.depth);
  }

  if (!result.ok || !result.data) {
    return { items: [], error: result.stderr.trim().split(/\r?\n/).pop() || 'yt-dlp could not extract media' };
  }

  const root = result.data;
  const rawEntries: RawYtDlpEntry[] =
    Array.isArray(root.entries) && root.entries.length > 0
      ? root.entries.filter((e): e is RawYtDlpEntry => Boolean(e))
      : [root];

  const isMulti = rawEntries.length > 1;
  const items: ResolvedMediaItem[] = [];

  for (let idx = 0; idx < rawEntries.length; idx++) {
    const e = rawEntries[idx];
    const extractorName = e.extractor_key || e.ie_key || e.extractor || root.extractor_key || 'yt-dlp';
    const isGeneric =
      extractorName.toLowerCase() === 'generic' ||
      extractorName.toLowerCase() === 'html5mediaembed' ||
      (root.extractor_key || '').toLowerCase() === 'generic';
    const directCandidate = e.url || e.formats?.[0]?.url;
    const directMediaFromGeneric =
      isGeneric && directCandidate && isDirectMediaUrl(directCandidate).isDirect ? directCandidate : null;
    let targetUrl = e.webpage_url || e.original_url || e.url || url;
    if (targetUrl && !/^https?:\/\//i.test(targetUrl) && e.id) {
      const ieLow = (e.ie_key || e.extractor_key || root.extractor_key || '').toLowerCase();
      if (ieLow.includes('youtube')) {
        targetUrl = `https://www.youtube.com/watch?v=${e.id}`;
      }
    }
    const downloadUrl = directMediaFromGeneric || targetUrl;
    if (!targetUrl || !/^https?:\/\//i.test(targetUrl)) continue;

    const { formats, heights } = parseYtDlpFormats(e.formats || []);
    const thumb =
      e.thumbnail ||
      (Array.isArray(e.thumbnails) && e.thumbnails.length > 0
        ? e.thumbnails[e.thumbnails.length - 1]?.url
        : undefined);

    const platformName = classifyPlatform(url.includes('music.youtube.com') ? url : targetUrl);
    const hasAnyVideoFormat = formats.some((f) => f.hasVideo);
    const isAudioOnly =
      (!hasAnyVideoFormat && formats.length > 0) ||
      platformName === 'SoundCloud' ||
      platformName === 'Bandcamp' ||
      platformName === 'Mixcloud' ||
      platformName === 'Audiomack' ||
      platformName === 'YouTube Music';

    items.push({
      id: makeId('media'),
      sourceUrl: targetUrl,
      downloadUrl,
      canonicalUrl: canonicalizeUrl(downloadUrl),
      title: (e.fulltitle || e.title || (isMulti ? `${root.title || 'Clip'} #${idx + 1}` : titleFromUrl(targetUrl))).trim(),
      uploader: e.uploader || e.channel || root.uploader || root.channel,
      platform: platformName,
      duration: typeof e.duration === 'number' ? e.duration : undefined,
      thumbnail: thumb,
      tier: meta?.tierOverride ?? (isGeneric ? 'tier2-page' : 'tier1-ytdlp'),
      discoveredVia:
        meta?.discoveredVia ||
        (isMulti ? `${extractorName} (${idx + 1}/${rawEntries.length})` : `${extractorName} extractor`),
      parentPageUrl: meta?.parentPageUrl || (isMulti ? url : undefined),
      referer: isGeneric ? targetUrl : undefined,
      formats,
      availableHeights: heights,
      isDirectStream: Boolean(directMediaFromGeneric && !directMediaFromGeneric.includes('.m3u8') && !directMediaFromGeneric.includes('.mpd')),
      isHlsOrDash: Boolean(directMediaFromGeneric && (directMediaFromGeneric.includes('.m3u8') || directMediaFromGeneric.includes('.mpd'))),
      isAudioOnly,
      isLive: Boolean(e.is_live),
      isPlaylistEntry: isMulti,
      filesizeEstimate: e.filesize || e.filesize_approx || formats[0]?.filesize,
    });
  }

  log(`[Tier 1B] yt-dlp resolved ${items.length} item(s) via ${root.extractor_key || root.extractor || 'yt-dlp'}`);
  return { items, extractorUsed: root.extractor_key || root.extractor };
}

interface ParsedPageMedia {
  pageTitle: string;
  thumbnail?: string;
  directMediaUrls: string[];
  iframeUrls: string[];
  candidateLinks: Array<{ href: string; text: string; score: number }>;
  looksLikeJsSpa: boolean;
}

function resolveAbsUrl(maybeRelative: string | undefined, baseUrl: string): string | null {
  if (!maybeRelative) return null;
  const trimmed = maybeRelative.trim();
  if (!trimmed || trimmed.startsWith('data:') || trimmed.startsWith('blob:') || trimmed.startsWith('javascript:')) {
    return null;
  }
  try {
    const abs = new URL(trimmed, baseUrl).toString();
    return /^https?:\/\//i.test(abs) ? abs : null;
  } catch {
    return null;
  }
}

let cheerioMod: typeof import('cheerio') | null = null;
function getCheerio(): typeof import('cheerio') {
  return (cheerioMod ??= require('cheerio') as typeof import('cheerio'));
}

export function parseHtmlForMedia(html: string, baseUrl: string): ParsedPageMedia {
  const $ = getCheerio().load(html);
  const pageTitle = (
    $('meta[property="og:title"]').attr('content') ||
    $('meta[name="twitter:title"]').attr('content') ||
    $('title').first().text() ||
    ''
  ).trim();

  const thumbnail =
    resolveAbsUrl($('meta[property="og:image"]').attr('content'), baseUrl) ||
    resolveAbsUrl($('meta[name="twitter:image"]').attr('content'), baseUrl) ||
    resolveAbsUrl($('video[poster]').first().attr('poster'), baseUrl) ||
    undefined;

  const directSet = new Set<string>();
  const iframeSet = new Set<string>();

  // 1. <video> and <source> tags + common lazy attributes
  $('video').each((_, el) => {
    const $v = $(el);
    for (const attr of ['src', 'data-src', 'data-video-src', 'data-video-url', 'data-stream-url']) {
      const u = resolveAbsUrl($v.attr(attr), baseUrl);
      if (u) directSet.add(u);
    }
    $v.find('source').each((__, sEl) => {
      const $s = $(sEl);
      for (const attr of ['src', 'data-src']) {
        const u = resolveAbsUrl($s.attr(attr), baseUrl);
        if (u) directSet.add(u);
      }
    });
  });

  // 2. OpenGraph / Twitter Card video meta tags
  $(
    'meta[property="og:video"], meta[property="og:video:url"], meta[property="og:video:secure_url"], meta[name="twitter:player:stream"]'
  ).each((_, el) => {
    const u = resolveAbsUrl($(el).attr('content'), baseUrl);
    if (u) {
      if (isDirectMediaUrl(u).isDirect) directSet.add(u);
      else iframeSet.add(u);
    }
  });

  // 3. JSON-LD VideoObject
  $('script[type="application/ld+json"]').each((_, el) => {
    const text = $(el).text();
    if (!text) return;
    try {
      const json = JSON.parse(text);
      const nodes = Array.isArray(json) ? json : json['@graph'] ? json['@graph'] : [json];
      for (const n of nodes) {
        if (!n || typeof n !== 'object') continue;
        const contentUrl = resolveAbsUrl(n.contentUrl, baseUrl);
        if (contentUrl) directSet.add(contentUrl);
        const embedUrl = resolveAbsUrl(n.embedUrl, baseUrl);
        if (embedUrl) iframeSet.add(embedUrl);
      }
    } catch {
      // Malformed JSON-LD
    }
  });

  // 4. <iframe> embedded video players
  $('iframe').each((_, el) => {
    const src = $(el).attr('src') || $(el).attr('data-src');
    const abs = resolveAbsUrl(src, baseUrl);
    if (!abs) return;
    const low = abs.toLowerCase();
    if (
      isKnownVideoHost(abs) ||
      /embed|player|video|stream|mediadelivery|cloudflarestream|vimeocdn|jwplatform|brightcove|kaltura|mux\.com|vimeo|youtube|dailymotion|loom|wistia/i.test(
        low
      )
    ) {
      iframeSet.add(abs);
    }
  });

  // 5. Inline script / HTML media URL extraction (handles JSON-escaped \/ and \u002F)
  const unescaped = html.replace(/\\\//g, '/').replace(/\\u002[fF]/g, '/');
  const scriptMediaMatches =
    unescaped.match(/https?:\/\/[^\s"'<>\\)]+\.(?:m3u8|mpd|mp4|webm|mov|m4v)(?:\?[^\s"'<>\\)]*)?/gi) ?? [];
  for (const m of scriptMediaMatches.slice(0, 30)) {
    const clean = m.replace(/[),.;]+$/, '');
    if (!/thumb|preview\.gif|poster|avatar|sprite/i.test(clean.toLowerCase())) {
      directSet.add(clean);
    }
  }

  // 6. Candidate <a> links for 1-hop link following
  const linkMap = new Map<string, { href: string; text: string; score: number }>();
  $('a[href]').each((_, el) => {
    const href = $(el).attr('href');
    if (!href) return;
    const abs = resolveAbsUrl(href, baseUrl);
    if (!abs) return;
    const text = ($(el).text() || $(el).attr('title') || $(el).attr('aria-label') || '').replace(/\s+/g, ' ').trim();
    const score = scoreCandidateLink(abs, text, baseUrl);
    if (score >= 12) {
      const canon = canonicalizeUrl(abs);
      const prev = linkMap.get(canon);
      if (!prev || score > prev.score) {
        linkMap.set(canon, { href: abs, text: text.slice(0, 72), score });
      }
    }
  });

  const candidateLinks = Array.from(linkMap.values()).sort((a, b) => b.score - a.score);

  const looksLikeJsSpa =
    directSet.size === 0 &&
    iframeSet.size === 0 &&
    (/__NEXT_DATA__|id=["'](?:root|app|__nuxt)["']|window\.__INITIAL_STATE__|application\/javascript/i.test(html) ||
      html.length < 4000);

  return {
    pageTitle,
    thumbnail,
    directMediaUrls: Array.from(directSet),
    iframeUrls: Array.from(iframeSet),
    candidateLinks,
    looksLikeJsSpa,
  };
}

async function runPool<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let cursor = 0;
  const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (cursor < items.length) {
      const i = cursor++;
      results[i] = await worker(items[i], i);
    }
  });
  await Promise.all(runners);
  return results;
}

export async function runThreeTierProbe(
  rawInput: string,
  depth: ExtractionDepth,
  settings: AppSettings,
  signal: AbortSignal,
  callbacks: ProbeProgressCallbacks
): Promise<ProbeBatch> {
  const inputUrls = extractUrlsFromText(rawInput);
  const batch: ProbeBatch = {
    id: makeId('probe'),
    inputRaw: rawInput,
    inputUrls,
    status: 'probing',
    activeTierLabel: 'Initializing',
    progressMessage: inputUrls.length
      ? `Analyzing ${inputUrls.length} URL${inputUrls.length > 1 ? 's' : ''}...`
      : 'No valid URLs detected in input',
    items: [],
    errors: [],
    traceLog: [],
    createdAt: Date.now(),
  };

  let traceEmitTimer: NodeJS.Timeout | null = null;
  const emit = () => {
    if (traceEmitTimer) {
      clearTimeout(traceEmitTimer);
      traceEmitTimer = null;
    }
    callbacks.onUpdate({
      ...batch,
      items: [...batch.items],
      errors: [...batch.errors],
      traceLog: [...batch.traceLog],
    });
  };
  const scheduleTraceEmit = () => {
    if (traceEmitTimer) return;
    traceEmitTimer = setTimeout(() => {
      traceEmitTimer = null;
      callbacks.onUpdate({
        ...batch,
        items: [...batch.items],
        errors: [...batch.errors],
        traceLog: [...batch.traceLog],
      });
    }, 100);
  };
  const log = (msg: string) => {
    batch.traceLog.push(msg);
    scheduleTraceEmit();
  };

  if (inputUrls.length === 0) {
    batch.status = 'failed';
    batch.progressMessage = 'Paste one or more valid http(s) links to scan.';
    batch.errors.push({ url: rawInput.slice(0, 80), message: 'No valid URLs found in pasted text.' });
    batch.completedAt = Date.now();
    emit();
    return batch;
  }

  const seenCanonical = new Set<string>();
  const addItems = (newItems: ResolvedMediaItem[]): number => {
    let added = 0;
    for (const item of newItems) {
      if (!seenCanonical.has(item.canonicalUrl)) {
        seenCanonical.add(item.canonicalUrl);
        batch.items.push(item);
        added++;
      }
    }
    if (added > 0) emit();
    return added;
  };

  const scanHtmlPage = async (
    pageUrl: string,
    res: Response,
    recordFound: (newItems: ResolvedMediaItem[]) => void,
    getFoundCount: () => number
  ): Promise<ParsedPageMedia> => {
    const html = await readTextCapped(res, 1_500_000, { timeoutMs: 9000, signal });
    const parsedPage = parseHtmlForMedia(html, res.url || pageUrl);
    log(
      `[Tier 2] Parsed page: ${parsedPage.directMediaUrls.length} direct media, ${parsedPage.iframeUrls.length} iframe(s), ${parsedPage.candidateLinks.length} 1-hop link candidate(s)`
    );

    // 2A & 2B: Direct embeds and embedded <iframe> video players concurrently
    const tasks: Array<Promise<void>> = [];

    if (parsedPage.directMediaUrls.length > 0) {
      tasks.push(
        runPool(parsedPage.directMediaUrls.slice(0, 16), 4, async (mediaUrl, idx) => {
          if (signal.aborted) return;
          const item = await probeDirectMedia(mediaUrl, signal, log, {
            referer: pageUrl,
            titleHint:
              parsedPage.directMediaUrls.length > 1
                ? `${parsedPage.pageTitle || titleFromUrl(pageUrl)} (${idx + 1})`
                : parsedPage.pageTitle || titleFromUrl(mediaUrl),
            tier: 'tier2-page',
            discoveredVia: 'Page HTML media embed',
            parentPageUrl: pageUrl,
          });
          if (item) {
            if (!item.thumbnail && parsedPage.thumbnail) item.thumbnail = parsedPage.thumbnail;
            recordFound([item]);
          }
        }).then(() => {})
      );
    }

    if (parsedPage.iframeUrls.length > 0 && !signal.aborted) {
      tasks.push(
        runPool(parsedPage.iframeUrls.slice(0, 8), 3, async (iframeUrl) => {
          if (signal.aborted) return;
          if (isDirectMediaUrl(iframeUrl).isDirect) {
            const directFrame = await probeDirectMedia(iframeUrl, signal, log, {
              referer: pageUrl,
              titleHint: parsedPage.pageTitle || undefined,
              tier: 'tier2-page',
              discoveredVia: 'Embedded iframe stream',
              parentPageUrl: pageUrl,
            });
            if (directFrame) {
              recordFound([directFrame]);
              return;
            }
          }
          const ytFrame = await probeYtDlp(iframeUrl, settings, signal, log, {
            tierOverride: 'tier2-page',
            discoveredVia: `Embedded iframe (${classifyPlatform(iframeUrl)})`,
            parentPageUrl: pageUrl,
          });
          if (ytFrame.items.length > 0) {
            recordFound(ytFrame.items);
          }
        }).then(() => {})
      );
    }

    if (tasks.length > 0) {
      await Promise.all(tasks);
    }

    // 2C: 1-Hop Link Follower (strictly hop=1, bounded concurrency & link cap)
    const needOneHop =
      parsedPage.candidateLinks.length > 0 &&
      (depth === 'deep-1hop' || getFoundCount() === 0);

    if (needOneHop && !signal.aborted) {
      const cap = Math.max(1, Math.min(20, settings.maxOneHopLinks || 10));
      const targets = parsedPage.candidateLinks.slice(0, cap);
      batch.progressMessage = `Following ${targets.length} 1-hop link(s) from ${classifyPlatform(pageUrl)}...`;
      emit();
      log(`[Tier 2 · 1-Hop] Following top ${targets.length} candidate link(s)`);

      await runPool(targets, 4, async (cand) => {
        if (signal.aborted) return;
        const hopUrl = await expandShortUrl(cand.href, signal, log);
        const label = cand.text ? `1-hop: ${cand.text}` : `1-hop: ${classifyPlatform(hopUrl)}`;

        // 1. Direct media by URL extension -> immediate fast path
        if (isDirectMediaUrl(hopUrl).isDirect) {
          const hopDirect = await probeDirectMedia(hopUrl, signal, log, {
            referer: pageUrl,
            titleHint: cand.text || undefined,
            tier: 'tier2-1hop',
            discoveredVia: label,
            parentPageUrl: pageUrl,
          });
          if (hopDirect) {
            recordFound([hopDirect]);
            return;
          }
        }

        // 2. Known video hosts (YouTube/X/TikTok/Vimeo/etc.) -> yt-dlp first
        if (isKnownVideoHost(hopUrl)) {
          const hopYt = await probeYtDlp(hopUrl, settings, signal, log, {
            tierOverride: 'tier2-1hop',
            discoveredVia: label,
            parentPageUrl: pageUrl,
          });
          if (hopYt.items.length > 0) {
            recordFound(hopYt.items);
          }
          return;
        }

        // 3. Non-known-video 1-hop targets -> HTML-first via streaming capped fetch, yt-dlp only on 0-media fallback
        let hopFound = 0;
        let shouldFallbackYtDlp = false;

        try {
          const hopRes = await fetchWithTimeout(hopUrl, {
            timeoutMs: 6500,
            signal,
            headers: { Referer: pageUrl },
          });
          const hopCt = hopRes.headers.get('content-type') || '';
          const byCt = classifyMediaContentType(hopCt);

          if (hopRes.ok && byCt.isDirect && byCt.kind && byCt.ext) {
            const cl = hopRes.headers.get('content-length');
            const contentLength = cl && Number.isFinite(Number(cl)) ? Number(cl) : undefined;
            let hlsInfo: { formats: MediaFormatOption[]; heights: number[] } | null = null;
            if (byCt.kind === 'hls') {
              const m3u8Text = await readTextCapped(hopRes, 260_000, { timeoutMs: 6500, signal });
              hlsInfo = parseHlsVariantsFromText(m3u8Text);
            } else {
              hopRes.body?.cancel().catch(() => {});
            }
            const directItem = buildDirectMediaItem(
              hopRes.url || hopUrl,
              byCt.kind,
              byCt.ext,
              contentLength,
              hlsInfo,
              log,
              {
                referer: pageUrl,
                titleHint: cand.text || undefined,
                tier: 'tier2-1hop',
                discoveredVia: label,
                parentPageUrl: pageUrl,
              }
            );
            recordFound([directItem]);
            return;
          }

          if (hopRes.ok && (hopCt.includes('text/html') || hopCt.includes('application/xhtml'))) {
            const hopHtml = await readTextCapped(hopRes, 800_000, { timeoutMs: 6500, signal });
            const hopParsed = parseHtmlForMedia(hopHtml, hopRes.url || hopUrl);
            const hopDirects = hopParsed.directMediaUrls.slice(0, 4);
            const hopIframes = hopParsed.iframeUrls.slice(0, 2);

            await Promise.all([
              Promise.all(
                hopDirects.map(async (mUrl) => {
                  if (signal.aborted) return;
                  const dItem = await probeDirectMedia(mUrl, signal, log, {
                    referer: hopUrl,
                    titleHint: hopParsed.pageTitle || cand.text || undefined,
                    tier: 'tier2-1hop',
                    discoveredVia: label,
                    parentPageUrl: pageUrl,
                  });
                  if (dItem) {
                    if (!dItem.thumbnail && hopParsed.thumbnail) dItem.thumbnail = hopParsed.thumbnail;
                    hopFound++;
                    recordFound([dItem]);
                  }
                })
              ),
              Promise.all(
                hopIframes.map(async (fUrl) => {
                  if (signal.aborted) return;
                  if (isDirectMediaUrl(fUrl).isDirect) {
                    const fDirect = await probeDirectMedia(fUrl, signal, log, {
                      referer: hopUrl,
                      titleHint: hopParsed.pageTitle || cand.text || undefined,
                      tier: 'tier2-1hop',
                      discoveredVia: `${label} (iframe)`,
                      parentPageUrl: pageUrl,
                    });
                    if (fDirect) {
                      hopFound++;
                      recordFound([fDirect]);
                      return;
                    }
                  }
                  const fYt = await probeYtDlp(fUrl, settings, signal, log, {
                    tierOverride: 'tier2-1hop',
                    discoveredVia: `${label} (iframe)`,
                    parentPageUrl: pageUrl,
                  });
                  if (fYt.items.length > 0) {
                    hopFound += fYt.items.length;
                    recordFound(fYt.items);
                  }
                })
              ),
            ]);

            if (hopFound === 0) {
              shouldFallbackYtDlp = true;
            }
          } else {
            hopRes.body?.cancel().catch(() => {});
            shouldFallbackYtDlp = true;
          }
        } catch {
          // Network timeout/drop on a speculative 1-hop target -> skip cleanly without spawning yt-dlp
          shouldFallbackYtDlp = false;
        }

        if (shouldFallbackYtDlp && !signal.aborted) {
          const hopYt = await probeYtDlp(hopUrl, settings, signal, log, {
            tierOverride: 'tier2-1hop',
            discoveredVia: label,
            parentPageUrl: pageUrl,
          });
          if (hopYt.items.length > 0) {
            recordFound(hopYt.items);
          }
        }
      });
    }

    return parsedPage;
  };

  emit();

  try {
    await runPool(inputUrls, OUTER_URL_CONCURRENCY, async (rawUrl) => {
      if (signal.aborted) return;

      const url = await expandShortUrl(rawUrl, signal, log);
      let urlItemsFound = 0;
      const recordFound = (newItems: ResolvedMediaItem[]) => {
        if (newItems.length === 0) return;
        urlItemsFound += newItems.length;
        addItems(newItems);
      };

      const directByExt = isDirectMediaUrl(url);

      // === TIER 1A: Direct media / HLS / DASH check ===
      if (directByExt.isDirect || depth === 'force-sniffer') {
        batch.activeTierLabel = 'Tier 1 · Direct';
        batch.progressMessage = `Checking direct stream on ${classifyPlatform(url)}...`;
        emit();

        const directItem = await probeDirectMedia(url, signal, log);
        if (directItem) {
          recordFound([directItem]);
          return;
        }
      }

      if (signal.aborted) return;

      // === TIER 1M: Dedicated Music Platforms (Spotify / Apple Music -> Audio Match) ===
      if (parseSpotifyUrl(url)) {
        batch.activeTierLabel = 'Music · Spotify';
        batch.progressMessage = 'Resolving Spotify track/playlist & matching high-quality audio...';
        emit();
        const spotifyItems = await resolveSpotifyMedia(url, signal, log);
        if (spotifyItems.length > 0) {
          recordFound(spotifyItems);
          return;
        }
      } else if (isAppleMusicUrl(url)) {
        batch.activeTierLabel = 'Music · Apple Music';
        batch.progressMessage = 'Resolving Apple Music metadata & matching audio...';
        emit();
        const appleItems = await resolveAppleMusicMedia(url, signal, log);
        if (appleItems.length > 0) {
          recordFound(appleItems);
          return;
        }
      }

      if (signal.aborted) return;

      let ytDlpError: string | undefined;
      let parsedPage: ParsedPageMedia | null = null;
      const knownHost = isKnownVideoHost(url);

      if (depth !== 'force-sniffer') {
        if (knownHost) {
          // === TIER 1B: Known video/audio platforms -> yt-dlp first ===
          batch.activeTierLabel = 'Tier 1 · yt-dlp';
          batch.progressMessage = `Probing ${classifyPlatform(url)} via yt-dlp...`;
          emit();

          const ytRes = await probeYtDlp(url, settings, signal, log, { depth });
          ytDlpError = ytRes.error;
          if (ytRes.items.length > 0) {
            recordFound(ytRes.items);
          }

          if (signal.aborted) return;

          // Tier 2 fallback for known hosts only on deep-1hop or when yt-dlp found nothing
          if (depth === 'deep-1hop' || urlItemsFound === 0) {
            batch.activeTierLabel = 'Tier 2 · Page & 1-Hop';
            batch.progressMessage = `Scanning HTML embeds & 1-hop links on ${classifyPlatform(url)}...`;
            emit();

            try {
              const res = await fetchWithTimeout(url, { timeoutMs: 8000, signal });
              const ct = res.headers.get('content-type') || '';
              if (res.ok && (ct.includes('text/html') || ct.includes('application/xhtml'))) {
                parsedPage = await scanHtmlPage(url, res, recordFound, () => urlItemsFound);
              } else {
                res.body?.cancel().catch(() => {});
              }
            } catch (err) {
              log(`[Tier 2] HTML fetch skipped: ${err instanceof Error ? err.message : String(err)}`);
            }
          }
        } else {
          // === Non-known-video pages -> HTML-first (also catches extensionless direct streams in 1 RTT) ===
          batch.activeTierLabel = 'Tier 2 · Page & 1-Hop';
          batch.progressMessage = `Scanning page media on ${classifyPlatform(url)}...`;
          emit();

          let shouldFallbackYtDlp = false;

          try {
            const res = await fetchWithTimeout(url, { timeoutMs: 8000, signal });
            const ct = res.headers.get('content-type') || '';
            const byCt = classifyMediaContentType(ct);

            if (res.ok && byCt.isDirect && byCt.kind && byCt.ext) {
              const cl = res.headers.get('content-length');
              const contentLength = cl && Number.isFinite(Number(cl)) ? Number(cl) : undefined;
              let hlsInfo: { formats: MediaFormatOption[]; heights: number[] } | null = null;
              if (byCt.kind === 'hls') {
                const m3u8Text = await readTextCapped(res, 260_000, { timeoutMs: 6500, signal });
                hlsInfo = parseHlsVariantsFromText(m3u8Text);
              } else {
                res.body?.cancel().catch(() => {});
              }
              const directItem = buildDirectMediaItem(
                res.url || url,
                byCt.kind,
                byCt.ext,
                contentLength,
                hlsInfo,
                log
              );
              recordFound([directItem]);
              return;
            }

            if (res.ok && (ct.includes('text/html') || ct.includes('application/xhtml'))) {
              parsedPage = await scanHtmlPage(url, res, recordFound, () => urlItemsFound);
              if (urlItemsFound === 0) {
                shouldFallbackYtDlp = true;
              }
            } else {
              // Non-HTML (e.g. RSS/XML/playlist) or non-200 (e.g. 403/429 WAF) -> let yt-dlp try
              res.body?.cancel().catch(() => {});
              shouldFallbackYtDlp = true;
            }
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            log(`[Tier 2] HTML fetch failed: ${msg}`);
            ytDlpError = msg;
            // Only fall back to yt-dlp when the error wasn't a dead/dropped/timed-out socket
            shouldFallbackYtDlp = !isFetchUnreachableOrDropped(err, signal);
          }

          if (shouldFallbackYtDlp && !signal.aborted) {
            batch.activeTierLabel = 'Tier 1 · yt-dlp';
            batch.progressMessage = `Probing ${classifyPlatform(url)} via yt-dlp...`;
            emit();

            const ytRes = await probeYtDlp(url, settings, signal, log, { depth });
            ytDlpError = ytRes.error;
            if (ytRes.items.length > 0) {
              recordFound(ytRes.items);
            }
          }
        }
      }

      if (signal.aborted) return;

      // === TIER 3: Hidden Chromium Network Sniffer ===
      const shouldRunTier3 =
        Boolean(callbacks.sniffFn) &&
        (depth === 'force-sniffer' ||
          urlItemsFound === 0 ||
          Boolean(parsedPage?.looksLikeJsSpa && urlItemsFound === 0));

      if (shouldRunTier3 && callbacks.sniffFn) {
        batch.activeTierLabel = 'Tier 3 · Sniffer';
        batch.progressMessage = `Sniffing JS network streams on ${classifyPlatform(url)}...`;
        emit();

        try {
          const sniffed = await callbacks.sniffFn(url, {
            timeoutMs: 14_000,
            settleMs: 3_200,
            signal,
            onLog: log,
          });

          for (let i = 0; i < sniffed.media.length; i++) {
            const m = sniffed.media[i];
            const isHlsOrDash = m.kind === 'hls' || m.kind === 'dash';
            let formats: MediaFormatOption[] = [];
            let heights: number[] = [];

            if (m.kind === 'hls') {
              const hlsInfo = await probeHlsVariants(m.url, m.referer, signal);
              formats = hlsInfo.formats;
              heights = hlsInfo.heights;
            }
            if (formats.length === 0) {
              formats.push({
                formatId: 'sniffed-source',
                label: isHlsOrDash
                  ? `Sniffed ${m.kind.toUpperCase()} Stream`
                  : `Sniffed ${m.ext.toUpperCase()} Video`,
                ext: m.ext,
                filesize: m.contentLength,
                hasVideo: m.kind !== 'audio',
                hasAudio: true,
              });
            }

            recordFound([
              {
                id: makeId('media'),
                sourceUrl: url,
                downloadUrl: m.url,
                canonicalUrl: m.canonicalUrl,
                title:
                  sniffed.media.length > 1
                    ? `${sniffed.pageTitle || titleFromUrl(url)} (${i + 1})`
                    : sniffed.pageTitle || titleFromUrl(url),
                platform: classifyPlatform(url),
                thumbnail: sniffed.thumbnail,
                tier: 'tier3-sniffer',
                discoveredVia: `Chromium network sniffer (${m.source}, ${m.ext.toUpperCase()})`,
                parentPageUrl: url,
                referer: m.referer,
                userAgent: m.userAgent,
                formats,
                availableHeights: heights,
                isDirectStream: !isHlsOrDash,
                isHlsOrDash,
                filesizeEstimate: m.contentLength,
              },
            ]);
          }

          // Also probe any JS-injected iframes discovered by Tier 3 if no direct media was sniffed
          if (sniffed.media.length === 0 && sniffed.iframeUrls.length > 0 && !signal.aborted) {
            await runPool(sniffed.iframeUrls.slice(0, 4), 2, async (fUrl) => {
              const fYt = await probeYtDlp(fUrl, settings, signal, log, {
                tierOverride: 'tier3-sniffer',
                discoveredVia: `Sniffed JS iframe (${classifyPlatform(fUrl)})`,
                parentPageUrl: url,
              });
              if (fYt.items.length > 0) recordFound(fYt.items);
            });
          }
        } catch (err) {
          log(`[Tier 3] Sniffer error: ${err instanceof Error ? err.message : String(err)}`);
        }
      }

      if (urlItemsFound === 0 && !signal.aborted) {
        batch.errors.push({
          url,
          message:
            ytDlpError ||
            'No downloadable video or audio stream found across all 3 tiers. If login-gated, try enabling Site Login or Edge Cookies in Settings.',
        });
        emit();
      }
    });

    if (signal.aborted) {
      batch.status = 'canceled';
      batch.activeTierLabel = 'Canceled';
      batch.progressMessage = 'Scan canceled.';
    } else if (batch.items.length > 0) {
      batch.status = 'completed';
      batch.activeTierLabel = 'Ready';
      batch.progressMessage = `Found ${batch.items.length} media item${batch.items.length > 1 ? 's' : ''}`;
    } else {
      batch.status = 'failed';
      batch.activeTierLabel = 'No Media';
      batch.progressMessage = batch.errors[0]?.message || 'No downloadable media found.';
    }
  } catch (err) {
    batch.status = signal.aborted ? 'canceled' : 'failed';
    batch.activeTierLabel = signal.aborted ? 'Canceled' : 'Error';
    batch.progressMessage = err instanceof Error ? err.message : String(err);
    batch.errors.push({ url: inputUrls[0] || '', message: batch.progressMessage });
  } finally {
    if (traceEmitTimer) {
      clearTimeout(traceEmitTimer);
      traceEmitTimer = null;
    }
    batch.completedAt = Date.now();
    emit();
  }

  return batch;
}
