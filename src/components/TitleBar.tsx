import React from 'react';
import {
  ArrowUpRight,
  ClipboardText,
  FolderOpen,
  GitBranch,
  Minus,
  PictureInPicture,
  PlugsConnected,
  Square,
  X,
} from '@phosphor-icons/react';
import type { EngineSnapshot } from '@shared/types';
import { getSiphonClient, isDesktopRuntime } from '@/lib/siphonClient';
import { SiphonLogo } from './SiphonLogo';

interface TitleBarProps {
  snapshot: EngineSnapshot;
  activeCount?: number;
  bridgeConnected?: boolean;
  onOpenBridgeModal?: () => void;
}

const ACTIVE_STATUSES = new Set(['queued', 'resolving', 'downloading', 'muxing', 'splitting']);

function countActiveJobs(snapshot: EngineSnapshot): number {
  let count = 0;
  for (const j of snapshot.jobs) {
    if (ACTIVE_STATUSES.has(j.status)) count++;
  }
  return count;
}

function areTitleBarPropsEqual(prev: TitleBarProps, next: TitleBarProps): boolean {
  const prevActive = prev.activeCount ?? countActiveJobs(prev.snapshot);
  const nextActive = next.activeCount ?? countActiveJobs(next.snapshot);
  return (
    prevActive === nextActive &&
    prev.bridgeConnected === next.bridgeConnected &&
    prev.onOpenBridgeModal === next.onOpenBridgeModal &&
    prev.snapshot.version === next.snapshot.version &&
    prev.snapshot.activeProbe?.status === next.snapshot.activeProbe?.status &&
    prev.snapshot.activeProbe?.activeTierLabel === next.snapshot.activeProbe?.activeTierLabel &&
    prev.snapshot.settings.downloadDir === next.snapshot.settings.downloadDir &&
    prev.snapshot.settings.clipboardWatcherEnabled === next.snapshot.settings.clipboardWatcherEnabled &&
    prev.snapshot.settings.minimizeToTray === next.snapshot.settings.minimizeToTray &&
    prev.snapshot.activeSurface.miniOpen === next.snapshot.activeSurface.miniOpen
  );
}

const TitleBarInner: React.FC<TitleBarProps> = ({
  snapshot,
  activeCount: activeCountProp,
  bridgeConnected,
  onOpenBridgeModal,
}) => {
  const client = getSiphonClient();
  const isDesktop = isDesktopRuntime();
  const activeCount = activeCountProp ?? countActiveJobs(snapshot);
  const isProbing = snapshot.activeProbe?.status === 'probing';

  const toggleClipboardWatch = () => {
    client.updateSettings({
      clipboardWatcherEnabled: !snapshot.settings.clipboardWatcherEnabled,
    });
  };

  return (
    <header className="drag-region h-11 shrink-0 select-none border-b border-white/[0.08] bg-[#0D0D0F] px-3.5 flex items-center justify-between">
      {/* Sculpted Editorial Hardware Brand Mark */}
      <div className="flex items-center gap-2.5 min-w-0">
        <SiphonLogo size={21} className="shrink-0" />
        <span className="font-display text-[14px] font-extrabold tracking-[0.12em] uppercase text-[#F2F0EC]">
          Siphon
        </span>
        <span className="font-mono text-[9.5px] tracking-[0.1em] uppercase text-[#6D6A64] px-1.5 py-0.5 rounded bg-white/[0.03] border border-white/[0.07]">
          MK·I / {snapshot.version}
        </span>

        {(activeCount > 0 || isProbing) && (
          <div className="ml-1.5 flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#FF541F]/14 border border-[#FF541F]/35 text-[#FF8C66]">
            <span className="w-1.5 h-1.5 rounded-full bg-[#FF541F] animate-siphon-pulse" />
            <span className="font-mono text-[10.5px] font-medium tracking-[0.04em] uppercase">
              {isProbing ? snapshot.activeProbe?.activeTierLabel || 'Probing' : `${activeCount} Capturing`}
            </span>
          </div>
        )}
      </div>

      {/* Right Hardware Switches + Native Window Controls */}
      <div className="no-drag flex items-center gap-1.5">
        {isDesktop ? (
          <>
            <button
              type="button"
              onClick={() => client.openDownloadsFolder()}
              title={`Open Downloads Folder (${snapshot.settings.downloadDir})`}
              className="h-7 px-2.5 rounded-lg text-[11px] font-medium flex items-center gap-1.5 transition-all active:scale-[0.98] milled-key text-[#9E9B94] hover:text-[#F2F0EC]"
            >
              <FolderOpen size={13} weight="regular" />
              <span className="hidden sm:inline">Vault</span>
            </button>

            <button
              type="button"
              onClick={toggleClipboardWatch}
              title={
                snapshot.settings.clipboardWatcherEnabled
                  ? 'Clipboard Watcher armed — click to disarm'
                  : 'Arm automatic Clipboard Link Watcher'
              }
              className={`h-7 px-2.5 rounded-lg text-[11px] font-medium flex items-center gap-1.5 transition-all active:scale-[0.98] border ${
                snapshot.settings.clipboardWatcherEnabled
                  ? 'bg-[#FF541F]/14 border-[#FF541F]/40 text-[#FF8C66]'
                  : 'milled-key text-[#9E9B94] hover:text-[#F2F0EC]'
              }`}
            >
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  snapshot.settings.clipboardWatcherEnabled
                    ? 'bg-[#FF541F] shadow-[0_0_6px_rgba(255,84,31,0.75)]'
                    : 'bg-[#52504C]'
                }`}
              />
              <ClipboardText size={13} weight="regular" />
              <span>Watch</span>
            </button>

            <button
              type="button"
              onClick={() => client.toggleMiniDropBox()}
              title="Toggle Always-on-Top Mini Drop-Box"
              className={`h-7 px-2.5 rounded-lg text-[11px] font-medium flex items-center gap-1.5 transition-all active:scale-[0.98] border ${
                snapshot.activeSurface.miniOpen
                  ? 'bg-[#F2F0EC]/12 border-[#F2F0EC]/25 text-[#F2F0EC]'
                  : 'milled-key text-[#9E9B94] hover:text-[#F2F0EC]'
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
              className="w-7 h-7 rounded-md flex items-center justify-center text-[#8B8881] hover:text-[#F2F0EC] hover:bg-white/[0.06] transition-colors"
            >
              <Minus size={13} weight="regular" />
            </button>
            <button
              type="button"
              aria-label="Maximize window"
              onClick={() => client.windowControl('workspace', 'maximize')}
              className="w-7 h-7 rounded-md flex items-center justify-center text-[#8B8881] hover:text-[#F2F0EC] hover:bg-white/[0.06] transition-colors"
            >
              <Square size={11} weight="regular" />
            </button>
            <button
              type="button"
              aria-label={snapshot.settings.minimizeToTray ? 'Hide to Tray' : 'Close Siphon'}
              title={snapshot.settings.minimizeToTray ? 'Hide to System Tray' : 'Quit Siphon'}
              onClick={() => client.windowControl('workspace', 'close')}
              className="w-7 h-7 rounded-md flex items-center justify-center text-[#8B8881] hover:text-white hover:bg-[#F04438]/85 transition-colors"
            >
              <X size={13} weight="regular" />
            </button>
          </>
        ) : (
          <div className="flex items-center gap-1.5">
            <a
              href="https://github.com/iice257/siphon"
              target="_blank"
              rel="noreferrer"
              className="h-7 px-2.5 rounded-lg text-[11px] font-medium flex items-center gap-1.5 milled-key text-[#C5C2BA] hover:text-[#F2F0EC] transition-all"
            >
              <GitBranch size={13} weight="regular" />
              <span>GitHub</span>
              <ArrowUpRight size={11} className="opacity-65" />
            </a>
            <button
              type="button"
              onClick={onOpenBridgeModal}
              className={`h-7 px-3 rounded-lg text-[11px] font-medium flex items-center gap-1.5 border transition-all active:scale-[0.98] ${
                bridgeConnected
                  ? 'bg-[#38D399]/12 border-[#38D399]/35 text-[#6EE7B7]'
                  : 'bg-[#FF541F]/16 border-[#FF541F]/40 text-[#FF8C66] hover:bg-[#FF541F]/24'
              }`}
            >
              <PlugsConnected size={13} weight="regular" />
              <span>{bridgeConnected ? 'Desktop Bridge Live' : 'Pair Desktop / Get App'}</span>
            </button>
          </div>
        )}
      </div>
    </header>
  );
};

export const TitleBar = React.memo(TitleBarInner, areTitleBarPropsEqual);
TitleBar.displayName = 'TitleBar';
