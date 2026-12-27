import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import {
  ArrowsClockwise,
  CheckCircle,
  Copy,
  FolderOpen,
  Globe,
  Key,
  LinkSimple,
  QrCode,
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
      <div className="text-[13px] font-medium text-[#F2F0EC]">{label}</div>
      <div className="text-[11.5px] text-[#7C7973]">{description}</div>
    </div>
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className={`w-10 h-5.5 rounded-full p-0.5 transition-colors shrink-0 border ${
        checked
          ? 'bg-[#FF541F] border-[#FF7447]/60'
          : 'bg-[#18181C] border-white/[0.1]'
      }`}
    >
      <span
        className={`block w-4 h-4 rounded-full bg-[#F2F0EC] shadow-sm transition-transform duration-200 ${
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
  const [updatingYtDlp, setUpdatingYtDlp] = useState(false);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);

  const remoteTunnel = snapshot.remoteTunnel || { status: 'off' as const };
  const magicPairLink =
    remoteTunnel.status === 'online' && remoteTunnel.url && settings.bridgeToken
      ? `https://siphon.kingsleyaremu.com/?bridge=${encodeURIComponent(remoteTunnel.url)}&token=${encodeURIComponent(settings.bridgeToken)}`
      : null;

  useEffect(() => {
    let active = true;
    if (!magicPairLink) {
      setQrDataUrl(null);
      return;
    }
    QRCode.toDataURL(magicPairLink, {
      width: 148,
      margin: 1,
      color: { dark: '#F2F0EC', light: '#0D0D0F' },
    })
      .then((url) => {
        if (active) setQrDataUrl(url);
      })
      .catch(() => {
        if (active) setQrDataUrl(null);
      });
    return () => {
      active = false;
    };
  }, [magicPairLink]);

  const handleToggleRemoteTunnel = async () => {
    if (remoteTunnel.status === 'online' || remoteTunnel.status === 'starting') {
      await client.stopRemoteTunnel();
      onToast('Remote HTTPS Tunnel stopped');
      return;
    }
    onToast('Starting secure Cloudflare HTTPS tunnel...');
    const res = await client.startRemoteTunnel();
    if (res.status === 'online') {
      onToast('Remote HTTPS Tunnel online — scan QR or copy Magic Pair Link');
    } else if (res.error) {
      onToast(res.error);
    }
  };

  const applyHotkey = () => {
    onUpdate({ globalHotkey: hotkeyDraft.trim() });
    onToast(`Global hotkey updated to ${hotkeyDraft.trim() || 'Disabled'}`);
  };

  const handleUpdateYtDlp = async () => {
    setUpdatingYtDlp(true);
    const res = await client.updateYtDlp();
    setUpdatingYtDlp(false);
    if (res.ok) {
      onToast(`yt-dlp updated cleanly to ${res.version}`);
    } else {
      onToast(res.error || 'Failed to update yt-dlp');
    }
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
        <div className="pb-5 border-b border-white/[0.08]">
          <div className="font-mono text-[10px] uppercase tracking-[0.14em] text-[#FF7447] mb-1">
            Deck Configuration
          </div>
          <h2 className="font-display text-[22px] font-bold tracking-[-0.02em] text-[#F2F0EC]">
            Engine &amp; Capture Settings
          </h2>
          <p className="mt-1 text-[12.5px] text-[#8B8881]">
            Configure storage, hotkeys, 3-tier extraction depth, authentication sessions, and cross-device web bridge.
          </p>
        </div>

        {/* Section 1: Storage & Pipeline */}
        <section className="space-y-2">
          <h3 className="font-mono text-[10.5px] font-semibold uppercase tracking-[0.12em] text-[#6D6A64]">
            01 · Storage &amp; Pipeline
          </h3>
          <div className="divide-y divide-white/[0.06] border-t border-white/[0.07]">
            <div className="py-3.5 flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-[13px] font-medium text-[#F2F0EC]">Download Directory</div>
                <div className="font-mono text-[11.5px] text-[#FF8C66] truncate max-w-md">
                  {settings.downloadDir}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={!isDesktop}
                  onClick={() => client.pickDownloadDirectory()}
                  className="h-8 px-3 rounded-lg milled-key disabled:opacity-40 text-[12px] text-[#F2F0EC] flex items-center gap-1.5"
                >
                  <FolderOpen size={13} />
                  <span>Choose Folder</span>
                </button>
                <button
                  type="button"
                  disabled={!isDesktop}
                  onClick={() => client.openDownloadsFolder()}
                  className="h-8 px-3 rounded-lg bg-white/[0.03] hover:bg-white/[0.07] disabled:opacity-40 border border-white/[0.07] text-[12px] text-[#A9A69E]"
                >
                  Open
                </button>
              </div>
            </div>

            <div className="py-3 flex items-center justify-between gap-4">
              <div>
                <div className="text-[13px] font-medium text-[#F2F0EC]">Max Concurrent Captures</div>
                <div className="text-[11.5px] text-[#7C7973]">Parallel active jobs in the engine queue</div>
              </div>
              <select
                value={settings.maxConcurrentDownloads}
                onChange={(e) => onUpdate({ maxConcurrentDownloads: Number(e.target.value) })}
                className="h-8 px-3 rounded-lg hardware-well font-mono text-[12px] text-[#F2F0EC]"
              >
                {[1, 2, 3, 4, 5, 6].map((n) => (
                  <option key={n} value={n} className="bg-[#121215]">{n} parallel</option>
                ))}
              </select>
            </div>

            <ToggleRow
              label="Organize by Platform Subfolder"
              description="Save downloads inside platform folders (e.g. YouTube/, X/, Spotify/, TikTok/)"
              checked={settings.perSiteSubfolder}
              onChange={(v) => onUpdate({ perSiteSubfolder: v })}
            />
            <ToggleRow
              label="Embed Cover Thumbnail & Metadata"
              description="Attach artwork and Artist/Title tags to MP4 / MP3 / M4A / FLAC files"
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

        {/* Section 2: Quick-Grab Modes & Hotkeys */}
        <section className="space-y-2">
          <h3 className="font-mono text-[10.5px] font-semibold uppercase tracking-[0.12em] text-[#6D6A64]">
            02 · Quick-Grab Modes &amp; Hotkeys
          </h3>
          <div className="divide-y divide-white/[0.06] border-t border-white/[0.07]">
            <div className="py-3.5 flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="text-[13px] font-medium text-[#F2F0EC]">Global Quick-Grab Hotkey</div>
                <div className="text-[11.5px] text-[#7C7973]">
                  Grabs the current clipboard link from anywhere in Windows (e.g. Alt+Shift+S)
                </div>
                {lastHotkeyStatus && !lastHotkeyStatus.ok && (
                  <div className="mt-1 text-[11px] text-[#F04438]">{lastHotkeyStatus.error}</div>
                )}
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={hotkeyDraft}
                  onChange={(e) => setHotkeyDraft(e.target.value)}
                  className="w-36 h-8 px-2.5 rounded-lg hardware-well font-mono text-[12px] text-[#F2F0EC] focus:outline-none focus:border-[#FF541F]/60"
                />
                <button
                  type="button"
                  onClick={applyHotkey}
                  className="h-8 px-3 rounded-lg bg-[#FF541F]/16 hover:bg-[#FF541F]/26 border border-[#FF541F]/40 text-[12px] text-[#FF8C66]"
                >
                  Apply
                </button>
              </div>
            </div>

            <ToggleRow
              label="Smart Clipboard Link Watcher"
              description="Detects copied X, TikTok, YouTube, Spotify, YouTube Music, and direct media links with loop protection"
              checked={settings.clipboardWatcherEnabled}
              onChange={(v) => onUpdate({ clipboardWatcherEnabled: v })}
            />

            <ToggleRow
              label="Auto-Download Detected Clipboard Links"
              description="When Watcher is armed, start capturing immediately instead of showing a 1-click prompt"
              checked={settings.clipboardAutoDownload}
              onChange={(v) => onUpdate({ clipboardAutoDownload: v })}
            />

            <ToggleRow
              label="Minimize to System Tray on Close"
              description="Keep Quick-Grab hotkey, Mini Drop-Box, and active captures alive when closing Workspace"
              checked={settings.minimizeToTray}
              onChange={(v) => onUpdate({ minimizeToTray: v })}
            />
          </div>
        </section>

        {/* Section 3: 3-Tier Extraction & Cookies */}
        <section className="space-y-2">
          <h3 className="font-mono text-[10.5px] font-semibold uppercase tracking-[0.12em] text-[#6D6A64]">
            03 · 3-Tier Extraction &amp; Authenticated Sites
          </h3>
          <div className="divide-y divide-white/[0.06] border-t border-white/[0.07]">
            <div className="py-3 flex items-center justify-between gap-4">
              <div>
                <div className="text-[13px] font-medium text-[#F2F0EC]">Default Extraction Depth</div>
                <div className="text-[11.5px] text-[#7C7973]">Controls how aggressively Siphon scans embedded &amp; 1-hop videos</div>
              </div>
              <select
                value={settings.extractionDepth}
                onChange={(e) => onUpdate({ extractionDepth: e.target.value as ExtractionDepth })}
                className="h-8 px-3 rounded-lg hardware-well text-[12px] text-[#F2F0EC]"
              >
                <option value="auto" className="bg-[#121215]">Auto (T1 -&gt; T2 -&gt; T3)</option>
                <option value="deep-1hop" className="bg-[#121215]">Deep Scan + 1-Hop Links</option>
                <option value="force-sniffer" className="bg-[#121215]">Force Browser Sniffer</option>
              </select>
            </div>

            <div className="py-3 flex items-center justify-between gap-4">
              <div>
                <div className="text-[13px] font-medium text-[#F2F0EC]">Max 1-Hop Links Followed per Page</div>
                <div className="text-[11.5px] text-[#7C7973]">Limits link crawling to top-scored video links (strictly 1 hop deep)</div>
              </div>
              <select
                value={settings.maxOneHopLinks}
                onChange={(e) => onUpdate({ maxOneHopLinks: Number(e.target.value) })}
                className="h-8 px-3 rounded-lg hardware-well font-mono text-[12px] text-[#F2F0EC]"
              >
                {[4, 8, 10, 14, 20].map((n) => (
                  <option key={n} value={n} className="bg-[#121215]">{n} links</option>
                ))}
              </select>
            </div>

            <div className="py-3.5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="text-[13px] font-medium text-[#F2F0EC]">Cookie / Session Source</div>
                  <div className="text-[11.5px] text-[#7C7973]">
                    Needed for age-gated or logged-in X, TikTok, Instagram, or private links. Siphon Session avoids Windows Edge DB locks.
                  </div>
                </div>
                <select
                  value={settings.cookieSource}
                  onChange={(e) => onUpdate({ cookieSource: e.target.value as CookieSource })}
                  className="h-8 px-3 rounded-lg hardware-well text-[12px] text-[#F2F0EC]"
                >
                  <option value="none" className="bg-[#121215]">None (Anonymous)</option>
                  <option value="siphon-session" className="bg-[#121215]">Siphon Built-in Login Session (Recommended)</option>
                  <option value="edge" className="bg-[#121215]">Microsoft Edge Cookies</option>
                  <option value="chrome" className="bg-[#121215]">Google Chrome Cookies</option>
                  <option value="firefox" className="bg-[#121215]">Firefox Cookies</option>
                  <option value="brave" className="bg-[#121215]">Brave Cookies</option>
                  <option value="file" className="bg-[#121215]">Custom cookies.txt File</option>
                </select>
              </div>

              {settings.cookieSource === 'file' && (
                <div className="flex items-center justify-between gap-2 p-2.5 rounded-lg hardware-well">
                  <span className="font-mono text-[11px] text-[#94918A] truncate">
                    {settings.cookiesFilePath || 'No cookies.txt selected'}
                  </span>
                  <button
                    type="button"
                    disabled={!isDesktop}
                    onClick={() => client.pickCookiesFile()}
                    className="h-7 px-2.5 rounded-md milled-key text-[11.5px] text-[#F2F0EC] shrink-0"
                  >
                    Browse cookies.txt
                  </button>
                </div>
              )}

              {/* Quick Site Login Buttons */}
              <div className="pt-1 space-y-2">
                <div className="text-[11.5px] text-[#94918A] flex items-center gap-1.5">
                  <SignIn size={13} className="text-[#FF7447]" />
                  <span>Sign in inside Siphon&apos;s isolated Chromium session (feeds both Tier 3 Sniffer &amp; yt-dlp):</span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {quickLoginSites.map((site) => (
                    <button
                      key={site.label}
                      type="button"
                      disabled={!isDesktop}
                      onClick={() => client.openSiteLoginWindow(site.url)}
                      className="h-7 px-2.5 rounded-md milled-key disabled:opacity-40 text-[11.5px] text-[#E2DFD9] inline-flex items-center gap-1.5"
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
                    className="h-7 px-2.5 rounded-md bg-[#F04438]/10 hover:bg-[#F04438]/18 disabled:opacity-40 border border-[#F04438]/25 text-[11.5px] text-[#FCA5A5] inline-flex items-center gap-1"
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
                    className="flex-1 h-8 px-2.5 rounded-lg hardware-well text-[12px] text-[#F2F0EC] placeholder:text-[#5B5954] focus:outline-none"
                  />
                  <button
                    type="button"
                    disabled={!isDesktop || !customLoginUrl.trim()}
                    onClick={() => {
                      client.openSiteLoginWindow(customLoginUrl.trim());
                      setCustomLoginUrl('');
                    }}
                    className="h-8 px-3 rounded-lg milled-key disabled:opacity-40 text-[12px] text-[#F2F0EC]"
                  >
                    Open Login
                  </button>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Section 4: Cross-Device Bridge & Engine Health */}
        <section className="space-y-2 pb-6">
          <div className="flex items-center justify-between">
            <h3 className="font-mono text-[10.5px] font-semibold uppercase tracking-[0.12em] text-[#6D6A64]">
              04 · Web Companion Bridge &amp; Bundled Engine
            </h3>
            {isDesktop && (
              <button
                type="button"
                disabled={updatingYtDlp}
                onClick={handleUpdateYtDlp}
                className="h-7 px-2.5 rounded-md milled-key disabled:opacity-50 text-[11px] font-mono text-[#FF8C66] inline-flex items-center gap-1.5"
              >
                <ArrowsClockwise size={12} className={updatingYtDlp ? 'animate-spin' : ''} />
                <span>{updatingYtDlp ? 'Updating yt-dlp...' : 'Update yt-dlp'}</span>
              </button>
            )}
          </div>
          <div className="divide-y divide-white/[0.06] border-t border-white/[0.07]">
            <ToggleRow
              label="Enable Local Web Bridge (127.0.0.1)"
              description={`Lets Siphon's Vercel web app pair with this desktop engine on port ${settings.bridgePort}`}
              checked={settings.bridgeEnabled}
              onChange={(v) => onUpdate({ bridgeEnabled: v })}
            />

            {settings.bridgeEnabled && settings.bridgeToken && (
              <div className="py-3 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-[12px] text-[#A9A69E]">
                  <Key size={14} className="text-[#FF7447]" />
                  <span>Pairing Token:</span>
                  <code className="font-mono text-[11px] px-2 py-0.5 rounded hardware-well text-[#F2F0EC]">
                    {settings.bridgeToken}
                  </code>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    client.copyText(settings.bridgeToken);
                    onToast('Bridge pairing token copied');
                  }}
                  className="h-7 px-2.5 rounded-md milled-key text-[11px] text-[#E2DFD9] inline-flex items-center gap-1"
                >
                  <Copy size={12} />
                  <span>Copy Token</span>
                </button>
              </div>
            )}

            {/* Remote HTTPS Tunnel for iPad / iPhone / Any Device */}
            {isDesktop && (
              <div className="py-3.5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="space-y-0.5">
                    <div className="text-[12.5px] font-medium text-[#F2F0EC] flex items-center gap-2">
                      <QrCode size={14} className="text-[#FF7447]" />
                      <span>Remote HTTPS Tunnel (iPad / Phone / Any Device)</span>
                      {remoteTunnel.status === 'online' && (
                        <span className="font-mono text-[9.5px] uppercase tracking-[0.08em] px-1.5 py-0.5 rounded bg-[#38D399]/15 border border-[#38D399]/35 text-[#6EE7B7]">
                          Live
                        </span>
                      )}
                    </div>
                    <p className="text-[11.5px] text-[#8B8881]">
                      Creates an encrypted <code className="font-mono text-[10.5px]">https://</code> Cloudflare Quick Tunnel so your iPad or phone can pair with Siphon over Wi-Fi, 5G, or VPN — no port forwarding or account needed.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={remoteTunnel.status === 'starting'}
                    onClick={handleToggleRemoteTunnel}
                    className={`h-8 px-3.5 rounded-full text-[11.5px] font-semibold shrink-0 transition-all inline-flex items-center gap-1.5 ${
                      remoteTunnel.status === 'online'
                        ? 'bg-[#F04438]/15 hover:bg-[#F04438]/25 border border-[#F04438]/35 text-[#FCA5A5]'
                        : 'bg-[#FF541F] hover:bg-[#FF6838] text-[#0A0807] disabled:opacity-50'
                    }`}
                  >
                    <Globe size={13} />
                    <span>
                      {remoteTunnel.status === 'starting'
                        ? 'Starting Tunnel...'
                        : remoteTunnel.status === 'online'
                          ? 'Stop Remote Tunnel'
                          : 'Start Remote Tunnel'}
                    </span>
                  </button>
                </div>

                {remoteTunnel.status === 'error' && remoteTunnel.error && (
                  <div className="p-2.5 rounded-lg bg-[#F04438]/10 border border-[#F04438]/25 text-[11.5px] text-[#FCA5A5] flex items-center gap-2">
                    <WarningCircle size={14} className="shrink-0" />
                    <span>{remoteTunnel.error}</span>
                  </div>
                )}

                {remoteTunnel.status === 'online' && magicPairLink && (
                  <div className="p-3 rounded-xl bg-[#0D0D0F] border border-white/[0.08] flex flex-col sm:flex-row items-start sm:items-center gap-4">
                    {qrDataUrl && (
                      <div className="p-1.5 rounded-lg bg-[#0D0D0F] border border-white/[0.12] shrink-0">
                        <img
                          src={qrDataUrl}
                          alt="Scan with iPad or phone camera to pair Siphon"
                          className="w-[128px] h-[128px] block rounded"
                        />
                      </div>
                    )}
                    <div className="flex-1 min-w-0 space-y-2">
                      <div className="text-[12px] font-medium text-[#F2F0EC]">
                        Scan with your iPad / phone camera or open the Magic Pair Link
                      </div>
                      <div className="font-mono text-[10.5px] text-[#94918A] break-all px-2.5 py-1.5 rounded-lg hardware-well">
                        {remoteTunnel.url}
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            client.copyText(magicPairLink);
                            onToast('Magic Pair Link copied — open on iPad or phone to auto-pair');
                          }}
                          className="h-7.5 px-3 rounded-lg bg-[#FF541F]/16 hover:bg-[#FF541F]/24 border border-[#FF541F]/40 text-[11px] font-medium text-[#FF8C66] inline-flex items-center gap-1.5"
                        >
                          <LinkSimple size={12} />
                          <span>Copy Magic Pair Link</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            client.copyText(remoteTunnel.url!);
                            onToast('Remote tunnel URL copied');
                          }}
                          className="h-7.5 px-2.5 rounded-lg milled-key text-[11px] text-[#E2DFD9] inline-flex items-center gap-1"
                        >
                          <Copy size={12} />
                          <span>Copy Tunnel URL</span>
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Engine Health Strip */}
            <div className="py-3.5 grid grid-cols-1 sm:grid-cols-3 gap-3">
              {[
                { label: 'yt-dlp', data: health.ytDlp },
                { label: 'FFmpeg', data: health.ffmpeg },
                { label: 'FFprobe', data: health.ffprobe },
              ].map((b) => (
                <div
                  key={b.label}
                  className="px-3 py-2.5 rounded-lg bg-[#0D0D0F] border border-white/[0.07] flex items-center justify-between gap-2"
                >
                  <div>
                    <div className="text-[12px] font-medium text-[#F2F0EC] flex items-center gap-1.5">
                      {b.data.available ? (
                        <CheckCircle size={13} weight="fill" className="text-[#38D399]" />
                      ) : (
                        <WarningCircle size={13} weight="fill" className="text-[#F04438]" />
                      )}
                      <span>{b.label}</span>
                    </div>
                    <div className="mt-0.5 font-mono text-[10px] text-[#7C7973] truncate max-w-[155px]">
                      {b.data.version}
                    </div>
                  </div>
                  {b.data.bundled && (
                    <span className="font-mono text-[9px] uppercase tracking-[0.06em] px-1.5 py-px rounded bg-white/[0.05] text-[#A9A69E]">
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
