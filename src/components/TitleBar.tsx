import React from 'react';
import {
  ClipboardText,
  Minus,
  PictureInPicture,
  Square,
  X,
  PlugsConnected,
} from '@phosphor-icons/react';
import type { EngineSnapshot } from '@shared/types';
import { getSiphonClient, isDesktopRuntime } from '@/lib/siphonClient';
import { SiphonLogo } from './SiphonLogo';

interface TitleBarProps {
  snapshot: EngineSnapshot;
  bridgeConnected?: boolean;
  onOpenBridgeModal?: () => void;
}

export const TitleBar: React.FC<TitleBarProps> = ({
  snapshot,
  bridgeConnected,
  onOpenBridgeModal,
}) => {
  const client = getSiphonClient();
  const isDesktop = isDesktopRuntime();
  const activeCount = snapshot.jobs.filter((j) =>
    ['queued', 'resolving', 'downloading', 'muxing', 'splitting'].includes(j.status)
  ).length;

  const toggleClipboardWatch = () => {
    client.updateSettings({
      clipboardWatcherEnabled: !snapshot.settings.clipboardWatcherEnabled,
    });
  };

  return (
    <header className="drag-region h-11 shrink-0 select-none border-b border-white/[0.07] bg-[#0D0F13]/95 px-3.5 flex items-center justify-between">
      {/* Brand + live mode status */}
      <div className="flex items-center gap-2.5 min-w-0">
        <SiphonLogo size={20} className="shrink-0" />
        <span className="text-[13px] font-semibold tracking-[-0.02em] text-[#F4F5F7]">
          Siphon
        </span>
        <span className="font-mono text-[10px] tracking-[0.06em] uppercase text-[#666E7E] px-1.5 py-0.5 rounded bg-white/[0.04] border border-white/[0.06]">
          v{snapshot.version}
        </span>

        {activeCount > 0 && (
          <div className="ml-2 flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-[#4B91FF]/12 border border-[#4B91FF]/25 text-[#85B8FF]">
            <span className="w-1.5 h-1.5 rounded-full bg-[#4B91FF] animate-siphon-pulse" />
            <span className="font-mono text-[11px] font-medium">
              {activeCount} active
            </span>
          </div>
        )}
      </div>

      {/* Right quick controls + native window chrome */}
      <div className="no-drag flex items-center gap-1.5">
        {isDesktop ? (
          <>
            <button
              type="button"
              onClick={toggleClipboardWatch}
              title={
                snapshot.settings.clipboardWatcherEnabled
                  ? 'Clipboard Watcher is active — click to pause'
                  : 'Enable automatic Clipboard Link Watcher'
              }
              className={`h-7 px-2.5 rounded-lg text-[11.5px] font-medium flex items-center gap-1.5 transition-all active:scale-[0.98] border ${
                snapshot.settings.clipboardWatcherEnabled
                  ? 'bg-[#4B91FF]/14 border-[#4B91FF]/35 text-[#85B8FF]'
                  : 'bg-white/[0.025] border-white/[0.07] text-[#8E95A3] hover:text-[#F4F5F7] hover:bg-white/[0.05]'
              }`}
            >
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  snapshot.settings.clipboardWatcherEnabled
                    ? 'bg-[#4B91FF] animate-siphon-pulse'
                    : 'bg-[#525866]'
                }`}
              />
              <ClipboardText size={13} weight="regular" />
              <span>Clipboard</span>
            </button>

            <button
              type="button"
              onClick={() => client.toggleMiniDropBox()}
              title="Toggle Always-on-Top Mini Drop-Box"
              className={`h-7 px-2.5 rounded-lg text-[11.5px] font-medium flex items-center gap-1.5 transition-all active:scale-[0.98] border ${
                snapshot.activeSurface.miniOpen
                  ? 'bg-white/[0.10] border-white/[0.16] text-[#F4F5F7]'
                  : 'bg-white/[0.025] border-white/[0.07] text-[#8E95A3] hover:text-[#F4F5F7] hover:bg-white/[0.05]'
              }`}
            >
              <PictureInPicture size={13} weight="regular" />
              <span>Drop-Box</span>
            </button>

            <div className="w-px h-4 bg-white/[0.08] mx-1.5" />

            <button
              type="button"
              aria-label="Minimize window"
              onClick={() => client.windowControl('workspace', 'minimize')}
              className="w-7 h-7 rounded-md flex items-center justify-center text-[#8E95A3] hover:text-[#F4F5F7] hover:bg-white/[0.06] transition-colors"
            >
              <Minus size={13} weight="regular" />
            </button>
            <button
              type="button"
              aria-label="Maximize window"
              onClick={() => client.windowControl('workspace', 'maximize')}
              className="w-7 h-7 rounded-md flex items-center justify-center text-[#8E95A3] hover:text-[#F4F5F7] hover:bg-white/[0.06] transition-colors"
            >
              <Square size={11} weight="regular" />
            </button>
            <button
              type="button"
              aria-label={snapshot.settings.minimizeToTray ? 'Hide to Tray' : 'Close Siphon'}
              title={snapshot.settings.minimizeToTray ? 'Hide to System Tray' : 'Quit Siphon'}
              onClick={() => client.windowControl('workspace', 'close')}
              className="w-7 h-7 rounded-md flex items-center justify-center text-[#8E95A3] hover:text-white hover:bg-[#EF4444]/85 transition-colors"
            >
              <X size={13} weight="regular" />
            </button>
          </>
        ) : (
          <button
            type="button"
            onClick={onOpenBridgeModal}
            className={`h-7 px-3 rounded-lg text-[11.5px] font-medium flex items-center gap-1.5 border transition-all active:scale-[0.98] ${
              bridgeConnected
                ? 'bg-[#22C55E]/12 border-[#22C55E]/30 text-[#4ADE80]'
                : 'bg-[#4B91FF]/14 border-[#4B91FF]/35 text-[#85B8FF] hover:bg-[#4B91FF]/22'
            }`}
          >
            <PlugsConnected size={13} weight="regular" />
            <span>{bridgeConnected ? 'Desktop Bridge Live' : 'Connect Desktop / Get .exe'}</span>
          </button>
        )}
      </div>
    </header>
  );
};
