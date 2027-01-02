import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ClipboardText,
  FilmStrip,
  MusicNote,
  X,
} from '@phosphor-icons/react';
import type {
  DownloadJob,
  DownloadOptions,
  EngineSnapshot,
  EnqueueItemRequest,
} from '@shared/types';
import {
  checkLink,
  formatFriendlyEta,
  friendlyErrorSummary,
  getSignInSiteInfo,
  isAuthRequiredError,
} from '@shared/linkCheck';
import { DEFAULT_PRESETS, extractUrlsFromText } from '@shared/urlUtils';
import {
  applyJobProgressDeltas,
  getSiphonClient,
  isDesktopRuntime,
  webCompanionClient,
  type WaitingPcLink,
} from '@/lib/siphonClient';
import { LinkField } from './components/LinkField';
import { LinkPcView } from './components/LinkPcView';
import { OptionsView } from './components/OptionsView';
import { PaintCanvas } from './components/PaintCanvas';
import { SavedList } from './components/SavedList';
import { SignInView } from './components/SignInView';
import { TitleBar, type PaintView } from './components/TitleBar';

const MiniDropBox = lazy(() =>
  import('./components/MiniDropBox').then((m) => ({ default: m.MiniDropBox }))
);
const StagingPicker = lazy(() =>
  import('./components/StagingPicker').then((m) => ({ default: m.StagingPicker }))
);
const SettingsView = lazy(() =>
  import('./components/SettingsView').then((m) => ({ default: m.SettingsView }))
);
const PairPhoneView = lazy(() =>
  import('./components/PairPhoneView').then((m) => ({ default: m.PairPhoneView }))
);

const ACTIVE_STATUSES = new Set(['queued', 'resolving', 'downloading', 'muxing', 'splitting']);

export const App: React.FC = () => {
  const isMiniSurface =
    typeof window !== 'undefined' && window.location.hash.replace(/^#/, '') === 'mini';

  const client = getSiphonClient();
  const isDesktop = isDesktopRuntime();

  const [snapshot, setSnapshot] = useState<EngineSnapshot | null>(null);
  const [view, setView] = useState<PaintView>('home');
  const [linkText, setLinkText] = useState('');
  const [kickSignal, setKickSignal] = useState(0);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [bridgeConnected, setBridgeConnected] = useState(false);
  const [waitingQueue, setWaitingQueue] = useState<WaitingPcLink[]>(() =>
    isDesktop ? [] : webCompanionClient.getWaitingQueue()
  );
  const [signInTarget, setSignInTarget] = useState<{
    jobId?: string;
    site: string;
    loginUrl: string;
  } | null>(null);

  const [downloadOptions, setDownloadOptions] = useState<DownloadOptions>({
    ...DEFAULT_PRESETS[0].options,
  });

  const inputRef = useRef<HTMLInputElement | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToastMsg(null), 2900);
  }, []);

  const kickPaint = useCallback(() => setKickSignal((k) => k + 1), []);

  useEffect(() => {
    let mounted = true;
    const bootstrap = async () => {
      if (!isDesktop && typeof window !== 'undefined') {
        const params = new URLSearchParams(window.location.search);
        const magicBridge = params.get('bridge');
        const magicToken = params.get('token');
        const magicCode = params.get('code');

        if (magicBridge && magicToken) {
          window.history.replaceState({}, '', window.location.pathname + window.location.hash);
          const pairRes = await webCompanionClient.connectBridge(magicBridge, magicToken);
          if (mounted) {
            setBridgeConnected(pairRes.ok);
            showToast(pairRes.ok ? 'Linked to your Home PC' : pairRes.error || 'Could not link PC');
          }
        } else if (magicCode) {
          window.history.replaceState({}, '', window.location.pathname + window.location.hash);
          const pairRes = await webCompanionClient.connectWithPairCode(magicCode);
          if (mounted) {
            setBridgeConnected(pairRes.ok);
            showToast(pairRes.ok ? 'Linked to your Home PC' : pairRes.error || 'Code expired');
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
        setDownloadOptions({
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
    const unsubWaiting = isDesktop
      ? () => {}
      : webCompanionClient.onWaitingQueue((items) => {
          if (mounted) setWaitingQueue(items);
        });

    return () => {
      mounted = false;
      unsub();
      unsubProgress();
      unsubWaiting();
    };
  }, [client, isDesktop, showToast]);

  // Global Ctrl+V paste anywhere & Escape to return home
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
      if (!text.trim()) return;

      e.preventDefault();
      setLinkText(text.trim());
      kickPaint();
      if (view !== 'home' && view !== 'options') setView('home');
      window.setTimeout(() => inputRef.current?.focus(), 20);
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && view !== 'home') {
        setView('home');
      }
    };

    window.addEventListener('paste', onGlobalPaste);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('paste', onGlobalPaste);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [isMiniSurface, view, kickPaint]);

  const hasDesktopEngine = isDesktop || bridgeConnected;
  const verdict = useMemo(
    () => checkLink(linkText, { hasDesktopEngine, cloudEnabled: true }),
    [linkText, hasDesktopEngine]
  );

  const jobs = snapshot?.jobs || [];
  const activeJobs = useMemo(
    () => jobs.filter((j) => ACTIVE_STATUSES.has(j.status)),
    [jobs]
  );
  const leadActive = activeJobs[0] || null;
  const latestJob = jobs[0] || null;
  const activeProbe = snapshot?.activeProbe || null;

  // Automatically open picker view whenever multi-item probe has results or is actively probing
  const showPicker =
    activeProbe !== null &&
    (activeProbe.status === 'probing' ||
      activeProbe.items.length > 0 ||
      activeProbe.errors.length > 0);

  // Switch between Home stage (no jobs yet) and Downloading/Saved 2-column workspace (once jobs exist)
  const hasAnyJobs = jobs.length > 0;

  const handleLinkChange = useCallback(
    (next: string) => {
      setLinkText(next);
      if (next.trim() && !linkText.trim()) kickPaint();
    },
    [linkText, kickPaint]
  );

  const handlePasteFromClipboard = useCallback(async () => {
    const clip = (await client.readClipboardText()).trim();
    if (!clip) {
      inputRef.current?.focus();
      showToast('Copy a video or song link first');
      return;
    }
    setLinkText(clip);
    kickPaint();
  }, [client, kickPaint, showToast]);

  const handleStartDownload = useCallback(
    async (overrideInput?: string, overrideOpts?: Partial<DownloadOptions>) => {
      const raw = (overrideInput ?? linkText).trim();
      if (!raw) return;

      const effectiveOpts: DownloadOptions = {
        ...downloadOptions,
        ...(overrideOpts || {}),
      };

      const v = checkLink(raw, { hasDesktopEngine, cloudEnabled: true });
      if (v.kind === 'bad' || v.kind === 'never') {
        showToast(v.headline);
        return;
      }

      // On web when PC is needed: if previously linked, queue for sleeping PC; else open Link PC screen
      if (v.kind === 'pc' && !hasDesktopEngine) {
        if (webCompanionClient.hasSavedBridge()) {
          const urls = extractUrlsFromText(raw);
          webCompanionClient.queueForSleepingPc(urls[0] || raw, effectiveOpts);
          setLinkText('');
          setView('asleep');
          showToast('Saved in line — starts when your PC wakes up');
        } else {
          setView('join');
        }
        return;
      }

      setLinkText('');
      setView('home');
      kickPaint();

      const res = await client.quickGrab({
        input: raw,
        options: effectiveOpts,
        fromSurface: 'workspace',
      });

      if (res.error) {
        if (isAuthRequiredError(res.error)) {
          const info = getSignInSiteInfo(raw);
          setSignInTarget({ site: info.site, loginUrl: info.loginUrl });
          setView('signin');
        } else {
          setLinkText(raw);
          showToast(friendlyErrorSummary(res.error, v.site));
        }
      }
    },
    [linkText, downloadOptions, hasDesktopEngine, client, kickPaint, showToast]
  );

  const handlePlayOrSave = useCallback(
    async (job: DownloadJob) => {
      const target = job.primaryFilePath || job.outputPaths[0];
      if (!target) {
        showToast('File not ready yet');
        return;
      }
      const res = await client.openFile(target);
      if (res && !res.ok && res.error) {
        showToast(res.error);
      }
    },
    [client, showToast]
  );

  const handleRevealFolder = useCallback(
    async (filePath: string) => {
      const res = await client.revealInFolder(filePath);
      if (res && !res.ok && res.error) showToast(res.error);
    },
    [client, showToast]
  );

  const handleSignInForJob = useCallback((job: DownloadJob) => {
    const info = getSignInSiteInfo(job.sourceUrl);
    setSignInTarget({ jobId: job.id, site: info.site, loginUrl: info.loginUrl });
    setView('signin');
  }, []);

  const handleEnqueueItems = useCallback(
    (items: EnqueueItemRequest[]) => {
      void client.enqueueItems(items);
      setView('home');
      kickPaint();
      showToast(`Saving ${items.length} item${items.length > 1 ? 's' : ''}`);
    },
    [client, kickPaint, showToast]
  );

  // Compute the Paint rising wave height for every screen!
  const paintLevel = useMemo(() => {
    if (view === 'settings') return 0;
    if (view === 'pair') return 10;
    if (view === 'options') return 10;
    if (view === 'join') return 22;
    if (view === 'asleep') return 14;
    if (view === 'signin') return 24;
    if (showPicker) return 12;

    if (leadActive) {
      return Math.max(6, Math.min(100, 4 + leadActive.progress * 0.96));
    }

    if (hasAnyJobs) {
      // Recently completed download stays filled cleanly, otherwise gentle 18% paint base
      const recentlyFinished =
        latestJob?.status === 'completed' &&
        latestJob.completedAt &&
        Date.now() - latestJob.completedAt < 12_000;
      return recentlyFinished ? 100 : 18;
    }

    return verdict.paintLevel;
  }, [view, showPicker, leadActive, hasAnyJobs, latestJob, verdict.paintLevel]);

  if (!snapshot) {
    return (
      <div
        className={`w-full h-full flex items-center justify-center ${
          isMiniSurface ? 'bg-transparent' : 'bg-white text-[#10146B]'
        }`}
      >
        {!isMiniSurface && <span className="font-display text-[28px]">Siphon</span>}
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

  const effectiveView: PaintView = showPicker && view === 'home' ? 'pick' : view;
  const hasSavedBridge = !isDesktop && webCompanionClient.hasSavedBridge();
  const isAudioMode = downloadOptions.outputMode === 'audio-only';

  // Saved items list excludes the single currently-featured active job so it feels clean
  const savedSideJobs = leadActive
    ? jobs.filter((j) => j.id !== leadActive.id)
    : jobs;

  return (
    <div className="relative h-[100dvh] w-full bg-white text-[#10146B] flex flex-col overflow-hidden">
      {/* Living WebGL2 4-colour rising Paint shader */}
      <PaintCanvas level={paintLevel} kickSignal={kickSignal} />

      <TitleBar
        view={effectiveView}
        bridgeConnected={bridgeConnected}
        hasSavedBridge={hasSavedBridge}
        miniOpen={snapshot.activeSurface.miniOpen}
        onNavigate={(next) => {
          setView(next);
          kickPaint();
        }}
        onReturnHome={() => {
          if (activeProbe && activeProbe.status !== 'probing') {
            void client.clearProbe();
          }
          setView('home');
        }}
        onOpenDownloads={() => void client.openDownloadsFolder()}
        onToggleMini={() => void client.toggleMiniDropBox()}
      />

      {/* Clipboard Watcher floating Paint pill */}
      {snapshot.clipboardPrompt && (
        <div className="relative z-20 px-4 sm:px-7 pb-2 shrink-0">
          <div className="max-w-[740px] mx-auto paint-card px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <ClipboardText size={20} weight="bold" className="text-[#1D28E0] shrink-0" />
              <span className="font-bold text-[15px] text-[#10146B] shrink-0">
                Copied a {snapshot.clipboardPrompt.platform} link
              </span>
              <span className="text-[14px] text-[#3D4190] truncate">
                {snapshot.clipboardPrompt.url}
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => void client.acceptClipboardPrompt('inspect')}
                className="paint-btn paint-btn-sm"
              >
                Options
              </button>
              <button
                type="button"
                onClick={() => void client.acceptClipboardPrompt('grab')}
                className="paint-btn paint-btn-go !min-h-[40px] !text-[15px] !px-4"
              >
                Save it
              </button>
              <button
                type="button"
                aria-label="Dismiss"
                onClick={() => void client.dismissClipboardPrompt()}
                className="paint-ib !w-9 !h-9"
              >
                <X size={16} weight="bold" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Main Content Stage */}
      <Suspense fallback={<div className="flex-1" />}>
        {effectiveView === 'settings' ? (
          <SettingsView
            snapshot={snapshot}
            onUpdate={(patch) => void client.updateSettings(patch)}
            onOpenPair={() => setView('pair')}
            onToast={showToast}
          />
        ) : effectiveView === 'pair' ? (
          <PairPhoneView snapshot={snapshot} onToast={showToast} />
        ) : effectiveView === 'join' ? (
          <LinkPcView
            onConnected={() => {
              setBridgeConnected(true);
              setView('home');
              kickPaint();
              showToast('Linked to your Home PC');
            }}
            onDisconnected={() => {
              setBridgeConnected(false);
              showToast('Unlinked from Home PC');
            }}
            onCancel={() => setView('home')}
          />
        ) : effectiveView === 'asleep' ? (
          <main className="relative z-10 flex-1 overflow-y-auto px-5 sm:px-10 pt-4 pb-20 flex flex-col items-center justify-center text-center">
            <div className="max-w-[560px] w-full space-y-6">
              <div className="space-y-2">
                <h1 className="font-display text-[40px] sm:text-[58px] text-[#10146B]">
                  Your PC is off
                </h1>
                <p className="text-[18px] text-[#10146B]/85">
                  These will save by themselves when you turn it on.
                </p>
              </div>

              <LinkField
                value={linkText}
                onChange={handleLinkChange}
                verdict={verdict}
                placeholder="Paste another link"
                onPasteAction={handlePasteFromClipboard}
                onDownloadAction={() => void handleStartDownload()}
                onLinkPcAction={() => void handleStartDownload()}
              />

              {waitingQueue.length > 0 && (
                <div className="paint-card p-5 text-left">
                  <ul className="divide-y divide-[#10146B]/12">
                    {waitingQueue.map((item) => (
                      <li key={item.id} className="flex items-center gap-3.5 py-2.5">
                        <span className="w-12 h-12 rounded-2xl bg-[#E9EBFF] grid place-items-center text-[#1D28E0] shrink-0">
                          {item.isSong ? <MusicNote size={22} weight="bold" /> : <FilmStrip size={22} weight="bold" />}
                        </span>
                        <div className="flex-1 min-w-0">
                          <b className="block text-[16px] font-bold truncate">{item.title}</b>
                          <span className="block text-[14.5px] text-[#3D4190] truncate">
                            {item.site}, waiting
                          </span>
                        </div>
                        <button
                          type="button"
                          aria-label="Remove"
                          onClick={() => webCompanionClient.removeWaitingItem(item.id)}
                          className="paint-ib !w-9 !h-9"
                        >
                          <X size={17} weight="bold" />
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              <div>
                <button
                  type="button"
                  onClick={() => setView('join')}
                  className="paint-link text-[15px]"
                >
                  Change linked PC
                </button>
              </div>
            </div>
          </main>
        ) : effectiveView === 'options' ? (
          <OptionsView
            linkValue={linkText}
            verdict={verdict}
            options={downloadOptions}
            presets={snapshot.settings.presets}
            activePresetId={snapshot.settings.activePresetId}
            onChangeOptions={setDownloadOptions}
            onSelectPreset={(p) => {
              void client.updateSettings({ activePresetId: p.id });
              setDownloadOptions({
                ...p.options,
                perSiteSubfolder: snapshot.settings.perSiteSubfolder,
              });
            }}
            onDownload={() => void handleStartDownload()}
            onCancel={() => setView('home')}
          />
        ) : effectiveView === 'signin' && signInTarget ? (
          <SignInView
            site={signInTarget.site}
            loginUrl={signInTarget.loginUrl}
            onSignIn={(url) => {
              void client.openSiteLoginWindow(url);
              showToast(`Sign in to ${signInTarget.site}, then click Try again`);
              setView('home');
            }}
            onSkip={() => {
              setSignInTarget(null);
              setView('home');
            }}
          />
        ) : effectiveView === 'pick' && activeProbe ? (
          <StagingPicker
            batch={activeProbe}
            baseOptions={downloadOptions}
            onCancelProbe={() => void client.cancelProbe(activeProbe.id)}
            onClear={() => {
              void client.clearProbe();
              setView('home');
            }}
            onEnqueue={handleEnqueueItems}
          />
        ) : !hasAnyJobs ? (
          /* HOME / FIRST OPEN: Centered, calm, one thing at a time */
          <main className="relative z-10 flex-1 overflow-y-auto flex flex-col items-center justify-center text-center px-5 pb-24 gap-6">
            <h1 className="font-display text-[42px] sm:text-[64px] md:text-[74px] text-[#10146B] max-w-[14ch] text-balance">
              {verdict.headline}
            </h1>

            <div className="w-full max-w-[680px]">
              <LinkField
                inputRef={inputRef}
                value={linkText}
                onChange={handleLinkChange}
                verdict={verdict}
                onPasteAction={handlePasteFromClipboard}
                onDownloadAction={() => void handleStartDownload()}
                onLinkPcAction={() => {
                  if (webCompanionClient.hasSavedBridge()) {
                    void handleStartDownload();
                  } else {
                    setView('join');
                  }
                }}
              />
            </div>

            <div className="flex flex-col items-center gap-3 max-w-[540px]">
              <p
                className={`text-[18px] sm:text-[19px] leading-relaxed text-[#10146B] ${
                  verdict.kind === 'ok'
                    ? 'bg-white/95 rounded-[26px] px-5 py-2.5 shadow-[0_8px_24px_-14px_rgba(16,20,107,0.3)]'
                    : ''
                }`}
              >
                {verdict.subtext}
              </p>

              {/* Extra choices stay hidden until a valid link is in the box */}
              {verdict.kind === 'ok' ? (
                <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
                  <span className="paint-seg">
                    <button
                      type="button"
                      aria-pressed={!isAudioMode}
                      onClick={() =>
                        setDownloadOptions((o) => ({ ...o, outputMode: 'video+audio' }))
                      }
                    >
                      Video
                    </button>
                    <button
                      type="button"
                      aria-pressed={isAudioMode}
                      onClick={() =>
                        setDownloadOptions((o) => ({ ...o, outputMode: 'audio-only' }))
                      }
                    >
                      Sound only
                    </button>
                  </span>
                  <button
                    type="button"
                    onClick={() => setView('options')}
                    className="paint-link bg-white/90 rounded-full px-3.5"
                  >
                    More options
                  </button>
                </div>
              ) : verdict.kind === 'empty' && !hasDesktopEngine ? (
                <p className="text-[15.5px] text-[#10146B]/80">
                  TikTok, Instagram, X, Spotify and SoundCloud work right here. YouTube needs Siphon on your PC.
                </p>
              ) : verdict.kind === 'pc' && !hasDesktopEngine ? (
                <a
                  href="https://github.com/iice257/siphon/releases/latest"
                  target="_blank"
                  rel="noreferrer"
                  className="paint-link"
                >
                  I don&apos;t have Siphon on my PC
                </a>
              ) : null}
            </div>
          </main>
        ) : (
          /* ACTIVE / SAVED 2-COLUMN PAINT WORKSPACE */
          <main className="relative z-10 flex-1 min-h-0 overflow-y-auto px-4 sm:px-7 pt-1 pb-7">
            <div className="max-w-[1160px] mx-auto min-h-full grid grid-cols-1 lg:grid-cols-[1fr_390px] gap-6 lg:gap-8 items-start">
              {/* Left column: Paste another link + giant live % hero */}
              <section className="flex flex-col min-h-[380px] lg:min-h-[540px]">
                <div className="space-y-2.5">
                  <LinkField
                    inputRef={inputRef}
                    value={linkText}
                    onChange={handleLinkChange}
                    verdict={verdict}
                    placeholder="Paste another link"
                    onPasteAction={handlePasteFromClipboard}
                    onDownloadAction={() => void handleStartDownload()}
                    onLinkPcAction={() => setView('join')}
                  />

                  {verdict.kind === 'ok' && (
                    <div className="flex flex-wrap items-center gap-3 pl-2">
                      <span className="paint-seg">
                        <button
                          type="button"
                          aria-pressed={!isAudioMode}
                          onClick={() =>
                            setDownloadOptions((o) => ({ ...o, outputMode: 'video+audio' }))
                          }
                        >
                          Video
                        </button>
                        <button
                          type="button"
                          aria-pressed={isAudioMode}
                          onClick={() =>
                            setDownloadOptions((o) => ({ ...o, outputMode: 'audio-only' }))
                          }
                        >
                          Sound only
                        </button>
                      </span>
                      <button
                        type="button"
                        onClick={() => setView('options')}
                        className="paint-link bg-white/90 rounded-full px-3"
                      >
                        More options
                      </button>
                    </div>
                  )}

                  {(verdict.kind === 'bad' || verdict.kind === 'never') && (
                    <div className="inline-block bg-white/95 rounded-2xl px-4 py-2 text-[15px] font-semibold text-[#D92D2D] shadow-sm">
                      {verdict.headline}. {verdict.subtext}
                    </div>
                  )}
                </div>

                {/* Centered giant progress readout */}
                <div className="flex-1 flex flex-col items-center justify-center text-center py-8 gap-3">
                  {leadActive ? (
                    <>
                      <div className="paint-num text-[92px] sm:text-[138px] lg:text-[156px]">
                        {Math.round(leadActive.progress)}%
                      </div>
                      <div className="bg-white rounded-[30px] px-6 py-3.5 flex items-center gap-5 text-left shadow-[0_14px_34px_-18px_rgba(16,20,107,0.35)] max-w-full">
                        <div className="min-w-0">
                          <h2 className="font-display text-[24px] sm:text-[27px] text-[#10146B] truncate max-w-[290px] sm:max-w-[360px]">
                            {leadActive.title}
                          </h2>
                          <p className="text-[16px] text-[#3D4190] mt-0.5">
                            {formatFriendlyEta(leadActive.etaSeconds, leadActive.phaseLabel)}
                            {!isDesktop && bridgeConnected ? ', on your PC' : ''}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => void client.cancelJob(leadActive.id)}
                          className="paint-btn paint-btn-sm shrink-0"
                        >
                          Stop
                        </button>
                      </div>
                    </>
                  ) : latestJob?.status === 'completed' ? (
                    <>
                      <div className="paint-num text-[66px] sm:text-[92px]">Saved</div>
                      <div className="bg-white rounded-[30px] px-6 py-3.5 flex items-center gap-5 text-left shadow-[0_14px_34px_-18px_rgba(16,20,107,0.35)] max-w-full">
                        <div className="min-w-0">
                          <h2 className="font-display text-[23px] sm:text-[26px] text-[#10146B] truncate max-w-[290px] sm:max-w-[360px]">
                            {latestJob.title}
                          </h2>
                          <p className="text-[15.5px] text-[#3D4190] mt-0.5">
                            {latestJob.platform} · Ready to watch
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => void handlePlayOrSave(latestJob)}
                          className="paint-btn paint-btn-go !min-h-[44px] !text-[15.5px] !px-5 shrink-0"
                        >
                          {isDesktop ? 'Play' : 'Save here'}
                        </button>
                      </div>
                    </>
                  ) : latestJob?.status === 'failed' ? (
                    <div className="paint-card p-6 max-w-[460px] space-y-3 text-center">
                      <h2 className="font-display text-[30px] text-[#10146B]">
                        {isAuthRequiredError(latestJob.error)
                          ? `Sign in to ${getSignInSiteInfo(latestJob.sourceUrl).site}`
                          : 'Could not save that one'}
                      </h2>
                      <p className="text-[16px] text-[#3D4190]">
                        {friendlyErrorSummary(latestJob.error, latestJob.platform)}
                      </p>
                      <div className="flex items-center justify-center gap-3 pt-1">
                        {isAuthRequiredError(latestJob.error) ? (
                          <button
                            type="button"
                            onClick={() => handleSignInForJob(latestJob)}
                            className="paint-btn paint-btn-go !min-h-[46px] !text-[16px]"
                          >
                            Sign in
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => void client.retryJob(latestJob.id)}
                            className="paint-btn paint-btn-go !min-h-[46px] !text-[16px]"
                          >
                            Try again
                          </button>
                        )}
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      <div className="font-display text-[46px] sm:text-[60px] text-[#10146B]">
                        Ready for another
                      </div>
                      <p className="text-[17.5px] text-[#3D4190]">
                        Paste any video or song link up top.
                      </p>
                    </div>
                  )}
                </div>
              </section>

              {/* Right column: Crisp white Saved list */}
              <SavedList
                jobs={savedSideJobs}
                isDesktop={isDesktop}
                onPlayOrSave={handlePlayOrSave}
                onRevealFolder={handleRevealFolder}
                onRetry={(id, override) => {
                  void client.retryJob(id, override);
                  kickPaint();
                }}
                onRemove={(id) => void client.removeJob(id)}
                onCopyUrl={(url) => {
                  void client.copyText(url);
                  showToast('Link copied');
                }}
                onSignInForJob={handleSignInForJob}
                onClearFinished={() => {
                  void client.clearFinishedJobs();
                  showToast('Cleared finished items');
                }}
              />
            </div>
          </main>
        )}
      </Suspense>

      {/* Subtle cobalt Toast Pill */}
      {toastMsg && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 px-5 py-2.5 rounded-full bg-[#10146B] text-white text-[15px] font-semibold shadow-[0_12px_28px_-8px_rgba(16,20,107,0.55)] pointer-events-none">
          {toastMsg}
        </div>
      )}
    </div>
  );
};
