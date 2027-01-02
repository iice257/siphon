import React, { useEffect, useState } from 'react';
import {
  ArrowsOutSimple,
  ClipboardText,
  DownloadSimple,
  LinkSimple,
  X,
} from '@phosphor-icons/react';
import type { EngineSnapshot } from '@shared/types';
import { checkLink, formatFriendlyEta } from '@shared/linkCheck';
import { extractUrlsFromText } from '@shared/urlUtils';
import { getSiphonClient } from '@/lib/siphonClient';
import { PaintCanvas } from './PaintCanvas';

interface MiniDropBoxProps {
  snapshot: EngineSnapshot;
}

const ACTIVE_STATUSES = new Set(['queued', 'resolving', 'downloading', 'muxing', 'splitting']);

export const MiniDropBox: React.FC<MiniDropBoxProps> = ({ snapshot }) => {
  const client = getSiphonClient();
  const [input, setInput] = useState('');
  const [isDragOver, setIsDragOver] = useState(false);
  const [statusFlash, setStatusFlash] = useState<string | null>(null);
  const [kick, setKick] = useState(0);

  const activeJobs = snapshot.jobs.filter((j) => ACTIVE_STATUSES.has(j.status));
  const leadActive = activeJobs[0];
  const latestDone = snapshot.jobs.find((j) => j.status === 'completed');

  useEffect(() => {
    document.body.classList.add('surface-mini');
    return () => document.body.classList.remove('surface-mini');
  }, []);

  const flash = (msg: string) => {
    setStatusFlash(msg);
    window.setTimeout(() => setStatusFlash(null), 2600);
  };

  const verdict = checkLink(input, { hasDesktopEngine: true });

  const triggerGrab = async (raw: string) => {
    const urls = extractUrlsFromText(raw);
    if (urls.length === 0) {
      flash("That isn't a link");
      return;
    }
    setInput('');
    setKick((k) => k + 1);
    const res = await client.quickGrab({ input: raw, fromSurface: 'mini' });
    if (res.error) {
      flash(res.error.slice(0, 48));
    } else if (res.openedPicker) {
      flash('Pick which videos you want');
    }
  };

  const handlePrimaryAction = async () => {
    if (verdict.kind === 'ok' && input.trim()) {
      await triggerGrab(input);
      return;
    }
    const clip = await client.readClipboardText();
    if (clip.trim()) {
      const clipVerdict = checkLink(clip, { hasDesktopEngine: true });
      if (clipVerdict.kind === 'ok') {
        await triggerGrab(clip);
      } else {
        setInput(clip.trim());
        flash("That isn't a link");
      }
    } else {
      flash('Copy a link first');
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragOver(false);
    const dropped =
      e.dataTransfer.getData('text/uri-list') || e.dataTransfer.getData('text/plain') || '';
    if (dropped.trim()) {
      void triggerGrab(dropped);
    }
  };

  const paintLevel = leadActive
    ? Math.max(12, Math.min(100, 8 + leadActive.progress * 0.92))
    : latestDone && Date.now() - (latestDone.completedAt || 0) < 8000
      ? 100
      : 28;

  const isRecentlyDone =
    !leadActive && latestDone && Date.now() - (latestDone.completedAt || 0) < 8000;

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
        className={`relative flex-1 rounded-[24px] bg-white overflow-hidden flex flex-col justify-between p-3.5 transition-shadow ${
          isDragOver
            ? 'shadow-[0_0_0_3px_#1D28E0,0_18px_40px_-14px_rgba(16,20,107,0.45)]'
            : 'shadow-[0_0_0_1.5px_rgba(16,20,107,0.16),0_18px_40px_-14px_rgba(16,20,107,0.38)]'
        }`}
      >
        <PaintCanvas level={paintLevel} kickSignal={kick} />

        {/* Top row: % + floating title pill + close/expand buttons */}
        <div className="drag-region relative z-10 flex items-center justify-between gap-2.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <b
              className={`paint-num shrink-0 ${
                leadActive
                  ? 'text-[46px]'
                  : isRecentlyDone
                    ? 'text-[32px]'
                    : 'text-[28px]'
              }`}
            >
              {leadActive
                ? `${Math.round(leadActive.progress)}%`
                : isRecentlyDone
                  ? 'Saved'
                  : 'Siphon'}
            </b>

            <div className="bg-white/95 rounded-[18px] px-3.5 py-1.5 shadow-[0_6px_16px_-10px_rgba(16,20,107,0.3)] min-w-0">
              <div className="text-[14px] font-bold text-[#10146B] truncate max-w-[165px]">
                {leadActive
                  ? leadActive.title
                  : statusFlash
                    ? statusFlash
                    : isRecentlyDone && latestDone
                      ? latestDone.title
                      : 'Ready for a link'}
              </div>
              <div className="text-[12.5px] font-medium text-[#3D4190] whitespace-nowrap">
                {leadActive
                  ? formatFriendlyEta(leadActive.etaSeconds, leadActive.phaseLabel)
                  : isRecentlyDone
                    ? 'Just now'
                    : 'Drop or paste below'}
              </div>
            </div>
          </div>

          <div className="no-drag flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              title="Open full Siphon"
              onClick={() => client.showWorkspace()}
              className="w-9 h-9 rounded-full bg-white/95 hover:bg-white text-[#10146B] shadow-[0_4px_12px_-6px_rgba(16,20,107,0.35)] flex items-center justify-center cursor-pointer"
            >
              <ArrowsOutSimple size={16} weight="bold" />
            </button>
            <button
              type="button"
              title="Close mini window"
              onClick={() => client.windowControl('mini', 'hide')}
              className="w-9 h-9 rounded-full bg-white/95 hover:bg-white text-[#10146B] shadow-[0_4px_12px_-6px_rgba(16,20,107,0.35)] flex items-center justify-center cursor-pointer"
            >
              <X size={16} weight="bold" />
            </button>
          </div>
        </div>

        {/* Bottom row: compact Paint pill */}
        <div className="no-drag relative z-10">
          <div
            className="paint-field !py-[5px] !pr-[5px] !pl-[14px] !flex-nowrap"
            data-tone={verdict.tone}
          >
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void handlePrimaryAction();
                }
              }}
              onPaste={(e) => {
                const pasted = e.clipboardData.getData('text');
                if (extractUrlsFromText(pasted).length > 0) {
                  e.preventDefault();
                  void triggerGrab(pasted);
                }
              }}
              placeholder={isDragOver ? 'Drop link here' : 'Paste a link'}
              className="!h-[42px] !text-[16px]"
            />
            <span className="paint-lk shrink-0">
              <LinkSimple size={19} weight="bold" />
            </span>
            <button
              type="button"
              onClick={() => void handlePrimaryAction()}
              className="paint-btn paint-btn-go !min-h-[42px] !px-3.5 !text-[15px] shrink-0"
            >
              {verdict.kind === 'ok' ? (
                <>
                  <DownloadSimple size={16} weight="bold" />
                  <span>Save</span>
                </>
              ) : (
                <>
                  <ClipboardText size={16} weight="bold" />
                  <span>Paste</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
