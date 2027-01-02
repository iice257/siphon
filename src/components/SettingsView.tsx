import React, { useState } from 'react';
import {
  ArrowsClockwise,
  CaretDown,
  CaretUp,
  CheckCircle,
  Copy,
  Globe,
  Trash,
  WarningCircle,
} from '@phosphor-icons/react';
import type {
  AppSettings,
  CookieSource,
  EngineSnapshot,
  ExtractionDepth,
  ResolutionTarget,
} from '@shared/types';
import { getCloudApiBaseUrl, setCloudApiBaseUrl } from '@/lib/cloudDownloader';
import { getSiphonClient, isDesktopRuntime } from '@/lib/siphonClient';

interface SettingsViewProps {
  snapshot: EngineSnapshot;
  onUpdate: (patch: Partial<AppSettings>) => void;
  onOpenPair: () => void;
  onToast: (msg: string) => void;
}

const QUICK_LOGIN_SITES = [
  { label: 'X', url: 'https://x.com/i/flow/login' },
  { label: 'Instagram', url: 'https://www.instagram.com/accounts/login/' },
  { label: 'TikTok', url: 'https://www.tiktok.com/login' },
  { label: 'YouTube', url: 'https://music.youtube.com' },
];

export const SettingsView: React.FC<SettingsViewProps> = ({
  snapshot,
  onUpdate,
  onOpenPair,
  onToast,
}) => {
  const client = getSiphonClient();
  const isDesktop = isDesktopRuntime();
  const { settings, health, lastHotkeyStatus } = snapshot;

  const [showSignInPanel, setShowSignInPanel] = useState(false);
  const [editingHotkey, setEditingHotkey] = useState(false);
  const [hotkeyDraft, setHotkeyDraft] = useState(settings.globalHotkey);
  const [customLoginUrl, setCustomLoginUrl] = useState('');
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [updatingYtDlp, setUpdatingYtDlp] = useState(false);
  const [cloudUrlDraft, setCloudUrlDraft] = useState(getCloudApiBaseUrl());

  const activePreset =
    settings.presets.find((p) => p.id === settings.activePresetId) || settings.presets[0];
  const defaultResolution: ResolutionTarget = activePreset?.options.resolution || 'best';

  const clipboardMode = !settings.clipboardWatcherEnabled
    ? 'off'
    : settings.clipboardAutoDownload
      ? 'auto'
      : 'ask';

  const handleClipboardModeChange = (mode: string) => {
    if (mode === 'off') {
      onUpdate({ clipboardWatcherEnabled: false, clipboardAutoDownload: false });
    } else if (mode === 'ask') {
      onUpdate({ clipboardWatcherEnabled: true, clipboardAutoDownload: false });
    } else {
      onUpdate({ clipboardWatcherEnabled: true, clipboardAutoDownload: true });
    }
  };

  const handleDefaultQualityChange = (res: ResolutionTarget) => {
    if (!activePreset) return;
    const updated = settings.presets.map((p) =>
      p.id === activePreset.id
        ? { ...p, options: { ...p.options, resolution: res } }
        : p
    );
    onUpdate({ presets: updated });
    onToast(`Default quality set to ${res === 'best' ? 'Best' : `${res}p`}`);
  };

  const handleSaveHotkey = () => {
    onUpdate({ globalHotkey: hotkeyDraft.trim() });
    setEditingHotkey(false);
    onToast(`Shortcut updated to ${hotkeyDraft.trim() || 'Off'}`);
  };

  const handleUpdateYtDlp = async () => {
    setUpdatingYtDlp(true);
    const res = await client.updateYtDlp();
    setUpdatingYtDlp(false);
    if (res.ok) {
      onToast(`Downloader updated to ${res.version}`);
    } else {
      onToast(res.error || 'Could not update right now');
    }
  };

  const folderDisplay = settings.downloadDir
    .replace(/^C:\\Users\\[^\\]+\\/i, '')
    .replace(/\\/g, ', ');

  return (
    <main className="relative z-10 flex-1 overflow-y-auto px-5 sm:px-10 pt-2 pb-16">
      <div className="max-w-[660px] mx-auto space-y-6">
        <h1 className="font-display text-[42px] sm:text-[50px] text-[#10146B]">Settings</h1>

        {/* 7 core plain-English Paint settings */}
        <div className="paint-card px-6 sm:px-7 py-2">
          {/* 1. Save to */}
          <div className="paint-set-row">
            <div className="min-w-0">
              <b className="text-[17px] font-bold block">Save to</b>
              <span className="text-[15px] text-[#3D4190] block truncate">
                {folderDisplay || 'Downloads, Siphon'}
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={!isDesktop}
                onClick={() => client.pickDownloadDirectory()}
                className="paint-btn paint-btn-sm"
              >
                Change
              </button>
            </div>
          </div>

          {/* 2. Quality */}
          <div className="paint-set-row">
            <div>
              <b className="text-[17px] font-bold block">Quality</b>
              <span className="text-[15px] text-[#3D4190]">
                Default video quality when you paste a link
              </span>
            </div>
            <select
              aria-label="Default quality"
              value={defaultResolution}
              onChange={(e) => handleDefaultQualityChange(e.target.value as ResolutionTarget)}
              className="paint-select"
            >
              <option value="best">Best</option>
              <option value="2160">4K</option>
              <option value="1080">1080p HD</option>
              <option value="720">720p</option>
              <option value="480">480p</option>
            </select>
          </div>

          {/* 3. When I copy a link */}
          <div className="paint-set-row">
            <div>
              <b className="text-[17px] font-bold block">When I copy a link</b>
              <span className="text-[15px] text-[#3D4190]">
                Watch for copied video or song links
              </span>
            </div>
            <select
              aria-label="When I copy a link"
              value={clipboardMode}
              onChange={(e) => handleClipboardModeChange(e.target.value)}
              className="paint-select"
            >
              <option value="off">Do nothing</option>
              <option value="ask">Ask to save it</option>
              <option value="auto">Save right away</option>
            </select>
          </div>

          {/* 4. Mini window shortcut */}
          <div className="paint-set-row flex-wrap">
            <div>
              <b className="text-[17px] font-bold block">Mini window</b>
              <span className="text-[15px] text-[#3D4190]">
                Press these keys anywhere to open it
              </span>
              {lastHotkeyStatus && !lastHotkeyStatus.ok && (
                <span className="text-[13.5px] text-[#D92D2D] block mt-0.5">
                  {lastHotkeyStatus.error}
                </span>
              )}
            </div>
            {editingHotkey ? (
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={hotkeyDraft}
                  onChange={(e) => setHotkeyDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleSaveHotkey();
                  }}
                  className="paint-input w-36"
                />
                <button
                  type="button"
                  onClick={handleSaveHotkey}
                  className="paint-btn paint-btn-sm"
                >
                  Save
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setEditingHotkey(true)}
                className="paint-btn paint-btn-sm"
              >
                {settings.globalHotkey || 'Off'}
              </button>
            )}
          </div>

          {/* 5. Keep running when closed */}
          <div className="paint-set-row">
            <div>
              <b className="text-[17px] font-bold block">Keep running when closed</b>
              <span className="text-[15px] text-[#3D4190]">
                So your phone can still reach this PC
              </span>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={settings.minimizeToTray}
              aria-label="Keep running when closed"
              onClick={() => onUpdate({ minimizeToTray: !settings.minimizeToTray })}
              className="paint-tog"
            >
              <span />
            </button>
          </div>

          {/* 6. Signed-in sites */}
          <div className="paint-set-row flex-col !items-stretch gap-3">
            <div className="flex items-center justify-between gap-4">
              <div>
                <b className="text-[17px] font-bold block">Signed-in sites</b>
                <span className="text-[15px] text-[#3D4190]">
                  {settings.cookieSource === 'siphon-session'
                    ? 'Using your Siphon sign-ins'
                    : settings.cookieSource === 'none'
                      ? 'Not signed in anywhere yet'
                      : `Using ${settings.cookieSource} cookies`}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setShowSignInPanel((v) => !v)}
                className="paint-btn paint-btn-sm"
              >
                {showSignInPanel ? 'Hide' : 'Manage'}
              </button>
            </div>

            {showSignInPanel && (
              <div className="pt-1 pb-2 space-y-3">
                <div className="flex flex-wrap gap-2">
                  {QUICK_LOGIN_SITES.map((s) => (
                    <button
                      key={s.label}
                      type="button"
                      disabled={!isDesktop}
                      onClick={() => client.openSiteLoginWindow(s.url)}
                      className="paint-btn paint-btn-sm"
                    >
                      <Globe size={16} />
                      <span>Sign in to {s.label}</span>
                    </button>
                  ))}
                  <button
                    type="button"
                    disabled={!isDesktop}
                    onClick={async () => {
                      await client.clearSiphonSessionCookies();
                      onToast('Signed out of all sites');
                    }}
                    className="paint-btn paint-btn-sm paint-btn-danger"
                  >
                    <Trash size={15} />
                    <span>Sign out all</span>
                  </button>
                </div>

                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={customLoginUrl}
                    onChange={(e) => setCustomLoginUrl(e.target.value)}
                    placeholder="Or open any website login (e.g. patreon.com/login)"
                    className="paint-input flex-1"
                  />
                  <button
                    type="button"
                    disabled={!isDesktop || !customLoginUrl.trim()}
                    onClick={() => {
                      client.openSiteLoginWindow(customLoginUrl.trim());
                      setCustomLoginUrl('');
                    }}
                    className="paint-btn paint-btn-sm"
                  >
                    Open
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* 7. Linked devices */}
          <div className="paint-set-row">
            <div>
              <b className="text-[17px] font-bold block">Linked devices</b>
              <span className="text-[15px] text-[#3D4190]">
                {snapshot.remoteTunnel?.status === 'online'
                  ? 'Phone link is active right now'
                  : 'Link a phone or iPad to use this PC'}
              </span>
            </div>
            <button
              type="button"
              onClick={onOpenPair}
              className="paint-btn paint-btn-sm"
            >
              Link another
            </button>
          </div>
        </div>

        {/* Collapsible Advanced section (preserves 100% of power-user features cleanly) */}
        <div className="space-y-3">
          <button
            type="button"
            onClick={() => setShowAdvanced((v) => !v)}
            className="paint-link text-[15.5px]"
          >
            <span>Advanced</span>
            {showAdvanced ? <CaretUp size={16} weight="bold" /> : <CaretDown size={16} weight="bold" />}
          </button>

          {showAdvanced && (
            <div className="paint-card px-6 sm:px-7 py-3 space-y-1">
              <div className="paint-set-row">
                <div>
                  <b className="text-[16px] font-bold block">Parallel downloads</b>
                  <span className="text-[14px] text-[#3D4190]">How many files download at once</span>
                </div>
                <select
                  value={settings.maxConcurrentDownloads}
                  onChange={(e) => onUpdate({ maxConcurrentDownloads: Number(e.target.value) })}
                  className="paint-select"
                >
                  {[1, 2, 3, 4, 5, 6].map((n) => (
                    <option key={n} value={n}>
                      {n} at once
                    </option>
                  ))}
                </select>
              </div>

              <div className="paint-set-row">
                <div>
                  <b className="text-[16px] font-bold block">Organize by website folder</b>
                  <span className="text-[14px] text-[#3D4190]">Put YouTube, X, TikTok in separate folders</span>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={settings.perSiteSubfolder}
                  onClick={() => onUpdate({ perSiteSubfolder: !settings.perSiteSubfolder })}
                  className="paint-tog"
                >
                  <span />
                </button>
              </div>

              <div className="paint-set-row">
                <div>
                  <b className="text-[16px] font-bold block">Save cover art &amp; tags</b>
                  <span className="text-[14px] text-[#3D4190]">Embed thumbnails on songs and videos</span>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={settings.embedThumbnail}
                  onClick={() => onUpdate({ embedThumbnail: !settings.embedThumbnail })}
                  className="paint-tog"
                >
                  <span />
                </button>
              </div>

              <div className="paint-set-row">
                <div>
                  <b className="text-[16px] font-bold block">Always grab subtitles</b>
                  <span className="text-[14px] text-[#3D4190]">Download English captions when available</span>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={settings.downloadSubtitles}
                  onClick={() => onUpdate({ downloadSubtitles: !settings.downloadSubtitles })}
                  className="paint-tog"
                >
                  <span />
                </button>
              </div>

              <div className="paint-set-row">
                <div>
                  <b className="text-[16px] font-bold block">Page scanning depth</b>
                  <span className="text-[14px] text-[#3D4190]">How deep Siphon looks for hidden videos</span>
                </div>
                <select
                  value={settings.extractionDepth}
                  onChange={(e) => onUpdate({ extractionDepth: e.target.value as ExtractionDepth })}
                  className="paint-select"
                >
                  <option value="auto">Automatic</option>
                  <option value="deep-1hop">Follow 1-hop links</option>
                  <option value="force-sniffer">Browser sniffer</option>
                </select>
              </div>

              <div className="paint-set-row">
                <div>
                  <b className="text-[16px] font-bold block">Cookie source</b>
                  <span className="text-[14px] text-[#3D4190]">Where Siphon reads site logins from</span>
                </div>
                <select
                  value={settings.cookieSource}
                  onChange={(e) => onUpdate({ cookieSource: e.target.value as CookieSource })}
                  className="paint-select"
                >
                  <option value="none">None</option>
                  <option value="siphon-session">Siphon built-in session</option>
                  <option value="edge">Microsoft Edge</option>
                  <option value="chrome">Chrome</option>
                  <option value="firefox">Firefox</option>
                  <option value="brave">Brave</option>
                  <option value="file">cookies.txt file</option>
                </select>
              </div>

              {settings.cookieSource === 'file' && (
                <div className="paint-set-row">
                  <span className="text-[14px] text-[#3D4190] truncate">
                    {settings.cookiesFilePath || 'No cookies.txt selected'}
                  </span>
                  <button
                    type="button"
                    disabled={!isDesktop}
                    onClick={() => client.pickCookiesFile()}
                    className="paint-btn paint-btn-sm"
                  >
                    Browse
                  </button>
                </div>
              )}

              <div className="paint-set-row">
                <div>
                  <b className="text-[16px] font-bold block">Local web bridge</b>
                  <span className="text-[14px] text-[#3D4190]">
                    Port {settings.bridgePort} for browser companion
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  {settings.bridgeToken && (
                    <button
                      type="button"
                      onClick={() => {
                        client.copyText(settings.bridgeToken);
                        onToast('Bridge token copied');
                      }}
                      className="paint-btn paint-btn-sm"
                    >
                      <Copy size={14} />
                      <span>Copy token</span>
                    </button>
                  )}
                  <button
                    type="button"
                    role="switch"
                    aria-checked={settings.bridgeEnabled}
                    onClick={() => onUpdate({ bridgeEnabled: !settings.bridgeEnabled })}
                    className="paint-tog"
                  >
                    <span />
                  </button>
                </div>
              </div>

              {/* Cloud server URL override (useful for self-hosting) */}
              <div className="paint-set-row flex-wrap">
                <div>
                  <b className="text-[16px] font-bold block">Cloud relay server</b>
                  <span className="text-[14px] text-[#3D4190]">
                    Handles 6-letter pairing codes &amp; browser downloads
                  </span>
                </div>
                <div className="flex items-center gap-2 w-full sm:w-auto">
                  <input
                    type="text"
                    value={cloudUrlDraft}
                    onChange={(e) => setCloudUrlDraft(e.target.value)}
                    className="paint-input flex-1 sm:w-56 !text-[13.5px]"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      setCloudApiBaseUrl(cloudUrlDraft);
                      onToast('Cloud server URL updated');
                    }}
                    className="paint-btn paint-btn-sm"
                  >
                    Save
                  </button>
                </div>
              </div>

              {/* Bundled engine status & 1-click yt-dlp update */}
              {isDesktop && (
                <div className="py-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <b className="text-[16px] font-bold">Downloader engine</b>
                    <button
                      type="button"
                      disabled={updatingYtDlp}
                      onClick={handleUpdateYtDlp}
                      className="paint-btn paint-btn-sm"
                    >
                      <ArrowsClockwise
                        size={15}
                        className={updatingYtDlp ? 'animate-spin' : ''}
                      />
                      <span>{updatingYtDlp ? 'Updating...' : 'Update yt-dlp'}</span>
                    </button>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    {[
                      { label: 'yt-dlp', data: health.ytDlp },
                      { label: 'FFmpeg', data: health.ffmpeg },
                      { label: 'FFprobe', data: health.ffprobe },
                    ].map((b) => (
                      <div
                        key={b.label}
                        className="px-3.5 py-2.5 rounded-2xl bg-[#F4F5FF] flex items-center gap-2"
                      >
                        {b.data.available ? (
                          <CheckCircle size={17} weight="fill" className="text-[#1F9D5B] shrink-0" />
                        ) : (
                          <WarningCircle size={17} weight="fill" className="text-[#D92D2D] shrink-0" />
                        )}
                        <div className="min-w-0">
                          <div className="text-[14px] font-bold text-[#10146B]">{b.label}</div>
                          <div className="text-[12px] text-[#3D4190] truncate">{b.data.version}</div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </main>
  );
};
