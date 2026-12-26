import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DownloadJob, EngineSnapshot, JobProgressDelta, ResolvedMediaItem } from '../shared/types';
import {
  computeTrayMenuKey,
  getClipboardFingerprint,
  getClipboardScanSample,
  hasPlainTextFormat,
  MAX_APP_COPIED_TEXTS,
  MAX_CLIPBOARD_SCAN_CHARS,
  recordAppCopiedText,
} from '../electron/main/backgroundUtils';
import {
  EngineStore,
  MAX_JOB_TRACE_LOG,
  MAX_JOBS,
  PROGRESS_COALESCE_MS,
} from '../electron/main/store';
import { applyJobProgressDeltas } from '../src/lib/siphonClient';

function makeItem(i: number): ResolvedMediaItem {
  return {
    id: `item_${i}`,
    sourceUrl: `https://example.com/watch/${i}`,
    downloadUrl: `https://example.com/media/${i}.mp4`,
    canonicalUrl: `https://example.com/media/${i}.mp4`,
    title: `Video #${i}`,
    platform: 'Direct',
    tier: 'tier1-direct',
    discoveredVia: 'test',
    formats: [],
    availableHeights: [],
    isDirectStream: true,
    isHlsOrDash: false,
  };
}

function makePersistedJob(i: number, overrides: Partial<DownloadJob> = {}): DownloadJob {
  return {
    id: `job_${i}`,
    sourceUrl: `https://example.com/watch/${i}`,
    downloadUrl: `https://example.com/media/${i}.mp4`,
    canonicalUrl: `https://example.com/media/${i}.mp4`,
    title: `Video #${i}`,
    platform: 'Direct',
    tier: 'tier1-direct',
    discoveredVia: 'test',
    options: {
      outputMode: 'video+audio',
      resolution: '1080',
      videoContainer: 'mp4',
      audioFormat: 'm4a',
      audioBitrate: '256k',
      embedThumbnail: true,
      downloadSubtitles: false,
      perSiteSubfolder: false,
      extractionDepth: 'auto',
    },
    status: 'completed',
    phaseLabel: 'Saved video.mp4',
    progress: 100,
    outputDir: '/tmp/siphon',
    outputPaths: ['/tmp/siphon/video.mp4'],
    primaryFilePath: '/tmp/siphon/video.mp4',
    traceLog: [`[Queued] item ${i}`],
    createdAt: Date.now() - i * 1000,
    ...overrides,
  };
}

describe('10WH Background IPC, Store Index, Caps, Tray Key & Clipboard Guards', () => {
  const tmpDirs: string[] = [];

  function makeTmpDir(): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'siphon-ipc-test-'));
    tmpDirs.push(dir);
    return dir;
  }

  afterEach(() => {
    vi.useRealTimers();
    for (const d of tmpDirs.splice(0)) {
      fs.rmSync(d, { recursive: true, force: true });
    }
  });

  it('batches hot progress updates into coalesced JobProgressDelta[] without emitting full snapshots', () => {
    vi.useFakeTimers();
    const dir = makeTmpDir();
    const stateFile = path.join(dir, 'state.json');

    const persistedJob = makePersistedJob(1, { status: 'completed', progress: 0 });
    fs.writeFileSync(stateFile, JSON.stringify({ settings: {}, jobs: [persistedJob] }), 'utf8');

    const snapshots: EngineSnapshot[] = [];
    const deltaBatches: JobProgressDelta[][] = [];

    const store = new EngineStore({
      stateFilePath: stateFile,
      version: '1.0.0',
      defaultDownloadDir: dir,
      callbacks: {
        onSnapshot: (s) => snapshots.push(s),
        onJobProgress: (d) => deltaBatches.push(d),
      },
    });

    // Simulate rapid hot progress updates (progress, speed, eta, downloadedBytes, totalBytes, phaseLabel only)
    for (let pct = 10; pct <= 50; pct += 10) {
      store.handleJobUpdated({
        ...persistedJob,
        progress: pct,
        phaseLabel: `Downloading ${pct}%...`,
        speedBytesPerSec: 5_000_000 + pct * 1000,
        etaSeconds: 60 - pct,
        downloadedBytes: pct * 100_000,
        totalBytes: 10_000_000,
      });
    }

    // Nothing flushed yet before coalesce interval, and ZERO full snapshots emitted
    expect(snapshots).toHaveLength(0);
    expect(deltaBatches).toHaveLength(0);

    vi.advanceTimersByTime(PROGRESS_COALESCE_MS + 10);

    expect(snapshots).toHaveLength(0);
    expect(deltaBatches).toHaveLength(1);
    expect(deltaBatches[0]).toEqual([
      {
        id: 'job_1',
        progress: 50,
        phaseLabel: 'Downloading 50%...',
        speedBytesPerSec: 5_050_000,
        etaSeconds: 10,
        downloadedBytes: 5_000_000,
        totalBytes: 10_000_000,
      },
    ]);

    // Structural change (status transition) MUST emit full snapshot and clear pending deltas
    store.handleJobUpdated({
      ...persistedJob,
      progress: 60,
      phaseLabel: 'Downloading 60%...',
    });
    store.handleJobUpdated({
      ...persistedJob,
      status: 'muxing',
      progress: 95,
      phaseLabel: 'Muxing MP4...',
    });

    vi.advanceTimersByTime(PROGRESS_COALESCE_MS + 10);
    expect(snapshots).toHaveLength(1);
    expect(snapshots[0].jobs[0].status).toBe('muxing');
    expect(snapshots[0].jobs[0].progress).toBe(95);
    expect(deltaBatches).toHaveLength(1);
  });

  it('caps job.traceLog at 60 lines on updates, retries, and persisted loads', () => {
    const dir = makeTmpDir();
    const stateFile = path.join(dir, 'state.json');

    const hugeTrace = Array.from({ length: 140 }, (_, i) => `[Log ${i}] line`);
    const job = makePersistedJob(1, { status: 'failed', traceLog: hugeTrace });
    fs.writeFileSync(stateFile, JSON.stringify({ settings: {}, jobs: [job] }), 'utf8');

    const store = new EngineStore({
      stateFilePath: stateFile,
      version: '1.0.0',
      defaultDownloadDir: dir,
      callbacks: { onSnapshot: () => {} },
    });

    // Persisted load trims to last 60 lines
    let loaded = store.getSnapshot().jobs[0];
    expect(loaded.traceLog).toHaveLength(MAX_JOB_TRACE_LOG);
    expect(loaded.traceLog[0]).toBe('[Log 80] line');
    expect(loaded.traceLog[59]).toBe('[Log 139] line');

    // handleJobUpdated with oversized traceLog also trims to last 60 lines
    const moreTrace = Array.from({ length: 95 }, (_, i) => `[Hot ${i}]`);
    store.handleJobUpdated({ ...loaded, traceLog: moreTrace });
    loaded = store.getSnapshot().jobs[0];
    expect(loaded.traceLog).toHaveLength(MAX_JOB_TRACE_LOG);
    expect(loaded.traceLog[0]).toBe('[Hot 35]');
    expect(loaded.traceLog[59]).toBe('[Hot 94]');
  });

  it('maintains O(1) Map index and caps retryJob with overrideOptions at MAX_JOBS (150)', async () => {
    const dir = makeTmpDir();
    const stateFile = path.join(dir, 'state.json');

    const existingJobs = Array.from({ length: MAX_JOBS }, (_, i) =>
      makePersistedJob(i, { status: 'completed' })
    );
    fs.writeFileSync(stateFile, JSON.stringify({ settings: {}, jobs: existingJobs }), 'utf8');

    const store = new EngineStore({
      stateFilePath: stateFile,
      version: '1.0.0',
      defaultDownloadDir: dir,
      callbacks: { onSnapshot: () => {} },
    });

    // Prevent actual spawn during retryJob test by mocking pumpQueue
    vi.spyOn(store as unknown as { pumpQueue: () => void }, 'pumpQueue').mockImplementation(() => {});

    expect(store.getSnapshot().jobs).toHaveLength(MAX_JOBS);

    // Retry with overrideOptions spawns a new job and trims back to MAX_JOBS (150)
    store.retryJob('job_0', { outputMode: 'audio-only', audioFormat: 'mp3' });
    const afterRetry = store.getSnapshot().jobs;
    expect(afterRetry).toHaveLength(MAX_JOBS);
    expect(afterRetry[0].options.outputMode).toBe('audio-only');
    // Tail job (job_149) was evicted cleanly
    expect(afterRetry.some((j) => j.id === `job_${MAX_JOBS - 1}`)).toBe(false);

    // Map index stays consistent for updates and removal
    const newId = afterRetry[0].id;
    store.handleJobUpdated({ ...afterRetry[0], progress: 33, phaseLabel: 'Testing O(1)' });
    expect(store.getSnapshot().jobs[0].progress).toBe(33);

    await store.removeJob(newId);
    expect(store.getSnapshot().jobs).toHaveLength(MAX_JOBS - 1);
    expect(store.getSnapshot().jobs.some((j) => j.id === newId)).toBe(false);

    // Enqueueing past MAX_JOBS also caps cleanly
    const extraItems = Array.from({ length: 10 }, (_, i) => ({
      item: makeItem(500 + i),
      options: store.getActivePresetOptions(),
    }));
    store.enqueueItems(extraItems);
    expect(store.getSnapshot().jobs).toHaveLength(MAX_JOBS);
  });

  it('applyJobProgressDeltas patches only matching jobs and preserves untouched job references', () => {
    const jobA = makePersistedJob(1, { status: 'downloading', progress: 10, phaseLabel: 'Start' });
    const jobB = makePersistedJob(2, { status: 'completed', progress: 100, phaseLabel: 'Done' });
    const snap = {
      version: '1.0.0',
      platform: 'win32',
      activeSurface: { workspaceOpen: true, miniOpen: false },
      settings: {} as EngineSnapshot['settings'],
      health: {} as EngineSnapshot['health'],
      activeProbe: null,
      jobs: [jobA, jobB],
      clipboardPrompt: null,
    } as EngineSnapshot;

    const next = applyJobProgressDeltas(snap, [
      {
        id: jobA.id,
        progress: 72.5,
        phaseLabel: 'Downloading 72.5%...',
        speedBytesPerSec: 9_000_000,
        etaSeconds: 5,
        downloadedBytes: 72_500_000,
        totalBytes: 100_000_000,
      },
    ]);

    expect(next).not.toBe(snap);
    expect(next.jobs[0].progress).toBe(72.5);
    expect(next.jobs[0].speedBytesPerSec).toBe(9_000_000);
    // Untouched job keeps exact reference identity for React memoization
    expect(next.jobs[1]).toBe(jobB);

    // Non-matching delta returns exact same snapshot reference (zero re-render)
    const noop = applyJobProgressDeltas(next, [
      { id: 'non_existent', progress: 50, phaseLabel: 'x' },
    ]);
    expect(noop).toBe(next);
  });

  it('memoizes tray menu dirty key accurately across all tray-visible fields', () => {
    const base = {
      activeCount: 2,
      miniVisible: false,
      clipboardWatcherEnabled: false,
      activePresetId: 'p1',
      globalHotkey: 'Alt+Shift+S',
      presets: [
        { id: 'p1', name: '1080p MP4' },
        { id: 'p2', name: 'Audio MP3' },
      ],
    };

    const k1 = computeTrayMenuKey(base);
    const k2 = computeTrayMenuKey({ ...base, presets: [...base.presets] });
    expect(k1).toBe(k2);

    expect(computeTrayMenuKey({ ...base, activeCount: 3 })).not.toBe(k1);
    expect(computeTrayMenuKey({ ...base, miniVisible: true })).not.toBe(k1);
    expect(computeTrayMenuKey({ ...base, clipboardWatcherEnabled: true })).not.toBe(k1);
    expect(computeTrayMenuKey({ ...base, activePresetId: 'p2' })).not.toBe(k1);
    expect(computeTrayMenuKey({ ...base, globalHotkey: 'Ctrl+Shift+V' })).not.toBe(k1);
    expect(
      computeTrayMenuKey({
        ...base,
        presets: [
          { id: 'p1', name: '4K MP4' },
          { id: 'p2', name: 'Audio MP3' },
        ],
      })
    ).not.toBe(k1);
  });

  it('guards clipboard polling against non-text formats, 5MB strings, and unbounded appCopiedTexts growth', () => {
    expect(hasPlainTextFormat(['image/png'])).toBe(false);
    expect(hasPlainTextFormat(['text/html', 'text/plain'])).toBe(true);
    expect(hasPlainTextFormat(['text/plain;charset=utf-8'])).toBe(true);

    // 5MB clipboard string produces a tiny fingerprint and a 16KB scan sample
    const fiveMb = 'x'.repeat(5 * 1024 * 1024);
    const fp = getClipboardFingerprint(fiveMb);
    expect(fp.length).toBeLessThan(400);
    expect(fp).not.toBe(getClipboardFingerprint(fiveMb + 'y'));

    const sample = getClipboardScanSample(fiveMb);
    expect(sample.length).toBe(MAX_CLIPBOARD_SCAN_CHARS);

    // appCopiedTexts does not grow when watcher is OFF
    const copied = new Set<string>();
    for (let i = 0; i < 200; i++) {
      recordAppCopiedText(copied, `https://youtu.be/vid_${i}`, false);
    }
    expect(copied.size).toBe(0);

    // When watcher is ON, caps at 50 entries with FIFO eviction
    for (let i = 0; i < 80; i++) {
      recordAppCopiedText(copied, `https://youtu.be/vid_${i}`, true);
    }
    expect(copied.size).toBe(MAX_APP_COPIED_TEXTS);
    expect(copied.has('https://youtu.be/vid_0')).toBe(false);
    expect(copied.has('https://youtu.be/vid_29')).toBe(false);
    expect(copied.has('https://youtu.be/vid_30')).toBe(true);
    expect(copied.has('https://youtu.be/vid_79')).toBe(true);
  });
});
