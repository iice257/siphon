import React, { useState } from 'react';
import {
  CheckCircle,
  Copy,
  FolderOpen,
  Globe,
  Key,
  SignIn,
  Trash,
  WarningCircle,
} from '@phosphor-icons/react';
import type { AppSettings, CookieSource, EngineSnapshot, ExtractionDepth } from '@shared/types';
import { getSiphonClient, isDesktopRuntime } from '@/lib/siphonClient';

interface SettingsViewProps {
  snapshot: EngineSnapshot;
  onUpdate: (patch: Partial<AppSettings>) => void;
  onToast: (msg: string) => void;
}

const ToggleRow: React.FC<{
  label: string;
  description: string;
  checked: boolean;
  onChange: (val: boolean) => void;
}> = ({ label, description, checked, onChange }) => (
  <div className="py-3 flex items-center justify-between gap-4">
    <div>
      <div className="text-[13px] font-medium text-[#E4E7EC]">{label}</div>
      <div className="text-[11.5px] text-[#788090]">{description}</div>
    </div>
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className={`w-10 h-5.5 rounded-full p-0.5 transition-colors shrink-0 ${
        checked ? 'bg-[#4B91FF]' : 'bg-white/[0.11]'
      }`}
    >
      <span
        className={`block w-4.5 h-4.5 rounded-full bg-white shadow-sm transition-transform duration-200 ${
          checked ? 'translate-x-[18px]' : 'translate-x-0'
        }`}
      />
    </button>
  </div>
);

export const SettingsView: React.FC<SettingsViewProps> = ({ snapshot, onUpdate, onToast }) => {
  const client = getSiphonClient();
  const isDesktop = isDesktopRuntime();
  const { settings, health, lastHotkeyStatus } = snapshot;

  const [hotkeyDraft, setHotkeyDraft] = useState(settings.globalHotkey);
  const [customLoginUrl, setCustomLoginUrl] = useState('');

  const applyHotkey = () => {
    onUpdate({ globalHotkey: hotkeyDraft.trim() });
    onToast(`Global hotkey updated to ${hotkeyDraft.trim() || 'Disabled'}`);
  };

  const quickLoginSites = [
    { label: 'X / Twitter', url: 'https://x.com/i/flow/login' },
    { label: 'TikTok', url: 'https://www.tiktok.com/login' },
    { label: 'Instagram', url: 'https://www.instagram.com/accounts/login/' },
    { label: 'YouTube / YT Music', url: 'https://music.youtube.com' },
  ];

  return (
    <div className="flex-1 overflow-y-auto">
      <div className="px-7 py-6 max-w-4xl space-y-8">
      <div className="pb-5 border-b border-white/[0.07]">
        <h2 className="text-[18px] font-semibold tracking-[-0.02em] text-[#F4F5F7]">
          Engine &amp; Capture Settings
        </h2>
        <p className="mt-1 text-[12.5px] text-[#7E8696]">
          Configure storage, hotkeys, 3-tier extraction depth, authentication cookies, and cross-device web bridge.
        </p>
      </div>

      {/* Section 1: Storage & Output */}
      <section className="space-y-2">
        <h3 className="text-[11px] font-semibold uppercase tracking-[0.09em] text-[#6E7686]">
          Storage &amp; Pipeline
        </h3>
        <div className="divide-y divide-white/[0.06] border-t border-white/[0.06]">
          <div className="py-3.5 flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-[13px] font-medium text-[#E4E7EC]">Download Directory</div>
              <div className="font-mono text-[11.5px] text-[#85B8FF] truncate max-w-md">
                {settings.downloadDir}
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={!isDesktop}
                onClick={() => client.pickDownloadDirectory()}
                className="h-8 px-3 rounded-lg bg-white/[0.05] hover:bg-white/[0.09] disabled:opacity-40 border border-white/[0.08] text-[12px] text-[#E4E7EC] flex items-center gap-1.5"
              >
                <FolderOpen size={13} />
                <span>Choose Folder</span>
              </button>
              <button
                type="button"
                disabled={!isDesktop}
                onClick={() => client.revealInFolder(settings.downloadDir)}
                className="h-8 px-3 rounded-lg bg-white/[0.03] hover:bg-white/[0.07] disabled:opacity-40 border border-white/[0.07] text-[12px] text-[#A2AAB8]"
              >
                Open
              </button>
            </div>
          </div>

          <div className="py-3 flex items-center justify-between gap-4">
            <div>
              <div className="text-[13px] font-medium text-[#E4E7EC]">Max Concurrent Downloads</div>
              <div className="text-[11.5px] text-[#788090]">Parallel active jobs in the engine queue</div>
            </div>
            <select
              value={settings.maxConcurrentDownloads}
              onChange={(e) => onUpdate({ maxConcurrentDownloads: Number(e.target.value) })}
              className="h-8 px-3 rounded-lg bg-[#0E1015] border border-white/[0.08] font-mono text-[12px] text-[#E4E7EC]"
            >
              {[1, 2, 3, 4, 5, 6].map((n) => (
                <option key={n} value={n}>{n} parallel</option>
              ))}
            </select>
          </div>

          <ToggleRow
            label="Organize by Platform Subfolder"
            description="Save downloads inside platform folders (e.g. YouTube/, X/, TikTok/)"
            checked={settings.perSiteSubfolder}
            onChange={(v) => onUpdate({ perSiteSubfolder: v })}
          />
          <ToggleRow
            label="Embed Cover Thumbnail & Metadata"
            description="Attach video artwork and title tags to MP4 / MP3 / M4A files"
            checked={settings.embedThumbnail}
            onChange={(v) => onUpdate({ embedThumbnail: v })}
          />
          <ToggleRow
            label="Auto-Download English Subtitles (.srt)"
            description="Save subtitle sidecar files whenever available"
            checked={settings.downloadSubtitles}
            onChange={(v) => onUpdate({ downloadSubtitles: v })}
          />
        </div>
      </section>

      {/* Section 2: Quick-Grab, Tray & Clipboard */}
      <section className="space-y-2">
        <h3 className="text-[11px] font-semibold uppercase tracking-[0.09em] text-[#6E7686]">
          Quick-Grab Modes &amp; Hotkeys
        </h3>
        <div className="divide-y divide-white/[0.06] border-t border-white/[0.06]">
          <div className="py-3.5 flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-[13px] font-medium text-[#E4E7EC]">Global Quick-Grab Hotkey</div>
              <div className="text-[11.5px] text-[#788090]">
                Grabs the current clipboard link from anywhere in Windows (e.g. Alt+Shift+S)
              </div>
              {lastHotkeyStatus && !lastHotkeyStatus.ok && (
                <div className="mt-1 text-[11px] text-[#F87171]">{lastHotkeyStatus.error}</div>
              )}
            </div>
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={hotkeyDraft}
                onChange={(e) => setHotkeyDraft(e.target.value)}
                className="w-36 h-8 px-2.5 rounded-lg bg-[#0E1015] border border-white/[0.08] font-mono text-[12px] text-[#F4F5F7] focus:outline-none focus:border-[#4B91FF]/60"
              />
              <button
                type="button"
                onClick={applyHotkey}
                className="h-8 px-3 rounded-lg bg-[#4B91FF]/16 hover:bg-[#4B91FF]/25 border border-[#4B91FF]/35 text-[12px] text-[#85B8FF]"
              >
                Apply
              </button>
            </div>
          </div>

          <ToggleRow
            label="Smart Clipboard Link Watcher"
            description="Detects copied video links (X, TikTok, YouTube, direct .mp4/.m3u8) with loop & cooldown protection"
            checked={settings.clipboardWatcherEnabled}
            onChange={(v) => onUpdate({ clipboardWatcherEnabled: v })}
          />

          <ToggleRow
            label="Auto-Download Detected Clipboard Links"
            description="When Watcher is on, start downloading immediately instead of showing a 1-click prompt"
            checked={settings.clipboardAutoDownload}
            onChange={(v) => onUpdate({ clipboardAutoDownload: v })}
          />

          <ToggleRow
            label="Minimize to System Tray on Close"
            description="Keep Quick-Grab hotkey, Mini Drop-Box, and background transfers alive when closing Workspace"
            checked={settings.minimizeToTray}
            onChange={(v) => onUpdate({ minimizeToTray: v })}
          />
        </div>
      </section>

      {/* Section 3: 3-Tier Extraction & Cookies */}
      <section className="space-y-2">
        <h3 className="text-[11px] font-semibold uppercase tracking-[0.09em] text-[#6E7686]">
          3-Tier Extraction &amp; Authenticated Sites
        </h3>
        <div className="divide-y divide-white/[0.06] border-t border-white/[0.06]">
          <div className="py-3 flex items-center justify-between gap-4">
            <div>
              <div className="text-[13px] font-medium text-[#E4E7EC]">Default Extraction Depth</div>
              <div className="text-[11.5px] text-[#788090]">Controls how aggressively Siphon scans embedded &amp; 1-hop videos</div>
            </div>
            <select
              value={settings.extractionDepth}
              onChange={(e) => onUpdate({ extractionDepth: e.target.value as ExtractionDepth })}
              className="h-8 px-3 rounded-lg bg-[#0E1015] border border-white/[0.08] text-[12px] text-[#E4E7EC]"
            >
              <option value="auto">Auto (T1 -&gt; T2 -&gt; T3)</option>
              <option value="deep-1hop">Deep Scan + 1-Hop Links</option>
              <option value="force-sniffer">Force Browser Sniffer</option>
            </select>
          </div>

          <div className="py-3 flex items-center justify-between gap-4">
            <div>
              <div className="text-[13px] font-medium text-[#E4E7EC]">Max 1-Hop Links Followed per Page</div>
              <div className="text-[11.5px] text-[#788090]">Limits link crawling to top-scored video links (strictly 1 hop deep)</div>
            </div>
            <select
              value={settings.maxOneHopLinks}
              onChange={(e) => onUpdate({ maxOneHopLinks: Number(e.target.value) })}
              className="h-8 px-3 rounded-lg bg-[#0E1015] border border-white/[0.08] font-mono text-[12px] text-[#E4E7EC]"
            >
              {[4, 8, 10, 14, 20].map((n) => (
                <option key={n} value={n}>{n} links</option>
              ))}
            </select>
          </div>

          <div className="py-3.5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="text-[13px] font-medium text-[#E4E7EC]">Cookie / Session Source</div>
                <div className="text-[11.5px] text-[#788090]">
                  Needed for age-gated or logged-in X, TikTok, Instagram, or private links. Siphon Session avoids Windows Edge DB locks.
                </div>
              </div>
              <select
                value={settings.cookieSource}
                onChange={(e) => onUpdate({ cookieSource: e.target.value as CookieSource })}
                className="h-8 px-3 rounded-lg bg-[#0E1015] border border-white/[0.08] text-[12px] text-[#E4E7EC]"
              >
                <option value="none">None (Anonymous)</option>
                <option value="siphon-session">Siphon Built-in Login Session (Recommended)</option>
                <option value="edge">Microsoft Edge Cookies</option>
                <option value="chrome">Google Chrome Cookies</option>
                <option value="firefox">Firefox Cookies</option>
                <option value="brave">Brave Cookies</option>
                <option value="file">Custom cookies.txt File</option>
              </select>
            </div>

            {settings.cookieSource === 'file' && (
              <div className="flex items-center justify-between gap-2 p-2.5 rounded-lg bg-white/[0.025] border border-white/[0.06]">
                <span className="font-mono text-[11px] text-[#9AA2B1] truncate">
                  {settings.cookiesFilePath || 'No cookies.txt selected'}
                </span>
                <button
                  type="button"
                  disabled={!isDesktop}
                  onClick={() => client.pickCookiesFile()}
                  className="h-7 px-2.5 rounded-md bg-white/[0.06] hover:bg-white/[0.1] text-[11.5px] text-[#E4E7EC] shrink-0"
                >
                  Browse cookies.txt
                </button>
              </div>
            )}

            {/* Quick Site Login Buttons */}
            <div className="pt-1 space-y-2">
              <div className="text-[11.5px] text-[#8E95A3] flex items-center gap-1.5">
                <SignIn size={13} className="text-[#85B8FF]" />
                <span>Sign in inside Siphon&apos;s isolated Chromium session (feeds both Tier 3 Sniffer &amp; yt-dlp):</span>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {quickLoginSites.map((site) => (
                  <button
                    key={site.label}
                    type="button"
                    disabled={!isDesktop}
                    onClick={() => client.openSiteLoginWindow(site.url)}
                    className="h-7 px-2.5 rounded-md bg-white/[0.04] hover:bg-white/[0.08] disabled:opacity-40 border border-white/[0.07] text-[11.5px] text-[#D8DCE3] inline-flex items-center gap-1.5"
                  >
                    <Globe size={12} />
                    <span>{site.label}</span>
                  </button>
                ))}
                <button
                  type="button"
                  disabled={!isDesktop}
                  onClick={async () => {
                    await client.clearSiphonSessionCookies();
                    onToast('Cleared Siphon built-in session cookies');
                  }}
                  className="h-7 px-2.5 rounded-md bg-[#EF4444]/10 hover:bg-[#EF4444]/18 disabled:opacity-40 border border-[#EF4444]/25 text-[11.5px] text-[#FCA5A5] inline-flex items-center gap-1"
                >
                  <Trash size={12} />
                  <span>Clear Session</span>
                </button>
              </div>

              <div className="flex items-center gap-2 pt-1">
                <input
                  type="text"
                  value={customLoginUrl}
                  onChange={(e) => setCustomLoginUrl(e.target.value)}
                  placeholder="Open any custom site login URL (e.g. patreon.com/login)..."
                  className="flex-1 h-8 px-2.5 rounded-lg bg-[#0E1015] border border-white/[0.07] text-[12px] text-[#E4E7EC] placeholder:text-[#586070] focus:outline-none"
                />
                <button
                  type="button"
                  disabled={!isDesktop || !customLoginUrl.trim()}
                  onClick={() => {
                    client.openSiteLoginWindow(customLoginUrl.trim());
                    setCustomLoginUrl('');
                  }}
                  className="h-8 px-3 rounded-lg bg-white/[0.05] hover:bg-white/[0.09] disabled:opacity-40 border border-white/[0.08] text-[12px] text-[#E4E7EC]"
                >
                  Open Login
                </button>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Section 4: Cross-Device Web Companion Bridge & Engine Health */}
      <section className="space-y-2 pb-6">
        <h3 className="text-[11px] font-semibold uppercase tracking-[0.09em] text-[#6E7686]">
          Web Companion Bridge &amp; Bundled Engine Health
        </h3>
        <div className="divide-y divide-white/[0.06] border-t border-white/[0.06]">
          <ToggleRow
            label="Enable Local Web Bridge (127.0.0.1)"
            description={`Lets Siphon's Vercel web app pair with this desktop engine on port ${settings.bridgePort}`}
            checked={settings.bridgeEnabled}
            onChange={(v) => onUpdate({ bridgeEnabled: v })}
          />

          {settings.bridgeEnabled && settings.bridgeToken && (
            <div className="py-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-[12px] text-[#9AA2B1]">
                <Key size={14} className="text-[#85B8FF]" />
                <span>Pairing Token:</span>
                <code className="font-mono text-[11.5px] px-2 py-0.5 rounded bg-white/[0.04] border border-white/[0.07] text-[#E4E7EC]">
                  {settings.bridgeToken}
                </code>
              </div>
              <button
                type="button"
                onClick={() => {
                  client.copyText(settings.bridgeToken);
                  onToast('Bridge pairing token copied');
                }}
                className="h-7 px-2.5 rounded-md bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.07] text-[11.5px] text-[#D8DCE3] inline-flex items-center gap-1"
              >
                <Copy size={12} />
                <span>Copy Token</span>
              </button>
            </div>
          )}

          {/* Engine Health Row */}
          <div className="py-3.5 grid grid-cols-1 sm:grid-cols-3 gap-3">
            {[
              { label: 'yt-dlp', data: health.ytDlp },
              { label: 'FFmpeg', data: health.ffmpeg },
              { label: 'FFprobe', data: health.ffprobe },
            ].map((b) => (
              <div
                key={b.label}
                className="px-3 py-2.5 rounded-lg bg-[#0E1014] border border-white/[0.06] flex items-center justify-between gap-2"
              >
                <div>
                  <div className="text-[12px] font-medium text-[#E4E7EC] flex items-center gap-1.5">
                    {b.data.available ? (
                      <CheckCircle size={13} weight="fill" className="text-[#4ADE80]" />
                    ) : (
                      <WarningCircle size={13} weight="fill" className="text-[#F87171]" />
                    )}
                    <span>{b.label}</span>
                  </div>
                  <div className="mt-0.5 font-mono text-[10.5px] text-[#6E7686] truncate max-w-[155px]">
                    {b.data.version}
                  </div>
                </div>
                {b.data.bundled && (
                  <span className="font-mono text-[9.5px] uppercase px-1.5 py-px rounded bg-[#4B91FF]/12 text-[#85B8FF]">
                    Bundled
                  </span>
                )}
              </div>
            ))}
          </div>
        </div>
      </section>
      </div>
    </div>
  );
};
