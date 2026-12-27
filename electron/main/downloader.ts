import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { promisify } from 'node:util';
import type {
  AppSettings,
  AudioBitrate,
  AudioFormat,
  DownloadJob,
  DownloadOptions,
  VideoContainer,
} from '../../shared/types';
import {
  formatClipTimestamp,
  isDirectMediaUrl,
  parseClipTimestamp,
  sanitizeFilename,
} from '../../shared/urlUtils';
import { killProcessTree, resolveBinary } from './binaries';
import {
  cleanupTempCookieFile,
  getSiphonSessionCookieHeader,
  isCookieAccessError,
  resolveCookieArgs,
} from './cookies';
import { matchMusicTrackToYoutube } from './musicResolver';
import { DEFAULT_USER_AGENT } from './sniffer';

const execFileAsync = promisify(execFile);

interface ActiveJobHandle {
  jobId: string;
  abortController: AbortController;
  child?: ChildProcess;
  tempDir: string;
  canceled: boolean;
}

export interface DownloadExecutorCallbacks {
  onJobUpdated: (job: DownloadJob) => void;
  onJobFinished?: (job: DownloadJob) => void;
}

const PROGRESS_MARKER = 'SIPHON_PROG|';
const RANGED_HTTP_THRESHOLD_BYTES = 4 * 1024 * 1024;
const RANGED_HTTP_CONCURRENCY = 8;
const MAX_JOB_TRACE_LOG = 60;

function appendTraceLine(traceLog: string[], line: string): void {
  traceLog.push(line);
  if (traceLog.length > MAX_JOB_TRACE_LOG) {
    traceLog.splice(0, traceLog.length - MAX_JOB_TRACE_LOG);
  }
}

function getUniqueFilePath(dir: string, baseName: string, ext: string): string {
  const cleanExt = ext.replace(/^\./, '');
  let candidate = path.join(dir, `${baseName}.${cleanExt}`);
  let n = 2;
  while (fs.existsSync(candidate)) {
    candidate = path.join(dir, `${baseName} (${n}).${cleanExt}`);
    n++;
  }
  return candidate;
}

export async function moveFileSafe(src: string, dest: string): Promise<void> {
  // Retry atomic rename briefly for transient Windows AV/indexer locks before async copy fallback
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      await fsp.rename(src, dest);
      return;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if ((code === 'EPERM' || code === 'EBUSY' || code === 'EACCES') && attempt < 2) {
        await new Promise((r) => setTimeout(r, 40 * (attempt + 1)));
        continue;
      }
      break;
    }
  }
  await fsp.copyFile(src, dest);
  try {
    await fsp.unlink(src);
  } catch {
    // ignore
  }
}

function getFfmpegAudioCodecArgs(format: AudioFormat, bitrate: AudioBitrate): string[] {
  switch (format) {
    case 'mp3':
      return ['-c:a', 'libmp3lame', '-b:a', bitrate];
    case 'm4a':
      return ['-c:a', 'aac', '-b:a', bitrate];
    case 'opus':
      return ['-c:a', 'libopus', '-b:a', bitrate];
    case 'flac':
      return ['-c:a', 'flac'];
    case 'wav':
      return ['-c:a', 'pcm_s16le'];
  }
}

export function canStreamCopyAudio(
  sourceAudioCodec: string | undefined,
  targetFormat: AudioFormat
): boolean {
  if (!sourceAudioCodec) return false;
  const codec = sourceAudioCodec.toLowerCase();
  switch (targetFormat) {
    case 'm4a':
      return codec === 'aac' || codec === 'alac';
    case 'opus':
      return codec === 'opus';
    case 'mp3':
      return codec === 'mp3';
    case 'flac':
      return codec === 'flac';
    case 'wav':
      return codec === 'pcm_s16le';
    default:
      return false;
  }
}

export function buildSinglePassSplitArgs(params: {
  inputPath: string;
  videoOutPath: string;
  audioOutPath: string;
  audioFormat: AudioFormat;
  audioBitrate: AudioBitrate;
  sourceAudioCodec?: string;
  trimInputArgs?: string[];
  forceAudioReencode?: boolean;
  forceVideoTranscode?: boolean;
}): { args: string[]; audioCopied: boolean } {
  const audioCopied =
    !params.forceAudioReencode &&
    canStreamCopyAudio(params.sourceAudioCodec, params.audioFormat);

  const videoArgs = params.forceVideoTranscode
    ? [
        '-map',
        '0:v:0',
        '-c:v',
        'libx264',
        '-crf',
        '18',
        '-preset',
        'veryfast',
        '-pix_fmt',
        'yuv420p',
        '-an',
        params.videoOutPath,
      ]
    : ['-map', '0:v:0', '-c:v', 'copy', '-an', params.videoOutPath];

  const audioCodecArgs = audioCopied
    ? ['-c:a', 'copy']
    : getFfmpegAudioCodecArgs(params.audioFormat, params.audioBitrate);
  const audioArgs = ['-map', '0:a:0', ...audioCodecArgs, '-vn', params.audioOutPath];

  return {
    args: ['-y', ...(params.trimInputArgs || []), '-i', params.inputPath, ...videoArgs, ...audioArgs],
    audioCopied,
  };
}

function quoteShlexDouble(val: string): string {
  const clean = val.replace(/[\r\n\0]+/g, ' ').trim();
  const escaped = clean.replace(/([\\"])/g, '\\$1');
  return `"${escaped}"`;
}

export function buildYtDlpMetadataPostprocessorArg(
  track: string | undefined,
  artist: string | undefined
): string | null {
  const parts: string[] = [];
  if (track && track.trim()) {
    parts.push(`-metadata ${quoteShlexDouble(`title=${track.trim()}`)}`);
  }
  if (artist && artist.trim()) {
    parts.push(`-metadata ${quoteShlexDouble(`artist=${artist.trim()}`)}`);
  }
  if (parts.length === 0) return null;
  return `ffmpeg:${parts.join(' ')}`;
}

export function buildSeparateFormatSelector(options: DownloadOptions): string {
  const videoSel = buildVideoFormatSelector(options, true);
  let audioSel = 'bestaudio/best';
  if (options.audioFormat === 'm4a') {
    audioSel = 'bestaudio[ext=m4a]/bestaudio/best';
  } else if (options.audioFormat === 'opus') {
    audioSel = 'bestaudio[acodec=opus]/bestaudio/best';
  }
  return `${videoSel},${audioSel}`;
}

function buildVideoFormatSelector(options: DownloadOptions, videoOnlyPreferred: boolean): string {
  const h = options.resolution !== 'best' ? Number(options.resolution) : null;

  if (options.specificFormatId && !options.specificFormatId.startsWith('direct-') && !options.specificFormatId.startsWith('sniffed-') && !options.specificFormatId.startsWith('hls-')) {
    if (videoOnlyPreferred) return `${options.specificFormatId}/bestvideo/best`;
    return `${options.specificFormatId}+bestaudio/${options.specificFormatId}/best`;
  }

  if (videoOnlyPreferred) {
    return h
      ? `bestvideo[height<=${h}]/best[height<=${h}]/best`
      : 'bestvideo/best';
  }

  return h
    ? `bestvideo[height<=${h}]+bestaudio/best[height<=${h}]/best`
    : 'bestvideo+bestaudio/best';
}

function listMediaFilesInDir(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => !f.endsWith('.part') && !f.endsWith('.ytdl') && !f.endsWith('.temp') && !f.endsWith('.webp') && !f.endsWith('.jpg') && !f.endsWith('.png'))
    .map((f) => path.join(dir, f))
    .filter((p) => {
      try {
        return fs.statSync(p).isFile();
      } catch {
        return false;
      }
    })
    .sort((a, b) => fs.statSync(b).size - fs.statSync(a).size);
}

function listSubtitleFilesInDir(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => /\.(srt|vtt|ass)$/i.test(f))
    .map((f) => path.join(dir, f));
}

interface MediaStreamProbe {
  hasVideo: boolean;
  hasAudio: boolean;
  videoCodec?: string;
  audioCodec?: string;
}

async function probeHasStreams(
  ffprobePath: string,
  filePath: string
): Promise<MediaStreamProbe> {
  try {
    const { stdout } = await execFileAsync(
      ffprobePath,
      ['-v', 'quiet', '-print_format', 'json', '-show_streams', filePath],
      { timeout: 10_000, windowsHide: true }
    );
    const parsed = JSON.parse(stdout) as {
      streams?: Array<{ codec_type?: string; codec_name?: string }>;
    };
    const streams = parsed.streams || [];
    const videoStream = streams.find((s) => s.codec_type === 'video');
    const audioStream = streams.find((s) => s.codec_type === 'audio');
    return {
      hasVideo: Boolean(videoStream),
      hasAudio: Boolean(audioStream),
      videoCodec: videoStream?.codec_name,
      audioCodec: audioStream?.codec_name,
    };
  } catch {
    return { hasVideo: true, hasAudio: true };
  }
}

export class DownloadExecutor {
  private active = new Map<string, ActiveJobHandle>();
  private callbacks: DownloadExecutorCallbacks;

  constructor(callbacks: DownloadExecutorCallbacks) {
    this.callbacks = callbacks;
  }

  public getActiveCount(): number {
    return this.active.size;
  }

  public isRunning(jobId: string): boolean {
    return this.active.has(jobId);
  }

  public async cancelJob(jobId: string): Promise<void> {
    const handle = this.active.get(jobId);
    if (!handle) return;
    handle.canceled = true;
    handle.abortController.abort();
    if (handle.child?.pid) {
      await killProcessTree(handle.child.pid);
    }
    await this.cleanupTempDir(handle.tempDir);
  }

  public async cancelAll(): Promise<void> {
    await Promise.all(Array.from(this.active.keys()).map((id) => this.cancelJob(id)));
  }

  private async cleanupTempDir(tempDir: string): Promise<void> {
    try {
      await fsp.rm(tempDir, { recursive: true, force: true });
    } catch {
      // Retry shortly on Windows file handle release
      setTimeout(() => {
        fsp.rm(tempDir, { recursive: true, force: true }).catch(() => {});
      }, 900);
    }
  }

  private runFfmpeg(
    ffmpegPath: string,
    args: string[],
    handle: ActiveJobHandle,
    log: (m: string) => void
  ): Promise<void> {
    return new Promise((resolve, reject) => {
      if (handle.canceled) {
        reject(new Error('Canceled'));
        return;
      }
      const child = spawn(ffmpegPath, args, {
        windowsHide: true,
        stdio: ['ignore', 'ignore', 'pipe'],
      });
      handle.child = child;
      let errBuf = '';
      child.stderr.on('data', (d: Buffer) => {
        errBuf += d.toString('utf8');
        if (errBuf.length > 4000) errBuf = errBuf.slice(-4000);
      });
      child.on('error', (err) => reject(err));
      child.on('close', (code) => {
        if (handle.canceled) {
          reject(new Error('Canceled'));
        } else if (code === 0) {
          resolve();
        } else {
          const lastLine = errBuf.trim().split(/\r?\n/).slice(-3).join(' | ');
          log(`[ffmpeg] Exited ${code}: ${lastLine}`);
          reject(new Error(`FFmpeg failed (code ${code}): ${lastLine}`));
        }
      });
    });
  }

  private runYtDlp(
    ytDlpPath: string,
    args: string[],
    handle: ActiveJobHandle,
    job: DownloadJob,
    progressScale: { offset: number; span: number },
    log: (m: string) => void
  ): Promise<{ ok: boolean; stderr: string; ffmpegPostprocessorRan: boolean }> {
    return new Promise((resolve) => {
      if (handle.canceled) {
        resolve({ ok: false, stderr: 'Canceled', ffmpegPostprocessorRan: false });
        return;
      }
      const child = spawn(ytDlpPath, args, {
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      handle.child = child;

      let stderr = '';
      let stdoutRemainder = '';
      let ffmpegPostprocessorRan = false;
      const MAX_STDOUT_REMAINDER = 16_384;

      const parseLine = (line: string) => {
        const trimmed = line.trim();
        if (!trimmed) return;
        if (trimmed.startsWith(PROGRESS_MARKER)) {
          const parts = trimmed.slice(PROGRESS_MARKER.length).split('|');
          const downloaded = Number(parts[0]);
          const totalExact = Number(parts[1]);
          const totalEst = Number(parts[2]);
          const speed = Number(parts[3]);
          const eta = Number(parts[4]);
          const pctStr = parts[5] || '';
          const total = Number.isFinite(totalExact) && totalExact > 0
            ? totalExact
            : Number.isFinite(totalEst) && totalEst > 0
              ? totalEst
              : undefined;

          let rawPct = 0;
          if (Number.isFinite(downloaded) && total) {
            rawPct = Math.max(0, Math.min(100, (downloaded / total) * 100));
          } else {
            const m = pctStr.match(/([\d.]+)%/);
            if (m) rawPct = Math.max(0, Math.min(100, Number(m[1])));
          }

          job.progress = Math.min(99, Math.round((progressScale.offset + (rawPct / 100) * progressScale.span) * 10) / 10);
          if (Number.isFinite(speed) && speed > 0) job.speedBytesPerSec = speed;
          if (Number.isFinite(eta) && eta >= 0) job.etaSeconds = eta;
          if (Number.isFinite(downloaded) && downloaded >= 0) job.downloadedBytes = downloaded;
          if (total) job.totalBytes = total;
          this.callbacks.onJobUpdated({ ...job });
        } else if (/^\[Merger\]|^\[ExtractAudio\]|^\[VideoRemuxer\]|^\[Metadata\]|^\[EmbedThumbnail\]/i.test(trimmed)) {
          if (
            /^\[ExtractAudio\]\s+Destination:/i.test(trimmed) ||
            /^\[Metadata\]\s+Adding metadata/i.test(trimmed) ||
            /^\[EmbedThumbnail\]\s+ffmpeg:/i.test(trimmed)
          ) {
            ffmpegPostprocessorRan = true;
          }
          job.status = job.options.outputMode === 'separate' ? 'splitting' : 'muxing';
          job.phaseLabel = trimmed.replace(/^\[[^\]]+\]\s*/, '').slice(0, 64) || 'Processing media...';
          log(trimmed);
          this.callbacks.onJobUpdated({ ...job });
        }
      };

      child.stdout.on('data', (chunk: Buffer) => {
        stdoutRemainder += chunk.toString('utf8');
        const lines = stdoutRemainder.split(/\r?\n|\r/);
        stdoutRemainder = lines.pop() || '';
        if (stdoutRemainder.length > MAX_STDOUT_REMAINDER) {
          stdoutRemainder = stdoutRemainder.slice(-MAX_STDOUT_REMAINDER);
        }
        for (const l of lines) parseLine(l);
      });

      child.stderr.on('data', (chunk: Buffer) => {
        const txt = chunk.toString('utf8');
        stderr += txt;
        if (stderr.length > 6000) stderr = stderr.slice(-6000);
      });

      child.on('error', (err) => {
        resolve({ ok: false, stderr: err.message, ffmpegPostprocessorRan });
      });

      child.on('close', (code) => {
        if (stdoutRemainder) parseLine(stdoutRemainder);
        if (handle.canceled) {
          resolve({ ok: false, stderr: 'Canceled', ffmpegPostprocessorRan });
        } else {
          resolve({ ok: code === 0, stderr, ffmpegPostprocessorRan });
        }
      });
    });
  }

  /**
   * Direct HTTP streaming download with automatic 8-connection ranged parallelization for
   * >= 4 MB files on servers supporting Accept-Ranges: bytes, falling back cleanly to
   * single-stream fetch when range requests are unavailable or rejected.
   */
  private async downloadDirectHttp(
    url: string,
    destPath: string,
    handle: ActiveJobHandle,
    job: DownloadJob,
    settings: AppSettings,
    progressScale: { offset: number; span: number }
  ): Promise<void> {
    const headers: Record<string, string> = {
      'User-Agent': job.userAgent || DEFAULT_USER_AGENT,
    };
    if (job.referer) headers['Referer'] = job.referer;
    if (settings.cookieSource === 'siphon-session') {
      const cookieHdr = await getSiphonSessionCookieHeader(url);
      if (cookieHdr) headers['Cookie'] = cookieHdr;
    }
    if (job.headers) Object.assign(headers, job.headers);

    // Probe byte-range capability with a short timeout; failure silently falls back to single stream
    let rangedTotal: number | null = null;
    try {
      const headCtrl = new AbortController();
      const headTimer = setTimeout(() => headCtrl.abort(), 3000);
      const onParentAbort = () => headCtrl.abort();
      handle.abortController.signal.addEventListener('abort', onParentAbort, { once: true });
      try {
        const headRes = await fetch(url, {
          method: 'HEAD',
          headers,
          redirect: 'follow',
          signal: headCtrl.signal,
        });
        if (headRes.ok) {
          const acceptRanges = (headRes.headers.get('accept-ranges') || '').toLowerCase();
          const len = Number(headRes.headers.get('content-length') || '0');
          if (acceptRanges.includes('bytes') && Number.isFinite(len) && len >= RANGED_HTTP_THRESHOLD_BYTES) {
            rangedTotal = len;
          }
        }
      } finally {
        clearTimeout(headTimer);
        handle.abortController.signal.removeEventListener('abort', onParentAbort);
      }
    } catch {
      if (handle.canceled) throw new Error('Canceled');
    }

    if (rangedTotal !== null) {
      const ok = await this.downloadDirectHttpRanged(url, destPath, rangedTotal, headers, handle, job, progressScale);
      if (ok) return;
      if (handle.canceled) throw new Error('Canceled');
    }

    const res = await fetch(url, {
      headers,
      redirect: 'follow',
      signal: handle.abortController.signal,
    });
    if (!res.ok || !res.body) {
      throw new Error(`HTTP ${res.status} ${res.statusText}`);
    }

    const totalHeader = res.headers.get('content-length');
    const total = totalHeader ? Number(totalHeader) : undefined;
    const outStream = fs.createWriteStream(destPath, { highWaterMark: 256 * 1024 });
    const reader = res.body.getReader();

    let downloaded = 0;
    let lastEmit = Date.now();
    let lastBytes = 0;

    try {
      while (true) {
        if (handle.canceled) throw new Error('Canceled');
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          downloaded += value.byteLength;
          if (!outStream.write(value)) {
            await new Promise<void>((r) => outStream.once('drain', r));
          }
          const now = Date.now();
          if (now - lastEmit >= 180) {
            const dt = (now - lastEmit) / 1000;
            const speed = dt > 0 ? (downloaded - lastBytes) / dt : 0;
            const rawPct = total && total > 0 ? Math.min(100, (downloaded / total) * 100) : 50;
            job.progress = Math.min(99, Math.round((progressScale.offset + (rawPct / 100) * progressScale.span) * 10) / 10);
            job.downloadedBytes = downloaded;
            if (total) job.totalBytes = total;
            job.speedBytesPerSec = speed;
            job.etaSeconds = total && speed > 0 ? (total - downloaded) / speed : undefined;
            this.callbacks.onJobUpdated({ ...job });
            lastEmit = now;
            lastBytes = downloaded;
          }
        }
      }
      await new Promise<void>((resolve, reject) => {
        outStream.end(() => resolve());
        outStream.on('error', reject);
      });
    } catch (err) {
      outStream.destroy();
      throw err;
    }
  }

  private async downloadDirectHttpRanged(
    url: string,
    destPath: string,
    total: number,
    headers: Record<string, string>,
    handle: ActiveJobHandle,
    job: DownloadJob,
    progressScale: { offset: number; span: number }
  ): Promise<boolean> {
    const parts = Math.min(RANGED_HTTP_CONCURRENCY, Math.max(2, Math.floor(total / (512 * 1024))));
    const partSize = Math.ceil(total / parts);
    const fh = await fsp.open(destPath, 'w');
    let downloaded = 0;
    let lastEmit = Date.now();
    let lastBytes = 0;
    const rangeCtrl = new AbortController();
    const onParentAbort = () => rangeCtrl.abort();
    handle.abortController.signal.addEventListener('abort', onParentAbort, { once: true });

    try {
      await fh.truncate(total);
      job.totalBytes = total;

      const emitProgress = () => {
        const now = Date.now();
        if (now - lastEmit < 180) return;
        const dt = (now - lastEmit) / 1000;
        const speed = dt > 0 ? (downloaded - lastBytes) / dt : 0;
        const rawPct = total > 0 ? Math.min(100, (downloaded / total) * 100) : 50;
        job.progress = Math.min(99, Math.round((progressScale.offset + (rawPct / 100) * progressScale.span) * 10) / 10);
        job.downloadedBytes = downloaded;
        job.speedBytesPerSec = speed;
        job.etaSeconds = speed > 0 ? Math.max(0, (total - downloaded) / speed) : undefined;
        this.callbacks.onJobUpdated({ ...job });
        lastEmit = now;
        lastBytes = downloaded;
      };

      let fallbackRequired = false;
      const downloadSlice = async (start: number, end: number): Promise<void> => {
        let pos = start;
        for (let attempt = 0; attempt < 3; attempt++) {
          if (handle.canceled || rangeCtrl.signal.aborted) throw new Error('Canceled');
          try {
            const res = await fetch(url, {
              headers: { ...headers, Range: `bytes=${pos}-${end}` },
              redirect: 'follow',
              signal: rangeCtrl.signal,
            });
            if (res.status !== 206 || !res.body) {
              fallbackRequired = true;
              rangeCtrl.abort();
              return;
            }
            const reader = res.body.getReader();
            while (true) {
              if (handle.canceled || rangeCtrl.signal.aborted) {
                await reader.cancel().catch(() => {});
                throw new Error('Canceled');
              }
              const { done, value } = await reader.read();
              if (done) break;
              if (value && value.byteLength > 0) {
                const maxWritable = end - pos + 1;
                const slice = value.byteLength > maxWritable ? value.subarray(0, maxWritable) : value;
                if (slice.byteLength > 0) {
                  await fh.write(slice, 0, slice.byteLength, pos);
                  pos += slice.byteLength;
                  downloaded += slice.byteLength;
                  emitProgress();
                }
                if (pos > end) {
                  await reader.cancel().catch(() => {});
                  break;
                }
              }
            }
            if (pos > end) return;
            throw new Error(`Truncated range slice (${pos - 1} < ${end})`);
          } catch (err) {
            if (handle.canceled || fallbackRequired) throw err;
            if (attempt >= 2) throw err;
            await new Promise((r) => setTimeout(r, 150 * (attempt + 1)));
          }
        }
      };

      const tasks: Promise<void>[] = [];
      for (let i = 0; i < parts; i++) {
        const start = i * partSize;
        const end = Math.min(total - 1, start + partSize - 1);
        if (start <= end) tasks.push(downloadSlice(start, end));
      }

      await Promise.all(tasks);
      if (fallbackRequired) {
        await fh.close().catch(() => {});
        await fsp.unlink(destPath).catch(() => {});
        return false;
      }
      await fh.close();
      return true;
    } catch {
      await fh.close().catch(() => {});
      await fsp.unlink(destPath).catch(() => {});
      if (handle.canceled) throw new Error('Canceled');
      return false;
    } finally {
      handle.abortController.signal.removeEventListener('abort', onParentAbort);
    }
  }

  public async executeJob(job: DownloadJob, settings: AppSettings): Promise<void> {
    const [ytBin, ffBin, fpBin] = await Promise.all([
      resolveBinary('yt-dlp'),
      resolveBinary('ffmpeg'),
      resolveBinary('ffprobe'),
    ]);

    const baseOutputDir = job.options.perSiteSubfolder
      ? path.join(settings.downloadDir, sanitizeFilename(job.platform, 40))
      : settings.downloadDir;

    fs.mkdirSync(baseOutputDir, { recursive: true });
    const tempDir = path.join(baseOutputDir, `.siphon-tmp-${job.id}`);
    fs.mkdirSync(tempDir, { recursive: true });

    const handle: ActiveJobHandle = {
      jobId: job.id,
      abortController: new AbortController(),
      tempDir,
      canceled: false,
    };
    this.active.set(job.id, handle);

    const log = (msg: string) => {
      appendTraceLine(job.traceLog, msg);
      this.callbacks.onJobUpdated({ ...job });
    };

    const trimStartSec = parseClipTimestamp(job.options.clipStart);
    const trimEndSec = parseClipTimestamp(job.options.clipEnd);
    const hasTrim =
      (trimStartSec !== null && trimStartSec > 0) ||
      (trimEndSec !== null && (trimStartSec === null || trimEndSec > trimStartSec));
    const trimTag = hasTrim
      ? ` [${trimStartSec !== null ? formatClipTimestamp(trimStartSec).replace(/:/g, '.') : '0.00'}-${
          trimEndSec !== null ? formatClipTimestamp(trimEndSec).replace(/:/g, '.') : 'end'
        }]`
      : '';
    const safeTitle = sanitizeFilename(`${job.title || 'video'}${trimTag}`, 110);
    const resTag = job.options.resolution === 'best' ? 'best' : `${job.options.resolution}p`;
    const ffmpegDir = path.dirname(ffBin.path);

    const buildYtTrimArgs = (): string[] => {
      if (!hasTrim) return [];
      const startStr = trimStartSec !== null ? String(trimStartSec) : '0';
      const endStr = trimEndSec !== null ? String(trimEndSec) : 'inf';
      return ['--download-sections', `*${startStr}-${endStr}`, '--force-keyframes-at-cuts'];
    };

    const buildFfmpegTrimInputArgs = (): string[] => {
      if (!hasTrim) return [];
      const args: string[] = [];
      if (trimStartSec !== null && trimStartSec > 0) args.push('-ss', String(trimStartSec));
      if (trimEndSec !== null) args.push('-to', String(trimEndSec));
      return args;
    };

    const parseMusicTrackAndArtist = (): { track?: string; artist?: string } => {
      if (job.platform !== 'Spotify' && job.platform !== 'Apple Music') return {};
      const parts = job.title.split(' - ');
      const artist = parts.length > 1 ? parts[0].trim() : (job.uploader || '').trim();
      const track = parts.length > 1 ? parts.slice(1).join(' - ').trim() : job.title.trim();
      return {
        track: track || undefined,
        artist: artist || undefined,
      };
    };

    const buildMusicMetadataArgs = (): string[] => {
      const { track, artist } = parseMusicTrackAndArtist();
      const args: string[] = [];
      if (track) args.push('-metadata', `title=${track}`);
      if (artist) args.push('-metadata', `artist=${artist}`);
      return args;
    };

    const runStripAudioVideoCopy = async (
      inputPath: string,
      outPath: string,
      extraInputArgs: string[] = []
    ): Promise<void> => {
      try {
        await this.runFfmpeg(
          ffBin.path,
          ['-y', ...extraInputArgs, '-i', inputPath, '-c:v', 'copy', '-an', outPath],
          handle,
          log
        );
      } catch (copyErr) {
        if (handle.canceled) throw copyErr;
        log('[FFmpeg] Stream copy incompatible with container; transcoding cleanly to H.264');
        await this.runFfmpeg(
          ffBin.path,
          [
            '-y',
            ...extraInputArgs,
            '-i',
            inputPath,
            '-c:v',
            'libx264',
            '-crf',
            '18',
            '-preset',
            'veryfast',
            '-pix_fmt',
            'yuv420p',
            '-an',
            outPath,
          ],
          handle,
          log
        );
      }
    };

    const runAudioExtractWithCopyFastPath = async (
      inputPath: string,
      outPath: string,
      audExt: AudioFormat,
      sourceAudioCodec: string | undefined,
      extraInputArgs: string[] = []
    ): Promise<void> => {
      if (canStreamCopyAudio(sourceAudioCodec, audExt)) {
        try {
          await this.runFfmpeg(
            ffBin.path,
            ['-y', ...extraInputArgs, '-i', inputPath, '-vn', '-c:a', 'copy', outPath],
            handle,
            log
          );
          return;
        } catch (copyErr) {
          if (handle.canceled) throw copyErr;
          log('[FFmpeg] Audio stream copy incompatible; re-encoding cleanly.');
        }
      }
      await this.runFfmpeg(
        ffBin.path,
        [
          '-y',
          ...extraInputArgs,
          '-i',
          inputPath,
          '-vn',
          ...getFfmpegAudioCodecArgs(audExt, job.options.audioBitrate),
          outPath,
        ],
        handle,
        log
      );
    };

    const runSplitVideoAndAudio = async (
      inputPath: string,
      videoOutPath: string,
      audioOutPath: string,
      audExt: AudioFormat,
      sourceAudioCodec: string | undefined,
      extraInputArgs: string[] = []
    ): Promise<void> => {
      const { args, audioCopied } = buildSinglePassSplitArgs({
        inputPath,
        videoOutPath,
        audioOutPath,
        audioFormat: audExt,
        audioBitrate: job.options.audioBitrate,
        sourceAudioCodec,
        trimInputArgs: extraInputArgs,
      });
      try {
        if (audioCopied) {
          log(`[Split] Single-pass lossless stream copy (video + ${sourceAudioCodec} -> ${audExt}).`);
        } else {
          log(`[Split] Single-pass multi-output demux (video copy + ${audExt} audio).`);
        }
        await this.runFfmpeg(ffBin.path, args, handle, log);
      } catch (singlePassErr) {
        if (handle.canceled) throw singlePassErr;
        log('[Split] Single-pass split fell back to safe two-step extraction.');
        await runStripAudioVideoCopy(inputPath, videoOutPath, extraInputArgs);
        await this.runFfmpeg(
          ffBin.path,
          [
            '-y',
            ...extraInputArgs,
            '-i',
            inputPath,
            '-vn',
            ...getFfmpegAudioCodecArgs(audExt, job.options.audioBitrate),
            audioOutPath,
          ],
          handle,
          log
        );
      }
    };

    const tempCookieFiles: string[] = [];

    const commonYtArgs = async (
      useCookies: boolean
    ): Promise<{ args: string[]; tempCookieFile?: string }> => {
      const cookieRes = useCookies
        ? await resolveCookieArgs(settings.cookieSource, settings.cookiesFilePath)
        : { ytDlpArgs: [] as string[], tempFileToCleanup: undefined };
      if (cookieRes.tempFileToCleanup) {
        tempCookieFiles.push(cookieRes.tempFileToCleanup);
      }
      const args = [
        '--no-playlist',
        '--no-warnings',
        '--newline',
        '--retries',
        '3',
        '--fragment-retries',
        '3',
        '--concurrent-fragments',
        '4',
        '--progress-template',
        `download:${PROGRESS_MARKER}%(progress.downloaded_bytes)s|%(progress.total_bytes)s|%(progress.total_bytes_estimate)s|%(progress.speed)s|%(progress.eta)s|%(progress._percent_str)s`,
        ...cookieRes.ytDlpArgs,
      ];
      if (ffBin.exists) {
        args.push('--ffmpeg-location', ffmpegDir);
      }
      if (job.referer) {
        args.push('--referer', job.referer);
      }
      if (job.userAgent) {
        args.push('--user-agent', job.userAgent);
      }
      const ytTrim = buildYtTrimArgs();
      if (ytTrim.length > 0) {
        args.push(...ytTrim);
      }
      return { args, tempCookieFile: cookieRes.tempFileToCleanup };
    };

    const runYtWithCookieFallback = async (
      extraArgs: string[],
      scale: { offset: number; span: number }
    ): Promise<{ ffmpegPostprocessorRan: boolean }> => {
      if (!ytBin.exists) throw new Error('yt-dlp binary not found.');
      const first = await commonYtArgs(settings.cookieSource !== 'none');
      let res: { ok: boolean; stderr: string; ffmpegPostprocessorRan: boolean };
      try {
        res = await this.runYtDlp(ytBin.path, [...first.args, ...extraArgs], handle, job, scale, log);
      } finally {
        cleanupTempCookieFile(first.tempCookieFile);
      }
      if (!res.ok && !handle.canceled && settings.cookieSource !== 'none' && isCookieAccessError(res.stderr)) {
        log(`[Download] Browser cookie DB locked; retrying cleanly without browser cookies.`);
        const fallback = await commonYtArgs(false);
        try {
          res = await this.runYtDlp(ytBin.path, [...fallback.args, ...extraArgs], handle, job, scale, log);
        } finally {
          cleanupTempCookieFile(fallback.tempCookieFile);
        }
      }
      if (!res.ok) {
        throw new Error(handle.canceled ? 'Canceled' : res.stderr.trim().split(/\r?\n/).pop() || 'Download failed');
      }
      return { ffmpegPostprocessorRan: res.ffmpegPostprocessorRan };
    };

    try {
      job.outputDir = baseOutputDir;
      job.startedAt = Date.now();
      job.progress = 0;
      job.error = undefined;

      // Lazy music resolution for Spotify / Apple Music playlist & album tracks
      if (job.downloadUrl.startsWith('siphon-music-match://')) {
        job.status = 'resolving';
        job.phaseLabel = 'Matching official YouTube Music audio...';
        this.callbacks.onJobUpdated({ ...job });
        const query = job.musicMatchQuery || decodeURIComponent(job.downloadUrl.slice('siphon-music-match://'.length));
        const matched = await matchMusicTrackToYoutube(query, job.duration, handle.abortController.signal, log);
        if (handle.canceled) throw new Error('Canceled');
        if (!matched) {
          throw new Error(`Could not find a matching audio stream for "${query}".`);
        }
        job.downloadUrl = matched.watchUrl;
      }

      const directInfo = isDirectMediaUrl(job.downloadUrl);
      const isDirectFile =
        directInfo.isDirect && (directInfo.kind === 'video' || directInfo.kind === 'audio');

      job.status = 'downloading';
      job.phaseLabel = 'Starting download...';
      this.callbacks.onJobUpdated({ ...job });

      // Never wrap pure audio sources (direct .mp3/.wav, Spotify, SoundCloud, Bandcamp) into .mp4 containers
      const isPureAudioSource =
        Boolean(job.isAudioOnly) &&
        (directInfo.kind === 'audio' ||
          job.platform === 'Spotify' ||
          job.platform === 'Apple Music' ||
          job.platform === 'SoundCloud' ||
          job.platform === 'Bandcamp' ||
          job.platform === 'Direct Audio');

      const mode =
        isPureAudioSource && job.options.outputMode === 'video+audio'
          ? 'audio-only'
          : job.options.outputMode;
      const producedPaths: string[] = [];

      // ============================================================
      // MODE 1: VIDEO + AUDIO (MUXED)
      // ============================================================
      if (mode === 'video+audio') {
        job.phaseLabel = `Downloading ${resTag} ${job.options.videoContainer.toUpperCase()}...`;
        this.callbacks.onJobUpdated({ ...job });

        if (isDirectFile) {
          const srcExt = (new URL(job.downloadUrl).pathname.split('.').pop() || 'mp4').toLowerCase().slice(0, 5);
          const rawPath = path.join(tempDir, `raw.${srcExt}`);
          await this.downloadDirectHttp(job.downloadUrl, rawPath, handle, job, settings, { offset: 0, span: 85 });

          const finalPath = getUniqueFilePath(baseOutputDir, safeTitle, job.options.videoContainer);
          if (!hasTrim && (srcExt === job.options.videoContainer || !ffBin.exists)) {
            await moveFileSafe(rawPath, finalPath);
          } else {
            job.status = 'muxing';
            job.phaseLabel = hasTrim
              ? `Trimming clip to ${job.options.videoContainer.toUpperCase()}...`
              : `Remuxing to ${job.options.videoContainer.toUpperCase()}...`;
            this.callbacks.onJobUpdated({ ...job });
            const trimArgs = buildFfmpegTrimInputArgs();
            await this.runFfmpeg(
              ffBin.path,
              ['-y', ...trimArgs, '-i', rawPath, '-c', 'copy', finalPath],
              handle,
              log
            );
          }
          producedPaths.push(finalPath);
          job.primaryFilePath = finalPath;
        } else {
          const outTemplate = path.join(tempDir, 'media.%(ext)s');
          const args = [
            '-f',
            buildVideoFormatSelector(job.options, false),
            '--merge-output-format',
            job.options.videoContainer,
            '-o',
            outTemplate,
          ];
          if (job.options.embedThumbnail && job.options.videoContainer !== 'webm') {
            args.push('--embed-thumbnail', '--add-metadata');
          }
          if (job.options.downloadSubtitles) {
            args.push('--write-subs', '--write-auto-subs', '--sub-langs', 'en.*,en', '--convert-subs', 'srt');
          }
          args.push(job.downloadUrl);

          await runYtWithCookieFallback(args, { offset: 0, span: 94 });
          const files = listMediaFilesInDir(tempDir);
          if (files.length === 0) throw new Error('yt-dlp finished but produced no output file.');
          const srcFile = files[0];
          const finalExt = path.extname(srcFile).slice(1) || job.options.videoContainer;
          const finalPath = getUniqueFilePath(baseOutputDir, safeTitle, finalExt);
          await moveFileSafe(srcFile, finalPath);
          producedPaths.push(finalPath);
          job.primaryFilePath = finalPath;

          // Move any downloaded subtitle files cleanly alongside the video
          for (const sub of listSubtitleFilesInDir(tempDir)) {
            const subExt = path.extname(sub).slice(1);
            const subDest = getUniqueFilePath(baseOutputDir, safeTitle, subExt);
            await moveFileSafe(sub, subDest);
            producedPaths.push(subDest);
          }
        }
      }

      // ============================================================
      // MODE 2: AUDIO ONLY (SOUND ONLY)
      // ============================================================
      else if (mode === 'audio-only') {
        const audioExt = job.options.audioFormat;
        job.phaseLabel = `Extracting audio (${audioExt.toUpperCase()} ${job.options.audioBitrate})...`;
        this.callbacks.onJobUpdated({ ...job });

        if (isDirectFile) {
          const srcExt = (new URL(job.downloadUrl).pathname.split('.').pop() || 'mp4').toLowerCase().slice(0, 5);
          const rawPath = path.join(tempDir, `raw.${srcExt}`);
          await this.downloadDirectHttp(job.downloadUrl, rawPath, handle, job, settings, { offset: 0, span: 75 });
          const finalPath = getUniqueFilePath(baseOutputDir, `${safeTitle} [audio]`, audioExt);
          if (!hasTrim && srcExt === audioExt) {
            await moveFileSafe(rawPath, finalPath);
          } else {
            if (!ffBin.exists) throw new Error('FFmpeg is required to convert direct media to audio.');
            job.status = 'muxing';
            job.phaseLabel = `Encoding ${audioExt.toUpperCase()} audio...`;
            this.callbacks.onJobUpdated({ ...job });
            await this.runFfmpeg(
              ffBin.path,
              [
                '-y',
                ...buildFfmpegTrimInputArgs(),
                '-i',
                rawPath,
                '-vn',
                ...getFfmpegAudioCodecArgs(audioExt, job.options.audioBitrate),
                ...buildMusicMetadataArgs(),
                finalPath,
              ],
              handle,
              log
            );
          }
          producedPaths.push(finalPath);
          job.primaryFilePath = finalPath;
          job.audioFilePath = finalPath;
        } else {
          const outTemplate = path.join(tempDir, 'audio.%(ext)s');
          const { track, artist } = parseMusicTrackAndArtist();
          const ytMetadataPpArg =
            audioExt !== 'wav' ? buildYtDlpMetadataPostprocessorArg(track, artist) : null;
          const args = [
            '-f',
            'bestaudio/best',
            '-x',
            '--audio-format',
            audioExt,
            '--audio-quality',
            job.options.audioBitrate,
            '-o',
            outTemplate,
          ];
          if (job.options.embedThumbnail && audioExt !== 'wav') {
            args.push('--embed-thumbnail', '--add-metadata');
          }
          if (ytMetadataPpArg) {
            args.push('--postprocessor-args', ytMetadataPpArg);
          }
          args.push(job.downloadUrl);

          const ytRes = await runYtWithCookieFallback(args, { offset: 0, span: 94 });
          const files = listMediaFilesInDir(tempDir);
          if (files.length === 0) throw new Error('Audio extraction produced no output file.');
          const srcFile = files[0];
          const finalExt = path.extname(srcFile).slice(1) || audioExt;
          const finalPath = getUniqueFilePath(baseOutputDir, `${safeTitle} [audio]`, finalExt);
          const musicMeta = buildMusicMetadataArgs();
          // Skip redundant full-file FFmpeg remux when yt-dlp already invoked FFmpeg with our metadata args
          if (
            musicMeta.length > 0 &&
            !ytRes.ffmpegPostprocessorRan &&
            ffBin.exists &&
            finalExt !== 'wav'
          ) {
            try {
              await this.runFfmpeg(
                ffBin.path,
                ['-y', '-i', srcFile, '-c', 'copy', ...musicMeta, finalPath],
                handle,
                log
              );
            } catch {
              await moveFileSafe(srcFile, finalPath);
            }
          } else {
            await moveFileSafe(srcFile, finalPath);
          }
          producedPaths.push(finalPath);
          job.primaryFilePath = finalPath;
          job.audioFilePath = finalPath;
        }
      }

      // ============================================================
      // MODE 3: SEPARATE VIDEO + AUDIO FILES
      // ============================================================
      else if (mode === 'separate') {
        if (!ffBin.exists) {
          throw new Error('FFmpeg is required to output separate video and audio tracks.');
        }
        const vidExt: VideoContainer = job.options.videoContainer;
        const audExt: AudioFormat = job.options.audioFormat;
        const videoOutPath = getUniqueFilePath(baseOutputDir, `${safeTitle} [${resTag} video]`, vidExt);
        const audioOutPath = getUniqueFilePath(baseOutputDir, `${safeTitle} [audio]`, audExt);

        if (isDirectFile) {
          // Single download -> single-pass split into pure video + pure audio
          const srcExt = (new URL(job.downloadUrl).pathname.split('.').pop() || 'mp4').toLowerCase().slice(0, 5);
          const rawPath = path.join(tempDir, `raw.${srcExt}`);
          job.phaseLabel = 'Downloading source stream for split...';
          this.callbacks.onJobUpdated({ ...job });
          await this.downloadDirectHttp(job.downloadUrl, rawPath, handle, job, settings, { offset: 0, span: 65 });

          job.status = 'splitting';
          job.phaseLabel = `Splitting video (${vidExt.toUpperCase()}) & audio (${audExt.toUpperCase()})...`;
          job.progress = 72;
          this.callbacks.onJobUpdated({ ...job });

          const directTrim = buildFfmpegTrimInputArgs();
          const streams = await probeHasStreams(fpBin.path, rawPath);
          if (streams.hasAudio) {
            await runSplitVideoAndAudio(
              rawPath,
              videoOutPath,
              audioOutPath,
              audExt,
              streams.audioCodec,
              directTrim
            );
            producedPaths.push(videoOutPath, audioOutPath);
            job.primaryFilePath = videoOutPath;
            job.audioFilePath = audioOutPath;
          } else {
            await runStripAudioVideoCopy(rawPath, videoOutPath, directTrim);
            log('[Split] Source video had no audio track; saved clean video file.');
            producedPaths.push(videoOutPath);
            job.primaryFilePath = videoOutPath;
          }
        } else {
          // Single multi-format yt-dlp invocation downloads both adaptive tracks (or single progressive file) in 1 boot
          const streamsTempDir = path.join(tempDir, 'streams');
          fs.mkdirSync(streamsTempDir, { recursive: true });

          job.phaseLabel = `Downloading ${resTag} video & ${audExt.toUpperCase()} audio tracks...`;
          this.callbacks.onJobUpdated({ ...job });

          await runYtWithCookieFallback(
            [
              '-f',
              buildSeparateFormatSelector(job.options),
              '-o',
              path.join(streamsTempDir, 'stream_%(format_id)s.%(ext)s'),
              job.downloadUrl,
            ],
            { offset: 0, span: 82 }
          );

          const downloadedFiles = listMediaFilesInDir(streamsTempDir);
          if (downloadedFiles.length === 0) throw new Error('Track download produced no file.');

          const probed = await Promise.all(
            downloadedFiles.map(async (filePath) => ({
              filePath,
              ext: path.extname(filePath).slice(1).toLowerCase(),
              streams: await probeHasStreams(fpBin.path, filePath),
            }))
          );

          const videoOnlyEntry = probed.find((p) => p.streams.hasVideo && !p.streams.hasAudio);
          const audioOnlyEntry = probed.find((p) => !p.streams.hasVideo && p.streams.hasAudio);
          const muxedEntry = probed.find((p) => p.streams.hasVideo && p.streams.hasAudio);

          job.status = 'splitting';
          job.progress = 86;
          this.callbacks.onJobUpdated({ ...job });

          if (videoOnlyEntry && audioOnlyEntry) {
            // Adaptive streams downloaded cleanly in a single yt-dlp boot!
            job.phaseLabel = `Finalizing ${vidExt.toUpperCase()} video & ${audExt.toUpperCase()} audio...`;
            this.callbacks.onJobUpdated({ ...job });

            if (videoOnlyEntry.ext === vidExt) {
              await moveFileSafe(videoOnlyEntry.filePath, videoOutPath);
            } else {
              await runStripAudioVideoCopy(videoOnlyEntry.filePath, videoOutPath);
            }
            producedPaths.push(videoOutPath);
            job.primaryFilePath = videoOutPath;

            if (
              audioOnlyEntry.ext === audExt &&
              canStreamCopyAudio(audioOnlyEntry.streams.audioCodec, audExt)
            ) {
              await moveFileSafe(audioOnlyEntry.filePath, audioOutPath);
            } else {
              await runAudioExtractWithCopyFastPath(
                audioOnlyEntry.filePath,
                audioOutPath,
                audExt,
                audioOnlyEntry.streams.audioCodec
              );
            }
            producedPaths.push(audioOutPath);
            job.audioFilePath = audioOutPath;
          } else if (muxedEntry) {
            // Progressive source (e.g. X/TikTok MP4) had muxed audio — single-pass demux!
            log('[Split] Progressive source detected; demuxing video & audio in a single pass.');
            job.phaseLabel = `Splitting video (${vidExt.toUpperCase()}) & audio (${audExt.toUpperCase()})...`;
            this.callbacks.onJobUpdated({ ...job });
            await runSplitVideoAndAudio(
              muxedEntry.filePath,
              videoOutPath,
              audioOutPath,
              audExt,
              muxedEntry.streams.audioCodec
            );
            producedPaths.push(videoOutPath, audioOutPath);
            job.primaryFilePath = videoOutPath;
            job.audioFilePath = audioOutPath;
          } else if (videoOnlyEntry) {
            // Rare fallback: only video-only stream returned — save video and fetch audio cleanly
            if (videoOnlyEntry.ext === vidExt) {
              await moveFileSafe(videoOnlyEntry.filePath, videoOutPath);
            } else {
              await runStripAudioVideoCopy(videoOnlyEntry.filePath, videoOutPath);
            }
            producedPaths.push(videoOutPath);
            job.primaryFilePath = videoOutPath;

            const audTempDir = path.join(tempDir, 'aud');
            fs.mkdirSync(audTempDir, { recursive: true });
            job.phaseLabel = `Downloading ${audExt.toUpperCase()} audio track...`;
            this.callbacks.onJobUpdated({ ...job });
            await runYtWithCookieFallback(
              [
                '-f',
                'bestaudio/best',
                '-x',
                '--audio-format',
                audExt,
                '--audio-quality',
                job.options.audioBitrate,
                '-o',
                path.join(audTempDir, 'audio.%(ext)s'),
                job.downloadUrl,
              ],
              { offset: 88, span: 10 }
            );
            const audFiles = listMediaFilesInDir(audTempDir);
            if (audFiles.length > 0) {
              const rawAudFile = audFiles[0];
              const actualAudExt = path.extname(rawAudFile).slice(1) || audExt;
              const cleanAudDest =
                actualAudExt === audExt
                  ? audioOutPath
                  : getUniqueFilePath(baseOutputDir, `${safeTitle} [audio]`, actualAudExt);
              await moveFileSafe(rawAudFile, cleanAudDest);
              producedPaths.push(cleanAudDest);
              job.audioFilePath = cleanAudDest;
            }
          } else {
            throw new Error('Downloaded track did not contain a valid video stream.');
          }
        }
      }

      // ============================================================
      // MODE 4: VIDEO ONLY (SILENT B-ROLL)
      // ============================================================
      else if (mode === 'video-only') {
        const vidExt = job.options.videoContainer;
        const finalPath = getUniqueFilePath(baseOutputDir, `${safeTitle} [${resTag} silent]`, vidExt);
        job.phaseLabel = `Downloading silent ${resTag} video...`;
        this.callbacks.onJobUpdated({ ...job });

        let rawVidFile: string;
        if (isDirectFile) {
          const srcExt = (new URL(job.downloadUrl).pathname.split('.').pop() || 'mp4').toLowerCase().slice(0, 5);
          rawVidFile = path.join(tempDir, `raw.${srcExt}`);
          await this.downloadDirectHttp(job.downloadUrl, rawVidFile, handle, job, settings, { offset: 0, span: 82 });
        } else {
          await runYtWithCookieFallback(
            [
              '-f',
              buildVideoFormatSelector(job.options, true),
              '--remux-video',
              vidExt,
              '-o',
              path.join(tempDir, 'silent.%(ext)s'),
              job.downloadUrl,
            ],
            { offset: 0, span: 85 }
          );
          const files = listMediaFilesInDir(tempDir);
          if (files.length === 0) throw new Error('Video-only download produced no file.');
          rawVidFile = files[0];
        }

        const streams = await probeHasStreams(fpBin.path, rawVidFile);
        const directTrim = isDirectFile ? buildFfmpegTrimInputArgs() : [];
        if ((streams.hasAudio || directTrim.length > 0) && ffBin.exists) {
          job.status = 'muxing';
          job.phaseLabel = directTrim.length > 0 ? 'Trimming & stripping audio track...' : 'Stripping audio track...';
          this.callbacks.onJobUpdated({ ...job });
          await runStripAudioVideoCopy(rawVidFile, finalPath, directTrim);
        } else {
          await moveFileSafe(rawVidFile, finalPath);
        }
        producedPaths.push(finalPath);
        job.primaryFilePath = finalPath;
      }

      if (handle.canceled) {
        job.status = 'canceled';
        job.phaseLabel = 'Canceled';
      } else {
        job.outputPaths = producedPaths;
        job.status = 'completed';
        job.progress = 100;
        job.speedBytesPerSec = undefined;
        job.etaSeconds = 0;
        job.phaseLabel =
          producedPaths.length > 1
            ? `Saved ${producedPaths.length} files`
            : `Saved ${path.basename(producedPaths[0] || '')}`;
        job.completedAt = Date.now();
      }
    } catch (err) {
      if (handle.canceled) {
        job.status = 'canceled';
        job.phaseLabel = 'Canceled';
        job.speedBytesPerSec = undefined;
        job.etaSeconds = undefined;
      } else {
        job.status = 'failed';
        job.error = err instanceof Error ? err.message : String(err);
        job.phaseLabel = 'Failed';
        job.speedBytesPerSec = undefined;
        job.etaSeconds = undefined;
        appendTraceLine(job.traceLog, `[Error] ${job.error}`);
      }
    } finally {
      this.active.delete(job.id);
      for (const f of tempCookieFiles) {
        cleanupTempCookieFile(f);
      }
      await this.cleanupTempDir(tempDir);
      this.callbacks.onJobUpdated({ ...job });
      this.callbacks.onJobFinished?.({ ...job });
    }
  }
}
