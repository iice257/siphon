import React from 'react';
import {
  ArrowClockwise,
  CheckCircle,
  Copy,
  FilmSlate,
  FolderOpen,
  GitFork,
  MusicNotes,
  Play,
  Scissors,
  SpeakerHigh,
  StopCircle,
  Trash,
  WarningCircle,
  XCircle,
} from '@phosphor-icons/react';
import type { DownloadJob } from '@shared/types';
import { formatBytes, formatDuration, formatEta, formatSpeed } from '@shared/urlUtils';
import { useVirtualWindow } from '@/lib/virtualList';

export const QUEUE_ROW_HEIGHT = 76;
export const QUEUE_OVERSCAN = 6;

interface QueueListProps {
  jobs: DownloadJob[];
  selectedJobId: string | null;
  onSelectJob: (id: string) => void;
  onCancel: (id: string) => void;
  onRetry: (id: string) => void;
  onRemove: (id: string) => void;
  onOpenFile: (path: string) => void;
  onRevealFolder: (path: string) => void;
  onCopyUrl: (url: string) => void;
  emptyTitle: string;
  emptySubtitle: string;
}

interface QueueRowProps {
  job: DownloadJob;
  index: number;
  isSelected: boolean;
  onSelectJob: (id: string) => void;
  onCancel: (id: string) => void;
  onRetry: (id: string) => void;
  onRemove: (id: string) => void;
  onOpenFile: (path: string) => void;
  onRevealFolder: (path: string) => void;
  onCopyUrl: (url: string) => void;
}

const ACTIVE_STATUSES = new Set(['queued', 'resolving', 'downloading', 'muxing', 'splitting']);

function outputModeTag(job: DownloadJob): string {
  const res = job.options.resolution === 'best' ? 'MAX' : `${job.options.resolution}p`;
  if (job.options.outputMode === 'audio-only') {
    return `${job.options.audioFormat.toUpperCase()} · ${job.options.audioBitrate}`;
  }
  if (job.options.outputMode === 'separate') {
    return `${res} ${job.options.videoContainer.toUpperCase()} + ${job.options.audioFormat.toUpperCase()}`;
  }
  if (job.options.outputMode === 'video-only') {
    return `${res} SILENT ${job.options.videoContainer.toUpperCase()}`;
  }
  return `${res} · ${job.options.videoContainer.toUpperCase()}`;
}

function areQueueRowPropsEqual(prev: QueueRowProps, next: QueueRowProps): boolean {
  if (
    prev.index !== next.index ||
    prev.isSelected !== next.isSelected ||
    prev.onSelectJob !== next.onSelectJob ||
    prev.onCancel !== next.onCancel ||
    prev.onRetry !== next.onRetry ||
    prev.onRemove !== next.onRemove ||
    prev.onOpenFile !== next.onOpenFile ||
    prev.onRevealFolder !== next.onRevealFolder ||
    prev.onCopyUrl !== next.onCopyUrl
  ) {
    return false;
  }

  const a = prev.job;
  const b = next.job;
  if (a === b) return true;

  return (
    a.id === b.id &&
    a.status === b.status &&
    a.title === b.title &&
    a.platform === b.platform &&
    a.thumbnail === b.thumbnail &&
    a.duration === b.duration &&
    a.phaseLabel === b.phaseLabel &&
    a.error === b.error &&
    a.progress === b.progress &&
    a.speedBytesPerSec === b.speedBytesPerSec &&
    a.etaSeconds === b.etaSeconds &&
    a.totalBytes === b.totalBytes &&
    a.tier === b.tier &&
    a.sourceUrl === b.sourceUrl &&
    a.primaryFilePath === b.primaryFilePath &&
    a.audioFilePath === b.audioFilePath &&
    a.outputPaths.length === b.outputPaths.length &&
    a.options.outputMode === b.options.outputMode &&
    a.options.resolution === b.options.resolution &&
    a.options.videoContainer === b.options.videoContainer &&
    a.options.audioFormat === b.options.audioFormat &&
    a.options.audioBitrate === b.options.audioBitrate &&
    a.options.clipStart === b.options.clipStart &&
    a.options.clipEnd === b.options.clipEnd
  );
}

const QueueRow = React.memo<QueueRowProps>(
  ({
    job,
    index,
    isSelected,
    onSelectJob,
    onCancel,
    onRetry,
    onRemove,
    onOpenFile,
    onRevealFolder,
    onCopyUrl,
  }) => {
    const isActive = ACTIVE_STATUSES.has(job.status);
    const isSplit = job.options.outputMode === 'separate';
    const isAudio = job.options.outputMode === 'audio-only';
    const hasTrim = Boolean(job.options.clipStart?.trim() || job.options.clipEnd?.trim());
    const hasSeparateAudioFile =
      isSplit && Boolean(job.audioFilePath && job.audioFilePath !== job.primaryFilePath);

    return (
      <div
        data-job-row={job.id}
        onClick={() => onSelectJob(job.id)}
        style={{ height: QUEUE_ROW_HEIGHT, contain: 'layout style' }}
        className={`group relative px-4 border-b border-white/[0.06] flex items-center gap-3.5 cursor-pointer transition-colors ${
          isSelected ? 'bg-[#FF541F]/[0.06]' : 'hover:bg-white/[0.022]'
        }`}
      >
        {/* Active selection hardware notch */}
        {isSelected && (
          <span className="absolute left-0 top-2 bottom-2 w-[2.5px] rounded-r bg-[#FF541F]" />
        )}

        {/* Precision Index */}
        <span className="font-mono text-[10px] text-[#4E4C48] w-4 shrink-0 hidden sm:inline select-none">
          {String(index + 1).padStart(2, '0')}
        </span>

        {/* Thumbnail */}
        <div className="w-[78px] h-[44px] rounded-lg overflow-hidden bg-[#060607] border border-white/[0.08] shrink-0 relative flex items-center justify-center">
          {job.thumbnail ? (
            <img
              src={job.thumbnail}
              alt=""
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover"
              loading="lazy"
            />
          ) : isAudio ? (
            <MusicNotes size={18} className="text-[#FF7447]/85" />
          ) : (
            <FilmSlate size={18} className="text-[#4E4C48]" />
          )}
          {job.duration !== undefined && job.duration > 0 && (
            <span className="absolute bottom-1 right-1 px-1 py-px rounded bg-black/85 font-mono text-[9px] text-[#F2F0EC]">
              {formatDuration(job.duration)}
            </span>
          )}
        </div>

        {/* Primary Title + Phase + Segmented Hardware Meter */}
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-[13px] font-medium text-[#F2F0EC] truncate">
              {job.title}
            </span>
            <span className="shrink-0 font-mono text-[9.5px] tracking-[0.03em] px-1.5 py-0.5 rounded bg-white/[0.04] border border-white/[0.08] text-[#A9A69E] inline-flex items-center gap-1">
              {isSplit && <GitFork size={10} className="text-[#FF7447]" />}
              {isAudio && <SpeakerHigh size={10} className="text-[#FF7447]" />}
              {outputModeTag(job)}
            </span>
            {hasTrim && (
              <span className="shrink-0 font-mono text-[9.5px] px-1.5 py-0.5 rounded bg-[#FF541F]/12 border border-[#FF541F]/30 text-[#FF8C66] inline-flex items-center gap-0.5">
                <Scissors size={9.5} />
                <span>TRIM</span>
              </span>
            )}
          </div>

          {/* Status Row */}
          <div className="mt-1 flex items-center gap-2 text-[11.5px] text-[#7C7973]">
            <span className="text-[#A9A69E]">{job.platform}</span>
            <span>·</span>

            {job.status === 'completed' && (
              <span className="inline-flex items-center gap-1 text-[#38D399]">
                <CheckCircle size={13} weight="fill" />
                <span>{job.phaseLabel}</span>
              </span>
            )}

            {job.status === 'failed' && (
              <span className="inline-flex items-center gap-1 text-[#F04438] truncate">
                <WarningCircle size={13} weight="fill" />
                <span className="truncate">{job.error || 'Failed'}</span>
              </span>
            )}

            {job.status === 'canceled' && (
              <span className="inline-flex items-center gap-1 text-[#8B8881]">
                <XCircle size={13} />
                <span>{job.phaseLabel}</span>
              </span>
            )}

            {isActive && (
              <span className="inline-flex items-center gap-1.5 text-[#FF8C66]">
                <span className="w-1.5 h-1.5 rounded-full bg-[#FF541F] animate-siphon-pulse" />
                <span>{job.phaseLabel}</span>
              </span>
            )}
          </div>

          {/* Segmented LED Hardware Progress Meter */}
          {isActive && (
            <div className="mt-2 h-[4px] w-full rounded-[2px] bg-[#18181C] overflow-hidden relative">
              <div
                className="h-full w-full origin-left bg-[#FF541F] transition-transform duration-200 ease-out"
                style={{ transform: `scaleX(${Math.max(0.02, Math.min(1, job.progress / 100))})` }}
              />
              <div className="absolute inset-0 led-track pointer-events-none" />
            </div>
          )}
        </div>

        {/* Monospace Telemetry */}
        <div className="shrink-0 text-right font-mono text-[11px] min-w-[116px] hidden sm:block">
          {isActive ? (
            <>
              <div className="text-[#F2F0EC] font-medium">{job.progress.toFixed(1)}%</div>
              <div className="text-[#7C7973] text-[10px]">
                {job.speedBytesPerSec ? formatSpeed(job.speedBytesPerSec) : 'connecting'}
                {job.etaSeconds !== undefined ? ` · ${formatEta(job.etaSeconds)}` : ''}
              </div>
            </>
          ) : (
            <>
              <div className="text-[#A9A69E]">
                {job.totalBytes
                  ? formatBytes(job.totalBytes)
                  : job.outputPaths.length > 1
                    ? `${job.outputPaths.length} files`
                    : '—'}
              </div>
              <div className="text-[#5E5C57] text-[9.5px] uppercase tracking-[0.06em]">
                {job.tier.replace('tier', 'T')}
              </div>
            </>
          )}
        </div>

        {/* Tactile Quick Actions */}
        <div
          onClick={(e) => e.stopPropagation()}
          className="shrink-0 flex items-center gap-1 opacity-75 group-hover:opacity-100 transition-opacity"
        >
          {job.status === 'completed' && job.primaryFilePath && (
            <>
              <button
                type="button"
                title={hasSeparateAudioFile ? 'Play Video Track' : 'Play / Open File'}
                onClick={() => onOpenFile(job.primaryFilePath!)}
                className="w-7 h-7 rounded-md milled-key hover:!bg-[#FF541F] hover:!border-[#FF541F] text-[#E2DFD9] hover:text-[#0A0807] flex items-center justify-center transition-colors"
              >
                <Play size={12} weight="fill" />
              </button>
              {hasSeparateAudioFile && (
                <button
                  type="button"
                  title="Play Separate Audio Track"
                  onClick={() => onOpenFile(job.audioFilePath!)}
                  className="w-7 h-7 rounded-md milled-key hover:!bg-[#38D399] hover:!border-[#38D399] text-[#FF8C66] hover:text-[#0A0807] flex items-center justify-center transition-colors"
                >
                  <MusicNotes size={13} weight="fill" />
                </button>
              )}
              <button
                type="button"
                title="Reveal in Windows Explorer"
                onClick={() => onRevealFolder(job.primaryFilePath!)}
                className="w-7 h-7 rounded-md hover:bg-white/[0.07] text-[#94918A] hover:text-[#F2F0EC] flex items-center justify-center transition-colors"
              >
                <FolderOpen size={14} />
              </button>
            </>
          )}

          {isActive && (
            <button
              type="button"
              title="Cancel Download & Clean Temp Files"
              onClick={() => onCancel(job.id)}
              className="w-7 h-7 rounded-md hover:bg-[#F04438]/18 text-[#94918A] hover:text-[#FCA5A5] flex items-center justify-center transition-colors"
            >
              <StopCircle size={15} />
            </button>
          )}

          {(job.status === 'failed' || job.status === 'canceled') && (
            <button
              type="button"
              title="Retry Capture"
              onClick={() => onRetry(job.id)}
              className="w-7 h-7 rounded-md hover:bg-[#FF541F]/18 text-[#94918A] hover:text-[#FF8C66] flex items-center justify-center transition-colors"
            >
              <ArrowClockwise size={14} />
            </button>
          )}

          <button
            type="button"
            title="Copy Source Link"
            onClick={() => onCopyUrl(job.sourceUrl)}
            className="w-7 h-7 rounded-md hover:bg-white/[0.07] text-[#7C7973] hover:text-[#F2F0EC] flex items-center justify-center transition-colors"
          >
            <Copy size={13} />
          </button>

          {!isActive && (
            <button
              type="button"
              title="Remove from Queue"
              onClick={() => onRemove(job.id)}
              className="w-7 h-7 rounded-md hover:bg-[#F04438]/16 text-[#68655F] hover:text-[#FCA5A5] flex items-center justify-center transition-colors"
            >
              <Trash size={13} />
            </button>
          )}
        </div>
      </div>
    );
  },
  areQueueRowPropsEqual
);

QueueRow.displayName = 'QueueRow';

const QueueListInner: React.FC<QueueListProps> = ({
  jobs,
  selectedJobId,
  onSelectJob,
  onCancel,
  onRetry,
  onRemove,
  onOpenFile,
  onRevealFolder,
  onCopyUrl,
  emptyTitle,
  emptySubtitle,
}) => {
  const { scrollRef, range } = useVirtualWindow({
    itemCount: jobs.length,
    itemHeight: QUEUE_ROW_HEIGHT,
    overscan: QUEUE_OVERSCAN,
    defaultViewportHeight: 600,
  });

  const visibleJobs = jobs.slice(range.startIndex, range.endIndex);

  return (
    <div ref={scrollRef} className="flex-1 min-h-0 overflow-y-auto px-2">
      {jobs.length === 0 ? (
        <div className="flex-1 flex flex-col items-center justify-center py-20 px-6 text-center select-none">
          <div className="w-12 h-12 rounded-xl bg-[#101012] border border-white/[0.08] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] flex items-center justify-center text-[#FF541F]/80 mb-5">
            <FilmSlate size={22} weight="light" />
          </div>
          <h3 className="font-display text-[17px] font-bold tracking-[-0.02em] text-[#F2F0EC]">
            {emptyTitle}
          </h3>
          <p className="mt-2 text-[12.5px] text-[#7C7973] max-w-[46ch] leading-relaxed">
            {emptySubtitle}
          </p>

          <div className="mt-7 flex flex-wrap items-center justify-center gap-2 text-[10.5px] font-mono text-[#8B8881]">
            <span className="px-2.5 py-1 rounded bg-[#101012] border border-white/[0.07]">
              CTRL+V · INSTANT PASTE
            </span>
            <span className="px-2.5 py-1 rounded bg-[#101012] border border-white/[0.07]">
              ALT+SHIFT+S · GLOBAL GRAB
            </span>
            <span className="px-2.5 py-1 rounded bg-[#101012] border border-white/[0.07]">
              DROP LINKS ANYWHERE
            </span>
          </div>
        </div>
      ) : (
        <div className="border-t border-white/[0.07]" data-virtual-list="queue">
          {range.topSpacerHeight > 0 && (
            <div style={{ height: range.topSpacerHeight }} aria-hidden="true" />
          )}
          {visibleJobs.map((job, offset) => {
            const idx = range.startIndex + offset;
            return (
              <QueueRow
                key={job.id}
                job={job}
                index={idx}
                isSelected={selectedJobId === job.id}
                onSelectJob={onSelectJob}
                onCancel={onCancel}
                onRetry={onRetry}
                onRemove={onRemove}
                onOpenFile={onOpenFile}
                onRevealFolder={onRevealFolder}
                onCopyUrl={onCopyUrl}
              />
            );
          })}
          {range.bottomSpacerHeight > 0 && (
            <div style={{ height: range.bottomSpacerHeight }} aria-hidden="true" />
          )}
        </div>
      )}
    </div>
  );
};

export const QueueList = React.memo(QueueListInner);
QueueList.displayName = 'QueueList';
