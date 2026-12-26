import React from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  ArrowClockwise,
  CheckCircle,
  Copy,
  FilmSlate,
  FolderOpen,
  GitFork,
  MusicNotes,
  Play,
  SpeakerHigh,
  StopCircle,
  Trash,
  WarningCircle,
  XCircle,
} from '@phosphor-icons/react';
import type { DownloadJob } from '@shared/types';
import { formatBytes, formatDuration, formatEta, formatSpeed } from '@shared/urlUtils';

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

export const QueueList: React.FC<QueueListProps> = ({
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
  if (jobs.length === 0) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center py-20 px-6 text-center select-none">
        <div className="w-12 h-12 rounded-2xl bg-white/[0.03] border border-white/[0.07] flex items-center justify-center text-[#5B6270] mb-4">
          <FilmSlate size={24} weight="light" />
        </div>
        <h3 className="text-[14px] font-medium text-[#D8DCE3] tracking-[-0.01em]">
          {emptyTitle}
        </h3>
        <p className="mt-1.5 text-[12.5px] text-[#6E7686] max-w-[42ch] leading-relaxed">
          {emptySubtitle}
        </p>

        <div className="mt-6 flex flex-wrap items-center justify-center gap-2 text-[11px] text-[#7A8292]">
          <span className="px-2.5 py-1 rounded-md bg-white/[0.025] border border-white/[0.06] font-mono">
            Ctrl+K · Focus Intake
          </span>
          <span className="px-2.5 py-1 rounded-md bg-white/[0.025] border border-white/[0.06] font-mono">
            Alt+Shift+S · Global Quick-Grab
          </span>
          <span className="px-2.5 py-1 rounded-md bg-white/[0.025] border border-white/[0.06] font-mono">
            Drop URLs Anywhere
          </span>
        </div>
      </div>
    );
  }

  return (
    <div className="divide-y divide-white/[0.06] border-t border-white/[0.06]">
      <AnimatePresence initial={false}>
        {jobs.map((job) => {
          const isActive = ACTIVE_STATUSES.has(job.status);
          const isSelected = selectedJobId === job.id;
          const isSplit = job.options.outputMode === 'separate';
          const isAudio = job.options.outputMode === 'audio-only';

          return (
            <motion.div
              key={job.id}
              layout="position"
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, height: 0 }}
              transition={{ duration: 0.2, ease: [0.32, 0.72, 0, 1] }}
              onClick={() => onSelectJob(job.id)}
              className={`group relative px-4 py-3 flex items-center gap-3.5 cursor-pointer transition-colors ${
                isSelected
                  ? 'bg-[#4B91FF]/[0.07]'
                  : 'hover:bg-white/[0.022]'
              }`}
            >
              {/* Active selection left hairline */}
              {isSelected && (
                <span className="absolute left-0 top-2 bottom-2 w-[2px] rounded-r bg-[#4B91FF]" />
              )}

              {/* Thumbnail */}
              <div className="w-[78px] h-[44px] rounded-lg overflow-hidden bg-[#0E1015] border border-white/[0.07] shrink-0 relative flex items-center justify-center">
                {job.thumbnail ? (
                  <img src={job.thumbnail} alt="" className="w-full h-full object-cover" loading="lazy" />
                ) : isAudio ? (
                  <MusicNotes size={18} className="text-[#4B91FF]/80" />
                ) : (
                  <FilmSlate size={18} className="text-[#4F5666]" />
                )}
                {job.duration !== undefined && job.duration > 0 && (
                  <span className="absolute bottom-1 right-1 px-1 py-px rounded bg-black/80 font-mono text-[9.5px] text-white">
                    {formatDuration(job.duration)}
                  </span>
                )}
              </div>

              {/* Primary Title + Phase + Progress */}
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="text-[13px] font-medium text-[#F4F5F7] truncate">
                    {job.title}
                  </span>
                  <span className="shrink-0 font-mono text-[10px] px-1.5 py-0.5 rounded bg-white/[0.045] border border-white/[0.07] text-[#A2AAB8] inline-flex items-center gap-1">
                    {isSplit && <GitFork size={10} className="text-[#85B8FF]" />}
                    {isAudio && <SpeakerHigh size={10} className="text-[#85B8FF]" />}
                    {outputModeTag(job)}
                  </span>
                </div>

                {/* Subtitle / Status Row */}
                <div className="mt-1 flex items-center gap-2 text-[11.5px] text-[#7A8292]">
                  <span className="text-[#9CA4B3]">{job.platform}</span>
                  <span>·</span>

                  {job.status === 'completed' && (
                    <span className="inline-flex items-center gap-1 text-[#4ADE80]">
                      <CheckCircle size={13} weight="fill" />
                      <span>{job.phaseLabel}</span>
                    </span>
                  )}

                  {job.status === 'failed' && (
                    <span className="inline-flex items-center gap-1 text-[#F87171] truncate">
                      <WarningCircle size={13} weight="fill" />
                      <span className="truncate">{job.error || 'Failed'}</span>
                    </span>
                  )}

                  {job.status === 'canceled' && (
                    <span className="inline-flex items-center gap-1 text-[#8E95A3]">
                      <XCircle size={13} />
                      <span>{job.phaseLabel}</span>
                    </span>
                  )}

                  {isActive && (
                    <span className="inline-flex items-center gap-1.5 text-[#85B8FF]">
                      <span className="w-1.5 h-1.5 rounded-full bg-[#4B91FF] animate-siphon-pulse" />
                      <span>{job.phaseLabel}</span>
                    </span>
                  )}
                </div>

                {/* Hardware-accelerated progress rail */}
                {isActive && (
                  <div className="mt-2 h-[3px] w-full rounded-full bg-white/[0.06] overflow-hidden">
                    <div
                      className="h-full w-full origin-left bg-[#4B91FF] transition-transform duration-200 ease-out"
                      style={{ transform: `scaleX(${Math.max(0.02, Math.min(1, job.progress / 100))})` }}
                    />
                  </div>
                )}
              </div>

              {/* Monospace Telemetry */}
              <div className="shrink-0 text-right font-mono text-[11px] min-w-[116px] hidden sm:block">
                {isActive ? (
                  <>
                    <div className="text-[#E4E7EC] font-medium">{job.progress.toFixed(1)}%</div>
                    <div className="text-[#6E7686] text-[10.5px]">
                      {job.speedBytesPerSec ? formatSpeed(job.speedBytesPerSec) : 'connecting'}
                      {job.etaSeconds !== undefined ? ` · ${formatEta(job.etaSeconds)}` : ''}
                    </div>
                  </>
                ) : (
                  <>
                    <div className="text-[#9AA2B1]">
                      {job.totalBytes ? formatBytes(job.totalBytes) : job.outputPaths.length > 1 ? `${job.outputPaths.length} files` : '—'}
                    </div>
                    <div className="text-[#5C6473] text-[10px] uppercase">{job.tier.replace('tier', 'T')}</div>
                  </>
                )}
              </div>

              {/* Hover-Revealed Quick Actions */}
              <div
                onClick={(e) => e.stopPropagation()}
                className="shrink-0 flex items-center gap-1 opacity-70 group-hover:opacity-100 transition-opacity"
              >
                {job.status === 'completed' && job.primaryFilePath && (
                  <>
                    <button
                      type="button"
                      title="Play / Open File"
                      onClick={() => onOpenFile(job.primaryFilePath!)}
                      className="w-7 h-7 rounded-md bg-white/[0.04] hover:bg-[#4B91FF] text-[#D4D8E0] hover:text-[#06090F] flex items-center justify-center transition-colors"
                    >
                      <Play size={12} weight="fill" />
                    </button>
                    <button
                      type="button"
                      title="Reveal in Windows Explorer"
                      onClick={() => onRevealFolder(job.primaryFilePath!)}
                      className="w-7 h-7 rounded-md hover:bg-white/[0.07] text-[#8E95A3] hover:text-[#F4F5F7] flex items-center justify-center transition-colors"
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
                    className="w-7 h-7 rounded-md hover:bg-[#EF4444]/18 text-[#8E95A3] hover:text-[#FCA5A5] flex items-center justify-center transition-colors"
                  >
                    <StopCircle size={15} />
                  </button>
                )}

                {(job.status === 'failed' || job.status === 'canceled') && (
                  <button
                    type="button"
                    title="Retry Download"
                    onClick={() => onRetry(job.id)}
                    className="w-7 h-7 rounded-md hover:bg-[#4B91FF]/18 text-[#8E95A3] hover:text-[#85B8FF] flex items-center justify-center transition-colors"
                  >
                    <ArrowClockwise size={14} />
                  </button>
                )}

                <button
                  type="button"
                  title="Copy Source Share Link"
                  onClick={() => onCopyUrl(job.sourceUrl)}
                  className="w-7 h-7 rounded-md hover:bg-white/[0.07] text-[#7A8292] hover:text-[#F4F5F7] flex items-center justify-center transition-colors"
                >
                  <Copy size={13} />
                </button>

                {!isActive && (
                  <button
                    type="button"
                    title="Remove from History"
                    onClick={() => onRemove(job.id)}
                    className="w-7 h-7 rounded-md hover:bg-[#EF4444]/16 text-[#68707F] hover:text-[#FCA5A5] flex items-center justify-center transition-colors"
                  >
                    <Trash size={13} />
                  </button>
                )}
              </div>
            </motion.div>
          );
        })}
      </AnimatePresence>
    </div>
  );
};
