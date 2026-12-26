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

export const JobInspector: React.FC<JobInspectorProps> = ({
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
      className="fixed inset-y-11 right-0 z-30 lg:static lg:inset-auto w-full max-w-[340px] lg:w-[330px] shrink-0 border-l border-white/[0.07] bg-[#0E1014] flex flex-col overflow-hidden shadow-2xl lg:shadow-none"
    >
      {/* Header */}
      <div className="h-11 px-4 border-b border-white/[0.06] flex items-center justify-between shrink-0">
        <span className="text-[11.5px] font-semibold uppercase tracking-[0.08em] text-[#8E95A3]">
          Inspector
        </span>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close inspector"
          className="w-6 h-6 rounded-md flex items-center justify-center text-[#7A8292] hover:text-[#F4F5F7] hover:bg-white/[0.06] transition-colors"
        >
          <X size={13} />
        </button>
      </div>

      {/* Body */}
      <div className="flex-1 overflow-y-auto p-4 space-y-5">
        {/* Media Preview */}
        <div>
          <div className="aspect-video w-full rounded-xl overflow-hidden bg-[#090A0D] border border-white/[0.08] flex items-center justify-center relative">
            {job.thumbnail ? (
              <img src={job.thumbnail} alt="" className="w-full h-full object-cover" />
            ) : (
              <FilmSlate size={28} className="text-[#4B5262]" />
            )}
            <span className="absolute top-2 left-2 px-2 py-0.5 rounded-md bg-black/75 border border-white/[0.1] font-mono text-[10px] text-[#D8DCE3]">
              {job.platform}
            </span>
            {job.duration !== undefined && job.duration > 0 && (
              <span className="absolute bottom-2 right-2 px-1.5 py-0.5 rounded bg-black/80 font-mono text-[10px] text-white">
                {formatDuration(job.duration)}
              </span>
            )}
          </div>

          <h4 className="mt-3 text-[13.5px] font-semibold text-[#F4F5F7] leading-snug break-words">
            {job.title}
          </h4>
          {job.uploader && (
            <p className="mt-0.5 text-[11.5px] text-[#7A8292]">{job.uploader}</p>
          )}
        </div>

        {/* Key Specs Table */}
        <div className="border-t border-white/[0.06] pt-3.5 space-y-2 text-[11.5px]">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[#6E7686]">Extraction Tier</span>
            <span className="font-mono text-[#85B8FF]">{job.tier}</span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-[#6E7686]">Discovered Via</span>
            <span className="text-[#C8CDD6] truncate max-w-[180px]" title={job.discoveredVia}>
              {job.discoveredVia}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-[#6E7686]">Output Mode</span>
            <span className="font-mono text-[#D8DCE3]">{job.options.outputMode}</span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-[#6E7686]">Size</span>
            <span className="font-mono text-[#D8DCE3]">{formatBytes(job.totalBytes)}</span>
          </div>
        </div>

        {/* Output Files */}
        {job.outputPaths.length > 0 && (
          <div className="border-t border-white/[0.06] pt-3.5 space-y-2">
            <div className="text-[10.5px] font-semibold uppercase tracking-[0.08em] text-[#6E7686]">
              Saved Files ({job.outputPaths.length})
            </div>
            <div className="space-y-1.5">
              {job.outputPaths.map((p) => {
                const isAud = /\.(mp3|m4a|wav|flac|opus|ogg)$/i.test(p);
                const filename = p.split(/[\\/]/).pop() || p;
                return (
                  <div
                    key={p}
                    className="p-2 rounded-lg bg-white/[0.025] border border-white/[0.07] flex items-center gap-2"
                  >
                    {isAud ? (
                      <FileAudio size={16} className="text-[#85B8FF] shrink-0" />
                    ) : (
                      <FileVideo size={16} className="text-[#85B8FF] shrink-0" />
                    )}
                    <button
                      type="button"
                      onClick={() => onOpenFile(p)}
                      title={`Open ${p}`}
                      className="flex-1 min-w-0 text-left text-[11.5px] text-[#E4E7EC] hover:text-[#85B8FF] truncate transition-colors"
                    >
                      {filename}
                    </button>
                    <button
                      type="button"
                      onClick={() => onRevealFolder(p)}
                      title="Reveal in Explorer"
                      className="w-6 h-6 rounded hover:bg-white/[0.08] text-[#8E95A3] hover:text-white flex items-center justify-center shrink-0"
                    >
                      <FolderOpen size={13} />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Quick Re-Siphon in Another Format */}
        <div className="border-t border-white/[0.06] pt-3.5 space-y-2">
          <div className="text-[10.5px] font-semibold uppercase tracking-[0.08em] text-[#6E7686]">
            Re-Siphon From Source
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
              className="h-8 px-3 rounded-lg bg-white/[0.03] hover:bg-white/[0.07] border border-white/[0.07] text-[11.5px] text-[#D8DCE3] flex items-center gap-2 transition-colors"
            >
              <MusicNotes size={13} className="text-[#85B8FF]" />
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
              className="h-8 px-3 rounded-lg bg-white/[0.03] hover:bg-white/[0.07] border border-white/[0.07] text-[11.5px] text-[#D8DCE3] flex items-center gap-2 transition-colors"
            >
              <GitFork size={13} className="text-[#85B8FF]" />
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
              className="h-8 px-3 rounded-lg bg-white/[0.03] hover:bg-white/[0.07] border border-white/[0.07] text-[11.5px] text-[#D8DCE3] flex items-center gap-2 transition-colors"
            >
              <Sparkle size={13} className="text-[#85B8FF]" />
              <span>Grab Max Resolution (4K/Best)</span>
            </button>
          </div>
        </div>

        {/* Share & Source URL */}
        <div className="border-t border-white/[0.06] pt-3.5 space-y-2">
          <div className="text-[10.5px] font-semibold uppercase tracking-[0.08em] text-[#6E7686]">
            Source Link
          </div>
          <div className="p-2.5 rounded-lg bg-[#090A0D] border border-white/[0.06] font-mono text-[10.5px] text-[#8E95A3] break-all">
            {job.sourceUrl}
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => onCopyText(job.sourceUrl)}
              className="flex-1 h-7 rounded-md bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.07] text-[11px] text-[#D8DCE3] flex items-center justify-center gap-1.5"
            >
              <Copy size={12} />
              <span>Copy Link</span>
            </button>
            <button
              type="button"
              onClick={() => onOpenUrl(job.sourceUrl)}
              className="flex-1 h-7 rounded-md bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.07] text-[11px] text-[#D8DCE3] flex items-center justify-center gap-1.5"
            >
              <ArrowSquareOut size={12} />
              <span>Open Page</span>
            </button>
          </div>
        </div>

        {/* Trace Log */}
        <div className="border-t border-white/[0.06] pt-3.5 space-y-2">
          <div className="flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-[#6E7686]">
            <TerminalWindow size={12} />
            <span>Engine Trace</span>
          </div>
          <div className="p-2.5 rounded-lg bg-[#08090C] border border-white/[0.05] font-mono text-[10.5px] text-[#7A8292] space-y-1 max-h-40 overflow-y-auto">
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
