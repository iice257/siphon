import React from 'react';
import {
  DeviceMobile,
  FolderOpen,
  GearSix,
  Minus,
  PictureInPicture,
  Square,
  X,
} from '@phosphor-icons/react';
import { detectVisitorOs } from '@shared/linkCheck';
import { getSiphonClient, isDesktopRuntime } from '@/lib/siphonClient';
import { SiphonLogo } from './SiphonLogo';

export type PaintView =
  | 'home'
  | 'options'
  | 'pick'
  | 'signin'
  | 'settings'
  | 'pair'
  | 'join'
  | 'asleep';

interface TitleBarProps {
  view: PaintView;
  bridgeConnected: boolean;
  hasSavedBridge: boolean;
  miniOpen: boolean;
  onNavigate: (view: PaintView) => void;
  onReturnHome: () => void;
  onOpenDownloads: () => void;
  onToggleMini: () => void;
}

const RELEASES_URL = 'https://github.com/iice257/siphon/releases/latest';

export const TitleBar: React.FC<TitleBarProps> = ({
  view,
  bridgeConnected,
  hasSavedBridge,
  miniOpen,
  onNavigate,
  onReturnHome,
  onOpenDownloads,
  onToggleMini,
}) => {
  const client = getSiphonClient();
  const isDesktop = isDesktopRuntime();
  const visitorOs = detectVisitorOs();
  const osLabel =
    visitorOs === 'mac' ? 'Mac' : visitorOs === 'linux' ? 'Linux' : 'Windows';

  const isSubView =
    view === 'settings' ||
    view === 'pair' ||
    view === 'options' ||
    view === 'join';

  return (
    <div className="relative z-20 shrink-0 select-none">
      {/* Native frameless window chrome on Desktop */}
      {isDesktop && (
        <div className="drag-region h-[34px] pl-3.5 pr-0 flex items-center justify-between text-[13px] font-medium text-[#10146B]/80">
          <span className="truncate">Siphon</span>
          <div className="no-drag flex items-center h-full">
            <button
              type="button"
              aria-label="Minimize window"
              onClick={() => client.windowControl('workspace', 'minimize')}
              className="w-11 h-full flex items-center justify-center hover:bg-[#10146B]/8 transition-colors"
            >
              <Minus size={14} weight="bold" />
            </button>
            <button
              type="button"
              aria-label="Maximize window"
              onClick={() => client.windowControl('workspace', 'maximize')}
              className="w-11 h-full flex items-center justify-center hover:bg-[#10146B]/8 transition-colors"
            >
              <Square size={12} weight="bold" />
            </button>
            <button
              type="button"
              aria-label="Close window"
              onClick={() => client.windowControl('workspace', 'close')}
              className="w-11 h-full flex items-center justify-center hover:bg-[#D92D2D] hover:text-white transition-colors"
            >
              <X size={14} weight="bold" />
            </button>
          </div>
        </div>
      )}

      {/* Main Paint header bar */}
      <header className="px-4 sm:px-7 py-3.5 min-h-[72px] flex items-center gap-2">
        <button
          type="button"
          onClick={onReturnHome}
          className="inline-flex items-center gap-2.5 text-left rounded-2xl focus-visible:outline-[#10146B] cursor-pointer"
        >
          <SiphonLogo size={36} className="shrink-0" />
          <span className="font-display text-[26px] leading-none text-[#10146B]">
            Siphon
          </span>
        </button>

        <div className="flex-1" />

        {isDesktop ? (
          isSubView ? (
            <button
              type="button"
              onClick={onReturnHome}
              className="paint-btn paint-btn-sm"
            >
              Done
            </button>
          ) : (
            <nav className="flex items-center gap-1" aria-label="Siphon navigation">
              <button
                type="button"
                aria-label="Link a phone"
                onClick={() => onNavigate('pair')}
                className="paint-nav"
              >
                <DeviceMobile size={20} weight="regular" />
                <span className="hidden sm:inline">Link a phone</span>
              </button>
              <button
                type="button"
                aria-label="Open files folder"
                onClick={onOpenDownloads}
                className="paint-nav"
              >
                <FolderOpen size={20} weight="regular" />
                <span className="hidden sm:inline">Files</span>
              </button>
              <button
                type="button"
                aria-label={miniOpen ? 'Hide mini window' : 'Open mini window'}
                onClick={onToggleMini}
                title={miniOpen ? 'Hide mini window' : 'Open mini window'}
                className={`paint-nav ${miniOpen ? 'bg-[#10146B]/10' : ''}`}
              >
                <PictureInPicture size={20} weight={miniOpen ? 'fill' : 'regular'} />
                <span className="hidden md:inline">Mini</span>
              </button>
              <button
                type="button"
                aria-label="Settings"
                onClick={() => onNavigate('settings')}
                className="paint-nav"
              >
                <GearSix size={20} weight="regular" />
                <span className="hidden sm:inline">Settings</span>
              </button>
            </nav>
          )
        ) : (
          <div className="flex items-center gap-2 sm:gap-3">
            {isSubView ? (
              <button
                type="button"
                onClick={onReturnHome}
                className="paint-btn paint-btn-sm"
              >
                Done
              </button>
            ) : (
              <>
                {(bridgeConnected || hasSavedBridge) && (
                  <button
                    type="button"
                    onClick={() => onNavigate(bridgeConnected ? 'join' : 'asleep')}
                    className="inline-flex items-center gap-2 min-h-[42px] px-3 rounded-full hover:bg-[#10146B]/6 font-semibold text-[14.5px] text-[#10146B] transition-colors cursor-pointer"
                  >
                    <span
                      className={`w-3 h-3 rounded-full shrink-0 ${
                        bridgeConnected
                          ? 'bg-[#1F9D5B]'
                          : 'border-[2.5px] border-[#10146B]'
                      }`}
                    />
                    <span className="hidden sm:inline">
                      {bridgeConnected ? 'Home PC is on' : 'Home PC is off'}
                    </span>
                  </button>
                )}

                {!bridgeConnected && (
                  <button
                    type="button"
                    aria-label="Link PC"
                    onClick={() => onNavigate('join')}
                    className="paint-nav"
                  >
                    <DeviceMobile size={19} />
                    <span className="hidden sm:inline">Link PC</span>
                  </button>
                )}

                <a
                  href={RELEASES_URL}
                  target="_blank"
                  rel="noreferrer"
                  className="paint-link text-[15px]"
                >
                  Get it for {osLabel}
                </a>
              </>
            )}
          </div>
        )}
      </header>
    </div>
  );
};
