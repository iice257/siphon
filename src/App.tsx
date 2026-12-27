import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowUpRight,
  CheckCircle,
  ClipboardText,
  DownloadSimple,
  GearSix,
  GitBranch,
  MagnifyingGlass,
  MusicNotes,
  PictureInPicture,
  PlugsConnected,
  Sliders,
  Stack,
  StopCircle,
  Trash,
  X,
} from '@phosphor-icons/react';
import type { DownloadOptions, EngineSnapshot, EnqueueItemRequest, ProbeStatus } from '@shared/types';
import { DEFAULT_PRESETS, extractUrlsFromText } from '@shared/urlUtils';
import { applyJobProgressDeltas, getSiphonClient, isDesktopRuntime, webCompanionClient } from '@/lib/siphonClient';
import { CommandIntake } from './components/CommandIntake';
import { QueueList } from './components/QueueList';
import { TitleBar } from './components/TitleBar';

const BridgeModal = lazy(() =>
  import('./components/BridgeModal').then((m) => ({ default: m.BridgeModal }))
);
const JobInspector = lazy(() =>
  import('./components/JobInspector').then((m) => ({ default: m.JobInspector }))
);
const MiniDropBox = lazy(() =>
  import('./components/MiniDropBox').then((m) => ({ default: m.MiniDropBox }))
);
const PresetsView = lazy(() =>
  import('./components/PresetsView').then((m) => ({ default: m.PresetsView }))
);
const SettingsView = lazy(() =>
  import('./components/SettingsView').then((m) => ({ default: m.SettingsView }))
);
const StagingPicker = lazy(() =>
  import('./components/StagingPicker').then((m) => ({ default: m.StagingPicker }))
);

type NavTab = 'all' | 'active' | 'completed' | 'audio' | 'presets' | 'settings';

const ACTIVE_STATUSES = new Set(['queued', 'resolving', 'downloading', 'muxing', 'splitting']);

interface SidebarNavProps {
  navTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  allCount: number;
  activeCount: number;
  completedCount: number;
  audioCount: number;
  activePresetName: string;
  isDesktop: boolean;
  miniOpen: boolean;
  ytDlpAvailable: boolean;
  ffmpegAvailable: boolean;
  bridgeConnected: boolean;
  globalHotkey: string;
  onToggleMini: () => void;
}

const NAV_DEFS: Array<{ id: NavTab; label: string; icon: React.ReactNode }> = [
  { id: 'all', label: 'Intake & Queue', icon: <Stack size={15} /> },
  { id: 'active', label: 'Active', icon: <DownloadSimple size={15} /> },
  { id: 'completed', label: 'Completed', icon: <CheckCircle size={15} /> },
  { id: 'audio', label: 'Audio & Splits', icon: <MusicNotes size={15} /> },
  { id: 'presets', label: 'Presets', icon: <Sliders size={15} /> },
  { id: 'settings', label: 'Settings', icon: <GearSix size={15} /> },
];

const MobileNavStrip = React.memo<{
  navTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
}>(({ navTab, onSelectTab }) => (
  <div className="md:hidden border-b border-white/[0.08] bg-[#0D0D0F] px-3 py-1.5 flex items-center gap-1 overflow-x-auto shrink-0">
    {NAV_DEFS.map((item) => {
      const active = navTab === item.id;
      return (
        <button
          key={item.id}
          type="button"
          onClick={() => onSelectTab(item.id)}
          className={`h-7 px-2.5 rounded-md text-[11.5px] font-medium whitespace-nowrap flex items-center gap-1.5 shrink-0 ${
            active ? 'bg-white/[0.11] text-[#F2F0EC]' : 'text-[#8B8881] hover:text-[#E2DFD9]'
          }`}
        >
          {item.icon}
          <span>{item.label}</span>
        </button>
      );
    })}
  </div>
));
MobileNavStrip.displayName = 'MobileNavStrip';

const SidebarNav = React.memo<SidebarNavProps>(
  ({
    navTab,
    onSelectTab,
    allCount,
    activeCount,
    completedCount,
    audioCount,
    activePresetName,
    isDesktop,
    miniOpen,
    ytDlpAvailable,
    ffmpegAvailable,
    bridgeConnected,
    globalHotkey,
    onToggleMini,
  }) => {
    const badges: Partial<Record<NavTab, number>> = {
      all: allCount,
      active: activeCount,
      completed: completedCount,
      audio: audioCount,
    };

    return (
      <aside className="hidden md:flex w-[220px] shrink-0 border-r border-white/[0.08] bg-[#0D0D0F] flex-col justify-between py-3 px-2.5 select-none">
        <div className="space-y-4">
          <div className="px-2.5 pt-0.5 font-mono text-[9.5px] uppercase tracking-[0.14em] text-[#5B5954]">
            Deck Channels
          </div>
          <nav className="space-y-0.5">
            {NAV_DEFS.map((item) => {
              const active = navTab === item.id;
              const badge = badges[item.id];
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSelectTab(item.id)}
                  className={`relative w-full h-8.5 px-2.5 rounded-lg text-[12.5px] font-medium flex items-center justify-between gap-2 transition-colors ${
                    active
                      ? 'text-[#F2F0EC]'
                      : 'text-[#8B8881] hover:text-[#E2DFD9] hover:bg-white/[0.03]'
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="sidebar-active-pill"
                      transition={{ type: 'spring', stiffness: 460, damping: 36 }}
                      className="absolute inset-0 rounded-lg bg-[#18181B] border border-white/[0.09] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]"
                    />
                  )}
                  <span className="relative z-10 flex items-center gap-2.5">
                    <span className={active ? 'text-[#FF6D3E]' : 'text-[#6D6A64]'}>{item.icon}</span>
                    <span>{item.label}</span>
                  </span>
                  {badge !== undefined && badge > 0 && (
                    <span
                      className={`relative z-10 font-mono text-[10px] px-1.5 py-px rounded ${
                        item.id === 'active'
                          ? 'bg-[#FF541F]/20 text-[#FF8C66]'
                          : 'text-[#6D6A64]'
                      }`}
                    >
                      {badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        {/* Bottom Deck Telemetry Module */}
        <div className="space-y-2.5 pt-3 border-t border-white/[0.07]">
          <button
            type="button"
            onClick={() => onSelectTab('presets')}
            className="w-full px-2.5 py-2 rounded-lg hardware-well hover:border-white/[0.14] text-left transition-colors"
          >
            <div className="text-[9.5px] font-mono uppercase tracking-[0.12em] text-[#6D6A64]">
              Armed Profile
            </div>
            <div className="mt-0.5 text-[12px] font-medium text-[#F2F0EC] truncate">
              {activePresetName}
            </div>
          </button>

          {isDesktop && (
            <button
              type="button"
              onClick={onToggleMini}
              className="w-full h-8 px-2.5 rounded-lg milled-key text-[11.5px] text-[#C5C2BA] hover:text-[#F2F0EC] flex items-center justify-between transition-colors"
            >
              <span className="flex items-center gap-2">
                <PictureInPicture size={14} className="text-[#FF7447]" />
                <span>Mini Drop-Box</span>
              </span>
              <span
                className={`font-mono text-[9.5px] ${
                  miniOpen ? 'text-[#38D399]' : 'text-[#6D6A64]'
                }`}
              >
                {miniOpen ? 'ON' : 'OFF'}
              </span>
            </button>
          )}

          <div className="px-2 py-1 flex items-center justify-between gap-2 text-[10px] font-mono text-[#6D6A64] whitespace-nowrap">
            <span className="flex items-center gap-1.5 min-w-0 truncate">
              <span
                className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                  ytDlpAvailable && ffmpegAvailable
                    ? 'bg-[#38D399]'
                    : isDesktop
                      ? 'bg-[#F5A524]'
                      : bridgeConnected
                        ? 'bg-[#38D399]'
                        : 'bg-[#FF541F]'
                }`}
              />
              <span className="truncate">
                {isDesktop
                  ? ytDlpAvailable
                    ? 'Engine Ready'
                    : 'Check Bins'
                  : bridgeConnected
                    ? 'Bridge Live'
                    : 'Web Mode'}
              </span>
            </span>
            <span className="shrink-0 text-[#8B8881]">{globalHotkey || 'No key'}</span>
          </div>
        </div>
      </aside>
    );
  }
);
SidebarNav.displayName = 'SidebarNav';

export const App: React.FC = () => {
  const isMiniSurface =
    typeof window !== 'undefined' && window.location.hash.replace(/^#/, '') === 'mini';

  const client = getSiphonClient();
  const isDesktop = isDesktopRuntime();

  const [snapshot, setSnapshot] = useState<EngineSnapshot | null>(null);
  const [navTab, setNavTab] = useState<NavTab>('all');
  const [intakeText, setIntakeText] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedJobId, setSelectedJobId] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [bridgeModalOpen, setBridgeModalOpen] = useState(false);
  const [bridgeConnected, setBridgeConnected] = useState(false);
  const [webHeroDismissed, setWebHeroDismissed] = useState(false);

  const [intakeOptions, setIntakeOptions] = useState<DownloadOptions>({
    ...DEFAULT_PRESETS[0].options,
  });
  const intakeRef = useRef<HTMLTextAreaElement | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToastMsg(null), 3000);
  }, []);

  const globalKeyStateRef = useRef({
    bridgeModalOpen: false,
    selectedJobId: null as string | null,
    activeProbeStatus: null as ProbeStatus | null,
  });
  globalKeyStateRef.current.bridgeModalOpen = bridgeModalOpen;
  globalKeyStateRef.current.selectedJobId = selectedJobId;
  globalKeyStateRef.current.activeProbeStatus = snapshot?.activeProbe?.status ?? null;

  const activeProbeIdRef = useRef<string | null>(null);
  activeProbeIdRef.current = snapshot?.activeProbe?.id ?? null;

  const intakeOptionsRef = useRef(intakeOptions);
  intakeOptionsRef.current = intakeOptions;

  useEffect(() => {
    let mounted = true;
    const bootstrap = async () => {
      // Auto-pair when opened via Magic Pair Link (?bridge=...&token=...) from iPad/phone/another device
      if (!isDesktop && typeof window !== 'undefined') {
        const params = new URLSearchParams(window.location.search);
        const magicBridge = params.get('bridge');
        const magicToken = params.get('token');
        if (magicBridge && magicToken) {
          window.history.replaceState({}, '', window.location.pathname + window.location.hash);
          const pairRes = await webCompanionClient.connectBridge(magicBridge, magicToken);
          if (mounted) {
            setBridgeConnected(pairRes.ok);
            if (pairRes.ok) {
              showToast('Paired with Siphon Desktop Bridge');
            } else {
              setBridgeModalOpen(true);
              showToast(pairRes.error || 'Could not pair with Desktop Bridge');
            }
          }
        }
      }

      const snap = await client.getSnapshot();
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
    };
    void bootstrap();

    const unsub = client.onSnapshot((nextSnap) => {
      if (mounted) setSnapshot(nextSnap);
    });

    const unsubProgress = client.onJobProgress((deltas) => {
      if (!mounted || deltas.length === 0) return;
      setSnapshot((prev) => (prev ? applyJobProgressDeltas(prev, deltas) : prev));
    });

    return () => {
      mounted = false;
      unsub();
      unsubProgress();
    };
  }, [client]);

  // Global Ctrl+V anywhere in Workspace + Escape to dismiss overlays
  useEffect(() => {
    if (isMiniSurface) return;

    const onGlobalPaste = (e: ClipboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isEditable =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable);
      if (isEditable) return;

      const text = e.clipboardData?.getData('text') || '';
      const urls = extractUrlsFromText(text);
      if (urls.length === 0) return;

      e.preventDefault();
      setNavTab('all');
      setIntakeText((prev) => (prev.trim() ? `${prev.trim()}\n${text.trim()}` : text.trim()));
      window.setTimeout(() => intakeRef.current?.focus(), 20);
      showToast(`Pasted ${urls.length} link${urls.length > 1 ? 's' : ''} into intake`);
    };

    const onGlobalKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        const cur = globalKeyStateRef.current;
        if (cur.bridgeModalOpen) {
          setBridgeModalOpen(false);
        } else if (cur.selectedJobId) {
          setSelectedJobId(null);
        } else if (cur.activeProbeStatus && cur.activeProbeStatus !== 'probing') {
          client.clearProbe();
        }
      }
    };

    window.addEventListener('paste', onGlobalPaste);
    window.addEventListener('keydown', onGlobalKeyDown);
    return () => {
      window.removeEventListener('paste', onGlobalPaste);
      window.removeEventListener('keydown', onGlobalKeyDown);
    };
  }, [isMiniSurface, client, showToast]);

  const counts = useMemo(() => {
    const jobs = snapshot?.jobs || [];
    let active = 0;
    let completed = 0;
    let audio = 0;
    for (const j of jobs) {
      if (ACTIVE_STATUSES.has(j.status)) active++;
      if (j.status === 'completed') completed++;
      if (j.options.outputMode === 'audio-only' || j.options.outputMode === 'separate') audio++;
    }
    return {
      all: jobs.length,
      active,
      completed,
      audio,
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

  const isQueueTab = navTab === 'all' || navTab === 'active' || navTab === 'completed' || navTab === 'audio';
  const isQueueTabRef = useRef(isQueueTab);
  isQueueTabRef.current = isQueueTab;

  const handleOpenBridgeModal = useCallback(() => setBridgeModalOpen(true), []);
  const handleToggleMini = useCallback(() => {
    client.toggleMiniDropBox();
  }, [client]);

  const handleInspect = useCallback(
    async (input: string) => {
      if (!isQueueTabRef.current) setNavTab('all');
      const batch = await client.inspectInput({
        input,
        depth: intakeOptionsRef.current.extractionDepth,
      });
      if (batch && batch.items.length > 0) {
        setIntakeText('');
      }
    },
    [client]
  );

  const handleGrabNow = useCallback(
    async (input: string) => {
      if (!isQueueTabRef.current) setNavTab('all');
      setIntakeText('');
      const res = await client.quickGrab({
        input,
        options: intakeOptionsRef.current,
        fromSurface: 'workspace',
      });
      if (res.error) {
        setIntakeText(input);
        showToast(res.error);
      } else if (res.openedPicker) {
        showToast('Multiple items detected — select tracks to capture');
      } else if (res.queuedCount > 0) {
        showToast(`Capturing ${res.queuedCount} item${res.queuedCount > 1 ? 's' : ''}`);
      }
    },
    [client, showToast]
  );

  const handleReadClipboard = useCallback(() => client.readClipboardText(), [client]);

  const handleCancelProbe = useCallback(() => {
    if (activeProbeIdRef.current) {
      client.cancelProbe(activeProbeIdRef.current);
    }
  }, [client]);

  const handleClearProbe = useCallback(() => {
    client.clearProbe();
  }, [client]);

  const handleEnqueueItems = useCallback(
    (items: EnqueueItemRequest[]) => {
      client.enqueueItems(items);
      showToast(`Queued ${items.length} capture${items.length > 1 ? 's' : ''}`);
    },
    [client, showToast]
  );

  const handleSelectJob = useCallback((id: string) => {
    setSelectedJobId((prev) => (prev === id ? null : id));
  }, []);

  const handleCancelJob = useCallback((id: string) => {
    client.cancelJob(id);
  }, [client]);

  const handleRetryJob = useCallback((id: string) => {
    client.retryJob(id);
  }, [client]);

  const handleRemoveJob = useCallback(
    (id: string) => {
      setSelectedJobId((prev) => (prev === id ? null : prev));
      client.removeJob(id);
    },
    [client]
  );

  const handleOpenFile = useCallback(
    async (filePath: string) => {
      const res = await client.openFile(filePath);
      if (res && !res.ok && res.error) {
        showToast(res.error);
      }
    },
    [client, showToast]
  );

  const handleRevealFolder = useCallback(
    async (filePath: string) => {
      const res = await client.revealInFolder(filePath);
      if (res && !res.ok && res.error) {
        showToast(res.error);
      }
    },
    [client, showToast]
  );

  const handleCopyUrl = useCallback(
    (url: string) => {
      client.copyText(url);
      showToast('Source link copied');
    },
    [client, showToast]
  );

  const handleCloseInspector = useCallback(() => setSelectedJobId(null), []);

  const handleCopyText = useCallback(
    (t: string) => {
      client.copyText(t);
      showToast('Copied to clipboard');
    },
    [client, showToast]
  );

  const handleOpenUrl = useCallback(
    (u: string) => {
      client.openExternalUrl(u);
    },
    [client]
  );

  const handleReDownload = useCallback(
    (id: string, override: Partial<DownloadOptions>) => {
      client.retryJob(id, override);
      showToast('Queued re-capture with new format');
    },
    [client, showToast]
  );

  if (!snapshot) {
    return (
      <div
        className={`w-full h-full flex items-center justify-center ${
          isMiniSurface ? 'bg-transparent' : 'bg-[#0A0A0B] text-[#7C7973]'
        }`}
      >
        {!isMiniSurface && (
          <span className="font-mono text-[11px] uppercase tracking-[0.14em]">
            Initializing Siphon Deck...
          </span>
        )}
      </div>
    );
  }

  if (isMiniSurface) {
    return (
      <Suspense fallback={null}>
        <MiniDropBox snapshot={snapshot} />
      </Suspense>
    );
  }

  const activePreset =
    snapshot.settings.presets.find((p) => p.id === snapshot.settings.activePresetId) ||
    snapshot.settings.presets[0];

  return (
    <div className="h-[100dvh] w-full bg-[#0A0A0B] text-[#F2F0EC] flex flex-col overflow-hidden relative">
      <div className="siphon-grain" aria-hidden="true" />

      <TitleBar
        snapshot={snapshot}
        activeCount={counts.active}
        bridgeConnected={bridgeConnected}
        onOpenBridgeModal={handleOpenBridgeModal}
      />

      {/* Mobile Horizontal Navigation Strip */}
      <MobileNavStrip navTab={navTab} onSelectTab={setNavTab} />

      <div className="flex-1 min-h-0 flex overflow-hidden">
        {/* Left Anodized Hardware Navigation Rail */}
        <SidebarNav
          navTab={navTab}
          onSelectTab={setNavTab}
          allCount={counts.all}
          activeCount={counts.active}
          completedCount={counts.completed}
          audioCount={counts.audio}
          activePresetName={activePreset?.name || ''}
          isDesktop={isDesktop}
          miniOpen={snapshot.activeSurface.miniOpen}
          ytDlpAvailable={snapshot.health.ytDlp.available}
          ffmpegAvailable={snapshot.health.ffmpeg.available}
          bridgeConnected={bridgeConnected}
          globalHotkey={snapshot.settings.globalHotkey || ''}
          onToggleMini={handleToggleMini}
        />

        {/* Main Workspace Deck */}
        <main className="flex-1 min-w-0 flex flex-col overflow-hidden bg-[#0A0A0B]">
          {/* Clipboard Watcher Live Banner */}
          <AnimatePresence>
            {snapshot.clipboardPrompt && (
              <motion.div
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: 0 }}
                className="border-b border-[#FF541F]/30 bg-[#FF541F]/[0.09] px-5 py-2 flex items-center justify-between gap-3 shrink-0"
              >
                <div className="flex items-center gap-2.5 min-w-0 text-[12px]">
                  <ClipboardText size={15} className="text-[#FF8C66] shrink-0" />
                  <span className="font-medium text-[#F2F0EC] shrink-0">
                    {snapshot.clipboardPrompt.platform} link detected
                  </span>
                  <span className="font-mono text-[11px] text-[#C5A499] truncate">
                    {snapshot.clipboardPrompt.url}
                  </span>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => client.acceptClipboardPrompt('inspect')}
                    className="h-6.5 px-2.5 rounded-md milled-key text-[11px] text-[#F2F0EC]"
                  >
                    Inspect
                  </button>
                  <button
                    type="button"
                    onClick={() => client.acceptClipboardPrompt('grab')}
                    className="h-6.5 px-2.5 rounded-md bg-[#FF541F] hover:bg-[#FF6838] text-[11px] font-semibold text-[#0A0807]"
                  >
                    Capture
                  </button>
                  <button
                    type="button"
                    onClick={() => client.dismissClipboardPrompt()}
                    className="w-6 h-6 rounded-md hover:bg-white/[0.08] text-[#94918A] flex items-center justify-center"
                  >
                    <X size={12} />
                  </button>
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {navTab === 'presets' ? (
            <Suspense fallback={<div className="flex-1 bg-[#0A0A0B]" />}>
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
                  showToast(`Armed preset: ${preset.name}`);
                }}
                onSavePresets={(presets, activePresetId) => {
                  client.updateSettings({
                    presets,
                    ...(activePresetId ? { activePresetId } : {}),
                  });
                  showToast('Presets saved');
                }}
              />
            </Suspense>
          ) : navTab === 'settings' ? (
            <Suspense fallback={<div className="flex-1 bg-[#0A0A0B]" />}>
              <SettingsView
                snapshot={snapshot}
                onUpdate={(patch) => client.updateSettings(patch)}
                onToast={showToast}
              />
            </Suspense>
          ) : (
            <div className="flex-1 min-h-0 flex flex-col overflow-y-auto md:overflow-hidden">
              {/* Public Web Companion & OSS Welcome Deck (Web Mode only, hidden in Desktop App) */}
              {!isDesktop && !bridgeConnected && !webHeroDismissed && (
                <div className="px-4 md:px-6 pt-4 shrink-0">
                  <div className="bezel-outer">
                    <div className="bezel-inner px-5 py-4 space-y-3.5 relative">
                      <button
                        type="button"
                        onClick={() => setWebHeroDismissed(true)}
                        title="Hide intro card"
                        className="absolute top-3.5 right-3.5 w-6 h-6 rounded-md hover:bg-white/[0.07] text-[#6D6A64] hover:text-[#F2F0EC] flex items-center justify-center transition-colors"
                      >
                        <X size={12} />
                      </button>

                      <div className="flex flex-wrap items-center gap-2 pr-6">
                        <span className="inline-flex items-center gap-1.5 font-mono text-[9.5px] uppercase tracking-[0.14em] px-2 py-0.5 rounded bg-[#FF541F]/14 border border-[#FF541F]/35 text-[#FF8C66]">
                          <span className="w-1.5 h-1.5 rounded-full bg-[#FF541F]" />
                          Open Source · MIT
                        </span>
                        <span className="font-mono text-[9.5px] uppercase tracking-[0.12em] text-[#7C7973]">
                          Windows Desktop Deck + Web Companion
                        </span>
                      </div>

                      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
                        <div className="space-y-1 max-w-2xl">
                          <h1 className="font-display text-[19px] sm:text-[22px] font-bold tracking-[-0.02em] text-[#F2F0EC] leading-tight">
                            3-tier video &amp; audio capture deck.
                          </h1>
                          <p className="text-[12.5px] text-[#9E9B94] leading-relaxed">
                            Grab direct <span className="font-mono text-[11.5px] text-[#C5C2BA]">.mp4/.mp3/.m3u8</span> links right in this browser, pair with Siphon Desktop for X, TikTok, YouTube, Spotify, clip trims &amp; video/WAV splits, or fork and contribute on GitHub.
                          </p>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          <a
                            href="https://github.com/iice257/siphon"
                            target="_blank"
                            rel="noreferrer"
                            className="h-8.5 px-3.5 rounded-full bg-[#FF541F] hover:bg-[#FF6838] text-[12px] font-semibold text-[#0A0807] inline-flex items-center gap-1.5 transition-all shadow-[0_6px_20px_-6px_rgba(255,84,31,0.6)]"
                          >
                            <GitBranch size={13} weight="bold" />
                            <span>Get on GitHub</span>
                            <ArrowUpRight size={12} weight="bold" />
                          </a>
                          <button
                            type="button"
                            onClick={() => setBridgeModalOpen(true)}
                            className="h-8.5 px-3.5 rounded-full milled-key text-[12px] font-medium text-[#E2DFD9] hover:text-white inline-flex items-center gap-1.5 transition-all"
                          >
                            <PlugsConnected size={13} />
                            <span>Pair Desktop Bridge</span>
                          </button>
                          <a
                            href="https://github.com/iice257/siphon/blob/main/CONTRIBUTING.md"
                            target="_blank"
                            rel="noreferrer"
                            className="h-8.5 px-3 rounded-full milled-key text-[11.5px] text-[#A9A69E] hover:text-[#F2F0EC] inline-flex items-center gap-1 transition-all"
                          >
                            <span>Contribute</span>
                            <ArrowUpRight size={11} />
                          </a>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-2 border-t border-white/[0.06] font-mono text-[10.5px]">
                        <div className="px-2.5 py-1.5 rounded-lg hardware-well flex items-center gap-2">
                          <span className="text-[#FF7447] shrink-0">01</span>
                          <span className="text-[#C5C2BA] truncate">Direct streams, yt-dlp &amp; Spotify</span>
                        </div>
                        <div className="px-2.5 py-1.5 rounded-lg hardware-well flex items-center gap-2">
                          <span className="text-[#FF7447] shrink-0">02</span>
                          <span className="text-[#C5C2BA] truncate">HTML scanner + 1-hop link follower</span>
                        </div>
                        <div className="px-2.5 py-1.5 rounded-lg hardware-well flex items-center gap-2">
                          <span className="text-[#FF7447] shrink-0">03</span>
                          <span className="text-[#C5C2BA] truncate">Hidden Chromium stream sniffer</span>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* Top Intake Well & Staging Drawer */}
              <div className="px-4 md:px-6 pt-5 pb-4 space-y-3.5 shrink-0">
                <CommandIntake
                  value={intakeText}
                  onValueChange={setIntakeText}
                  options={intakeOptions}
                  onOptionsChange={setIntakeOptions}
                  isProbing={snapshot.activeProbe?.status === 'probing'}
                  onInspect={handleInspect}
                  onGrabNow={handleGrabNow}
                  onReadClipboard={handleReadClipboard}
                  externalInputRef={intakeRef}
                />

                <AnimatePresence>
                  {snapshot.activeProbe && (
                    <Suspense fallback={null}>
                      <StagingPicker
                        batch={snapshot.activeProbe}
                        baseOptions={intakeOptions}
                        onCancelProbe={handleCancelProbe}
                        onClear={handleClearProbe}
                        onEnqueue={handleEnqueueItems}
                      />
                    </Suspense>
                  )}
                </AnimatePresence>
              </div>

              {/* Queue Control Strip */}
              <div className="px-6 pb-2.5 flex flex-wrap items-center justify-between gap-2 shrink-0">
                <div className="flex items-center gap-2.5">
                  <h2 className="font-mono text-[10.5px] font-semibold uppercase tracking-[0.12em] text-[#8B8881]">
                    {navTab === 'all'
                      ? 'Transfer Queue'
                      : navTab === 'active'
                        ? 'Active Captures'
                        : navTab === 'completed'
                          ? 'Completed Media'
                          : 'Audio & Split Tracks'}
                  </h2>
                  <span className="font-mono text-[10.5px] px-1.5 py-px rounded bg-white/[0.04] text-[#6D6A64]">
                    {String(filteredJobs.length).padStart(2, '0')}
                  </span>
                </div>

                <div className="flex items-center gap-2">
                  <div className="relative">
                    <MagnifyingGlass
                      size={12}
                      className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[#6D6A64]"
                    />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Filter transfers..."
                      className="h-7 w-44 pl-7 pr-2.5 rounded-lg hardware-well text-[11.5px] text-[#F2F0EC] placeholder:text-[#5B5954] focus:outline-none focus:border-[#FF541F]/50"
                    />
                  </div>

                  {counts.active > 0 && (
                    <button
                      type="button"
                      onClick={() => client.cancelAllActive()}
                      className="h-7 px-2.5 rounded-lg bg-[#F04438]/10 hover:bg-[#F04438]/18 border border-[#F04438]/30 text-[11px] text-[#FCA5A5] inline-flex items-center gap-1"
                    >
                      <StopCircle size={12} />
                      <span>Abort Active</span>
                    </button>
                  )}

                  {counts.all > counts.active && (
                    <button
                      type="button"
                      onClick={() => client.clearFinishedJobs()}
                      className="h-7 px-2.5 rounded-lg milled-key text-[11px] text-[#A9A69E] hover:text-[#F2F0EC] inline-flex items-center gap-1"
                    >
                      <Trash size={12} />
                      <span>Clear Done</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Virtualized Scrollable Transfer Feed */}
              <QueueList
                jobs={filteredJobs}
                selectedJobId={selectedJobId}
                onSelectJob={handleSelectJob}
                onCancel={handleCancelJob}
                onRetry={handleRetryJob}
                onRemove={handleRemoveJob}
                onOpenFile={handleOpenFile}
                onRevealFolder={handleRevealFolder}
                onCopyUrl={handleCopyUrl}
                emptyTitle={
                  navTab === 'active'
                    ? 'Deck idle — no active captures'
                    : 'Drop a link, press Ctrl+V, or hit Alt+Shift+S'
                }
                emptySubtitle={
                  navTab === 'active'
                    ? 'Queued downloads, FFmpeg muxing, clip trims, and separate video+audio splits appear here live.'
                    : 'Captures X, TikTok, YouTube, YouTube Music, Spotify tracks & playlists, SoundCloud, direct .mp4/.mp3/.m3u8 streams, 1-hop linked videos, and JS players.'
                }
              />
            </div>
          )}
        </main>

        {/* Contextual Signal Inspector */}
        <AnimatePresence>
          {selectedJob && isQueueTab && (
            <Suspense fallback={null}>
              <JobInspector
                job={selectedJob}
                onClose={handleCloseInspector}
                onOpenFile={handleOpenFile}
                onRevealFolder={handleRevealFolder}
                onCopyText={handleCopyText}
                onOpenUrl={handleOpenUrl}
                onReDownload={handleReDownload}
              />
            </Suspense>
          )}
        </AnimatePresence>
      </div>

      {/* Hardware Toast Notification */}
      <AnimatePresence>
        {toastMsg && (
          <motion.div
            initial={{ opacity: 0, y: 12, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 10, scale: 0.96 }}
            transition={{ duration: 0.2 }}
            className="fixed bottom-4 right-5 z-50 px-3.5 py-2 rounded-xl bg-[#151518]/96 border border-white/[0.12] shadow-[0_14px_34px_-8px_rgba(0,0,0,0.9)] text-[12px] text-[#F2F0EC] flex items-center gap-2"
          >
            <span className="w-1.5 h-1.5 rounded-full bg-[#FF541F]" />
            <span>{toastMsg}</span>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Web Companion Bridge Modal */}
      <AnimatePresence>
        {bridgeModalOpen && (
          <Suspense fallback={null}>
            <BridgeModal
              onClose={() => setBridgeModalOpen(false)}
              onConnectionChange={(ok) => {
                setBridgeConnected(ok);
                if (ok) showToast('Paired with Siphon Desktop Bridge');
              }}
            />
          </Suspense>
        )}
      </AnimatePresence>
    </div>
  );
};
