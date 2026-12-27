import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {
  AppSettings,
  BinaryHealth,
  ClipboardPrompt,
  DownloadJob,
  DownloadOptions,
  EngineSnapshot,
  EnqueueItemRequest,
  ExtractionDepth,
  JobProgressDelta,
  JobStatus,
  ProbeBatch,
  QuickGrabRequest,
  RemoteTunnelState,
} from '../../shared/types';
import {
  DEFAULT_PRESETS,
  canonicalizeUrl,
  classifyPlatform,
  extractUrlsFromText,
  isFastQuickGrabUrl,
} from '../../shared/urlUtils';
import { checkBinaryHealth } from './binaries';
import { DownloadExecutor } from './downloader';
import { runThreeTierProbe, type SniffFunction } from './extractor';

interface PersistedState {
  settings: Partial<AppSettings>;
  jobs: DownloadJob[];
}

const ACTIVE_JOB_STATUSES = new Set<string>([
  'queued',
  'resolving',
  'downloading',
  'muxing',
  'splitting',
]);

const RETRYABLE_FS_CODES = new Set<string>(['EPERM', 'EBUSY', 'EACCES']);
const PERSIST_RENAME_MAX_ATTEMPTS = 6;
const PERSIST_RENAME_BASE_DELAY_MS = 25;

export const MAX_JOBS = 150;
export const MAX_JOB_TRACE_LOG = 60;
export const PROGRESS_COALESCE_MS = 120;

interface JobStructuralMeta {
  status: JobStatus;
  traceLen: number;
  lastTraceLine?: string;
  outputPathsLen: number;
  primaryFilePath?: string;
  audioFilePath?: string;
  error?: string;
  downloadUrl: string;
  outputDir: string;
  startedAt?: number;
  completedAt?: number;
}

function trimTraceLog(traceLog: string[]): string[] {
  if (traceLog.length <= MAX_JOB_TRACE_LOG) return traceLog;
  return traceLog.slice(-MAX_JOB_TRACE_LOG);
}

function captureStructuralMeta(job: DownloadJob): JobStructuralMeta {
  return {
    status: job.status,
    traceLen: job.traceLog.length,
    lastTraceLine: job.traceLog.length > 0 ? job.traceLog[job.traceLog.length - 1] : undefined,
    outputPathsLen: job.outputPaths.length,
    primaryFilePath: job.primaryFilePath,
    audioFilePath: job.audioFilePath,
    error: job.error,
    downloadUrl: job.downloadUrl,
    outputDir: job.outputDir,
    startedAt: job.startedAt,
    completedAt: job.completedAt,
  };
}

function hasStructuralChange(prev: JobStructuralMeta | undefined, next: DownloadJob): boolean {
  if (!prev) return true;
  const nextLastTrace = next.traceLog.length > 0 ? next.traceLog[next.traceLog.length - 1] : undefined;
  return (
    prev.status !== next.status ||
    prev.traceLen !== next.traceLog.length ||
    prev.lastTraceLine !== nextLastTrace ||
    prev.outputPathsLen !== next.outputPaths.length ||
    prev.primaryFilePath !== next.primaryFilePath ||
    prev.audioFilePath !== next.audioFilePath ||
    prev.error !== next.error ||
    prev.downloadUrl !== next.downloadUrl ||
    prev.outputDir !== next.outputDir ||
    prev.startedAt !== next.startedAt ||
    prev.completedAt !== next.completedAt
  );
}

export interface EngineCallbacks {
  onSnapshot: (snapshot: EngineSnapshot) => void;
  onJobProgress?: (deltas: JobProgressDelta[]) => void;
  onNotify?: (title: string, body: string, filePathToOpen?: string) => void;
  onRequestOpenWorkspacePicker?: () => void;
  sniffFn?: SniffFunction;
}

function makeId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(6).toString('hex')}`;
}

export function createDefaultSettings(defaultDownloadDir?: string): AppSettings {
  const downloads = defaultDownloadDir || path.join(os.homedir(), 'Downloads', 'Siphon');
  return {
    downloadDir: downloads,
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
    bridgeToken: crypto.randomBytes(16).toString('hex'),
  };
}

export class EngineStore {
  private stateFilePath: string;
  private version: string;
  private settings: AppSettings;
  private jobs: DownloadJob[] = [];
  private jobsById = new Map<string, DownloadJob>();
  private jobStructuralMeta = new Map<string, JobStructuralMeta>();
  private activeProbe: ProbeBatch | null = null;
  private probeAbort: AbortController | null = null;
  private clipboardPrompt: ClipboardPrompt | null = null;
  private health: BinaryHealth = {
    ytDlp: { available: false, path: '', version: 'checking...', bundled: false },
    ffmpeg: { available: false, path: '', version: 'checking...', bundled: false },
    ffprobe: { available: false, path: '', version: 'checking...', bundled: false },
    snifferReady: true,
  };
  private surfaceState = { workspaceOpen: true, miniOpen: false };
  private lastHotkeyStatus?: { ok: boolean; hotkey: string; error?: string };
  private remoteTunnel: RemoteTunnelState = { status: 'off' };

  private executor: DownloadExecutor;
  private callbacks: EngineCallbacks;
  private persistTimer: NodeJS.Timeout | null = null;
  private persistInFlight: Promise<void> | null = null;
  private persistPending = false;
  private persistSeq = 0;
  private stateDirEnsured = false;
  private emitTimer: NodeJS.Timeout | null = null;
  private dirtyEmit = false;
  private isShutDown = false;
  private revision = 1;
  private cachedActiveCount = 0;
  private activeCountRevision = -1;
  private progressTimer: NodeJS.Timeout | null = null;
  private pendingProgressDeltas = new Map<string, JobProgressDelta>();

  constructor(opts: {
    stateFilePath: string;
    version: string;
    defaultDownloadDir?: string;
    callbacks: EngineCallbacks;
  }) {
    this.stateFilePath = opts.stateFilePath;
    this.version = opts.version;
    this.callbacks = opts.callbacks;
    this.settings = createDefaultSettings(opts.defaultDownloadDir);

    this.executor = new DownloadExecutor({
      onJobUpdated: (updated) => {
        this.handleJobUpdated(updated);
      },
      onJobFinished: (finished) => {
        const existing = this.jobsById.get(finished.id);
        if (existing) {
          const cappedTrace = trimTraceLog(finished.traceLog);
          Object.assign(existing, finished, { traceLog: cappedTrace });
          this.jobStructuralMeta.set(existing.id, captureStructuralMeta(existing));
        }
        this.pendingProgressDeltas.delete(finished.id);
        this.schedulePersist();
        this.emitNow();
        if (finished.status === 'completed') {
          this.callbacks.onNotify?.(
            'Download Complete',
            `${finished.title} — ${finished.phaseLabel}`,
            finished.primaryFilePath
          );
        } else if (finished.status === 'failed' && finished.error) {
          this.callbacks.onNotify?.('Download Failed', `${finished.title}: ${finished.error.slice(0, 100)}`);
        }
        this.pumpQueue();
      },
    });

    this.loadPersisted();
  }

  public ensureDownloadDir(): void {
    try {
      fs.mkdirSync(this.settings.downloadDir, { recursive: true });
    } catch {
      // Ignore if a saved external drive/path is temporarily unavailable at boot
    }
  }

  public async init(): Promise<void> {
    this.ensureDownloadDir();
    const health = await checkBinaryHealth(true);
    if (this.isShutDown) return;
    this.health = health;
    this.emitNow();
  }

  public async refreshHealth(): Promise<BinaryHealth> {
    this.health = await checkBinaryHealth(true);
    this.emitNow();
    return this.health;
  }

  private loadPersisted(): void {
    try {
      if (!fs.existsSync(this.stateFilePath)) return;
      const raw = fs.readFileSync(this.stateFilePath, 'utf8');
      const parsed = JSON.parse(raw) as PersistedState;
      if (parsed.settings) {
        const mergedPresets =
          Array.isArray(parsed.settings.presets) && parsed.settings.presets.length > 0
            ? parsed.settings.presets
            : this.settings.presets;
        this.settings = {
          ...this.settings,
          ...parsed.settings,
          presets: mergedPresets,
        };
      }
      if (Array.isArray(parsed.jobs)) {
        // Recover any jobs that were mid-flight during an unclean restart
        this.jobs = parsed.jobs.slice(0, MAX_JOBS).map((j) => {
          const traceLog = Array.isArray(j.traceLog) ? trimTraceLog(j.traceLog) : [];
          if (['queued', 'resolving', 'downloading', 'muxing', 'splitting'].includes(j.status)) {
            return {
              ...j,
              traceLog,
              status: 'canceled' as const,
              phaseLabel: 'Interrupted by restart',
              speedBytesPerSec: undefined,
              etaSeconds: undefined,
            };
          }
          return { ...j, traceLog };
        });
        this.rebuildJobIndex();
      }
    } catch {
      // Corrupt state file — keep clean defaults
    }
  }

  private schedulePersist(): void {
    if (this.persistTimer) return;
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null;
      void this.enqueuePersist();
    }, 350);
  }

  private rebuildJobIndex(): void {
    this.jobsById.clear();
    this.jobStructuralMeta.clear();
    for (const job of this.jobs) {
      this.jobsById.set(job.id, job);
      this.jobStructuralMeta.set(job.id, captureStructuralMeta(job));
    }
  }

  private trimJobs(): void {
    if (this.jobs.length > MAX_JOBS) {
      const removed = this.jobs.splice(MAX_JOBS);
      for (const job of removed) {
        this.jobsById.delete(job.id);
        this.jobStructuralMeta.delete(job.id);
        this.pendingProgressDeltas.delete(job.id);
      }
    }
  }

  public handleJobUpdated(updated: DownloadJob): void {
    const existing = this.jobsById.get(updated.id);
    if (!existing) return;

    const cappedTrace = trimTraceLog(updated.traceLog);
    const prevMeta = this.jobStructuralMeta.get(updated.id);
    const normalized: DownloadJob =
      cappedTrace === updated.traceLog ? updated : { ...updated, traceLog: cappedTrace };
    const structural = hasStructuralChange(prevMeta, normalized);

    Object.assign(existing, normalized);
    this.jobStructuralMeta.set(existing.id, captureStructuralMeta(existing));
    this.revision++;

    if (structural || !this.callbacks.onJobProgress) {
      this.pendingProgressDeltas.delete(existing.id);
      this.scheduleEmit();
      return;
    }

    this.pendingProgressDeltas.set(existing.id, {
      id: existing.id,
      progress: existing.progress,
      phaseLabel: existing.phaseLabel,
      speedBytesPerSec: existing.speedBytesPerSec,
      etaSeconds: existing.etaSeconds,
      downloadedBytes: existing.downloadedBytes,
      totalBytes: existing.totalBytes,
    });
    this.scheduleProgressEmit();
  }

  private scheduleProgressEmit(): void {
    if (this.progressTimer) return;
    this.progressTimer = setTimeout(() => {
      this.progressTimer = null;
      if (this.pendingProgressDeltas.size === 0) return;
      const deltas = Array.from(this.pendingProgressDeltas.values());
      this.pendingProgressDeltas.clear();
      this.callbacks.onJobProgress?.(deltas);
    }, PROGRESS_COALESCE_MS);
  }

  public flushPersist(): Promise<void> {
    if (this.persistTimer) {
      clearTimeout(this.persistTimer);
      this.persistTimer = null;
    }
    return this.enqueuePersist();
  }

  private enqueuePersist(): Promise<void> {
    this.persistPending = true;
    if (!this.persistInFlight) {
      this.persistInFlight = this.drainPersistQueue().finally(() => {
        this.persistInFlight = null;
      });
    }
    return this.persistInFlight;
  }

  private async drainPersistQueue(): Promise<void> {
    while (this.persistPending) {
      this.persistPending = false;
      await this.writeStateFileAsync();
    }
  }

  private async writeStateFileAsync(): Promise<void> {
    const tmp = `${this.stateFilePath}.${process.pid}.${++this.persistSeq}.tmp`;
    let renamed = false;
    try {
      if (!this.stateDirEnsured) {
        await fs.promises.mkdir(path.dirname(this.stateFilePath), { recursive: true });
        this.stateDirEnsured = true;
      }
      const payload: PersistedState = {
        settings: this.settings,
        jobs: this.jobs.slice(0, MAX_JOBS),
      };
      await fs.promises.writeFile(tmp, JSON.stringify(payload), 'utf8');

      for (let attempt = 0; attempt < PERSIST_RENAME_MAX_ATTEMPTS; attempt++) {
        try {
          await fs.promises.rename(tmp, this.stateFilePath);
          renamed = true;
          break;
        } catch (err) {
          const code = (err as NodeJS.ErrnoException)?.code;
          if (
            code &&
            RETRYABLE_FS_CODES.has(code) &&
            attempt < PERSIST_RENAME_MAX_ATTEMPTS - 1
          ) {
            const delayMs = PERSIST_RENAME_BASE_DELAY_MS * (1 << attempt);
            await new Promise((r) => setTimeout(r, delayMs));
            continue;
          }
          throw err;
        }
      }
    } catch {
      // Ignore transient disk write errors after retries
    } finally {
      if (!renamed) {
        await fs.promises.unlink(tmp).catch(() => {});
      }
    }
  }

  public flushSync(): void {
    if (this.persistTimer) {
      clearTimeout(this.persistTimer);
      this.persistTimer = null;
    }
    this.persistPending = false;
    const tmp = `${this.stateFilePath}.${process.pid}.${++this.persistSeq}.tmp`;
    let renamed = false;
    try {
      if (!this.stateDirEnsured) {
        fs.mkdirSync(path.dirname(this.stateFilePath), { recursive: true });
        this.stateDirEnsured = true;
      }
      const payload: PersistedState = {
        settings: this.settings,
        jobs: this.jobs.slice(0, 150),
      };
      fs.writeFileSync(tmp, JSON.stringify(payload), 'utf8');
      fs.renameSync(tmp, this.stateFilePath);
      renamed = true;
    } catch {
      // Ignore transient disk write errors during shutdown
    } finally {
      if (!renamed) {
        try {
          fs.unlinkSync(tmp);
        } catch {
          // ignore
        }
      }
    }
  }

  private scheduleEmit(): void {
    this.revision++;
    this.dirtyEmit = true;
    if (this.emitTimer) return;
    this.emitTimer = setTimeout(() => {
      this.emitTimer = null;
      if (this.dirtyEmit) {
        this.dirtyEmit = false;
        this.callbacks.onSnapshot(this.getSnapshot());
      }
    }, 90);
  }

  public emitNow(): void {
    this.revision++;
    this.dirtyEmit = false;
    if (this.emitTimer) {
      clearTimeout(this.emitTimer);
      this.emitTimer = null;
    }
    if (this.progressTimer) {
      clearTimeout(this.progressTimer);
      this.progressTimer = null;
    }
    this.pendingProgressDeltas.clear();
    this.callbacks.onSnapshot(this.getSnapshot());
  }

  public getVersion(): string {
    return this.version;
  }

  public getRevision(): number {
    return this.revision;
  }

  public getJobById(jobId: string): DownloadJob | undefined {
    return this.jobsById.get(jobId);
  }

  public setRemoteTunnelState(state: RemoteTunnelState): void {
    this.remoteTunnel = { ...state };
    this.emitNow();
  }

  public getSnapshot(): EngineSnapshot {
    return {
      version: this.version,
      platform: process.platform,
      activeSurface: { ...this.surfaceState },
      settings: {
        ...this.settings,
        presets: this.settings.presets.map((p) => ({ ...p, options: { ...p.options } })),
      },
      health: this.health,
      activeProbe: this.activeProbe ? { ...this.activeProbe } : null,
      jobs: this.jobs.map((j) => ({ ...j })),
      clipboardPrompt: this.clipboardPrompt ? { ...this.clipboardPrompt } : null,
      lastHotkeyStatus: this.lastHotkeyStatus ? { ...this.lastHotkeyStatus } : undefined,
      remoteTunnel: { ...this.remoteTunnel },
    };
  }

  public getSettings(): AppSettings {
    return this.settings;
  }

  public setSurfaceState(patch: Partial<{ workspaceOpen: boolean; miniOpen: boolean }>): boolean {
    const next = { ...this.surfaceState, ...patch };
    if (
      next.workspaceOpen === this.surfaceState.workspaceOpen &&
      next.miniOpen === this.surfaceState.miniOpen
    ) {
      return false;
    }
    this.surfaceState = next;
    this.emitNow();
    return true;
  }

  public setHotkeyStatus(status: { ok: boolean; hotkey: string; error?: string }): void {
    this.lastHotkeyStatus = status;
    this.emitNow();
  }

  public setClipboardPrompt(prompt: ClipboardPrompt | null): void {
    this.clipboardPrompt = prompt;
    this.emitNow();
  }

  public getActivePresetOptions(overrides?: Partial<DownloadOptions>): DownloadOptions {
    const preset =
      this.settings.presets.find((p) => p.id === this.settings.activePresetId) ||
      this.settings.presets[0] ||
      DEFAULT_PRESETS[0];

    return {
      ...preset.options,
      perSiteSubfolder: overrides?.perSiteSubfolder ?? this.settings.perSiteSubfolder,
      embedThumbnail: overrides?.embedThumbnail ?? preset.options.embedThumbnail ?? this.settings.embedThumbnail,
      downloadSubtitles: overrides?.downloadSubtitles ?? preset.options.downloadSubtitles ?? this.settings.downloadSubtitles,
      extractionDepth: overrides?.extractionDepth ?? this.settings.extractionDepth,
      ...overrides,
    };
  }

  public updateSettings(patch: Partial<AppSettings>): AppSettings {
    this.settings = {
      ...this.settings,
      ...patch,
      maxConcurrentDownloads: Math.max(1, Math.min(8, patch.maxConcurrentDownloads ?? this.settings.maxConcurrentDownloads)),
      maxOneHopLinks: Math.max(1, Math.min(20, patch.maxOneHopLinks ?? this.settings.maxOneHopLinks)),
    };
    if (patch.downloadDir) {
      fs.mkdirSync(this.settings.downloadDir, { recursive: true });
    }
    this.schedulePersist();
    this.emitNow();
    this.pumpQueue();
    return this.settings;
  }

  public async inspectInput(input: string, depth?: ExtractionDepth): Promise<ProbeBatch> {
    if (this.probeAbort) {
      this.probeAbort.abort();
      this.probeAbort = null;
    }

    const ctrl = new AbortController();
    this.probeAbort = ctrl;
    const effectiveDepth = depth ?? this.settings.extractionDepth;

    const batch = await runThreeTierProbe(input, effectiveDepth, this.settings, ctrl.signal, {
      sniffFn: this.callbacks.sniffFn,
      onUpdate: (updatedBatch) => {
        if (this.probeAbort === ctrl || this.activeProbe?.id === updatedBatch.id) {
          this.activeProbe = updatedBatch;
          this.scheduleEmit();
        }
      },
    });

    if (this.probeAbort === ctrl) {
      this.probeAbort = null;
    }
    this.activeProbe = batch;
    this.emitNow();
    return batch;
  }

  public cancelProbe(probeId?: string): void {
    if (!this.probeAbort) return;
    if (!probeId || this.activeProbe?.id === probeId) {
      this.probeAbort.abort();
      this.probeAbort = null;
      if (this.activeProbe && this.activeProbe.status === 'probing') {
        this.activeProbe = {
          ...this.activeProbe,
          status: 'canceled',
          activeTierLabel: 'Canceled',
          progressMessage: 'Scan canceled.',
          completedAt: Date.now(),
        };
      }
      this.emitNow();
    }
  }

  public clearProbe(): void {
    if (this.probeAbort) {
      this.probeAbort.abort();
      this.probeAbort = null;
    }
    this.activeProbe = null;
    this.emitNow();
  }

  public enqueueItems(requests: EnqueueItemRequest[]): DownloadJob[] {
    const created: DownloadJob[] = [];

    for (const req of requests) {
      const { item, options } = req;
      const canon = item.canonicalUrl || canonicalizeUrl(item.downloadUrl);

      // Deduplicate against currently active jobs with identical canonical URL + output mode + resolution
      const duplicate = this.jobs.find(
        (j) =>
          j.canonicalUrl === canon &&
          j.options.outputMode === options.outputMode &&
          j.options.resolution === options.resolution &&
          ['queued', 'resolving', 'downloading', 'muxing', 'splitting'].includes(j.status)
      );
      if (duplicate) continue;

      const job: DownloadJob = {
        id: makeId('job'),
        sourceUrl: item.sourceUrl,
        downloadUrl: item.downloadUrl,
        canonicalUrl: canon,
        title: item.title,
        uploader: item.uploader,
        platform: item.platform,
        thumbnail: item.thumbnail,
        duration: item.duration,
        tier: item.tier,
        discoveredVia: item.discoveredVia,
        parentPageUrl: item.parentPageUrl,
        referer: item.referer,
        userAgent: item.userAgent,
        headers: item.headers,
        isAudioOnly: item.isAudioOnly,
        musicMatchQuery: item.musicMatchQuery,
        options: { ...options },
        status: 'queued',
        phaseLabel: 'Queued',
        progress: 0,
        outputDir: this.settings.downloadDir,
        outputPaths: [],
        traceLog: [`[Queued] ${item.discoveredVia} (${item.tier})`],
        createdAt: Date.now(),
      };
      this.jobs.unshift(job);
      this.jobsById.set(job.id, job);
      this.jobStructuralMeta.set(job.id, captureStructuralMeta(job));
      created.push(job);
    }

    if (created.length > 0) {
      this.trimJobs();
      this.schedulePersist();
      this.emitNow();
      this.pumpQueue();
    }

    return created;
  }

  public async quickGrab(req: QuickGrabRequest): Promise<{
    queuedCount: number;
    openedPicker: boolean;
    error?: string;
  }> {
    const urls = extractUrlsFromText(req.input);
    if (urls.length === 0) {
      return { queuedCount: 0, openedPicker: false, error: 'No valid video URL found.' };
    }

    const opts = this.getActivePresetOptions(req.options);

    // Fast-path: when every pasted URL is an unambiguous direct file or single-video watch URL,
    // enqueue immediately without paying a redundant full pre-probe subprocess spawn.
    const fastMatches = urls.map((u) => ({ url: u, info: isFastQuickGrabUrl(u) }));
    if (fastMatches.every((m) => m.info.fast)) {
      const enqueued = this.enqueueItems(
        fastMatches.map(({ url, info }, idx) => {
          const smartOpts: DownloadOptions = { ...opts };
          if (info.isAudioOnly && smartOpts.outputMode === 'video+audio' && !req.options?.outputMode) {
            smartOpts.outputMode = 'audio-only';
          }
          const isDirect = info.kind === 'direct';
          return {
            item: {
              id: `fast_${Date.now()}_${idx}`,
              sourceUrl: url,
              downloadUrl: url,
              canonicalUrl: canonicalizeUrl(url),
              title: info.suggestedTitle,
              platform: classifyPlatform(url),
              tier: isDirect ? 'tier1-direct' : 'tier1-ytdlp',
              discoveredVia: 'quickgrab-fastpath',
              formats: [],
              availableHeights: [],
              isDirectStream: isDirect,
              isHlsOrDash: false,
              isAudioOnly: info.isAudioOnly,
            },
            options: smartOpts,
          };
        })
      );

      this.activeProbe = null;
      this.emitNow();

      if (enqueued.length > 0) {
        this.callbacks.onNotify?.(
          'Siphoning Started',
          enqueued.length === 1
            ? `${enqueued[0].title} (${opts.outputMode})`
            : `Queued ${enqueued.length} videos (${opts.outputMode})`
        );
      }

      return { queuedCount: enqueued.length, openedPicker: false };
    }

    const batch = await this.inspectInput(req.input, opts.extractionDepth);

    if (batch.status === 'canceled') {
      return { queuedCount: 0, openedPicker: false };
    }

    if (batch.items.length === 0) {
      return {
        queuedCount: 0,
        openedPicker: false,
        error: batch.errors[0]?.message || 'No downloadable video found at that link.',
      };
    }

    // If a single pasted page resolved into MULTIPLE videos (playlist, carousel, multi-embed page, 1-hop links),
    // surface the Multi-Video Picker cleanly so the user can choose which ones to download!
    if (urls.length === 1 && batch.items.length > 1) {
      this.callbacks.onRequestOpenWorkspacePicker?.();
      this.callbacks.onNotify?.(
        `Found ${batch.items.length} Videos`,
        'Choose which videos and resolutions to download in Siphon.'
      );
      return { queuedCount: 0, openedPicker: true };
    }

    // Single video/track (or explicit batch of individual links): enqueue immediately with active preset!
    // If an item is pure audio (Spotify, SoundCloud, YouTube Music, direct .mp3/.wav) and preset is Video+Audio,
    // smartly switch to Audio Only so sound links download cleanly as audio files.
    const enqueued = this.enqueueItems(
      batch.items.map((item) => {
        const smartOpts: DownloadOptions = { ...opts };
        if (item.isAudioOnly && smartOpts.outputMode === 'video+audio' && !req.options?.outputMode) {
          smartOpts.outputMode = 'audio-only';
        }
        return { item, options: smartOpts };
      })
    );

    // Clear staging batch since we auto-enqueued everything
    this.activeProbe = null;
    this.emitNow();

    if (enqueued.length > 0) {
      this.callbacks.onNotify?.(
        'Siphoning Started',
        enqueued.length === 1
          ? `${enqueued[0].title} (${opts.outputMode})`
          : `Queued ${enqueued.length} videos (${opts.outputMode})`
      );
    }

    return { queuedCount: enqueued.length, openedPicker: false };
  }

  private pumpQueue(): void {
    const limit = this.settings.maxConcurrentDownloads;
    while (this.executor.getActiveCount() < limit) {
      // Pick oldest queued job (FIFO)
      const next = [...this.jobs].reverse().find((j) => j.status === 'queued' && !this.executor.isRunning(j.id));
      if (!next) break;
      next.status = 'downloading';
      next.phaseLabel = 'Starting...';
      this.jobStructuralMeta.set(next.id, captureStructuralMeta(next));
      this.emitNow();
      const workingJob: DownloadJob = {
        ...next,
        traceLog: [...next.traceLog],
        outputPaths: [...next.outputPaths],
      };
      this.executor.executeJob(workingJob, this.settings).catch(() => {});
    }
  }

  public async cancelJob(jobId: string): Promise<void> {
    const job = this.jobsById.get(jobId);
    if (!job) return;
    if (job.status === 'queued') {
      job.status = 'canceled';
      job.phaseLabel = 'Canceled';
      this.jobStructuralMeta.set(job.id, captureStructuralMeta(job));
      this.schedulePersist();
      this.emitNow();
      return;
    }
    await this.executor.cancelJob(jobId);
    job.status = 'canceled';
    job.phaseLabel = 'Canceled';
    job.speedBytesPerSec = undefined;
    job.etaSeconds = undefined;
    this.jobStructuralMeta.set(job.id, captureStructuralMeta(job));
    this.schedulePersist();
    this.emitNow();
    this.pumpQueue();
  }

  public async cancelAllActive(): Promise<void> {
    for (const j of this.jobs) {
      if (j.status === 'queued') {
        j.status = 'canceled';
        j.phaseLabel = 'Canceled';
        this.jobStructuralMeta.set(j.id, captureStructuralMeta(j));
      }
    }
    await this.executor.cancelAll();
    this.schedulePersist();
    this.emitNow();
  }

  public retryJob(jobId: string, overrideOptions?: Partial<DownloadOptions>): void {
    const prev = this.jobsById.get(jobId);
    if (!prev) return;
    if (['queued', 'downloading', 'muxing', 'splitting'].includes(prev.status)) return;

    const mergedOptions: DownloadOptions = {
      ...prev.options,
      ...overrideOptions,
    };

    if (overrideOptions && Object.keys(overrideOptions).length > 0) {
      // Spawn a fresh job with the new format/mode (e.g. "Re-download as Audio Only")
      const clone: DownloadJob = {
        ...prev,
        id: makeId('job'),
        options: mergedOptions,
        status: 'queued',
        phaseLabel: 'Queued',
        progress: 0,
        speedBytesPerSec: undefined,
        etaSeconds: undefined,
        downloadedBytes: undefined,
        totalBytes: undefined,
        outputPaths: [],
        primaryFilePath: undefined,
        audioFilePath: undefined,
        error: undefined,
        traceLog: [`[Queued] Re-download as ${mergedOptions.outputMode} (${mergedOptions.resolution})`],
        createdAt: Date.now(),
        startedAt: undefined,
        completedAt: undefined,
      };
      this.jobs.unshift(clone);
      this.jobsById.set(clone.id, clone);
      this.jobStructuralMeta.set(clone.id, captureStructuralMeta(clone));
      this.trimJobs();
    } else {
      prev.status = 'queued';
      prev.phaseLabel = 'Queued (retry)';
      prev.progress = 0;
      prev.error = undefined;
      prev.speedBytesPerSec = undefined;
      prev.etaSeconds = undefined;
      prev.outputPaths = [];
      prev.primaryFilePath = undefined;
      prev.audioFilePath = undefined;
      prev.traceLog.push('[Retry] Re-queued by user');
      if (prev.traceLog.length > MAX_JOB_TRACE_LOG) {
        prev.traceLog.splice(0, prev.traceLog.length - MAX_JOB_TRACE_LOG);
      }
      this.jobStructuralMeta.set(prev.id, captureStructuralMeta(prev));
    }

    this.schedulePersist();
    this.emitNow();
    this.pumpQueue();
  }

  public async removeJob(jobId: string): Promise<void> {
    if (this.executor.isRunning(jobId)) {
      await this.cancelJob(jobId);
    }
    this.jobsById.delete(jobId);
    this.jobStructuralMeta.delete(jobId);
    this.pendingProgressDeltas.delete(jobId);
    this.jobs = this.jobs.filter((j) => j.id !== jobId);
    this.schedulePersist();
    this.emitNow();
  }

  public clearFinishedJobs(): void {
    this.jobs = this.jobs.filter((j) =>
      ['queued', 'resolving', 'downloading', 'muxing', 'splitting'].includes(j.status)
    );
    this.rebuildJobIndex();
    this.schedulePersist();
    this.emitNow();
  }

  public getActiveCount(): number {
    if (this.activeCountRevision !== this.revision) {
      let count = 0;
      for (let i = 0; i < this.jobs.length; i++) {
        if (ACTIVE_JOB_STATUSES.has(this.jobs[i].status)) {
          count++;
        }
      }
      this.cachedActiveCount = count;
      this.activeCountRevision = this.revision;
    }
    return this.cachedActiveCount;
  }

  public async shutdown(): Promise<void> {
    this.isShutDown = true;
    if (this.probeAbort) this.probeAbort.abort();
    if (this.emitTimer) {
      clearTimeout(this.emitTimer);
      this.emitTimer = null;
    }
    if (this.progressTimer) {
      clearTimeout(this.progressTimer);
      this.progressTimer = null;
    }
    if (this.persistTimer) {
      clearTimeout(this.persistTimer);
      this.persistTimer = null;
    }
    this.pendingProgressDeltas.clear();
    await this.executor.cancelAll();
    if (this.persistInFlight) {
      await this.persistInFlight.catch(() => {});
    }
    this.flushSync();
  }
}
