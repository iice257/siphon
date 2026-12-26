import React, { useEffect, useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import {
  ArrowDown,
  Check,
  CheckSquare,
  FilmSlate,
  GitBranch,
  Globe,
  LinkSimple,
  Broadcast,
  Square,
  TerminalWindow,
  WarningCircle,
  X,
} from '@phosphor-icons/react';
import type {
  DownloadOptions,
  EnqueueItemRequest,
  ExtractionTier,
  OutputMode,
  ProbeBatch,
  ResolutionTarget,
  ResolvedMediaItem,
} from '@shared/types';
import { formatBytes, formatDuration } from '@shared/urlUtils';

interface StagingPickerProps {
  batch: ProbeBatch;
  baseOptions: DownloadOptions;
  onCancelProbe: () => void;
  onClear: () => void;
  onEnqueue: (items: EnqueueItemRequest[]) => void;
}

const TIER_META: Record<ExtractionTier, { label: string; style: string }> = {
  'tier1-direct': {
    label: 'T1 · Direct',
    style: 'bg-[#22C55E]/12 text-[#6EE7B7] border-[#22C55E]/25',
  },
  'tier1-ytdlp': {
    label: 'T1 · yt-dlp',
    style: 'bg-[#4B91FF]/14 text-[#85B8FF] border-[#4B91FF]/30',
  },
  'tier2-page': {
    label: 'T2 · Page Embed',
    style: 'bg-[#F59E0B]/12 text-[#FCD34D] border-[#F59E0B]/25',
  },
  'tier2-1hop': {
    label: 'T2 · 1-Hop Link',
    style: 'bg-[#38BDF8]/12 text-[#7DD3FC] border-[#38BDF8]/25',
  },
  'tier3-sniffer': {
    label: 'T3 · Sniffed',
    style: 'bg-[#FB7185]/12 text-[#FDA4AF] border-[#FB7185]/25',
  },
};

export const StagingPicker: React.FC<StagingPickerProps> = ({
  batch,
  baseOptions,
  onCancelProbe,
  onClear,
  onEnqueue,
}) => {
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [itemOverrides, setItemOverrides] = useState<Record<string, Partial<DownloadOptions>>>({});
  const [tierFilter, setTierFilter] = useState<'all' | '1hop' | 'sniffed' | 'direct'>('all');
  const [showTrace, setShowTrace] = useState(false);

  // Auto-select newly discovered items as they arrive
  useEffect(() => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      for (const item of batch.items) {
        if (!next.has(item.id) && prev.size === 0) {
          next.add(item.id);
        }
      }
      if (prev.size === 0 && batch.items.length > 0) {
        return new Set(batch.items.map((i) => i.id));
      }
      return next;
    });
  }, [batch.id, batch.items.length]);

  const filteredItems = useMemo(() => {
    if (tierFilter === 'all') return batch.items;
    if (tierFilter === '1hop') return batch.items.filter((i) => i.tier === 'tier2-1hop');
    if (tierFilter === 'sniffed') return batch.items.filter((i) => i.tier === 'tier3-sniffer');
    return batch.items.filter((i) => i.tier === 'tier1-direct' || i.tier === 'tier2-page');
  }, [batch.items, tierFilter]);

  const toggleItem = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const selectAllVisible = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      for (const i of filteredItems) next.add(i.id);
      return next;
    });
  };

  const clearSelection = () => setSelectedIds(new Set());

  const getItemOptions = (item: ResolvedMediaItem): DownloadOptions => ({
    ...baseOptions,
    ...(item.isAudioOnly && baseOptions.outputMode === 'video+audio'
      ? { outputMode: 'audio-only' as OutputMode }
      : {}),
    ...(itemOverrides[item.id] || {}),
  });

  const patchItemOption = (itemId: string, patch: Partial<DownloadOptions>) => {
    setItemOverrides((prev) => ({
      ...prev,
      [itemId]: { ...(prev[itemId] || {}), ...patch },
    }));
  };

  const handleDownloadSelected = () => {
    const chosen = batch.items.filter((i) => selectedIds.has(i.id));
    if (chosen.length === 0) return;
    onEnqueue(
      chosen.map((item) => ({
        item,
        options: getItemOptions(item),
      }))
    );
    onClear();
  };

  const oneHopCount = batch.items.filter((i) => i.tier === 'tier2-1hop').length;
  const sniffedCount = batch.items.filter((i) => i.tier === 'tier3-sniffer').length;

  return (
    <motion.section
      initial={{ opacity: 0, y: -8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -8 }}
      transition={{ duration: 0.25, ease: [0.32, 0.72, 0, 1] }}
      className="bezel-outer"
    >
      <div className="bezel-inner overflow-hidden">
        {/* Header Bar */}
        <div className="px-4 py-2.5 border-b border-white/[0.06] bg-[#0E1015] flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex items-center gap-1.5 text-[12px] font-semibold text-[#F4F5F7]">
              <Broadcast
                size={15}
                className={
                  batch.status === 'probing'
                    ? 'text-[#4B91FF] animate-spin'
                    : batch.status === 'failed'
                      ? 'text-[#EF4444]'
                      : 'text-[#4B91FF]'
                }
              />
              <span>{batch.activeTierLabel}</span>
            </div>
            <span className="text-white/[0.12]">/</span>
            <span className="text-[12px] text-[#9AA2B1] truncate">{batch.progressMessage}</span>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setShowTrace((v) => !v)}
              className={`h-7 px-2 rounded-md text-[11px] font-mono flex items-center gap-1 border transition-colors ${
                showTrace
                  ? 'bg-white/[0.08] border-white/[0.14] text-[#F4F5F7]'
                  : 'bg-transparent border-white/[0.07] text-[#7C8494] hover:text-[#D8DCE3]'
              }`}
            >
              <TerminalWindow size={12} />
              <span>Trace ({batch.traceLog.length})</span>
            </button>

            {batch.status === 'probing' ? (
              <button
                type="button"
                onClick={onCancelProbe}
                className="h-7 px-2.5 rounded-md text-[11.5px] font-medium bg-[#EF4444]/12 hover:bg-[#EF4444]/20 border border-[#EF4444]/30 text-[#FCA5A5] transition-colors"
              >
                Stop Scan
              </button>
            ) : (
              <button
                type="button"
                onClick={onClear}
                aria-label="Dismiss staging picker"
                className="w-7 h-7 rounded-md flex items-center justify-center text-[#7C8494] hover:text-[#F4F5F7] hover:bg-white/[0.06] transition-colors"
              >
                <X size={13} />
              </button>
            )}
          </div>
        </div>

        {/* Live Probing Progress Skeleton Bar */}
        {batch.status === 'probing' && (
          <div className="h-[2px] w-full bg-white/[0.04] overflow-hidden">
            <motion.div
              className="h-full w-1/3 bg-gradient-to-r from-transparent via-[#4B91FF] to-transparent"
              animate={{ x: ['-100%', '320%'] }}
              transition={{ duration: 1.35, repeat: Infinity, ease: 'easeInOut' }}
            />
          </div>
        )}

        {/* Optional Collapsible Diagnostic Trace */}
        {showTrace && (
          <div className="max-h-36 overflow-y-auto bg-[#08090C] border-b border-white/[0.06] px-4 py-2.5 font-mono text-[11px] leading-relaxed text-[#7E8798] space-y-0.5">
            {batch.traceLog.length === 0 ? (
              <div>Waiting for tier logs...</div>
            ) : (
              batch.traceLog.map((line, i) => (
                <div key={i} className="break-all">
                  <span className="text-[#4B5260] mr-2">{String(i + 1).padStart(2, '0')}</span>
                  {line}
                </div>
              ))
            )}
          </div>
        )}

        {/* Filter & Multi-Select Toolbar */}
        {batch.items.length > 0 && (
          <div className="px-4 py-2 border-b border-white/[0.05] bg-[#101217] flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setTierFilter('all')}
                className={`px-2 py-0.5 rounded-md text-[11px] font-medium transition-colors ${
                  tierFilter === 'all'
                    ? 'bg-white/[0.1] text-[#F4F5F7]'
                    : 'text-[#7C8494] hover:text-[#D8DCE3]'
                }`}
              >
                All ({batch.items.length})
              </button>
              {oneHopCount > 0 && (
                <button
                  type="button"
                  onClick={() => setTierFilter('1hop')}
                  className={`px-2 py-0.5 rounded-md text-[11px] font-medium flex items-center gap-1 transition-colors ${
                    tierFilter === '1hop'
                      ? 'bg-[#38BDF8]/18 text-[#7DD3FC]'
                      : 'text-[#7C8494] hover:text-[#D8DCE3]'
                  }`}
                >
                  <GitBranch size={11} />
                  <span>1-Hop ({oneHopCount})</span>
                </button>
              )}
              {sniffedCount > 0 && (
                <button
                  type="button"
                  onClick={() => setTierFilter('sniffed')}
                  className={`px-2 py-0.5 rounded-md text-[11px] font-medium transition-colors ${
                    tierFilter === 'sniffed'
                      ? 'bg-[#FB7185]/18 text-[#FDA4AF]'
                      : 'text-[#7C8494] hover:text-[#D8DCE3]'
                  }`}
                >
                  Sniffed ({sniffedCount})
                </button>
              )}
            </div>

            <div className="flex items-center gap-3 text-[11.5px]">
              <button
                type="button"
                onClick={selectAllVisible}
                className="text-[#85B8FF] hover:text-[#A9CEFF] transition-colors"
              >
                Select all
              </button>
              <button
                type="button"
                onClick={clearSelection}
                className="text-[#7C8494] hover:text-[#D8DCE3] transition-colors"
              >
                Clear
              </button>
            </div>
          </div>
        )}

        {/* Discovered Video Rows */}
        {filteredItems.length > 0 && (
          <div className="max-h-[340px] overflow-y-auto divide-y divide-white/[0.05]">
            {filteredItems.map((item) => {
              const checked = selectedIds.has(item.id);
              const opts = getItemOptions(item);
              const tierInfo = TIER_META[item.tier];

              return (
                <div
                  key={item.id}
                  className={`px-4 py-2.5 flex items-center gap-3 transition-colors ${
                    checked ? 'bg-[#4B91FF]/[0.05]' : 'hover:bg-white/[0.025]'
                  }`}
                >
                  {/* Checkbox */}
                  <button
                    type="button"
                    onClick={() => toggleItem(item.id)}
                    aria-label={`Select ${item.title}`}
                    className={`shrink-0 transition-colors ${
                      checked ? 'text-[#4B91FF]' : 'text-[#525A68] hover:text-[#9AA2B1]'
                    }`}
                  >
                    {checked ? <CheckSquare size={18} weight="fill" /> : <Square size={18} weight="regular" />}
                  </button>

                  {/* Thumbnail */}
                  <div className="w-[74px] h-[42px] rounded-md overflow-hidden bg-[#0A0B0E] border border-white/[0.07] shrink-0 relative flex items-center justify-center">
                    {item.thumbnail ? (
                      <img
                        src={item.thumbnail}
                        alt=""
                        className="w-full h-full object-cover"
                        loading="lazy"
                      />
                    ) : (
                      <FilmSlate size={18} className="text-[#4B5262]" />
                    )}
                    {item.duration !== undefined && item.duration > 0 && (
                      <span className="absolute bottom-1 right-1 px-1 py-px rounded bg-black/80 font-mono text-[9.5px] text-white">
                        {formatDuration(item.duration)}
                      </span>
                    )}
                  </div>

                  {/* Metadata */}
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="text-[12.5px] font-medium text-[#F4F5F7] truncate">
                        {item.title}
                      </span>
                      <span
                        className={`shrink-0 font-mono text-[10px] px-1.5 py-px rounded border ${tierInfo.style}`}
                      >
                        {tierInfo.label}
                      </span>
                    </div>
                    <div className="mt-0.5 flex items-center gap-2 text-[11px] text-[#7A8292] truncate">
                      <span className="inline-flex items-center gap-1 text-[#A4ACBA]">
                        <Globe size={11} />
                        {item.platform}
                      </span>
                      <span>·</span>
                      <span className="truncate">{item.discoveredVia}</span>
                      {item.filesizeEstimate ? (
                        <>
                          <span>·</span>
                          <span className="font-mono text-[#8E95A3]">{formatBytes(item.filesizeEstimate)}</span>
                        </>
                      ) : null}
                    </div>
                  </div>

                  {/* Per-Item Output Mode & Resolution Override */}
                  <div className="flex items-center gap-1.5 shrink-0">
                    <select
                      aria-label="Item output mode"
                      value={opts.outputMode}
                      onChange={(e) =>
                        patchItemOption(item.id, { outputMode: e.target.value as OutputMode })
                      }
                      className="h-7 px-2 rounded-md bg-[#0B0C0F] border border-white/[0.08] text-[11px] text-[#D4D8E0] focus:outline-none"
                    >
                      <option value="video+audio" className="bg-[#121419]">Video + Audio</option>
                      <option value="audio-only" className="bg-[#121419]">Audio Only</option>
                      <option value="separate" className="bg-[#121419]">Separate V + A</option>
                      <option value="video-only" className="bg-[#121419]">Silent Video</option>
                    </select>

                    {opts.outputMode !== 'audio-only' && (
                      <select
                        aria-label="Item resolution"
                        value={opts.specificFormatId || opts.resolution}
                        onChange={(e) => {
                          const val = e.target.value;
                          if (['best', '2160', '1440', '1080', '720', '480', '360'].includes(val)) {
                            patchItemOption(item.id, {
                              resolution: val as ResolutionTarget,
                              specificFormatId: undefined,
                            });
                          } else {
                            const matched = item.formats.find((f) => f.formatId === val);
                            patchItemOption(item.id, {
                              specificFormatId: val,
                              resolution: matched?.height
                                ? (String(matched.height) as ResolutionTarget)
                                : opts.resolution,
                            });
                          }
                        }}
                        className="h-7 max-w-[140px] px-2 rounded-md bg-[#0B0C0F] border border-white/[0.08] font-mono text-[11px] text-[#D4D8E0] focus:outline-none"
                      >
                        <option value="best" className="bg-[#121419]">Max Available</option>
                        {item.formats.filter((f) => f.hasVideo && f.height).length > 0 ? (
                          item.formats
                            .filter((f) => f.hasVideo && f.height)
                            .map((f) => (
                              <option key={f.formatId} value={f.formatId} className="bg-[#121419]">
                                {f.height}p{f.fps && f.fps >= 48 ? f.fps : ''}
                                {f.filesize ? ` (${formatBytes(f.filesize)})` : ''}
                              </option>
                            ))
                        ) : (
                          <>
                            <option value="2160" className="bg-[#121419]">2160p (4K)</option>
                            <option value="1080" className="bg-[#121419]">1080p</option>
                            <option value="720" className="bg-[#121419]">720p</option>
                            <option value="480" className="bg-[#121419]">480p</option>
                          </>
                        )}
                      </select>
                    )}

                    <button
                      type="button"
                      title="Download this item immediately"
                      onClick={() => onEnqueue([{ item, options: opts }])}
                      className="w-7 h-7 rounded-md bg-white/[0.05] hover:bg-[#4B91FF] text-[#D8DCE3] hover:text-[#06090F] border border-white/[0.08] flex items-center justify-center transition-colors"
                    >
                      <ArrowDown size={13} weight="bold" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Errors State */}
        {batch.errors.length > 0 && batch.items.length === 0 && batch.status !== 'probing' && (
          <div className="px-4 py-4 flex items-start gap-3 text-[12.5px]">
            <WarningCircle size={18} className="text-[#F87171] shrink-0 mt-0.5" />
            <div className="space-y-1">
              <div className="font-medium text-[#FCA5A5]">Extraction could not locate a playable stream</div>
              {batch.errors.map((err, idx) => (
                <div key={idx} className="text-[11.5px] text-[#9AA2B1] break-all">
                  <span className="font-mono text-[#6A7282] mr-1.5">{err.url}</span>
                  {err.message}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Batch Action Footer */}
        {batch.items.length > 0 && (
          <div className="px-4 py-2.5 border-t border-white/[0.06] bg-[#0D0F13] flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-[11.5px] text-[#8E95A3]">
              <LinkSimple size={13} />
              <span className="font-mono">
                {selectedIds.size} of {batch.items.length} selected
              </span>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClear}
                className="h-8 px-3 rounded-lg text-[12px] text-[#9AA2B1] hover:text-[#F4F5F7] hover:bg-white/[0.05] transition-colors"
              >
                Dismiss
              </button>
              <button
                type="button"
                disabled={selectedIds.size === 0}
                onClick={handleDownloadSelected}
                className="h-8 px-4 rounded-full text-[12px] font-semibold bg-[#4B91FF] hover:bg-[#5E9DFF] disabled:opacity-35 text-[#06090F] flex items-center gap-1.5 transition-all active:scale-[0.98]"
              >
                <Check size={13} weight="bold" />
                <span>
                  Download Selected ({selectedIds.size})
                </span>
              </button>
            </div>
          </div>
        )}
      </div>
    </motion.section>
  );
};
