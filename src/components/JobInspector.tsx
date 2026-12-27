import React from 'react';
import { motion } from 'framer-motion';
import {
  ArrowSquareOut,
  Copy,
  FileAudio,
  FileVideo,
  FilmSlate,
  FolderOpen,
  GitFork,
  MusicNotes,
  Sparkle,
  TerminalWindow,
  X,
} from '@phosphor-icons/react';
import type { DownloadJob, DownloadOptions } from '@shared/types';
import { formatBytes, formatDuration } from '@shared/urlUtils';

interface JobInspectorProps {
  job: DownloadJob;
  onClose: () => void;
  onOpenFile: (path: string) => void;
  onRevealFolder: (path: string) => void;
  onCopyText: (text: string) => void;
  onOpenUrl: (url: string) => void;
  onReDownload: (jobId: string, override: Partial<DownloadOptions>) => void;
}

function areJobInspectorPropsEqual(prev: JobInspectorProps, next: JobInspectorProps): boolean {
  if (
    prev.onClose !== next.onClose ||
    prev.onOpenFile !== next.onOpenFile ||
    prev.onRevealFolder !== next.onRevealFolder ||
    prev.onCopyText !== next.onCopyText ||
    prev.onOpenUrl !== next.onOpenUrl ||
    prev.onReDownload !== next.onReDownload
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
    a.uploader === b.uploader &&
    a.platform === b.platform &&
    a.thumbnail === b.thumbnail &&
    a.duration === b.duration &&
    a.tier === b.tier &&
    a.discoveredVia === b.discoveredVia &&
    a.sourceUrl === b.sourceUrl &&
    a.totalBytes === b.totalBytes &&
    a.options.outputMode === b.options.outputMode &&
    a.outputPaths.length === b.outputPaths.length &&
    a.traceLog.length === b.traceLog.length &&
    a.traceLog[a.traceLog.length - 1] === b.traceLog[b.traceLog.length - 1]
  );
}

const JobInspectorInner: React.FC<JobInspectorProps> = ({
  job,
  onClose,
  onOpenFile,
  onRevealFolder,
  onCopyText,
  onOpenUrl,
  onReDownload,
}) => {
  return (
    <motion.aside
      initial={{ opacity: 0, x: 18 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: 18 }}
      transition={{ duration: 0.22, ease: [0.32, 0.72, 0, 1] }}
      className="fixed inset-y-11 right-0 z-30 lg:static lg:inset-auto w-full max-w-[344px] lg:w-[336px] shrink-0 border-l border-white/[0.08] bg-[#0D0D0F] flex flex-col overflow-hidden shadow-2xl lg:shadow-none"
    >
      {/* Header */}
      <div className="h-11 px-4 border-b border-white/[0.07] flex items-center justify-between shrink-0">
        <span className="font-mono text-[10.5px] font-semibold uppercase tracking-[0.12em] text-[#94918A]">
          Signal Inspector
        </span>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close inspector"
          className="w-6 h-6 rounded-md flex items-center justify-center text-[#7C7973] hover:text-[#F2F0EC] hover:bg-white/[0.06] transition-colors"
        >
          <X size={13} />
        </button>
      </div>

      {/* Body */}
      <div className="flex-1 overflow-y-auto p-4 space-y-5">
        {/* Media Preview */}
        <div>
          <div className="aspect-video w-full rounded-xl overflow-hidden bg-[#060607] border border-white/[0.08] flex items-center justify-center relative">
            {job.thumbnail ? (
              <img
                src={job.thumbnail}
                alt=""
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
            ) : (
              <FilmSlate size={28} className="text-[#4B4945]" />
            )}
            <span className="absolute top-2 left-2 px-2 py-0.5 rounded bg-black/80 border border-white/[0.12] font-mono text-[9.5px] uppercase tracking-[0.06em] text-[#F2F0EC]">
              {job.platform}
            </span>
            {job.duration !== undefined && job.duration > 0 && (
              <span className="absolute bottom-2 right-2 px-1.5 py-0.5 rounded bg-black/85 font-mono text-[10px] text-[#F2F0EC]">
                {formatDuration(job.duration)}
              </span>
            )}
          </div>

          <h4 className="mt-3 font-display text-[14.5px] font-bold text-[#F2F0EC] leading-snug break-words">
            {job.title}
          </h4>
          {job.uploader && (
            <p className="mt-0.5 text-[11.5px] text-[#8B8881]">{job.uploader}</p>
          )}
        </div>

        {/* Technical Telemetry Table */}
        <div className="border-t border-white/[0.07] pt-3.5 space-y-2 text-[11.5px]">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[#6D6A64]">Extraction Tier</span>
            <span className="font-mono text-[#FF8C66] uppercase">{job.tier}</span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-[#6D6A64]">Discovered Via</span>
            <span className="text-[#D1CEC7] truncate max-w-[185px]" title={job.discoveredVia}>
              {job.discoveredVia}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-[#6D6A64]">Output Mode</span>
            <span className="font-mono text-[#E2DFD9]">{job.options.outputMode}</span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-[#6D6A64]">Payload Size</span>
            <span className="font-mono text-[#E2DFD9]">{formatBytes(job.totalBytes)}</span>
          </div>
        </div>

        {/* Output Files */}
        {job.outputPaths.length > 0 && (
          <div className="border-t border-white/[0.07] pt-3.5 space-y-2">
            <div className="font-mono text-[10px] font-semibold uppercase tracking-[0.1em] text-[#6D6A64]">
              Saved Files ({job.outputPaths.length})
            </div>
            <div className="space-y-1.5">
              {job.outputPaths.map((p) => {
                const isAud = /\.(mp3|m4a|wav|flac|opus|ogg)$/i.test(p);
                const filename = p.split(/[\\/]/).pop() || p;
                return (
                  <div
                    key={p}
                    className="p-2 rounded-lg bg-[#08080A] border border-white/[0.07] flex items-center gap-2"
                  >
                    {isAud ? (
                      <FileAudio size={16} className="text-[#38D399] shrink-0" />
                    ) : (
                      <FileVideo size={16} className="text-[#FF7447] shrink-0" />
                    )}
                    <button
                      type="button"
                      onClick={() => onOpenFile(p)}
                      title={`Open ${p}`}
                      className="flex-1 min-w-0 text-left text-[11.5px] text-[#F2F0EC] hover:text-[#FF8C66] truncate transition-colors"
                    >
                      {filename}
                    </button>
                    <button
                      type="button"
                      onClick={() => onCopyText(p)}
                      title="Copy file path"
                      className="w-6 h-6 rounded hover:bg-white/[0.08] text-[#8B8881] hover:text-white flex items-center justify-center shrink-0"
                    >
                      <Copy size={12} />
                    </button>
                    <button
                      type="button"
                      onClick={() => onRevealFolder(p)}
                      title="Reveal in Explorer"
                      className="w-6 h-6 rounded hover:bg-white/[0.08] text-[#8B8881] hover:text-white flex items-center justify-center shrink-0"
                    >
                      <FolderOpen size={13} />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Quick Re-Capture Actions */}
        <div className="border-t border-white/[0.07] pt-3.5 space-y-2">
          <div className="font-mono text-[10px] font-semibold uppercase tracking-[0.1em] text-[#6D6A64]">
            Re-Capture From Source
          </div>
          <div className="grid grid-cols-1 gap-1.5">
            <button
              type="button"
              onClick={() =>
                onReDownload(job.id, {
                  outputMode: 'audio-only',
                  audioFormat: 'mp3',
                  audioBitrate: '320k',
                })
              }
              className="h-8 px-3 rounded-lg milled-key text-[11.5px] text-[#E2DFD9] flex items-center gap-2 transition-colors"
            >
              <MusicNotes size={13} className="text-[#FF7447]" />
              <span>Extract Audio Only (MP3 320k)</span>
            </button>
            <button
              type="button"
              onClick={() =>
                onReDownload(job.id, {
                  outputMode: 'separate',
                  resolution: '1080',
                  videoContainer: 'mp4',
                  audioFormat: 'wav',
                })
              }
              className="h-8 px-3 rounded-lg milled-key text-[11.5px] text-[#E2DFD9] flex items-center gap-2 transition-colors"
            >
              <GitFork size={13} className="text-[#FF7447]" />
              <span>Split Separate Video + WAV Audio</span>
            </button>
            <button
              type="button"
              onClick={() =>
                onReDownload(job.id, {
                  outputMode: 'video+audio',
                  resolution: 'best',
                  videoContainer: 'mp4',
                })
              }
              className="h-8 px-3 rounded-lg milled-key text-[11.5px] text-[#E2DFD9] flex items-center gap-2 transition-colors"
            >
              <Sparkle size={13} className="text-[#FF7447]" />
              <span>Capture Max Resolution (4K/Best)</span>
            </button>
          </div>
        </div>

        {/* Share & Source URL */}
        <div className="border-t border-white/[0.07] pt-3.5 space-y-2">
          <div className="font-mono text-[10px] font-semibold uppercase tracking-[0.1em] text-[#6D6A64]">
            Source Signal
          </div>
          <div className="p-2.5 rounded-lg hardware-well font-mono text-[10px] text-[#8B8881] break-all">
            {job.sourceUrl}
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => onCopyText(job.sourceUrl)}
              className="flex-1 h-7 rounded-md milled-key text-[11px] text-[#E2DFD9] flex items-center justify-center gap-1.5"
            >
              <Copy size={12} />
              <span>Copy Link</span>
            </button>
            <button
              type="button"
              onClick={() => onOpenUrl(job.sourceUrl)}
              className="flex-1 h-7 rounded-md milled-key text-[11px] text-[#E2DFD9] flex items-center justify-center gap-1.5"
            >
              <ArrowSquareOut size={12} />
              <span>Open Page</span>
            </button>
          </div>
        </div>

        {/* Trace Log */}
        <div className="border-t border-white/[0.07] pt-3.5 space-y-2">
          <div className="flex items-center gap-1.5 font-mono text-[10px] font-semibold uppercase tracking-[0.1em] text-[#6D6A64]">
            <TerminalWindow size={12} />
            <span>Engine Trace</span>
          </div>
          <div className="p-2.5 rounded-lg hardware-well font-mono text-[10px] text-[#7C7973] space-y-1 max-h-40 overflow-y-auto">
            {job.traceLog.map((line, i) => (
              <div key={i} className="break-all leading-relaxed">
                {line}
              </div>
            ))}
          </div>
        </div>
      </div>
    </motion.aside>
  );
};

export const JobInspector = React.memo(JobInspectorInner, areJobInspectorPropsEqual);
JobInspector.displayName = 'JobInspector';
