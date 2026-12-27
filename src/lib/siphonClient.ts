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

export interface BridgeConnectionConfig {
  url: string;
  token: string;
  connected: boolean;
  lastError?: string;
}

const BRIDGE_STORAGE_KEY = 'siphon.webBridge.v1';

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

export function isDesktopRuntime(): boolean {
  return typeof window !== 'undefined' && Boolean(window.siphon);
}

/**
 * Web Companion adapter used when Siphon runs on Vercel / in a regular browser.
 * - When paired with a running Siphon Desktop Bridge (url + bearer token), proxies live snapshots & commands.
 * - When unpaired, offers direct-link inspection & browser download fallback + desktop installer guidance.
 */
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
    return 'Connection timed out. Make sure Siphon Desktop is open and its Remote HTTPS Tunnel is online.';
  }
  if (isHttpsPage && isHttpTarget && !isLoopback) {
    return 'Browsers block plain http:// bridges from https:// (Mixed Content). Start the Remote HTTPS Tunnel in Siphon Desktop Settings and use its https:// link.';
  }
  if (isLoopback && isMobileOrTablet) {
    return '127.0.0.1 only works on the same Windows PC running Siphon. Turn on Remote HTTPS Tunnel in Siphon Desktop Settings and scan its QR code or open the Magic Pair Link on this device.';
  }
  if (isLoopback) {
    return 'Could not reach Siphon on 127.0.0.1. If you are on the same Windows PC, make sure Siphon Desktop is running. From another device (iPad/phone), use the Remote HTTPS Tunnel link in Siphon Settings.';
  }
  if (/load failed|failed to fetch|networkerror/i.test(msg)) {
    return 'Could not reach that bridge URL. Verify the Remote HTTPS Tunnel is running in Siphon Desktop Settings and check the URL.';
  }
  return msg || 'Unable to reach Siphon Desktop Bridge';
}

export class WebCompanionClient implements SiphonBridgeApi {
  private listeners = new Set<(snap: EngineSnapshot) => void>();
  private progressListeners = new Set<(deltas: JobProgressDelta[]) => void>();
  private pollTimer: ReturnType<typeof setTimeout> | null = null;
  private pollInFlight = false;
  private pollAbort: AbortController | null = null;
  private pollingActive = false;
  private lastEtag: string | null = null;
  private visibilityHandler: (() => void) | null = null;
  private readonly pollIntervalMs = 1200;
  private readonly pollTimeoutMs = 5000;
  private bridgeCfg: BridgeConnectionConfig = loadBridgeConfig();
  private snapshot: EngineSnapshot;

  constructor() {
    this.snapshot = {
      version: '1.0.0',
      platform: 'web-companion',
      activeSurface: { workspaceOpen: true, miniOpen: false },
      settings: {
        downloadDir: '~/Downloads/Siphon (Desktop App)',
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
        ytDlp: { available: false, path: 'Desktop required', version: 'Desktop .exe', bundled: true },
        ffmpeg: { available: false, path: 'Desktop required', version: 'Desktop .exe', bundled: true },
        ffprobe: { available: false, path: 'Desktop required', version: 'Desktop .exe', bundled: true },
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
            ? 'Invalid pairing token. Copy the current token or Magic Pair Link from Siphon Desktop Settings.'
            : `Bridge rejected connection (HTTP ${res.status})`;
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
          discoveredVia: `Direct ${direct.ext?.toUpperCase() || 'media'} URL (Browser Companion)`,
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
      activeTierLabel: items.length > 0 ? 'Direct URL' : 'Desktop Engine Required',
      progressMessage:
        items.length > 0
          ? `Found ${items.length} direct media URL(s). Connect Siphon Desktop Bridge for yt-dlp, 1-hop scanning, muxing & track splitting.`
          : 'Social media (X, TikTok, YouTube), 1-hop crawling, and FFmpeg track splitting run in Siphon Desktop. Launch Siphon.exe or pair the Desktop Bridge above.',
      items,
      errors:
        items.length === 0
          ? [{ url: urls[0] || req.input, message: 'Connect Siphon Desktop Bridge or open Siphon.exe for full 3-tier extraction.' }]
          : [],
      traceLog: ['[Web Companion] Direct URL scanner active. Pair Desktop Bridge to unlock full 3-tier yt-dlp + FFmpeg + Chromium Sniffer engine.'],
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

    const batch = await this.inspectInput({ input: req.input });
    if (batch.items.length > 0) {
      for (const item of batch.items) {
        const a = document.createElement('a');
        a.href = item.downloadUrl;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        a.download = item.title;
        a.click();
      }
      return { queuedCount: batch.items.length, openedPicker: false };
    }
    return {
      queuedCount: 0,
      openedPicker: false,
      error: 'Connect Siphon Desktop Bridge or use Siphon.exe for full 3-tier video extraction.',
    };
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
        // Clean fallback for older Siphon desktop bridge builds without batch /api/enqueue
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
      window.open(req.item.downloadUrl, '_blank', 'noopener,noreferrer');
    }
    return [];
  }

  async cancelJob(jobId: string): Promise<void> {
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
    }
  }
  async removeJob(jobId: string): Promise<void> {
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
  async cancelAllActive(): Promise<void> {}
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
    return { ok: false, error: 'Pair with Siphon Desktop Bridge to save files onto this device.' };
  }
  async revealInFolder(filePath: string): Promise<{ ok: boolean; error?: string }> {
    if (this.bridgeCfg.connected) {
      return this.openFile(filePath);
    }
    return { ok: false, error: 'Available in Siphon Desktop' };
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
