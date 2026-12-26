import React, { useEffect, useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import {
  ArrowDown,
  Broadcast,
  Check,
  CheckSquare,
  FilmSlate,
  GitBranch,
  Globe,
  LinkSimple,
  MusicNotes,
  PencilSimple,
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
    label: 'T1 · DIRECT',
    style: 'bg-[#38D399]/10 text-[#6EE7B7] border-[#38D399]/30',
  },
  'tier1-ytdlp': {
    label: 'T1 · YT-DLP',
    style: 'bg-[#F2F0EC]/8 text-[#E2DFD9] border-white/[0.14]',
  },
  'tier2-page': {
    label: 'T2 · EMBED',
    style: 'bg-[#F5A524]/12 text-[#FCD34D] border-[#F5A524]/30',
  },
  'tier2-1hop': {
    label: 'T2 · 1-HOP',
    style: 'bg-[#FF541F]/14 text-[#FF8C66] border-[#FF541F]/35',
  },
  'tier3-sniffer': {
    label: 'T3 · SNIFFED',
    style: 'bg-[#FB7185]/12 text-[#FDA4AF] border-[#FB7185]/30',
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
  const [customTitles, setCustomTitles] = useState<Record<string, string>>({});
  const [editingId, setEditingId] = useState<string | null>(null);
  const [tierFilter, setTierFilter] = useState<'all' | '1hop' | 'sniffed' | 'audio'>('all');
  const [showTrace, setShowTrace] = useState(false);

  useEffect(() => {
    setSelectedIds((prev) => {
      if (prev.size === 0 && batch.items.length > 0) {
        return new Set(batch.items.map((i) => i.id));
      }
      const next = new Set(prev);
      for (const item of batch.items) {
        if (!next.has(item.id) && prev.size === 0) next.add(item.id);
      }
      return next;
    });
  }, [batch.id, batch.items.length]);

  const filteredItems = useMemo(() => {
    if (tierFilter === 'all') return batch.items;
    if (tierFilter === '1hop') return batch.items.filter((i) => i.tier === 'tier2-1hop');
    if (tierFilter === 'sniffed') return batch.items.filter((i) => i.tier === 'tier3-sniffer');
    return batch.items.filter((i) => Boolean(i.isAudioOnly));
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

  const getEffectiveItem = (item: ResolvedMediaItem): ResolvedMediaItem => {
    const renamed = customTitles[item.id]?.trim();
    return renamed ? { ...item, title: renamed } : item;
  };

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
        item: getEffectiveItem(item),
        options: getItemOptions(item),
      }))
    );
    onClear();
  };

  const oneHopCount = batch.items.filter((i) => i.tier === 'tier2-1hop').length;
  const sniffedCount = batch.items.filter((i) => i.tier === 'tier3-sniffer').length;
  const audioCount = batch.items.filter((i) => Boolean(i.isAudioOnly)).length;

  return (
    <motion.section
      initial={{ opacity: 0, y: -6 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -6 }}
      transition={{ duration: 0.22, ease: [0.32, 0.72, 0, 1] }}
      className="bezel-outer"
    >
      <div className="bezel-inner overflow-hidden">
        {/* Header Bar */}
        <div className="px-4 py-2.5 border-b border-white/[0.06] bg-[#0D0D0F] flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex items-center gap-1.5 font-mono text-[11px] font-semibold uppercase tracking-[0.06em] text-[#F2F0EC]">
              <Broadcast
                size={15}
                className={
                  batch.status === 'probing'
                    ? 'text-[#FF541F] animate-spin'
                    : batch.status === 'failed'
                      ? 'text-[#F04438]'
                      : 'text-[#FF541F]'
                }
              />
              <span>{batch.activeTierLabel}</span>
            </div>
            <span className="text-white/[0.14]">/</span>
            <span className="text-[12px] text-[#94918A] truncate">{batch.progressMessage}</span>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setShowTrace((v) => !v)}
              className={`h-7 px-2 rounded-md text-[10.5px] font-mono flex items-center gap-1 border transition-colors ${
                showTrace
                  ? 'bg-white/[0.09] border-white/[0.15] text-[#F2F0EC]'
                  : 'bg-transparent border-white/[0.08] text-[#7C7973] hover:text-[#E2DFD9]'
              }`}
            >
              <TerminalWindow size={12} />
              <span>Trace ({batch.traceLog.length})</span>
            </button>

            {batch.status === 'probing' ? (
              <button
                type="button"
                onClick={onCancelProbe}
                className="h-7 px-2.5 rounded-md text-[11px] font-mono uppercase tracking-[0.04em] bg-[#F04438]/12 hover:bg-[#F04438]/22 border border-[#F04438]/35 text-[#FCA5A5] transition-colors"
              >
                Abort
              </button>
            ) : (
              <button
                type="button"
                onClick={onClear}
                aria-label="Dismiss staging picker"
                className="w-7 h-7 rounded-md flex items-center justify-center text-[#7C7973] hover:text-[#F2F0EC] hover:bg-white/[0.06] transition-colors"
              >
                <X size={13} />
              </button>
            )}
          </div>
        </div>

        {/* Live Probing Signal Bar */}
        {batch.status === 'probing' && (
          <div className="h-[2.5px] w-full bg-white/[0.04] overflow-hidden">
            <motion.div
              className="h-full w-1/3 bg-gradient-to-r from-transparent via-[#FF541F] to-transparent"
              animate={{ x: ['-100%', '320%'] }}
              transition={{ duration: 1.25, repeat: Infinity, ease: 'easeInOut' }}
            />
          </div>
        )}

        {/* Collapsible Diagnostic Trace */}
        {showTrace && (
          <div className="max-h-36 overflow-y-auto bg-[#060607] border-b border-white/[0.06] px-4 py-2.5 font-mono text-[10.5px] leading-relaxed text-[#7C7973] space-y-0.5">
            {batch.traceLog.length === 0 ? (
              <div>Waiting for tier logs...</div>
            ) : (
              batch.traceLog.map((line, i) => (
                <div key={i} className="break-all">
                  <span className="text-[#4B4945] mr-2">{String(i + 1).padStart(2, '0')}</span>
                  {line}
                </div>
              ))
            )}
          </div>
        )}

        {/* Filter & Multi-Select Toolbar */}
        {batch.items.length > 0 && (
          <div className="px-4 py-2 border-b border-white/[0.05] bg-[#0E0E10] flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setTierFilter('all')}
                className={`px-2 py-0.5 rounded font-mono text-[10.5px] transition-colors ${
                  tierFilter === 'all'
                    ? 'bg-white/[0.11] text-[#F2F0EC]'
                    : 'text-[#7C7973] hover:text-[#D1CEC7]'
                }`}
              >
                ALL ({batch.items.length})
              </button>
              {oneHopCount > 0 && (
                <button
                  type="button"
                  onClick={() => setTierFilter('1hop')}
                  className={`px-2 py-0.5 rounded font-mono text-[10.5px] flex items-center gap-1 transition-colors ${
                    tierFilter === '1hop'
                      ? 'bg-[#FF541F]/18 text-[#FF8C66]'
                      : 'text-[#7C7973] hover:text-[#D1CEC7]'
                  }`}
                >
                  <GitBranch size={11} />
                  <span>1-HOP ({oneHopCount})</span>
                </button>
              )}
              {sniffedCount > 0 && (
                <button
                  type="button"
                  onClick={() => setTierFilter('sniffed')}
                  className={`px-2 py-0.5 rounded font-mono text-[10.5px] transition-colors ${
                    tierFilter === 'sniffed'
                      ? 'bg-[#FB7185]/18 text-[#FDA4AF]'
                      : 'text-[#7C7973] hover:text-[#D1CEC7]'
                  }`}
                >
                  SNIFFED ({sniffedCount})
                </button>
              )}
              {audioCount > 0 && (
                <button
                  type="button"
                  onClick={() => setTierFilter('audio')}
                  className={`px-2 py-0.5 rounded font-mono text-[10.5px] flex items-center gap-1 transition-colors ${
                    tierFilter === 'audio'
                      ? 'bg-[#38D399]/16 text-[#6EE7B7]'
                      : 'text-[#7C7973] hover:text-[#D1CEC7]'
                  }`}
                >
                  <MusicNotes size={11} />
                  <span>AUDIO ({audioCount})</span>
                </button>
              )}
            </div>

            <div className="flex items-center gap-3 text-[11px] font-mono">
              <span className="text-[#5B5954] hidden md:inline">Double-click title to rename</span>
              <button
                type="button"
                onClick={selectAllVisible}
                className="text-[#FF8C66] hover:text-[#FFAD90] transition-colors"
              >
                Select all
              </button>
              <button
                type="button"
                onClick={clearSelection}
                className="text-[#7C7973] hover:text-[#E2DFD9] transition-colors"
              >
                None
              </button>
            </div>
          </div>
        )}

        {/* Discovered Video / Track Rows */}
        {filteredItems.length > 0 && (
          <div className="max-h-[340px] overflow-y-auto divide-y divide-white/[0.05]">
            {filteredItems.map((item, idx) => {
              const checked = selectedIds.has(item.id);
              const opts = getItemOptions(item);
              const tierInfo = TIER_META[item.tier];
              const displayTitle = customTitles[item.id] ?? item.title;
              const isEditing = editingId === item.id;

              return (
                <div
                  key={item.id}
                  className={`px-4 py-2.5 flex items-center gap-3 transition-colors ${
                    checked ? 'bg-[#FF541F]/[0.045]' : 'hover:bg-white/[0.02]'
                  }`}
                >
                  {/* Index + Checkbox */}
                  <span className="font-mono text-[10px] text-[#52504C] w-4 shrink-0 select-none">
                    {String(idx + 1).padStart(2, '0')}
                  </span>
                  <button
                    type="button"
                    onClick={() => toggleItem(item.id)}
                    aria-label={`Select ${displayTitle}`}
                    className={`shrink-0 transition-colors ${
                      checked ? 'text-[#FF541F]' : 'text-[#52504C] hover:text-[#94918A]'
                    }`}
                  >
                    {checked ? <CheckSquare size={17} weight="fill" /> : <Square size={17} weight="regular" />}
                  </button>

                  {/* Thumbnail */}
                  <div className="w-[74px] h-[42px] rounded-md overflow-hidden bg-[#060607] border border-white/[0.08] shrink-0 relative flex items-center justify-center">
                    {item.thumbnail ? (
                      <img
                        src={item.thumbnail}
                        alt=""
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                        loading="lazy"
                      />
                    ) : item.isAudioOnly ? (
                      <MusicNotes size={17} className="text-[#FF7447]/80" />
                    ) : (
                      <FilmSlate size={17} className="text-[#4B4945]" />
                    )}
                    {item.duration !== undefined && item.duration > 0 && (
                      <span className="absolute bottom-1 right-1 px-1 py-px rounded bg-black/85 font-mono text-[9px] text-[#F2F0EC]">
                        {formatDuration(item.duration)}
                      </span>
                    )}
                  </div>

                  {/* Metadata + Inline Rename */}
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 min-w-0">
                      {isEditing ? (
                        <input
                          type="text"
                          autoFocus
                          value={displayTitle}
                          onChange={(e) =>
                            setCustomTitles((prev) => ({ ...prev, [item.id]: e.target.value }))
                          }
                          onBlur={() => setEditingId(null)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === 'Escape') setEditingId(null);
                          }}
                          className="flex-1 min-w-0 h-6 px-2 rounded bg-[#060607] border border-[#FF541F]/60 text-[12.5px] text-[#F2F0EC] focus:outline-none"
                        />
                      ) : (
                        <div className="flex items-center gap-1.5 min-w-0 group/title">
                          <span
                            onDoubleClick={() => setEditingId(item.id)}
                            title="Double-click to customize output filename"
                            className="text-[12.5px] font-medium text-[#F2F0EC] truncate cursor-text"
                          >
                            {displayTitle}
                          </span>
                          <button
                            type="button"
                            onClick={() => setEditingId(item.id)}
                            title="Rename file before capture"
                            className="opacity-0 group-hover/title:opacity-100 text-[#6D6A64] hover:text-[#F2F0EC] transition-opacity shrink-0"
                          >
                            <PencilSimple size={11} />
                          </button>
                        </div>
                      )}
                      <span
                        className={`shrink-0 font-mono text-[9.5px] tracking-[0.04em] px-1.5 py-px rounded border ${tierInfo.style}`}
                      >
                        {tierInfo.label}
                      </span>
                    </div>
                    <div className="mt-0.5 flex items-center gap-2 text-[11px] text-[#7C7973] truncate">
                      <span className="inline-flex items-center gap-1 text-[#A9A69E]">
                        <Globe size={11} />
                        {item.platform}
                      </span>
                      <span>·</span>
                      <span className="truncate">{item.discoveredVia}</span>
                      {item.filesizeEstimate ? (
                        <>
                          <span>·</span>
                          <span className="font-mono text-[#94918A]">{formatBytes(item.filesizeEstimate)}</span>
                        </>
                      ) : null}
                    </div>
                  </div>

                  {/* Per-Item Mode & Resolution */}
                  <div className="flex items-center gap-1.5 shrink-0">
                    <select
                      aria-label="Item output mode"
                      value={opts.outputMode}
                      onChange={(e) =>
                        patchItemOption(item.id, { outputMode: e.target.value as OutputMode })
                      }
                      className="h-7 px-2 rounded-md bg-[#060607] border border-white/[0.08] text-[11px] text-[#E2DFD9] focus:outline-none"
                    >
                      <option value="video+audio" className="bg-[#121215]">Video + Audio</option>
                      <option value="audio-only" className="bg-[#121215]">Audio Only</option>
                      <option value="separate" className="bg-[#121215]">Split V + A</option>
                      <option value="video-only" className="bg-[#121215]">Silent Video</option>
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
                        className="h-7 max-w-[140px] px-2 rounded-md bg-[#060607] border border-white/[0.08] font-mono text-[11px] text-[#E2DFD9] focus:outline-none"
                      >
                        <option value="best" className="bg-[#121215]">Max Available</option>
                        {item.formats.filter((f) => f.hasVideo && f.height).length > 0 ? (
                          item.formats
                            .filter((f) => f.hasVideo && f.height)
                            .map((f) => (
                              <option key={f.formatId} value={f.formatId} className="bg-[#121215]">
                                {f.height}p{f.fps && f.fps >= 48 ? f.fps : ''}
                                {f.filesize ? ` (${formatBytes(f.filesize)})` : ''}
                              </option>
                            ))
                        ) : (
                          <>
                            <option value="2160" className="bg-[#121215]">2160p (4K)</option>
                            <option value="1080" className="bg-[#121215]">1080p</option>
                            <option value="720" className="bg-[#121215]">720p</option>
                            <option value="480" className="bg-[#121215]">480p</option>
                          </>
                        )}
                      </select>
                    )}

                    <button
                      type="button"
                      title="Capture this item immediately"
                      onClick={() => onEnqueue([{ item: getEffectiveItem(item), options: opts }])}
                      className="w-7 h-7 rounded-md milled-key hover:!bg-[#FF541F] hover:!border-[#FF541F] text-[#E2DFD9] hover:text-[#0A0807] flex items-center justify-center transition-colors"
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
            <WarningCircle size={18} className="text-[#F04438] shrink-0 mt-0.5" />
            <div className="space-y-1">
              <div className="font-medium text-[#FCA5A5]">Extraction could not locate a playable stream</div>
              {batch.errors.map((err, idx) => (
                <div key={idx} className="text-[11.5px] text-[#94918A] break-all">
                  <span className="font-mono text-[#6D6A64] mr-1.5">{err.url}</span>
                  {err.message}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Batch Action Footer */}
        {batch.items.length > 0 && (
          <div className="px-4 py-2.5 border-t border-white/[0.06] bg-[#0C0C0E] flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-[11px] text-[#8B8881]">
              <LinkSimple size={13} />
              <span className="font-mono">
                {selectedIds.size} OF {batch.items.length} SELECTED
              </span>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClear}
                className="h-8 px-3 rounded-lg text-[11.5px] text-[#94918A] hover:text-[#F2F0EC] hover:bg-white/[0.05] transition-colors"
              >
                Dismiss
              </button>
              <button
                type="button"
                disabled={selectedIds.size === 0}
                onClick={handleDownloadSelected}
                className="h-8 px-4 rounded-full text-[11.5px] font-semibold bg-[#FF541F] hover:bg-[#FF6838] disabled:opacity-35 text-[#0A0807] flex items-center gap-1.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.3)] transition-all active:scale-[0.98]"
              >
                <Check size={13} weight="bold" />
                <span>Capture Selected ({selectedIds.size})</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </motion.section>
  );
};
