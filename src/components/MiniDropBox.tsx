import React, { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import {
  ArrowDown,
  ArrowsOutSimple,
  CaretDown,
  CaretUp,
  Clipboard,
  FolderOpen,
  StopCircle,
  X,
} from '@phosphor-icons/react';
import type { EngineSnapshot } from '@shared/types';
import { extractUrlsFromText } from '@shared/urlUtils';
import { getSiphonClient } from '@/lib/siphonClient';
import { SiphonLogo } from './SiphonLogo';

interface MiniDropBoxProps {
  snapshot: EngineSnapshot;
}

const ACTIVE_STATUSES = new Set(['queued', 'resolving', 'downloading', 'muxing', 'splitting']);

export const MiniDropBox: React.FC<MiniDropBoxProps> = ({ snapshot }) => {
  const client = getSiphonClient();
  const [input, setInput] = useState('');
  const [isDragOver, setIsDragOver] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [statusFlash, setStatusFlash] = useState<string | null>(null);

  const activeJobs = snapshot.jobs.filter((j) => ACTIVE_STATUSES.has(j.status));
  const recentJobs = snapshot.jobs.slice(0, 4);
  const activePreset =
    snapshot.settings.presets.find((p) => p.id === snapshot.settings.activePresetId) ||
    snapshot.settings.presets[0];
  const isProbing = snapshot.activeProbe?.status === 'probing';
  const leadActive = activeJobs[0];

  useEffect(() => {
    document.body.classList.add('surface-mini');
    return () => document.body.classList.remove('surface-mini');
  }, []);

  useEffect(() => {
    client.setMiniExpanded(expanded).catch(() => {});
  }, [expanded, client]);

  const flash = (msg: string) => {
    setStatusFlash(msg);
    window.setTimeout(() => setStatusFlash(null), 2800);
  };

  const triggerGrab = async (raw: string) => {
    const urls = extractUrlsFromText(raw);
    if (urls.length === 0) {
      flash('No valid video or music URL');
      return;
    }
    setInput('');
    const res = await client.quickGrab({ input: raw, fromSurface: 'mini' });
    if (res.error) {
      flash(res.error.slice(0, 52));
    } else if (res.openedPicker) {
      flash('Multiple tracks found — opened picker');
    } else if (res.queuedCount > 0) {
      flash(`Capturing (${activePreset?.name || 'Active Preset'})`);
    }
  };

  const cyclePreset = () => {
    const list = snapshot.settings.presets;
    if (list.length < 2) return;
    const idx = list.findIndex((p) => p.id === snapshot.settings.activePresetId);
    const next = list[(idx + 1) % list.length];
    client.updateSettings({ activePresetId: next.id });
    flash(`Preset: ${next.name}`);
  };

  const handlePasteClick = async () => {
    const clip = await client.readClipboardText();
    if (clip.trim()) {
      await triggerGrab(clip);
    } else {
      flash('Clipboard is empty');
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragOver(false);
    const dropped =
      e.dataTransfer.getData('text/uri-list') || e.dataTransfer.getData('text/plain') || '';
    if (dropped.trim()) {
      triggerGrab(dropped);
    }
  };

  const placeholderText = isDragOver
    ? 'Drop link to capture...'
    : isProbing
      ? `${snapshot.activeProbe?.activeTierLabel || 'Probing'} · ${snapshot.activeProbe?.progressMessage || 'Scanning...'}`
      : statusFlash || 'Drop or paste any link (instant capture)...';

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragOver(true);
      }}
      onDragLeave={() => setIsDragOver(false)}
      onDrop={handleDrop}
      className="w-full h-full p-1.5 select-none bg-transparent flex flex-col"
    >
      <div
        className={`flex-1 rounded-[18px] p-[3px] transition-all duration-200 ${
          isDragOver
            ? 'bg-[#FF541F]/45 border border-[#FF541F]'
            : 'bg-[#17171A]/95 border border-white/[0.14]'
        } shadow-[0_20px_44px_-10px_rgba(0,0,0,0.9)] flex flex-col overflow-hidden`}
      >
        <div className="flex-1 rounded-[15px] bg-[#0B0B0D]/98 shadow-[inset_0_1px_0_rgba(255,255,255,0.08)] flex flex-col overflow-hidden">
          {/* Top Machined Bezel */}
          <div className="drag-region px-3 pt-2 pb-1 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <SiphonLogo size={17} className="shrink-0" />
              <span className="font-display text-[11.5px] font-extrabold tracking-[0.1em] uppercase text-[#F2F0EC]">
                Siphon
              </span>
              <button
                type="button"
                onClick={cyclePreset}
                title="Click to cycle active Capture preset"
                className="no-drag font-mono text-[9.5px] px-2 py-0.5 rounded-full bg-[#FF541F]/14 hover:bg-[#FF541F]/24 border border-[#FF541F]/35 text-[#FF8C66] truncate max-w-[162px] transition-colors"
              >
                {activePreset?.name || '1080p MP4'}
              </button>
            </div>

            <div className="no-drag flex items-center gap-1 shrink-0">
              <button
                type="button"
                title={expanded ? 'Collapse Drop-Box' : 'Show Recent Transfers'}
                onClick={() => setExpanded((v) => !v)}
                className="w-6 h-6 rounded-md hover:bg-white/[0.08] text-[#8B8881] hover:text-[#F2F0EC] flex items-center justify-center"
              >
                {expanded ? <CaretDown size={12} /> : <CaretUp size={12} />}
              </button>
              <button
                type="button"
                title="Open Full Workspace"
                onClick={() => client.showWorkspace()}
                className="w-6 h-6 rounded-md hover:bg-white/[0.08] text-[#8B8881] hover:text-[#F2F0EC] flex items-center justify-center"
              >
                <ArrowsOutSimple size={12} />
              </button>
              <button
                type="button"
                title="Hide Drop-Box"
                onClick={() => client.windowControl('mini', 'hide')}
                className="w-6 h-6 rounded-md hover:bg-white/[0.08] text-[#8B8881] hover:text-[#F2F0EC] flex items-center justify-center"
              >
                <X size={12} />
              </button>
            </div>
          </div>

          {/* Recessed Drop / Paste Slot */}
          <div className="no-drag px-3 pb-2.5 pt-1 flex items-center gap-1.5">
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && input.trim()) {
                  triggerGrab(input);
                }
              }}
              onPaste={(e) => {
                const pasted = e.clipboardData.getData('text');
                if (extractUrlsFromText(pasted).length > 0) {
                  e.preventDefault();
                  triggerGrab(pasted);
                }
              }}
              placeholder={placeholderText}
              className="flex-1 h-8 px-2.5 rounded-lg hardware-well text-[11.5px] text-[#F2F0EC] placeholder:text-[#6D6A64] focus:outline-none focus:border-[#FF541F]/60"
            />
            <button
              type="button"
              onClick={handlePasteClick}
              title="Grab directly from clipboard"
              className="h-8 px-2.5 rounded-lg milled-key text-[#E2DFD9] flex items-center justify-center transition-colors"
            >
              <Clipboard size={13} />
            </button>
            <button
              type="button"
              onClick={() => (input.trim() ? triggerGrab(input) : handlePasteClick())}
              title="Capture now"
              className="h-8 w-8 rounded-lg bg-[#FF541F] hover:bg-[#FF6838] text-[#0A0807] flex items-center justify-center shadow-[inset_0_1px_0_rgba(255,255,255,0.3)] transition-all active:scale-[0.96]"
            >
              <ArrowDown size={14} weight="bold" />
            </button>
          </div>

          {/* Live Probing Shimmer OR Active Hardware Meter */}
          {isProbing ? (
            <div className="h-[3px] w-full bg-white/[0.05] overflow-hidden shrink-0">
              <motion.div
                className="h-full w-1/3 bg-gradient-to-r from-transparent via-[#FF541F] to-transparent"
                animate={{ x: ['-100%', '320%'] }}
                transition={{ duration: 1.15, repeat: Infinity, ease: 'easeInOut' }}
              />
            </div>
          ) : leadActive ? (
            <div className="h-[3px] w-full bg-[#18181C] overflow-hidden shrink-0 relative">
              <div
                className="h-full w-full origin-left bg-[#FF541F] transition-transform duration-200"
                style={{ transform: `scaleX(${Math.max(0.04, leadActive.progress / 100)})` }}
              />
              <div className="absolute inset-0 led-track pointer-events-none" />
            </div>
          ) : null}

          {/* Expandable Mini Transfer Drawer */}
          {expanded && (
            <div className="no-drag flex-1 border-t border-white/[0.07] bg-[#08080A] overflow-y-auto divide-y divide-white/[0.05]">
              {recentJobs.length === 0 ? (
                <div className="h-full flex items-center justify-center text-[11.5px] text-[#6D6A64] px-4 text-center">
                  No transfers yet. Drop a video or music link from Edge above.
                </div>
              ) : (
                recentJobs.map((j) => {
                  const isAct = ACTIVE_STATUSES.has(j.status);
                  return (
                    <div key={j.id} className="px-3 py-2 flex items-center justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="text-[11.5px] font-medium text-[#F2F0EC] truncate">
                          {j.title}
                        </div>
                        <div className="font-mono text-[9.5px] text-[#8B8881] truncate">
                          {isAct ? `${j.progress.toFixed(0)}% · ${j.phaseLabel}` : j.phaseLabel}
                        </div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        {isAct ? (
                          <button
                            type="button"
                            onClick={() => client.cancelJob(j.id)}
                            className="w-6 h-6 rounded hover:bg-[#F04438]/20 text-[#94918A] hover:text-[#FCA5A5] flex items-center justify-center"
                          >
                            <StopCircle size={13} />
                          </button>
                        ) : j.primaryFilePath ? (
                          <button
                            type="button"
                            onClick={() => client.revealInFolder(j.primaryFilePath!)}
                            className="w-6 h-6 rounded hover:bg-white/[0.08] text-[#94918A] hover:text-[#F2F0EC] flex items-center justify-center"
                          >
                            <FolderOpen size={13} />
                          </button>
                        ) : null}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
