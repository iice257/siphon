import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Check,
  DownloadSimple,
  FilmSlate,
  MagnifyingGlass,
  MusicNotes,
  PencilSimple,
  WarningCircle,
} from '@phosphor-icons/react';
import type {
  DownloadOptions,
  EnqueueItemRequest,
  OutputMode,
  ProbeBatch,
  ResolutionTarget,
  ResolvedMediaItem,
} from '@shared/types';
import { formatBytes, formatDuration } from '@shared/urlUtils';
import { useVirtualWindow } from '@/lib/virtualList';

export const STAGING_ROW_HEIGHT = 74;
export const STAGING_OVERSCAN = 4;

interface StagingPickerProps {
  batch: ProbeBatch;
  baseOptions: DownloadOptions;
  onCancelProbe: () => void;
  onClear: () => void;
  onEnqueue: (items: EnqueueItemRequest[]) => void;
}

function computeItemOptions(
  item: ResolvedMediaItem,
  baseOptions: DownloadOptions,
  override: Partial<DownloadOptions> | undefined
): DownloadOptions {
  return {
    ...baseOptions,
    ...(item.isAudioOnly && baseOptions.outputMode === 'video+audio'
      ? { outputMode: 'audio-only' as OutputMode }
      : {}),
    ...(override || {}),
  };
}

const StagingPickerInner: React.FC<StagingPickerProps> = ({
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
  const [query, setQuery] = useState('');

  useEffect(() => {
    setSelectedIds((prev) => {
      if (prev.size === 0 && batch.items.length > 0) {
        return new Set(batch.items.map((i) => i.id));
      }
      return prev;
    });
  }, [batch.id, batch.items.length]);

  const filteredItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return batch.items;
    return batch.items.filter(
      (i) =>
        (customTitles[i.id] || i.title).toLowerCase().includes(q) ||
        i.platform.toLowerCase().includes(q)
    );
  }, [batch.items, query, customTitles]);

  const useCardGrid = batch.items.length > 0 && batch.items.length <= 9 && !query.trim();

  const { scrollRef, range, resetScroll } = useVirtualWindow({
    itemCount: filteredItems.length,
    itemHeight: STAGING_ROW_HEIGHT,
    overscan: STAGING_OVERSCAN,
    defaultViewportHeight: 380,
  });

  useEffect(() => {
    resetScroll();
  }, [batch.id, query, resetScroll]);

  const toggleItem = useCallback((id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const selectAllVisible = useCallback(() => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      for (const i of filteredItems) next.add(i.id);
      return next;
    });
  }, [filteredItems]);

  const clearSelection = useCallback(() => setSelectedIds(new Set()), []);

  const patchItemOption = useCallback((itemId: string, patch: Partial<DownloadOptions>) => {
    setItemOverrides((prev) => ({
      ...prev,
      [itemId]: { ...(prev[itemId] || {}), ...patch },
    }));
  }, []);

  const handleDownloadSelected = () => {
    const chosen = batch.items.filter((i) => selectedIds.has(i.id));
    if (chosen.length === 0) return;
    onEnqueue(
      chosen.map((item) => {
        const renamed = customTitles[item.id]?.trim();
        return {
          item: renamed ? { ...item, title: renamed } : item,
          options: computeItemOptions(item, baseOptions, itemOverrides[item.id]),
        };
      })
    );
    onClear();
  };

  // Probing state
  if (batch.status === 'probing' && batch.items.length === 0) {
    return (
      <main className="relative z-10 flex-1 flex flex-col items-center justify-center text-center px-6 pb-20 gap-5">
        <div className="space-y-2.5 max-w-[520px]">
          <h1 className="font-display text-[38px] sm:text-[56px] text-[#10146B]">
            Checking that link...
          </h1>
          <p className="text-[18px] text-[#10146B]/85">{batch.progressMessage}</p>
        </div>
        <button type="button" onClick={onCancelProbe} className="paint-btn">
          Cancel
        </button>
      </main>
    );
  }

  // Error with zero items
  if (batch.items.length === 0 && batch.errors.length > 0) {
    return (
      <main className="relative z-10 flex-1 flex flex-col items-center justify-center text-center px-6 pb-20 gap-5">
        <div className="paint-card p-7 max-w-[540px] w-full space-y-4">
          <WarningCircle size={40} weight="duotone" className="text-[#D92D2D] mx-auto" />
          <h1 className="font-display text-[34px] sm:text-[44px] text-[#10146B]">
            Nothing playable found
          </h1>
          <p className="text-[16.5px] text-[#3D4190] leading-relaxed">
            {batch.errors[0]?.message || 'Could not find a video or song on that page.'}
          </p>
          <div className="pt-2">
            <button type="button" onClick={onClear} className="paint-btn paint-btn-go">
              Try another link
            </button>
          </div>
        </div>
      </main>
    );
  }

  const itemNoun = batch.items.every((i) => i.isAudioOnly) ? 'songs' : 'videos';
  const visibleItems = filteredItems.slice(range.startIndex, range.endIndex);

  return (
    <main className="relative z-10 flex-1 overflow-y-auto px-5 sm:px-10 pt-2 pb-16">
      <div className="max-w-[960px] mx-auto space-y-6 text-center">
        {/* Heading */}
        <div className="space-y-1.5">
          <h1 className="font-display text-[36px] sm:text-[56px] text-[#10146B]">
            Which ones do you want?
          </h1>
          <p className="text-[18px] text-[#10146B]/85">
            This page has {batch.items.length} {itemNoun}.
            {batch.status === 'probing' ? ' Still looking for more...' : ''}
          </p>
        </div>

        {/* Selection toolbar for playlists / >3 items */}
        {batch.items.length > 3 && (
          <div className="flex flex-wrap items-center justify-between gap-3 max-w-[780px] mx-auto">
            {batch.items.length > 9 ? (
              <div className="relative flex-1 min-w-[200px]">
                <MagnifyingGlass
                  size={17}
                  className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#3D4190]"
                />
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={`Filter ${batch.items.length} ${itemNoun}...`}
                  className="paint-input w-full !pl-10"
                />
              </div>
            ) : (
              <span className="text-[15px] font-semibold text-[#3D4190]">
                {selectedIds.size} of {batch.items.length} picked
              </span>
            )}
            <div className="flex items-center gap-3">
              <button type="button" onClick={selectAllVisible} className="paint-link text-[15px]">
                Select all
              </button>
              <button type="button" onClick={clearSelection} className="paint-link text-[15px]">
                Clear
              </button>
            </div>
          </div>
        )}

        {/* Paint 3-column card grid (<=9 items) */}
        {useCardGrid ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-5 text-left">
            {batch.items.map((item) => {
              const checked = selectedIds.has(item.id);
              const displayTitle = customTitles[item.id] ?? item.title;
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-pressed={checked}
                  onClick={() => toggleItem(item.id)}
                  className="group relative flex flex-col text-left cursor-pointer focus-visible:outline-[#10146B] rounded-[28px]"
                >
                  <div
                    className={`relative w-full aspect-[16/10] rounded-[26px] overflow-hidden bg-[#E9EBFF] mb-2.5 transition-all ${
                      checked
                        ? 'opacity-100 shadow-[0_0_0_4px_#FFFFFF,0_0_0_8px_#1D28E0]'
                        : 'opacity-60 group-hover:opacity-85'
                    }`}
                  >
                    {item.thumbnail ? (
                      <img
                        src={item.thumbnail}
                        alt=""
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                        loading="lazy"
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center bg-gradient-to-br from-[#E9EBFF] to-[#FFD6EA]">
                        {item.isAudioOnly ? (
                          <MusicNotes size={34} className="text-[#1D28E0]" />
                        ) : (
                          <FilmSlate size={34} className="text-[#1D28E0]" />
                        )}
                      </div>
                    )}

                    <span
                      className={`absolute top-3 right-3 w-9 h-9 rounded-full flex items-center justify-center transition-colors ${
                        checked
                          ? 'bg-[#1D28E0] text-white'
                          : 'bg-white text-transparent shadow-[inset_0_0_0_2.5px_#10146B]'
                      }`}
                    >
                      <Check size={19} weight="bold" />
                    </span>
                  </div>

                  <b className="text-[16.5px] font-bold text-[#10146B] line-clamp-2 leading-snug">
                    {displayTitle}
                  </b>
                  <span className="text-[14.5px] text-[#3D4190]">
                    {[
                      item.duration ? formatDuration(item.duration) : item.platform,
                      item.filesizeEstimate ? formatBytes(item.filesizeEstimate) : null,
                    ]
                      .filter(Boolean)
                      .join(', ')}
                  </span>
                </button>
              );
            })}
          </div>
        ) : (
          /* Virtualized Paint list for playlists (10-500+ items) */
          <div className="paint-card overflow-hidden max-w-[820px] mx-auto text-left">
            <div
              ref={scrollRef}
              className="max-h-[380px] overflow-y-auto"
              data-virtual-list="staging"
            >
              {range.topSpacerHeight > 0 && (
                <div style={{ height: range.topSpacerHeight }} aria-hidden="true" />
              )}
              {visibleItems.map((item) => {
                const checked = selectedIds.has(item.id);
                const opts = computeItemOptions(item, baseOptions, itemOverrides[item.id]);
                const displayTitle = customTitles[item.id] ?? item.title;
                const isEditing = editingId === item.id;

                return (
                  <div
                    key={item.id}
                    style={{ height: STAGING_ROW_HEIGHT }}
                    className={`px-4 border-b border-[#10146B]/10 flex items-center gap-3.5 transition-colors ${
                      checked ? 'bg-[#E9EBFF]/55' : 'hover:bg-[#10146B]/[0.03]'
                    }`}
                  >
                    <button
                      type="button"
                      aria-label={`Select ${displayTitle}`}
                      aria-pressed={checked}
                      onClick={() => toggleItem(item.id)}
                      className={`w-7 h-7 rounded-full flex items-center justify-center shrink-0 cursor-pointer transition-colors ${
                        checked
                          ? 'bg-[#1D28E0] text-white'
                          : 'bg-white text-transparent shadow-[inset_0_0_0_2px_#10146B]'
                      }`}
                    >
                      <Check size={15} weight="bold" />
                    </button>

                    <div className="w-[64px] h-[46px] rounded-xl overflow-hidden bg-[#E9EBFF] shrink-0 flex items-center justify-center">
                      {item.thumbnail ? (
                        <img
                          src={item.thumbnail}
                          alt=""
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                          loading="lazy"
                        />
                      ) : item.isAudioOnly ? (
                        <MusicNotes size={20} className="text-[#1D28E0]" />
                      ) : (
                        <FilmSlate size={20} className="text-[#1D28E0]" />
                      )}
                    </div>

                    <div className="flex-1 min-w-0">
                      {isEditing ? (
                        <input
                          type="text"
                          autoFocus
                          value={displayTitle}
                          onChange={(e) =>
                            setCustomTitles((p) => ({ ...p, [item.id]: e.target.value }))
                          }
                          onBlur={() => setEditingId(null)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === 'Escape') setEditingId(null);
                          }}
                          className="paint-input !h-8 w-full !text-[14.5px]"
                        />
                      ) : (
                        <div className="flex items-center gap-1.5 min-w-0 group/t">
                          <b
                            onDoubleClick={() => setEditingId(item.id)}
                            title="Double-click to rename"
                            className="text-[15.5px] font-bold text-[#10146B] truncate cursor-text"
                          >
                            {displayTitle}
                          </b>
                          <button
                            type="button"
                            onClick={() => setEditingId(item.id)}
                            aria-label="Rename"
                            className="opacity-0 group-hover/t:opacity-100 text-[#3D4190] hover:text-[#10146B] cursor-pointer"
                          >
                            <PencilSimple size={13} />
                          </button>
                        </div>
                      )}
                      <div className="text-[13.5px] text-[#3D4190] truncate">
                        {[
                          item.platform,
                          item.duration ? formatDuration(item.duration) : null,
                          item.filesizeEstimate ? formatBytes(item.filesizeEstimate) : null,
                        ]
                          .filter(Boolean)
                          .join(', ')}
                      </div>
                    </div>

                    <div className="hidden sm:flex items-center gap-2 shrink-0">
                      <select
                        aria-label="Item format"
                        value={opts.outputMode}
                        onChange={(e) =>
                          patchItemOption(item.id, { outputMode: e.target.value as OutputMode })
                        }
                        className="paint-select !h-9 !text-[13.5px] !pl-3 !pr-7"
                      >
                        <option value="video+audio">Video</option>
                        <option value="audio-only">Sound only</option>
                        <option value="separate">Split V+A</option>
                        <option value="video-only">Silent</option>
                      </select>
                      {opts.outputMode !== 'audio-only' && (
                        <select
                          aria-label="Item quality"
                          value={opts.resolution}
                          onChange={(e) =>
                            patchItemOption(item.id, {
                              resolution: e.target.value as ResolutionTarget,
                              specificFormatId: undefined,
                            })
                          }
                          className="paint-select !h-9 !text-[13.5px] !pl-3 !pr-7"
                        >
                          <option value="best">Best</option>
                          <option value="2160">4K</option>
                          <option value="1080">1080p</option>
                          <option value="720">720p</option>
                          <option value="480">480p</option>
                        </select>
                      )}
                    </div>
                  </div>
                );
              })}
              {range.bottomSpacerHeight > 0 && (
                <div style={{ height: range.bottomSpacerHeight }} aria-hidden="true" />
              )}
            </div>
          </div>
        )}

        {/* Footer actions */}
        <div className="flex flex-wrap items-center justify-center gap-4 pt-2">
          <button
            type="button"
            disabled={selectedIds.size === 0}
            onClick={handleDownloadSelected}
            className="paint-btn paint-btn-go"
          >
            <DownloadSimple size={20} weight="bold" />
            <span>
              {selectedIds.size > 0 ? `Download ${selectedIds.size}` : 'Download'}
            </span>
          </button>
          <button
            type="button"
            onClick={batch.status === 'probing' ? onCancelProbe : onClear}
            className="paint-link"
          >
            Cancel
          </button>
        </div>
      </div>
    </main>
  );
};

export const StagingPicker = React.memo(StagingPickerInner);
StagingPicker.displayName = 'StagingPicker';
