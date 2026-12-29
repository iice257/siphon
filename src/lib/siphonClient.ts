import type {
  AppSettings,
  DownloadJob,
  DownloadOptions,
  EngineSnapshot,
  EnqueueItemRequest,
  InspectRequest,
  JobProgressDelta,
  ProbeBatch,
  QuickGrabRequest,
  RemoteTunnelState,
  SiphonBridgeApi,
  WindowSurface,
} from '@shared/types';
import {
  DEFAULT_PRESETS,
  canonicalizeUrl,
  classifyPlatform,
  extractUrlsFromText,
  isDirectMediaUrl,
} from '@shared/urlUtils';
import {
  claimPairCodeOnCloud,
  downloadResolvedCloudItem,
  resolveUrlOnCloud,
} from './cloudDownloader';

export interface BridgeConnectionConfig {
  url: string;
  token: string;
  connected: boolean;
  lastError?: string;
}

export interface WaitingPcLink {
  id: string;
  url: string;
  title: string;
  site: string;
  isSong: boolean;
  options?: Partial<DownloadOptions>;
  addedAt: number;
}

const BRIDGE_STORAGE_KEY = 'siphon.webBridge.v1';
const WAITING_QUEUE_KEY = 'siphon.waitingQueue.v1';

export function loadBridgeConfig(): BridgeConnectionConfig {
  try {
    const raw = localStorage.getItem(BRIDGE_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<BridgeConnectionConfig>;
      return {
        url: parsed.url || 'http://127.0.0.1:47821',
        token: parsed.token || '',
        connected: false,
      };
    }
  } catch {
    // ignore
  }
  return { url: 'http://127.0.0.1:47821', token: '', connected: false };
}

export function saveBridgeConfig(cfg: Pick<BridgeConnectionConfig, 'url' | 'token'>): void {
  try {
    localStorage.setItem(BRIDGE_STORAGE_KEY, JSON.stringify(cfg));
  } catch {
    // ignore
  }
}

export function loadWaitingQueue(): WaitingPcLink[] {
  try {
    const raw = localStorage.getItem(WAITING_QUEUE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as WaitingPcLink[]) : [];
  } catch {
    return [];
  }
}

function saveWaitingQueue(items: WaitingPcLink[]): void {
  try {
    localStorage.setItem(WAITING_QUEUE_KEY, JSON.stringify(items));
  } catch {
    // ignore
  }
}

export function isDesktopRuntime(): boolean {
  return typeof window !== 'undefined' && Boolean(window.siphon);
}

export function applyJobProgressDeltas(
  snapshot: EngineSnapshot,
  deltas: readonly JobProgressDelta[]
): EngineSnapshot {
  if (deltas.length === 0) return snapshot;
  const deltaById = new Map<string, JobProgressDelta>();
  for (const d of deltas) deltaById.set(d.id, d);

  let changed = false;
  const nextJobs = snapshot.jobs.map((job) => {
    const d = deltaById.get(job.id);
    if (!d) return job;
    changed = true;
    return {
      ...job,
      progress: d.progress,
      phaseLabel: d.phaseLabel,
      speedBytesPerSec: d.speedBytesPerSec,
      etaSeconds: d.etaSeconds,
      downloadedBytes: d.downloadedBytes,
      totalBytes: d.totalBytes,
    };
  });

  return changed ? { ...snapshot, jobs: nextJobs } : snapshot;
}

export function parseMagicPairInput(rawUrl: string): { url: string; token?: string } {
  const trimmed = rawUrl.trim();
  try {
    const parsed = new URL(trimmed);
    const bridgeParam = parsed.searchParams.get('bridge');
    const tokenParam = parsed.searchParams.get('token');
    if (bridgeParam) {
      return {
        url: bridgeParam.trim().replace(/\/+$/, ''),
        token: tokenParam?.trim() || undefined,
      };
    }
  } catch {
    // plain URL or incomplete input
  }
  return { url: trimmed.replace(/\/+$/, '') };
}

function formatBridgeConnectionError(cleanUrl: string, rawErr: unknown): string {
  const msg = rawErr instanceof Error ? rawErr.message : String(rawErr || '');
  const isHttpsPage = typeof window !== 'undefined' && window.location.protocol === 'https:';
  const isLoopback = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/i.test(cleanUrl);
  const isHttpTarget = /^http:\/\//i.test(cleanUrl);
  const isMobileOrTablet =
    typeof navigator !== 'undefined' &&
    (/iPad|iPhone|iPod|Android/i.test(navigator.userAgent) ||
      (navigator.platform === 'MacIntel' && (navigator.maxTouchPoints || 0) > 1));

  if (/abort|timeout/i.test(msg)) {
    return 'Your PC did not answer in time. Make sure Siphon is open on your PC.';
  }
  if (isHttpsPage && isHttpTarget && !isLoopback) {
    return 'Browsers block plain http:// links from https://. Open Link a phone inside Siphon on your PC and scan its QR code.';
  }
  if (isLoopback && isMobileOrTablet) {
    return '127.0.0.1 only works on the same PC. Open Link a phone in Siphon on your PC and scan the QR code or type the 6-character code.';
  }
  if (isLoopback) {
    return 'Could not reach Siphon on this PC. Make sure the Siphon app is open.';
  }
  if (/load failed|failed to fetch|networkerror/i.test(msg)) {
    return 'Could not reach your PC right now. Check that Siphon is open on your PC.';
  }
  return msg || 'Could not reach your PC.';
}

/**
 * Web Companion & Standalone Cloud adapter used when Siphon runs in any browser.
 * - Standalone: saves direct media URLs + cloud-supported sites (TikTok, Instagram, X,
 *   SoundCloud, Spotify, Twitch) straight to the device, with Mediabunny HLS assembly.
 * - Paired with Home PC: proxies live snapshots, YouTube/any-site captures, and downloads
 *   finished files directly to this phone/iPad/browser.
 * - Offline PC Queue: holds links while your PC is asleep and dispatches them automatically
 *   when your PC comes back online.
 */
export class WebCompanionClient implements SiphonBridgeApi {
  private listeners = new Set<(snap: EngineSnapshot) => void>();
  private progressListeners = new Set<(deltas: JobProgressDelta[]) => void>();
  private waitingListeners = new Set<(items: WaitingPcLink[]) => void>();
  private pollTimer: ReturnType<typeof setTimeout> | null = null;
  private pollInFlight = false;
  private pollAbort: AbortController | null = null;
  private pollingActive = false;
  private lastEtag: string | null = null;
  private visibilityHandler: (() => void) | null = null;
  private readonly pollIntervalMs = 1200;
  private readonly pollTimeoutMs = 5000;
  private bridgeCfg: BridgeConnectionConfig = loadBridgeConfig();
  private waitingQueue: WaitingPcLink[] = loadWaitingQueue();
  private localAborts = new Map<string, AbortController>();
  private localBlobUrls = new Map<string, { url: string; filename: string }>();
  private snapshot: EngineSnapshot;

  constructor() {
    this.snapshot = {
      version: '2.0.0',
      platform: 'web-companion',
      activeSurface: { workspaceOpen: true, miniOpen: false },
      settings: {
        downloadDir: 'This device Downloads',
        maxConcurrentDownloads: 3,
        activePresetId: DEFAULT_PRESETS[0].id,
        presets: DEFAULT_PRESETS.map((p) => ({ ...p, options: { ...p.options } })),
        extractionDepth: 'auto',
        maxOneHopLinks: 10,
        cookieSource: 'none',
        cookiesFilePath: '',
        clipboardWatcherEnabled: false,
        clipboardAutoDownload: false,
        globalHotkey: 'Alt+Shift+S',
        minimizeToTray: true,
        perSiteSubfolder: false,
        embedThumbnail: true,
        downloadSubtitles: false,
        bridgeEnabled: true,
        bridgePort: 47821,
        bridgeToken: '',
      },
      health: {
        ytDlp: { available: false, path: 'Desktop required', version: 'Cloud + PC', bundled: true },
        ffmpeg: { available: false, path: 'Desktop required', version: 'Mediabunny', bundled: true },
        ffprobe: { available: false, path: 'Desktop required', version: 'Cloud + PC', bundled: true },
        snifferReady: false,
      },
      activeProbe: null,
      jobs: [],
      clipboardPrompt: null,
    };
  }

  public getBridgeState(): BridgeConnectionConfig {
    return { ...this.bridgeCfg };
  }

  public hasSavedBridge(): boolean {
    return Boolean(this.bridgeCfg.token && this.bridgeCfg.url);
  }

  public getWaitingQueue(): WaitingPcLink[] {
    return [...this.waitingQueue];
  }

  public onWaitingQueue(listener: (items: WaitingPcLink[]) => void): () => void {
    this.waitingListeners.add(listener);
    return () => {
      this.waitingListeners.delete(listener);
    };
  }

  private emitWaiting(): void {
    saveWaitingQueue(this.waitingQueue);
    const copy = [...this.waitingQueue];
    for (const l of this.waitingListeners) l(copy);
  }

  public queueForSleepingPc(url: string, options?: Partial<DownloadOptions>): WaitingPcLink {
    const site = classifyPlatform(url);
    const isSong = /spotify|soundcloud|music\.youtube|music\.apple/i.test(url);
    const entry: WaitingPcLink = {
      id: `wait_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      url,
      title: `${site} ${isSong ? 'song' : 'video'}`,
      site,
      isSong,
      options,
      addedAt: Date.now(),
    };
    this.waitingQueue = [entry, ...this.waitingQueue];
    this.emitWaiting();
    return entry;
  }

  public removeWaitingItem(id: string): void {
    this.waitingQueue = this.waitingQueue.filter((w) => w.id !== id);
    this.emitWaiting();
  }

  private async flushWaitingQueue(): Promise<void> {
    if (!this.bridgeCfg.connected || this.waitingQueue.length === 0) return;
    const pending = [...this.waitingQueue];
    this.waitingQueue = [];
    this.emitWaiting();
    for (const item of pending) {
      try {
        await this.quickGrab({ input: item.url, options: item.options, fromSurface: 'bridge' });
      } catch {
        // Put back if dispatch failed
        this.waitingQueue = [...this.waitingQueue, item];
        this.emitWaiting();
      }
    }
  }

  public async connectWithPairCode(code: string): Promise<{ ok: boolean; error?: string }> {
    const claimed = await claimPairCodeOnCloud(code);
    if (!claimed.ok || !claimed.bridgeUrl || !claimed.token) {
      return { ok: false, error: claimed.error || 'Could not link with that code.' };
    }
    return this.connectBridge(claimed.bridgeUrl, claimed.token);
  }

  public async connectBridge(url: string, token: string): Promise<{ ok: boolean; error?: string }> {
    const parsed = parseMagicPairInput(url);
    const cleanUrl = parsed.url;
    const cleanToken = (token.trim() || parsed.token || '').trim();
    this.stopPollingInternal();
    this.bridgeCfg = { url: cleanUrl, token: cleanToken, connected: false };
    saveBridgeConfig({ url: cleanUrl, token: cleanToken });

    if (!cleanUrl || !/^https?:\/\//i.test(cleanUrl)) {
      const err = 'Enter a valid https:// Remote Tunnel URL (or http://127.0.0.1:47821 on the same PC).';
      this.bridgeCfg.lastError = err;
      return { ok: false, error: err };
    }

    try {
      const timeoutSignal =
        typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
          ? AbortSignal.timeout(8000)
          : undefined;
      const res = await fetch(`${cleanUrl}/api/snapshot`, {
        headers: { Authorization: `Bearer ${cleanToken}` },
        signal: timeoutSignal,
      });
      if (!res.ok) {
        const err =
          res.status === 401
            ? 'That link expired. Open Link a phone on your PC for a fresh code.'
            : `Your PC rejected the connection (HTTP ${res.status}).`;
        this.bridgeCfg.lastError = err;
        return { ok: false, error: err };
      }
      const remoteSnap = (await res.json()) as EngineSnapshot;
      this.lastEtag = res.headers.get('etag') || res.headers.get('ETag') || null;
      this.bridgeCfg.connected = true;
      this.bridgeCfg.lastError = undefined;
      this.snapshot = remoteSnap;
      this.emit();
      this.startPolling();
      void this.flushWaitingQueue();
      return { ok: true };
    } catch (e) {
      const err = formatBridgeConnectionError(cleanUrl, e);
      this.bridgeCfg.lastError = err;
      return { ok: false, error: err };
    }
  }

  private stopPollingInternal(): void {
    this.pollingActive = false;
    this.lastEtag = null;
    if (this.pollTimer !== null) {
      clearTimeout(this.pollTimer);
      this.pollTimer = null;
    }
    if (this.pollAbort) {
      this.pollAbort.abort();
      this.pollAbort = null;
    }
    if (typeof document !== 'undefined' && this.visibilityHandler) {
      document.removeEventListener('visibilitychange', this.visibilityHandler);
      this.visibilityHandler = null;
    }
  }

  public disconnectBridge(): void {
    this.bridgeCfg.connected = false;
    this.stopPollingInternal();
    this.emit();
  }

  private startPolling(): void {
    if (this.pollingActive) return;
    this.pollingActive = true;

    if (typeof document !== 'undefined' && !this.visibilityHandler) {
      this.visibilityHandler = () => {
        if (!this.pollingActive || !this.bridgeCfg.connected) return;
        if (document.hidden) {
          if (this.pollTimer !== null) {
            clearTimeout(this.pollTimer);
            this.pollTimer = null;
          }
        } else {
          if (this.pollTimer !== null) {
            clearTimeout(this.pollTimer);
            this.pollTimer = null;
          }
          void this.runPollTick();
        }
      };
      document.addEventListener('visibilitychange', this.visibilityHandler);
    }

    this.scheduleNextPoll();
  }

  private scheduleNextPoll(): void {
    if (!this.pollingActive || !this.bridgeCfg.connected) return;
    if (typeof document !== 'undefined' && document.hidden) return;
    if (this.pollTimer !== null) return;
    this.pollTimer = setTimeout(() => {
      this.pollTimer = null;
      void this.runPollTick();
    }, this.pollIntervalMs);
  }

  private async runPollTick(): Promise<void> {
    if (!this.pollingActive || !this.bridgeCfg.connected) return;
    if (typeof document !== 'undefined' && document.hidden) return;
    if (this.pollInFlight) return;

    this.pollInFlight = true;
    const ctrl = new AbortController();
    this.pollAbort = ctrl;
    let fallbackTimer: ReturnType<typeof setTimeout> | null = null;

    let signal: AbortSignal = ctrl.signal;
    if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
      const timeoutSig = AbortSignal.timeout(this.pollTimeoutMs);
      if (typeof AbortSignal.any === 'function') {
        signal = AbortSignal.any([ctrl.signal, timeoutSig]);
      } else {
        timeoutSig.addEventListener('abort', () => ctrl.abort(timeoutSig.reason), { once: true });
      }
    } else {
      fallbackTimer = setTimeout(() => ctrl.abort(), this.pollTimeoutMs);
    }

    try {
      const headers: Record<string, string> = {
        Authorization: `Bearer ${this.bridgeCfg.token}`,
      };
      if (this.lastEtag) {
        headers['If-None-Match'] = this.lastEtag;
      }

      const res = await fetch(`${this.bridgeCfg.url}/api/snapshot`, {
        headers,
        signal,
      });

      if (res.status === 304) {
        const nextEtag = res.headers.get('etag') || res.headers.get('ETag');
        if (nextEtag) this.lastEtag = nextEtag;
      } else if (res.ok) {
        const nextEtag = res.headers.get('etag') || res.headers.get('ETag');
        if (nextEtag) this.lastEtag = nextEtag;
        this.snapshot = (await res.json()) as EngineSnapshot;
        this.emit();
      }
    } catch {
      // Keep last snapshot on transient hiccup or 5s timeout
    } finally {
      if (fallbackTimer !== null) clearTimeout(fallbackTimer);
      if (this.pollAbort === ctrl) this.pollAbort = null;
      this.pollInFlight = false;
      this.scheduleNextPoll();
    }
  }

  private emit(): void {
    const copy = { ...this.snapshot };
    for (const l of this.listeners) l(copy);
  }

  private updateLocalJob(jobId: string, patch: Partial<DownloadJob>): void {
    this.snapshot = {
      ...this.snapshot,
      jobs: this.snapshot.jobs.map((j) => (j.id === jobId ? { ...j, ...patch } : j)),
    };
    this.emit();
  }

  private async runStandaloneDownload(
    url: string,
    options?: Partial<DownloadOptions>
  ): Promise<{ queuedCount: number; openedPicker: boolean; error?: string }> {
    const jobId = `cloud_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const preferAudio = options?.outputMode === 'audio-only';
    const platform = classifyPlatform(url);
    const direct = isDirectMediaUrl(url);
    const ctrl = new AbortController();
    this.localAborts.set(jobId, ctrl);

    const baseOpts: DownloadOptions = {
      ...DEFAULT_PRESETS[0].options,
      ...(options || {}),
    };

    const initialTitle = direct.isDirect
      ? decodeURIComponent(new URL(url).pathname.split('/').pop() || 'Direct media')
      : `${platform} ${preferAudio ? 'song' : 'video'}`;

    const job: DownloadJob = {
      id: jobId,
      sourceUrl: url,
      downloadUrl: url,
      canonicalUrl: canonicalizeUrl(url),
      title: initialTitle,
      platform,
      tier: direct.isDirect ? 'tier1-direct' : 'tier1-ytdlp',
      discoveredVia: direct.isDirect ? 'Direct file' : 'Siphon Cloud',
      options: baseOpts,
      status: 'resolving',
      phaseLabel: 'Checking link...',
      progress: 4,
      outputDir: 'Downloads',
      outputPaths: [],
      traceLog: [],
      createdAt: Date.now(),
      startedAt: Date.now(),
    };

    this.snapshot = {
      ...this.snapshot,
      jobs: [job, ...this.snapshot.jobs],
    };
    this.emit();

    const finishStandalone = async () => {
      try {
        if (direct.isDirect) {
          const res = await downloadResolvedCloudItem({
            resolved: {
              status: 'ok',
              delivery: 'direct',
              title: initialTitle,
              site: platform,
              filename: initialTitle,
              ext: direct.ext || 'mp4',
              isAudioOnly: direct.kind === 'audio',
              downloadUrl: url,
            },
            preferAudioOnly: preferAudio,
            signal: ctrl.signal,
            onProgress: (p) => {
              this.updateLocalJob(jobId, {
                status: 'downloading',
                progress: p.percent,
                phaseLabel: p.phase,
                downloadedBytes: p.downloadedBytes,
                totalBytes: p.totalBytes,
                speedBytesPerSec: p.speedBytesPerSec,
                etaSeconds: p.etaSeconds,
              });
            },
          });
          this.localBlobUrls.set(jobId, { url: res.blobUrl, filename: res.filename });
          this.updateLocalJob(jobId, {
            status: 'completed',
            progress: 100,
            phaseLabel: 'Saved',
            primaryFilePath: res.filename,
            outputPaths: [res.filename],
            totalBytes: res.sizeBytes,
            downloadedBytes: res.sizeBytes,
            completedAt: Date.now(),
          });
          return;
        }

        const resolved = await resolveUrlOnCloud(url, preferAudio ? 'audio' : 'video', ctrl.signal);
        if (resolved.status !== 'ok') {
          this.updateLocalJob(jobId, {
            status: 'failed',
            phaseLabel: resolved.status === 'pc_required' ? 'Needs your PC' : 'Could not save',
            error: resolved.message || 'Could not save this link from the cloud.',
          });
          return;
        }

        this.updateLocalJob(jobId, {
          title: resolved.title || initialTitle,
          platform: resolved.site || platform,
          thumbnail: resolved.thumbnail,
          duration: resolved.duration,
          isAudioOnly: resolved.isAudioOnly,
          status: 'downloading',
          phaseLabel: 'Downloading',
          progress: 8,
        });

        const dl = await downloadResolvedCloudItem({
          resolved,
          preferAudioOnly: preferAudio,
          signal: ctrl.signal,
          onProgress: (p) => {
            this.updateLocalJob(jobId, {
              status: 'downloading',
              progress: p.percent,
              phaseLabel: p.phase,
              downloadedBytes: p.downloadedBytes,
              totalBytes: p.totalBytes,
              speedBytesPerSec: p.speedBytesPerSec,
              etaSeconds: p.etaSeconds,
            });
          },
        });

        this.localBlobUrls.set(jobId, { url: dl.blobUrl, filename: dl.filename });
        this.updateLocalJob(jobId, {
          status: 'completed',
          progress: 100,
          phaseLabel: 'Saved',
          primaryFilePath: dl.filename,
          outputPaths: [dl.filename],
          totalBytes: dl.sizeBytes,
          downloadedBytes: dl.sizeBytes,
          completedAt: Date.now(),
        });
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          this.updateLocalJob(jobId, {
            status: 'canceled',
            phaseLabel: 'Stopped',
          });
        } else {
          // If direct CORS blocked browser fetch, open direct link cleanly in a new tab
          if (direct.isDirect) {
            const a = document.createElement('a');
            a.href = url;
            a.target = '_blank';
            a.rel = 'noopener noreferrer';
            a.download = initialTitle;
            a.click();
            this.updateLocalJob(jobId, {
              status: 'completed',
              progress: 100,
              phaseLabel: 'Opened in browser',
              primaryFilePath: initialTitle,
              completedAt: Date.now(),
            });
            return;
          }
          this.updateLocalJob(jobId, {
            status: 'failed',
            phaseLabel: 'Failed',
            error: err instanceof Error ? err.message : 'Download failed.',
          });
        }
      } finally {
        this.localAborts.delete(jobId);
      }
    };

    void finishStandalone();
    return { queuedCount: 1, openedPicker: false };
  }

  async getSnapshot(): Promise<EngineSnapshot> {
    if (this.bridgeCfg.token && !this.bridgeCfg.connected) {
      await this.connectBridge(this.bridgeCfg.url, this.bridgeCfg.token);
    }
    return { ...this.snapshot };
  }

  onSnapshot(listener: (snapshot: EngineSnapshot) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  onJobProgress(listener: (deltas: JobProgressDelta[]) => void): () => void {
    this.progressListeners.add(listener);
    return () => {
      this.progressListeners.delete(listener);
    };
  }

  async inspectInput(req: InspectRequest): Promise<ProbeBatch> {
    if (this.bridgeCfg.connected) {
      const res = await fetch(`${this.bridgeCfg.url}/api/inspect`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.bridgeCfg.token}`,
        },
        body: JSON.stringify(req),
      });
      const batch = (await res.json()) as ProbeBatch;
      this.snapshot.activeProbe = batch;
      this.emit();
      return batch;
    }

    const urls = extractUrlsFromText(req.input);
    const items = urls
      .filter((u) => isDirectMediaUrl(u).isDirect)
      .map((u, idx) => {
        const direct = isDirectMediaUrl(u);
        return {
          id: `web_${Date.now()}_${idx}`,
          sourceUrl: u,
          downloadUrl: u,
          canonicalUrl: canonicalizeUrl(u),
          title: decodeURIComponent(new URL(u).pathname.split('/').pop() || 'Direct Media'),
          platform: classifyPlatform(u),
          tier: 'tier1-direct' as const,
          discoveredVia: `Direct ${direct.ext?.toUpperCase() || 'media'} file`,
          formats: [
            {
              formatId: 'direct-source',
              label: `Direct ${direct.ext?.toUpperCase() || 'MP4'}`,
              ext: direct.ext || 'mp4',
              hasVideo: direct.kind !== 'audio',
              hasAudio: true,
            },
          ],
          availableHeights: [],
          isDirectStream: direct.kind !== 'hls' && direct.kind !== 'dash',
          isHlsOrDash: direct.kind === 'hls' || direct.kind === 'dash',
        };
      });

    const batch: ProbeBatch = {
      id: `probe_web_${Date.now()}`,
      inputRaw: req.input,
      inputUrls: urls,
      status: items.length > 0 ? 'completed' : 'failed',
      activeTierLabel: items.length > 0 ? 'Direct file' : 'Needs your PC',
      progressMessage:
        items.length > 0
          ? `Found ${items.length} file${items.length > 1 ? 's' : ''}.`
          : 'Link your PC to inspect full pages and playlists.',
      items,
      errors:
        items.length === 0
          ? [{ url: urls[0] || req.input, message: 'Link your PC or open Siphon on desktop.' }]
          : [],
      traceLog: [],
      createdAt: Date.now(),
      completedAt: Date.now(),
    };

    this.snapshot.activeProbe = batch;
    this.emit();
    return batch;
  }

  async cancelProbe(): Promise<void> {
    this.snapshot.activeProbe = null;
    this.emit();
  }

  async clearProbe(): Promise<void> {
    this.snapshot.activeProbe = null;
    this.emit();
  }

  async quickGrab(req: QuickGrabRequest): Promise<{ queuedCount: number; openedPicker: boolean; error?: string }> {
    if (this.bridgeCfg.connected) {
      const res = await fetch(`${this.bridgeCfg.url}/api/grab`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.bridgeCfg.token}`,
        },
        body: JSON.stringify(req),
      });
      return (await res.json()) as { queuedCount: number; openedPicker: boolean; error?: string };
    }

    const urls = extractUrlsFromText(req.input);
    const targetUrl = urls[0] || req.input.trim();
    if (!targetUrl) {
      return { queuedCount: 0, openedPicker: false, error: "That isn't a link." };
    }
    return this.runStandaloneDownload(targetUrl, req.options);
  }

  async enqueueItems(items: EnqueueItemRequest[]): Promise<DownloadJob[]> {
    if (items.length === 0) return [];
    if (this.bridgeCfg.connected) {
      const res = await fetch(`${this.bridgeCfg.url}/api/enqueue`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.bridgeCfg.token}`,
        },
        body: JSON.stringify(items),
      });
      if (res.status === 404) {
        for (const req of items) {
          await this.quickGrab({ input: req.item.downloadUrl, options: req.options });
        }
        return [];
      }
      if (!res.ok) {
        throw new Error(`Bridge enqueue failed (HTTP ${res.status})`);
      }
      return (await res.json()) as DownloadJob[];
    }
    for (const req of items) {
      await this.runStandaloneDownload(req.item.downloadUrl, req.options);
    }
    return [];
  }

  async cancelJob(jobId: string): Promise<void> {
    const localAbort = this.localAborts.get(jobId);
    if (localAbort) {
      localAbort.abort();
      this.localAborts.delete(jobId);
      return;
    }
    if (this.bridgeCfg.connected) {
      await fetch(`${this.bridgeCfg.url}/api/cancel/${encodeURIComponent(jobId)}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${this.bridgeCfg.token}` },
      });
    }
  }

  async retryJob(jobId: string, overrideOptions?: Partial<DownloadOptions>): Promise<void> {
    if (this.bridgeCfg.connected) {
      await fetch(`${this.bridgeCfg.url}/api/retry/${encodeURIComponent(jobId)}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.bridgeCfg.token}`,
        },
        body: JSON.stringify({ overrideOptions }),
      });
      return;
    }
    const existing = this.snapshot.jobs.find((j) => j.id === jobId);
    if (existing) {
      await this.runStandaloneDownload(existing.sourceUrl, {
        ...existing.options,
        ...(overrideOptions || {}),
      });
    }
  }

  async removeJob(jobId: string): Promise<void> {
    const savedBlob = this.localBlobUrls.get(jobId);
    if (savedBlob) {
      URL.revokeObjectURL(savedBlob.url);
      this.localBlobUrls.delete(jobId);
    }
    if (this.bridgeCfg.connected) {
      await fetch(`${this.bridgeCfg.url}/api/remove/${encodeURIComponent(jobId)}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${this.bridgeCfg.token}` },
      });
    }
    this.snapshot.jobs = this.snapshot.jobs.filter((j) => j.id !== jobId);
    this.emit();
  }

  async clearFinishedJobs(): Promise<void> {
    if (this.bridgeCfg.connected) {
      await fetch(`${this.bridgeCfg.url}/api/clear-finished`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${this.bridgeCfg.token}` },
      });
    }
    this.snapshot.jobs = [];
    this.emit();
  }

  async cancelAllActive(): Promise<void> {
    for (const ctrl of this.localAborts.values()) ctrl.abort();
    this.localAborts.clear();
  }

  async updateSettings(patch: Partial<AppSettings>): Promise<AppSettings> {
    this.snapshot.settings = { ...this.snapshot.settings, ...patch };
    this.emit();
    return this.snapshot.settings;
  }

  async pickDownloadDirectory(): Promise<string | null> {
    return null;
  }
  async pickCookiesFile(): Promise<string | null> {
    return null;
  }
  async openSiteLoginWindow(url: string): Promise<void> {
    window.open(url, '_blank', 'noopener,noreferrer');
  }
  async clearSiphonSessionCookies(): Promise<void> {}

  async openFile(filePath: string): Promise<{ ok: boolean; error?: string }> {
    // Check local in-browser downloaded blobs first
    for (const [id, entry] of this.localBlobUrls.entries()) {
      const job = this.snapshot.jobs.find((j) => j.id === id);
      if (job && (job.primaryFilePath === filePath || entry.filename === filePath)) {
        const a = document.createElement('a');
        a.href = entry.url;
        a.download = entry.filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        return { ok: true };
      }
    }

    if (this.bridgeCfg.connected) {
      const job = this.snapshot.jobs.find(
        (j) =>
          j.primaryFilePath === filePath ||
          j.audioFilePath === filePath ||
          j.outputPaths.includes(filePath)
      );
      if (job) {
        const idx = Math.max(0, job.outputPaths.indexOf(filePath));
        const dlUrl = `${this.bridgeCfg.url}/api/file/${encodeURIComponent(job.id)}?index=${idx}&token=${encodeURIComponent(this.bridgeCfg.token)}`;
        const a = document.createElement('a');
        a.href = dlUrl;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        a.download = filePath.split(/[\\/]/).pop() || 'siphon-media';
        document.body.appendChild(a);
        a.click();
        a.remove();
        return { ok: true };
      }
    }
    return { ok: false, error: 'File was already saved to your browser Downloads folder.' };
  }

  async revealInFolder(filePath: string): Promise<{ ok: boolean; error?: string }> {
    return this.openFile(filePath);
  }
  async openDownloadsFolder(): Promise<void> {}
  async updateYtDlp(): Promise<{ ok: boolean; version?: string; error?: string }> {
    return { ok: false, error: 'Available in Siphon Desktop' };
  }
  async startRemoteTunnel(): Promise<RemoteTunnelState> {
    return { status: 'error', error: 'Available in Siphon Desktop' };
  }
  async stopRemoteTunnel(): Promise<void> {}
  async copyText(text: string): Promise<void> {
    await navigator.clipboard?.writeText(text).catch(() => {});
  }
  async readClipboardText(): Promise<string> {
    try {
      return await navigator.clipboard.readText();
    } catch {
      return '';
    }
  }
  async dismissClipboardPrompt(): Promise<void> {
    this.snapshot.clipboardPrompt = null;
    this.emit();
  }
  async acceptClipboardPrompt(): Promise<void> {
    this.snapshot.clipboardPrompt = null;
    this.emit();
  }
  async showWorkspace(): Promise<void> {}
  async toggleMiniDropBox(): Promise<void> {}
  async setMiniExpanded(): Promise<void> {}
  async windowControl(_surface: WindowSurface): Promise<void> {}
  async openExternalUrl(url: string): Promise<void> {
    window.open(url, '_blank', 'noopener,noreferrer');
  }
}

export const webCompanionClient = new WebCompanionClient();

export function getSiphonClient(): SiphonBridgeApi {
  if (typeof window !== 'undefined' && window.siphon) {
    return window.siphon;
  }
  return webCompanionClient;
}
