import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  CheckCircle,
  ClipboardText,
  DownloadSimple,
  GearSix,
  MagnifyingGlass,
  MusicNotes,
  PictureInPicture,
  Sliders,
  Stack,
  StopCircle,
  Trash,
  X,
} from '@phosphor-icons/react';
import type { DownloadOptions, EngineSnapshot } from '@shared/types';
import { DEFAULT_PRESETS } from '@shared/urlUtils';
import { getSiphonClient, isDesktopRuntime, webCompanionClient } from '@/lib/siphonClient';
import { BridgeModal } from './components/BridgeModal';
import { CommandIntake } from './components/CommandIntake';
import { JobInspector } from './components/JobInspector';
import { MiniDropBox } from './components/MiniDropBox';
import { PresetsView } from './components/PresetsView';
import { QueueList } from './components/QueueList';
import { SettingsView } from './components/SettingsView';
import { StagingPicker } from './components/StagingPicker';
import { TitleBar } from './components/TitleBar';

type NavTab = 'all' | 'active' | 'completed' | 'audio' | 'presets' | 'settings';

const ACTIVE_STATUSES = new Set(['queued', 'resolving', 'downloading', 'muxing', 'splitting']);

export const App: React.FC = () => {
  const isMiniSurface =
    typeof window !== 'undefined' && window.location.hash.replace(/^#/, '') === 'mini';

  const client = getSiphonClient();
  const isDesktop = isDesktopRuntime();

  const [snapshot, setSnapshot] = useState<EngineSnapshot | null>(null);
  const [navTab, setNavTab] = useState<NavTab>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedJobId, setSelectedJobId] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [bridgeModalOpen, setBridgeModalOpen] = useState(false);
  const [bridgeConnected, setBridgeConnected] = useState(false);

  const [intakeOptions, setIntakeOptions] = useState<DownloadOptions>({
    ...DEFAULT_PRESETS[0].options,
  });
  const intakeRef = useRef<HTMLTextAreaElement | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const showToast = (msg: string) => {
    setToastMsg(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToastMsg(null), 2800);
  };

  useEffect(() => {
    let mounted = true;
    client.getSnapshot().then((snap) => {
      if (!mounted) return;
      setSnapshot(snap);
      setBridgeConnected(webCompanionClient.getBridgeState().connected);
      const activePreset =
        snap.settings.presets.find((p) => p.id === snap.settings.activePresetId) ||
        snap.settings.presets[0];
      if (activePreset) {
        setIntakeOptions({
          ...activePreset.options,
          extractionDepth: snap.settings.extractionDepth,
          perSiteSubfolder: snap.settings.perSiteSubfolder,
          embedThumbnail: snap.settings.embedThumbnail,
          downloadSubtitles: snap.settings.downloadSubtitles,
        });
      }
    });

    const unsub = client.onSnapshot((nextSnap) => {
      if (mounted) setSnapshot(nextSnap);
    });

    return () => {
      mounted = false;
      unsub();
    };
  }, [client]);

  const counts = useMemo(() => {
    const jobs = snapshot?.jobs || [];
    return {
      all: jobs.length,
      active: jobs.filter((j) => ACTIVE_STATUSES.has(j.status)).length,
      completed: jobs.filter((j) => j.status === 'completed').length,
      audio: jobs.filter(
        (j) => j.options.outputMode === 'audio-only' || j.options.outputMode === 'separate'
      ).length,
    };
  }, [snapshot?.jobs]);

  const filteredJobs = useMemo(() => {
    const jobs = snapshot?.jobs || [];
    let list = jobs;
    if (navTab === 'active') list = jobs.filter((j) => ACTIVE_STATUSES.has(j.status));
    else if (navTab === 'completed') list = jobs.filter((j) => j.status === 'completed');
    else if (navTab === 'audio') {
      list = jobs.filter(
        (j) => j.options.outputMode === 'audio-only' || j.options.outputMode === 'separate'
      );
    }

    const q = searchQuery.trim().toLowerCase();
    if (q) {
      list = list.filter(
        (j) =>
          j.title.toLowerCase().includes(q) ||
          j.platform.toLowerCase().includes(q) ||
          j.sourceUrl.toLowerCase().includes(q)
      );
    }
    return list;
  }, [snapshot?.jobs, navTab, searchQuery]);

  const selectedJob = useMemo(
    () => (snapshot?.jobs || []).find((j) => j.id === selectedJobId) || null,
    [snapshot?.jobs, selectedJobId]
  );

  if (!snapshot) {
    return (
      <div
        className={`w-full h-full flex items-center justify-center ${
          isMiniSurface ? 'bg-transparent' : 'bg-[#0B0C0E] text-[#7A8292]'
        }`}
      >
        {!isMiniSurface && <span className="font-mono text-[12px]">Booting Siphon Engine...</span>}
      </div>
    );
  }

  // Always-on-Top Floating Mini Drop-Box Surface
  if (isMiniSurface) {
    return <MiniDropBox snapshot={snapshot} />;
  }

  const isQueueTab = navTab === 'all' || navTab === 'active' || navTab === 'completed' || navTab === 'audio';
  const activePreset =
    snapshot.settings.presets.find((p) => p.id === snapshot.settings.activePresetId) ||
    snapshot.settings.presets[0];

  const handleInspect = async (input: string) => {
    if (!isQueueTab) setNavTab('all');
    await client.inspectInput({ input, depth: intakeOptions.extractionDepth });
  };

  const handleGrabNow = async (input: string) => {
    if (!isQueueTab) setNavTab('all');
    const res = await client.quickGrab({
      input,
      options: intakeOptions,
      fromSurface: 'workspace',
    });
    if (res.error) {
      showToast(res.error);
    } else if (res.openedPicker) {
      showToast('Multiple videos detected — select items to download');
    } else if (res.queuedCount > 0) {
      showToast(`Queued ${res.queuedCount} download${res.queuedCount > 1 ? 's' : ''}`);
    }
  };

  const navItems: Array<{ id: NavTab; label: string; icon: React.ReactNode; badge?: number }> = [
    { id: 'all', label: 'Intake & Queue', icon: <Stack size={15} />, badge: counts.all },
    { id: 'active', label: 'Active', icon: <DownloadSimple size={15} />, badge: counts.active },
    { id: 'completed', label: 'Completed', icon: <CheckCircle size={15} />, badge: counts.completed },
    { id: 'audio', label: 'Audio & Splits', icon: <MusicNotes size={15} />, badge: counts.audio },
    { id: 'presets', label: 'Presets', icon: <Sliders size={15} /> },
    { id: 'settings', label: 'Settings', icon: <GearSix size={15} /> },
  ];

  return (
    <div className="h-[100dvh] w-full bg-[#0B0C0E] text-[#F4F5F7] flex flex-col overflow-hidden relative">
      <div className="siphon-grain" aria-hidden="true" />

      <TitleBar
        snapshot={snapshot}
        bridgeConnected={bridgeConnected}
        onOpenBridgeModal={() => setBridgeModalOpen(true)}
      />

      {/* Mobile Horizontal Navigation Strip (Vercel / Narrow Viewports) */}
      <div className="md:hidden border-b border-white/[0.07] bg-[#0D0F13] px-3 py-1.5 flex items-center gap-1 overflow-x-auto shrink-0">
        {navItems.map((item) => {
          const active = navTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setNavTab(item.id)}
              className={`h-7 px-2.5 rounded-md text-[11.5px] font-medium whitespace-nowrap flex items-center gap-1.5 shrink-0 ${
                active
                  ? 'bg-white/[0.1] text-[#F4F5F7]'
                  : 'text-[#848C9C] hover:text-[#D8DCE3]'
              }`}
            >
              {item.icon}
              <span>{item.label}</span>
            </button>
          );
        })}
      </div>

      <div className="flex-1 min-h-0 flex overflow-hidden">
        {/* Left Navigation Rail */}
        <aside className="hidden md:flex w-[218px] shrink-0 border-r border-white/[0.07] bg-[#0D0F13] flex-col justify-between py-3 px-2.5 select-none">
          <nav className="space-y-0.5">
            {navItems.map((item) => {
              const active = navTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setNavTab(item.id)}
                  className={`relative w-full h-8.5 px-2.5 rounded-lg text-[12.5px] font-medium flex items-center justify-between gap-2 transition-colors ${
                    active
                      ? 'text-[#F4F5F7]'
                      : 'text-[#848C9C] hover:text-[#D8DCE3] hover:bg-white/[0.03]'
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="sidebar-active-pill"
                      transition={{ type: 'spring', stiffness: 460, damping: 36 }}
                      className="absolute inset-0 rounded-lg bg-white/[0.075] border border-white/[0.08]"
                    />
                  )}
                  <span className="relative z-10 flex items-center gap-2.5">
                    <span className={active ? 'text-[#85B8FF]' : 'text-[#6A7282]'}>{item.icon}</span>
                    <span>{item.label}</span>
                  </span>
                  {item.badge !== undefined && item.badge > 0 && (
                    <span
                      className={`relative z-10 font-mono text-[10.5px] px-1.5 py-px rounded ${
                        item.id === 'active'
                          ? 'bg-[#4B91FF]/20 text-[#85B8FF]'
                          : 'text-[#6A7282]'
                      }`}
                    >
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          {/* Bottom Engine & Quick-Mode Status Rail */}
          <div className="space-y-2.5 pt-3 border-t border-white/[0.06]">
            {/* Active Preset Indicator */}
            <button
              type="button"
              onClick={() => setNavTab('presets')}
              className="w-full px-2.5 py-2 rounded-lg bg-white/[0.025] hover:bg-white/[0.05] border border-white/[0.06] text-left transition-colors"
            >
              <div className="text-[10px] font-mono uppercase tracking-[0.08em] text-[#666E7E]">
                Quick-Grab Preset
              </div>
              <div className="mt-0.5 text-[12px] font-medium text-[#E4E7EC] truncate">
                {activePreset?.name}
              </div>
            </button>

            {isDesktop && (
              <button
                type="button"
                onClick={() => client.toggleMiniDropBox()}
                className="w-full h-8 px-2.5 rounded-lg bg-white/[0.03] hover:bg-white/[0.07] border border-white/[0.07] text-[11.5px] text-[#B8BFCC] hover:text-white flex items-center justify-between transition-colors"
              >
                <span className="flex items-center gap-2">
                  <PictureInPicture size={14} className="text-[#85B8FF]" />
                  <span>Mini Drop-Box</span>
                </span>
                <span className="font-mono text-[10px] text-[#6E7686]">
                  {snapshot.activeSurface.miniOpen ? 'ON' : 'OFF'}
                </span>
              </button>
            )}

            {/* Compact Engine Readiness Strip */}
            <div className="px-2 py-1 flex items-center justify-between gap-2 text-[10px] font-mono text-[#646C7C] whitespace-nowrap">
              <span className="flex items-center gap-1.5 min-w-0 truncate">
                <span
                  className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                    snapshot.health.ytDlp.available && snapshot.health.ffmpeg.available
                      ? 'bg-[#22C55E]'
                      : isDesktop
                        ? 'bg-[#F59E0B]'
                        : bridgeConnected
                          ? 'bg-[#22C55E]'
                          : 'bg-[#4B91FF]'
                  }`}
                />
                <span className="truncate">
                  {isDesktop
                    ? snapshot.health.ytDlp.available
                      ? 'Engine Ready'
                      : 'Check Bins'
                    : bridgeConnected
                      ? 'Bridge Live'
                      : 'Web Mode'}
                </span>
              </span>
              <span className="shrink-0 text-[#7A8292]">{snapshot.settings.globalHotkey || 'No key'}</span>
            </div>
          </div>
        </aside>

        {/* Main Workspace Surface */}
        <main className="flex-1 min-w-0 flex flex-col overflow-hidden bg-[#0B0C0E]">
          {/* Non-intrusive Clipboard Watcher Detection Bar */}
          <AnimatePresence>
            {snapshot.clipboardPrompt && (
              <motion.div
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: 0 }}
                className="border-b border-[#4B91FF]/25 bg-[#4B91FF]/[0.08] px-5 py-2 flex items-center justify-between gap-3 shrink-0"
              >
                <div className="flex items-center gap-2.5 min-w-0 text-[12px]">
                  <ClipboardText size={15} className="text-[#85B8FF] shrink-0" />
                  <span className="font-medium text-[#E4E7EC] shrink-0">
                    {snapshot.clipboardPrompt.platform} link copied
                  </span>
                  <span className="font-mono text-[11px] text-[#8FA2C4] truncate">
                    {snapshot.clipboardPrompt.url}
                  </span>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => client.acceptClipboardPrompt('inspect')}
                    className="h-6.5 px-2.5 rounded-md bg-white/[0.06] hover:bg-white/[0.11] text-[11px] text-[#E4E7EC]"
                  >
                    Inspect
                  </button>
                  <button
                    type="button"
                    onClick={() => client.acceptClipboardPrompt('grab')}
                    className="h-6.5 px-2.5 rounded-md bg-[#4B91FF] hover:bg-[#5E9DFF] text-[11px] font-semibold text-[#06090F]"
                  >
                    Grab Now
                  </button>
                  <button
                    type="button"
                    onClick={() => client.dismissClipboardPrompt()}
                    className="w-6 h-6 rounded-md hover:bg-white/[0.08] text-[#8E95A3] flex items-center justify-center"
                  >
                    <X size={12} />
                  </button>
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {navTab === 'presets' ? (
            <PresetsView
              settings={snapshot.settings}
              onSelectPreset={(preset) => {
                client.updateSettings({ activePresetId: preset.id });
                setIntakeOptions({
                  ...preset.options,
                  perSiteSubfolder: snapshot.settings.perSiteSubfolder,
                  embedThumbnail: preset.options.embedThumbnail,
                  downloadSubtitles: preset.options.downloadSubtitles,
                  extractionDepth: preset.options.extractionDepth,
                });
                showToast(`Active preset: ${preset.name}`);
              }}
              onSavePresets={(presets, activePresetId) => {
                client.updateSettings({
                  presets,
                  ...(activePresetId ? { activePresetId } : {}),
                });
                showToast('Presets updated');
              }}
            />
          ) : navTab === 'settings' ? (
            <SettingsView
              snapshot={snapshot}
              onUpdate={(patch) => client.updateSettings(patch)}
              onToast={showToast}
            />
          ) : (
            <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
              {/* Top Command Intake & Staging Area */}
              <div className="px-6 pt-5 pb-4 space-y-3.5 shrink-0">
                <CommandIntake
                  options={intakeOptions}
                  onOptionsChange={setIntakeOptions}
                  isProbing={snapshot.activeProbe?.status === 'probing'}
                  onInspect={handleInspect}
                  onGrabNow={handleGrabNow}
                  onReadClipboard={() => client.readClipboardText()}
                  externalInputRef={intakeRef}
                />

                <AnimatePresence>
                  {snapshot.activeProbe && (
                    <StagingPicker
                      batch={snapshot.activeProbe}
                      baseOptions={intakeOptions}
                      onCancelProbe={() =>
                        snapshot.activeProbe && client.cancelProbe(snapshot.activeProbe.id)
                      }
                      onClear={() => client.clearProbe()}
                      onEnqueue={(items) => {
                        client.enqueueItems(items);
                        showToast(`Queued ${items.length} transfer${items.length > 1 ? 's' : ''}`);
                      }}
                    />
                  )}
                </AnimatePresence>
              </div>

              {/* Queue Header Bar */}
              <div className="px-6 pb-2.5 flex flex-wrap items-center justify-between gap-2 shrink-0">
                <div className="flex items-center gap-2.5">
                  <h2 className="text-[12px] font-semibold uppercase tracking-[0.08em] text-[#7C8494]">
                    {navTab === 'all'
                      ? 'Transfer Queue'
                      : navTab === 'active'
                        ? 'Active Transfers'
                        : navTab === 'completed'
                          ? 'Completed Media'
                          : 'Audio & Separate Tracks'}
                  </h2>
                  <span className="font-mono text-[11px] text-[#5B6270]">
                    {filteredJobs.length}
                  </span>
                </div>

                <div className="flex items-center gap-2">
                  <div className="relative">
                    <MagnifyingGlass
                      size={12}
                      className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[#646C7C]"
                    />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Filter queue..."
                      className="h-7 w-44 pl-7 pr-2.5 rounded-lg bg-[#0F1116] border border-white/[0.07] text-[11.5px] text-[#E4E7EC] placeholder:text-[#5B6270] focus:outline-none focus:border-[#4B91FF]/50"
                    />
                  </div>

                  {counts.active > 0 && (
                    <button
                      type="button"
                      onClick={() => client.cancelAllActive()}
                      className="h-7 px-2.5 rounded-lg bg-[#EF4444]/10 hover:bg-[#EF4444]/18 border border-[#EF4444]/25 text-[11px] text-[#FCA5A5] inline-flex items-center gap-1"
                    >
                      <StopCircle size={12} />
                      <span>Cancel Active</span>
                    </button>
                  )}

                  {counts.all > counts.active && (
                    <button
                      type="button"
                      onClick={() => client.clearFinishedJobs()}
                      className="h-7 px-2.5 rounded-lg bg-white/[0.03] hover:bg-white/[0.07] border border-white/[0.07] text-[11px] text-[#9AA2B1] inline-flex items-center gap-1"
                    >
                      <Trash size={12} />
                      <span>Clear Finished</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Scrollable Queue Rows */}
              <div className="flex-1 min-h-0 overflow-y-auto px-2">
                <QueueList
                  jobs={filteredJobs}
                  selectedJobId={selectedJobId}
                  onSelectJob={(id) => setSelectedJobId((prev) => (prev === id ? null : id))}
                  onCancel={(id) => client.cancelJob(id)}
                  onRetry={(id) => client.retryJob(id)}
                  onRemove={(id) => {
                    if (selectedJobId === id) setSelectedJobId(null);
                    client.removeJob(id);
                  }}
                  onOpenFile={(p) => client.openFile(p)}
                  onRevealFolder={(p) => client.revealInFolder(p)}
                  onCopyUrl={(url) => {
                    client.copyText(url);
                    showToast('Source share link copied');
                  }}
                  emptyTitle={
                    navTab === 'active'
                      ? 'No active transfers'
                      : 'Paste any video, music track, social post, or webpage above'
                  }
                  emptySubtitle={
                    navTab === 'active'
                      ? 'Queued downloads, FFmpeg muxing, and separate video+audio splits appear here live.'
                      : 'Supports X, TikTok, YouTube, YouTube Music, Spotify tracks & playlists, SoundCloud, direct .mp4/.mp3/.m3u8 streams, 1-hop linked videos, and JS-rendered players.'
                  }
                />
              </div>
            </div>
          )}
        </main>

        {/* Contextual Right Job Inspector */}
        <AnimatePresence>
          {selectedJob && isQueueTab && (
            <JobInspector
              job={selectedJob}
              onClose={() => setSelectedJobId(null)}
              onOpenFile={(p) => client.openFile(p)}
              onRevealFolder={(p) => client.revealInFolder(p)}
              onCopyText={(t) => {
                client.copyText(t);
                showToast('Copied to clipboard');
              }}
              onOpenUrl={(u) => client.openExternalUrl(u)}
              onReDownload={(id, override) => {
                client.retryJob(id, override);
                showToast('Queued re-siphon with new format');
              }}
            />
          )}
        </AnimatePresence>
      </div>

      {/* Subtle Floating Toast Notification */}
      <AnimatePresence>
        {toastMsg && (
          <motion.div
            initial={{ opacity: 0, y: 12, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 10, scale: 0.96 }}
            transition={{ duration: 0.2 }}
            className="fixed bottom-4 right-5 z-50 px-3.5 py-2 rounded-xl bg-[#151820]/95 border border-white/[0.11] shadow-[0_12px_32px_-8px_rgba(0,0,0,0.8)] text-[12px] text-[#F4F5F7] flex items-center gap-2"
          >
            <span className="w-1.5 h-1.5 rounded-full bg-[#4B91FF]" />
            <span>{toastMsg}</span>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Web Companion Bridge Modal */}
      <AnimatePresence>
        {bridgeModalOpen && (
          <BridgeModal
            onClose={() => setBridgeModalOpen(false)}
            onConnectionChange={(ok) => {
              setBridgeConnected(ok);
              if (ok) showToast('Connected to Siphon Desktop Bridge');
            }}
          />
        )}
      </AnimatePresence>
    </div>
  );
};
