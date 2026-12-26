import { BrowserWindow, session } from 'electron';
import {
  canonicalizeUrl,
  classifyMediaContentType,
  isDirectMediaUrl,
} from '../../shared/urlUtils';
import { SNIFFER_PARTITION } from './cookies';

export const DEFAULT_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36';

export interface SniffedMediaCandidate {
  url: string;
  canonicalUrl: string;
  kind: 'video' | 'audio' | 'hls' | 'dash';
  ext: string;
  referer: string;
  userAgent: string;
  contentLength?: number;
  source: 'network' | 'dom-video' | 'dom-iframe';
}

export interface SniffResult {
  pageTitle: string;
  thumbnail?: string;
  media: SniffedMediaCandidate[];
  iframeUrls: string[];
  candidateLinks: Array<{ href: string; text: string }>;
  trace: string[];
}

export interface ActiveSniffTracker {
  pageUrl: string;
  userAgent: string;
  captured: Map<string, SniffedMediaCandidate>;
  requestReferers: Map<number, string>;
  onCandidate?: () => void;
}

export const BLOCKED_SNIFFER_RESOURCE_TYPES = new Set(['image', 'font', 'stylesheet']);
const CANDIDATE_DEBOUNCE_AFTER_LOAD_MS = 350;
const CANDIDATE_SETTLE_BEFORE_LOAD_MS = 1_800;

export interface SnifferWebRequestLike {
  onBeforeRequest(
    listener: (
      details: { id: number; url: string; resourceType: string; webContentsId?: number },
      callback: (response: { cancel?: boolean }) => void
    ) => void
  ): void;
  onBeforeSendHeaders(
    listener: (
      details: {
        id: number;
        url: string;
        webContentsId?: number;
        requestHeaders: Record<string, string>;
      },
      callback: (response: { requestHeaders?: Record<string, string> }) => void
    ) => void
  ): void;
  onHeadersReceived(
    listener: (
      details: {
        id: number;
        url: string;
        statusCode: number;
        webContentsId?: number;
        responseHeaders?: Record<string, string[]>;
      },
      callback: (response: { responseHeaders?: Record<string, string[]> }) => void
    ) => void
  ): void;
  onCompleted(listener: (details: { id: number; webContentsId?: number }) => void): void;
  onErrorOccurred(listener: (details: { id: number; webContentsId?: number }) => void): void;
}

// Single shared webRequest dispatcher keyed by webContentsId so concurrent sniffs never collide
const activeTrackers = new Map<number, ActiveSniffTracker>();
let listenersInstalled = false;

function isIgnoredSegmentOrNoise(rawUrl: string): boolean {
  const low = rawUrl.toLowerCase();
  if (low.startsWith('blob:') || low.startsWith('data:')) return true;
  // Ignore tiny HLS/DASH media chunks when master manifest is preferred, plus known telemetry/ad hosts
  if (/\.(m4s|cmfv|cmfa)(\?|$)/i.test(low)) return true;
  if (/doubleclick\.net|googlesyndication\.com|google-analytics\.com|googletagmanager\.com|facebook\.com\/tr/i.test(low)) {
    return true;
  }
  return false;
}

export function attachSnifferWebRequestHandlers(
  webRequest: SnifferWebRequestLike,
  trackers: Map<number, ActiveSniffTracker>
): void {
  // Block heavy non-essential assets ONLY for active hidden sniffer windows (never login windows)
  webRequest.onBeforeRequest((details, callback) => {
    const tracker = details.webContentsId ? trackers.get(details.webContentsId) : undefined;
    if (tracker && BLOCKED_SNIFFER_RESOURCE_TYPES.has(details.resourceType)) {
      callback({ cancel: true });
      return;
    }
    callback({ cancel: false });
  });

  webRequest.onBeforeSendHeaders((details, callback) => {
    const tracker = details.webContentsId ? trackers.get(details.webContentsId) : undefined;
    if (tracker) {
      const refHeader = details.requestHeaders['Referer'] || details.requestHeaders['referer'];
      if (refHeader) {
        tracker.requestReferers.set(details.id, refHeader);
      }
      const direct = isDirectMediaUrl(details.url);
      if (direct.isDirect && direct.kind && direct.ext && !isIgnoredSegmentOrNoise(details.url)) {
        // Ignore raw .ts segment files unless nothing else exists later — skip .ts chunks >=2 digits
        const isTsChunk = direct.ext === 'ts' && /\d{2,}\.ts(\?|$)/i.test(details.url);
        if (!isTsChunk) {
          const canon = canonicalizeUrl(details.url);
          if (!tracker.captured.has(canon)) {
            tracker.captured.set(canon, {
              url: details.url,
              canonicalUrl: canon,
              kind: direct.kind,
              ext: direct.ext,
              referer: refHeader || tracker.pageUrl,
              userAgent: tracker.userAgent,
              source: 'network',
            });
            tracker.onCandidate?.();
          }
        }
      }
    }
    callback({ requestHeaders: details.requestHeaders });
  });

  webRequest.onHeadersReceived((details, callback) => {
    const tracker = details.webContentsId ? trackers.get(details.webContentsId) : undefined;
    if (tracker) {
      const ref = tracker.requestReferers.get(details.id) || tracker.pageUrl;
      // Unconditionally remove tracked referer regardless of HTTP status or noise filter
      tracker.requestReferers.delete(details.id);

      if (details.statusCode >= 200 && details.statusCode < 400 && !isIgnoredSegmentOrNoise(details.url)) {
        const headers = details.responseHeaders || {};
        const ctKey = Object.keys(headers).find((k) => k.toLowerCase() === 'content-type');
        const clKey = Object.keys(headers).find((k) => k.toLowerCase() === 'content-length');
        const contentType = ctKey ? headers[ctKey]?.[0] : undefined;
        const contentLengthRaw = clKey ? headers[clKey]?.[0] : undefined;
        const contentLength = contentLengthRaw ? Number(contentLengthRaw) : undefined;

        const classified = classifyMediaContentType(contentType);
        if (classified.isDirect && classified.kind && classified.ext) {
          // Filter out tiny < 24KB non-manifest probes/beacons
          const isTiny =
            classified.kind !== 'hls' &&
            classified.kind !== 'dash' &&
            contentLength !== undefined &&
            Number.isFinite(contentLength) &&
            contentLength > 0 &&
            contentLength < 24_000;

          const isTsChunk = classified.ext === 'ts' && /\d{2,}\.ts(\?|$)/i.test(details.url);

          if (!isTiny && !isTsChunk) {
            const canon = canonicalizeUrl(details.url);
            const existing = tracker.captured.get(canon);
            tracker.captured.set(canon, {
              url: details.url,
              canonicalUrl: canon,
              kind: classified.kind,
              ext: classified.ext,
              referer: existing?.referer || ref,
              userAgent: tracker.userAgent,
              contentLength: contentLength || existing?.contentLength,
              source: 'network',
            });
            tracker.onCandidate?.();
          }
        }
      }
    }
    callback({ responseHeaders: details.responseHeaders });
  });

  webRequest.onCompleted((details) => {
    const tracker = details.webContentsId ? trackers.get(details.webContentsId) : undefined;
    tracker?.requestReferers.delete(details.id);
  });

  webRequest.onErrorOccurred((details) => {
    const tracker = details.webContentsId ? trackers.get(details.webContentsId) : undefined;
    tracker?.requestReferers.delete(details.id);
  });
}

function ensureSnifferListeners(): void {
  if (listenersInstalled) return;
  listenersInstalled = true;

  const ses = session.fromPartition(SNIFFER_PARTITION);
  attachSnifferWebRequestHandlers(ses.webRequest, activeTrackers);
}

export async function sniffPageForMedia(
  url: string,
  opts: {
    timeoutMs?: number;
    settleMs?: number;
    signal?: AbortSignal;
    onLog?: (msg: string) => void;
    _onBeforeCleanup?: (stats: { pendingHeaderEntries: number }) => void;
  } = {}
): Promise<SniffResult> {
  const timeoutMs = opts.timeoutMs ?? 14_000;
  const settleMs = opts.settleMs ?? 3_200;
  const trace: string[] = [];
  const log = (msg: string) => {
    trace.push(msg);
    opts.onLog?.(msg);
  };

  if (opts.signal?.aborted) {
    throw new Error('Sniff aborted');
  }

  ensureSnifferListeners();
  log(`[Tier 3] Launching hidden Chromium sniffer for ${url}`);

  const win = new BrowserWindow({
    show: false,
    width: 1280,
    height: 820,
    webPreferences: {
      partition: SNIFFER_PARTITION,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
      autoplayPolicy: 'no-user-gesture-required',
    },
  });

  win.webContents.setAudioMuted(true);
  win.webContents.setUserAgent(DEFAULT_USER_AGENT);
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));

  const wcId = win.webContents.id;
  let settleTimer: NodeJS.Timeout | null = null;
  let hardTimer: NodeJS.Timeout | null = null;
  let pageLoaded = false;
  let finished = false;
  let resolveDone!: () => void;
  const donePromise = new Promise<void>((res) => {
    resolveDone = res;
  });

  const finishNow = () => {
    if (finished) return;
    finished = true;
    if (settleTimer) clearTimeout(settleTimer);
    if (hardTimer) clearTimeout(hardTimer);
    resolveDone();
  };

  const tracker: ActiveSniffTracker = {
    pageUrl: url,
    userAgent: DEFAULT_USER_AGENT,
    captured: new Map(),
    requestReferers: new Map(),
    onCandidate: () => {
      if (finished) return;
      if (pageLoaded) {
        // Page already loaded: cancel any long post-load settle timer and finish after a crisp 350ms debounce
        if (settleTimer) clearTimeout(settleTimer);
        settleTimer = setTimeout(() => finishNow(), CANDIDATE_DEBOUNCE_AFTER_LOAD_MS);
      } else if (!settleTimer) {
        // Captured before did-finish-load: give the page a bounded window to finish loading or yield sibling streams
        settleTimer = setTimeout(() => finishNow(), CANDIDATE_SETTLE_BEFORE_LOAD_MS);
      }
    },
  };
  activeTrackers.set(wcId, tracker);

  const onAbort = () => finishNow();
  opts.signal?.addEventListener('abort', onAbort, { once: true });

  let pageTitle = '';
  let thumbnail: string | undefined;
  let iframeUrls: string[] = [];
  let candidateLinks: Array<{ href: string; text: string }> = [];

  try {
    hardTimer = setTimeout(() => {
      log(`[Tier 3] Hard timeout reached (${timeoutMs}ms), finalizing captured streams`);
      finishNow();
    }, timeoutMs);

    win.webContents.once('did-finish-load', async () => {
      if (finished || win.isDestroyed()) return;
      pageLoaded = true;
      try {
        // Gently prompt lazy video elements to load their sources without sound
        await win.webContents.executeJavaScript(
          `(() => {
            try {
              document.querySelectorAll('video').forEach((v) => {
                v.muted = true;
                if (typeof v.play === 'function') v.play().catch(() => {});
              });
            } catch {}
          })();`,
          true
        );
      } catch {
        // Ignore cross-origin / CSP eval errors
      }
      if (!finished) {
        if (tracker.captured.size > 0) {
          if (settleTimer) clearTimeout(settleTimer);
          settleTimer = setTimeout(() => finishNow(), CANDIDATE_DEBOUNCE_AFTER_LOAD_MS);
        } else if (!settleTimer) {
          settleTimer = setTimeout(() => finishNow(), settleMs);
        }
      }
    });

    win.webContents.once('did-fail-load', (_e, code, desc, validatedURL, isMainFrame) => {
      if (isMainFrame && code !== -3) {
        log(`[Tier 3] Page load error (${code}): ${desc} on ${validatedURL}`);
        finishNow();
      }
    });

    win.loadURL(url, { userAgent: DEFAULT_USER_AGENT }).catch((err) => {
      log(`[Tier 3] loadURL warning: ${err instanceof Error ? err.message : String(err)}`);
    });

    await donePromise;

    if (!win.isDestroyed() && !opts.signal?.aborted) {
      try {
        const domData = (await win.webContents.executeJavaScript(
          `(() => {
            const title = (document.querySelector('meta[property="og:title"]')?.getAttribute('content') || document.title || '').trim();
            const thumb = document.querySelector('meta[property="og:image"]')?.getAttribute('content')
              || document.querySelector('video[poster]')?.getAttribute('poster')
              || undefined;
            const videos = [];
            document.querySelectorAll('video').forEach((v) => {
              if (v.currentSrc && /^https?:/i.test(v.currentSrc)) videos.push(v.currentSrc);
              if (v.src && /^https?:/i.test(v.src)) videos.push(v.src);
              v.querySelectorAll('source').forEach((s) => {
                if (s.src && /^https?:/i.test(s.src)) videos.push(s.src);
              });
            });
            const iframes = [];
            document.querySelectorAll('iframe[src]').forEach((f) => {
              try {
                const abs = new URL(f.getAttribute('src'), location.href).toString();
                if (/^https?:/i.test(abs)) iframes.push(abs);
              } catch {}
            });
            const links = [];
            document.querySelectorAll('a[href]').forEach((a) => {
              if (links.length >= 60) return;
              try {
                const abs = new URL(a.getAttribute('href'), location.href).toString();
                if (/^https?:/i.test(abs)) {
                  links.push({ href: abs, text: (a.textContent || a.getAttribute('title') || '').trim().slice(0, 80) });
                }
              } catch {}
            });
            return { title, thumb, videos, iframes, links };
          })();`,
          true
        )) as {
          title: string;
          thumb?: string;
          videos: string[];
          iframes: string[];
          links: Array<{ href: string; text: string }>;
        };

        pageTitle = domData.title || '';
        thumbnail = domData.thumb;
        iframeUrls = Array.from(new Set(domData.iframes || []));
        candidateLinks = domData.links || [];

        for (const vUrl of domData.videos || []) {
          const canon = canonicalizeUrl(vUrl);
          if (!tracker.captured.has(canon) && !isIgnoredSegmentOrNoise(vUrl)) {
            const direct = isDirectMediaUrl(vUrl);
            tracker.captured.set(canon, {
              url: vUrl,
              canonicalUrl: canon,
              kind: direct.kind || 'video',
              ext: direct.ext || 'mp4',
              referer: url,
              userAgent: DEFAULT_USER_AGENT,
              source: 'dom-video',
            });
          }
        }
      } catch (err) {
        log(`[Tier 3] DOM snapshot skipped: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    // Prioritize master manifests (.m3u8/.mpd) and larger direct videos first
    const media = Array.from(tracker.captured.values()).sort((a, b) => {
      const rank = (m: SniffedMediaCandidate) => {
        if (m.kind === 'hls' || m.kind === 'dash') return 3;
        if (m.kind === 'video') return 2;
        return 1;
      };
      const diff = rank(b) - rank(a);
      if (diff !== 0) return diff;
      return (b.contentLength || 0) - (a.contentLength || 0);
    });

    log(`[Tier 3] Captured ${media.length} stream(s) and ${iframeUrls.length} iframe(s)`);
    return { pageTitle, thumbnail, media, iframeUrls, candidateLinks, trace };
  } finally {
    opts.signal?.removeEventListener('abort', onAbort);
    opts._onBeforeCleanup?.({ pendingHeaderEntries: tracker.requestReferers.size });
    activeTrackers.delete(wcId);
    if (settleTimer) clearTimeout(settleTimer);
    if (hardTimer) clearTimeout(hardTimer);
    if (!win.isDestroyed()) {
      win.destroy();
    }
  }
}

let loginWin: BrowserWindow | null = null;

/**
 * Opens an interactive login window backed by Siphon's persistent Chromium session (`persist:siphon-sniffer`)
 * so the user can sign into X, TikTok, Instagram, Patreon, etc. once without hitting Edge cookie locks.
 */
export function openSiteLoginWindow(targetUrl: string): void {
  const safeUrl = /^https?:\/\//i.test(targetUrl) ? targetUrl : `https://${targetUrl}`;
  if (loginWin && !loginWin.isDestroyed()) {
    loginWin.loadURL(safeUrl, { userAgent: DEFAULT_USER_AGENT }).catch(() => {});
    loginWin.show();
    loginWin.focus();
    return;
  }

  loginWin = new BrowserWindow({
    width: 1080,
    height: 760,
    title: 'Siphon — Site Session Login',
    backgroundColor: '#0B0C0E',
    autoHideMenuBar: true,
    webPreferences: {
      partition: SNIFFER_PARTITION,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  loginWin.webContents.setUserAgent(DEFAULT_USER_AGENT);
  loginWin.loadURL(safeUrl, { userAgent: DEFAULT_USER_AGENT }).catch(() => {});
  loginWin.on('closed', () => {
    loginWin = null;
  });
}

export async function clearSiphonSession(): Promise<void> {
  const ses = session.fromPartition(SNIFFER_PARTITION);
  await Promise.all([
    ses.clearStorageData({ storages: ['cookies', 'localstorage'] }),
    ses.clearCache(),
  ]);
}
