import fs from 'node:fs';
import path from 'node:path';
import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  globalShortcut,
  ipcMain,
  Menu,
  nativeImage,
  Notification,
  screen,
  shell,
  Tray,
} from 'electron';
import type {
  AppSettings,
  DownloadOptions,
  EngineSnapshot,
  EnqueueItemRequest,
  InspectRequest,
  JobProgressDelta,
  QuickGrabRequest,
  WindowSurface,
} from '../../shared/types';
import {
  canonicalizeUrl,
  classifyPlatform,
  extractUrlsFromText,
  isDirectMediaUrl,
  isKnownVideoHost,
} from '../../shared/urlUtils';
import {
  computeTrayMenuKey,
  getClipboardFingerprint,
  getClipboardScanSample,
  hasPlainTextFormat,
  recordAppCopiedText,
} from './backgroundUtils';
import { LocalBridgeServer } from './bridgeServer';
import { setUserBinOverrideDir, updateYtDlpBinary } from './binaries';
import { RemoteTunnelManager } from './remoteTunnel';
import { clearSiphonSession, openSiteLoginWindow, sniffPageForMedia } from './sniffer';
import { EngineStore } from './store';

// Prevent duplicate clashing Siphon instances
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
  process.exit(0);
}

app.setName('Siphon');
app.setAppUserModelId('Siphon');

const isDev = !app.isPackaged && Boolean(process.env.VITE_DEV_SERVER_URL || process.env.SIPHON_DEV);
const DEV_URL = process.env.VITE_DEV_SERVER_URL || 'http://127.0.0.1:5173';

let workspaceWin: BrowserWindow | null = null;
let miniWin: BrowserWindow | null = null;
let tray: Tray | null = null;
let engine!: EngineStore;
let bridge!: LocalBridgeServer;
let remoteTunnel!: RemoteTunnelManager;
let isQuitting = false;
let shutdownStarted = false;
let registeredHotkey: string | null = null;

// Clipboard Watcher loop guard
let clipboardTimer: NodeJS.Timeout | null = null;
let lastClipboardFingerprint = '';
let lastTrayMenuKey = '';
const appCopiedTexts = new Set<string>();
const seenClipboardUrls = new Map<string, number>();

function getPreloadPath(): string {
  return path.join(__dirname, '..', 'preload', 'index.js');
}

function getIndexHtmlPath(): string {
  // dist/index.html relative to dist-electron/electron/main/
  const candidate1 = path.resolve(__dirname, '..', '..', '..', 'dist', 'index.html');
  if (fs.existsSync(candidate1)) return candidate1;
  return path.resolve(app.getAppPath(), 'dist', 'index.html');
}

function getIconPath(filename: 'icon.ico' | 'tray.png' | 'icon.png'): string {
  const candidates = [
    path.resolve(__dirname, '..', '..', '..', 'build', filename),
    path.resolve(app.getAppPath(), 'build', filename),
    path.resolve(app.getAppPath(), 'dist', filename),
    path.resolve(process.resourcesPath || '', filename),
  ];
  for (const c of candidates) {
    if (c && fs.existsSync(c)) return c;
  }
  return candidates[0];
}

function loadSurface(win: BrowserWindow, hashRoute?: string): void {
  if (isDev) {
    const target = hashRoute ? `${DEV_URL}#${hashRoute}` : DEV_URL;
    win.loadURL(target).catch(() => {});
  } else {
    win.loadFile(getIndexHtmlPath(), hashRoute ? { hash: hashRoute } : undefined).catch(() => {});
  }
}

function canReceiveWorkspaceIpc(win: BrowserWindow | null): win is BrowserWindow {
  return Boolean(win && !win.isDestroyed() && win.isVisible() && !win.isMinimized());
}

function canReceiveMiniIpc(win: BrowserWindow | null): win is BrowserWindow {
  return Boolean(win && !win.isDestroyed() && win.isVisible());
}

function sendCatchupSnapshot(win: BrowserWindow | null): void {
  if (win && !win.isDestroyed()) {
    win.webContents.send('siphon:snapshot', engine.getSnapshot());
  }
}

function broadcastSnapshot(snapshot: EngineSnapshot): void {
  if (isQuitting) return;
  if (canReceiveWorkspaceIpc(workspaceWin)) {
    workspaceWin.webContents.send('siphon:snapshot', snapshot);
  }
  if (canReceiveMiniIpc(miniWin)) {
    miniWin.webContents.send('siphon:snapshot', snapshot);
  }
  refreshTrayMenu();
}

function broadcastJobProgress(deltas: JobProgressDelta[]): void {
  if (deltas.length === 0) return;
  if (canReceiveWorkspaceIpc(workspaceWin)) {
    workspaceWin.webContents.send('siphon:jobProgress', deltas);
  }
  if (canReceiveMiniIpc(miniWin)) {
    miniWin.webContents.send('siphon:jobProgress', deltas);
  }
}

function showNotification(title: string, body: string, filePathToOpen?: string): void {
  if (!Notification.isSupported()) return;
  try {
    const icon = nativeImage.createFromPath(getIconPath('icon.png'));
    const notif = new Notification({
      title,
      body,
      icon: icon.isEmpty() ? undefined : icon,
      silent: false,
    });
    notif.on('click', () => {
      if (filePathToOpen && fs.existsSync(filePathToOpen)) {
        shell.showItemInFolder(filePathToOpen);
      } else {
        showWorkspaceWindow();
      }
    });
    notif.show();
  } catch {
    // Notifications unavailable
  }
}

function createWorkspaceWindow(): BrowserWindow {
  if (workspaceWin && !workspaceWin.isDestroyed()) {
    return workspaceWin;
  }

  const iconPath = getIconPath('icon.ico');
  const win = new BrowserWindow({
    width: 1240,
    height: 820,
    minWidth: 920,
    minHeight: 600,
    show: false,
    frame: false,
    backgroundColor: '#FFFFFF',
    title: 'Siphon',
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    webPreferences: {
      preload: getPreloadPath(),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  loadSurface(win);

  win.once('ready-to-show', () => {
    win.show();
    engine.setSurfaceState({ workspaceOpen: true });
  });

  win.on('show', () => {
    const emitted = engine.setSurfaceState({ workspaceOpen: true });
    if (!emitted || !canReceiveWorkspaceIpc(win)) {
      sendCatchupSnapshot(win);
    }
  });

  win.on('restore', () => {
    sendCatchupSnapshot(win);
  });

  win.on('hide', () => {
    engine.setSurfaceState({ workspaceOpen: false });
  });

  win.on('close', (e) => {
    if (!isQuitting && engine.getSettings().minimizeToTray) {
      e.preventDefault();
      win.hide();
      engine.setSurfaceState({ workspaceOpen: false });
    }
  });

  win.on('closed', () => {
    workspaceWin = null;
    engine.setSurfaceState({ workspaceOpen: false });
  });

  workspaceWin = win;
  return win;
}

function showWorkspaceWindow(): void {
  const win = createWorkspaceWindow();
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
  engine.setSurfaceState({ workspaceOpen: true });
}

function createMiniWindow(): BrowserWindow {
  if (miniWin && !miniWin.isDestroyed()) {
    return miniWin;
  }

  const workArea = screen.getPrimaryDisplay().workArea;
  const width = 412;
  const height = 204;
  let x = Math.round(workArea.x + workArea.width - width - 24);
  let y = Math.round(workArea.y + workArea.height - height - 24);

  const savedBounds = engine.getSettings().miniBounds;
  if (savedBounds && Number.isFinite(savedBounds.x) && Number.isFinite(savedBounds.y)) {
    const disp = screen.getDisplayNearestPoint({ x: savedBounds.x, y: savedBounds.y }).workArea;
    x = Math.max(disp.x + 8, Math.min(disp.x + disp.width - width - 8, Math.round(savedBounds.x)));
    y = Math.max(disp.y + 8, Math.min(disp.y + disp.height - height - 8, Math.round(savedBounds.y)));
  }

  const win = new BrowserWindow({
    width,
    height,
    x,
    y,
    show: false,
    frame: false,
    transparent: true,
    resizable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    hasShadow: false,
    backgroundColor: '#00000000',
    title: 'Siphon Drop-Box',
    webPreferences: {
      preload: getPreloadPath(),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  win.setAlwaysOnTop(true, 'floating');
  loadSurface(win, 'mini');

  win.once('ready-to-show', () => {
    win.showInactive();
    engine.setSurfaceState({ miniOpen: true });
  });

  win.on('show', () => {
    const emitted = engine.setSurfaceState({ miniOpen: true });
    if (!emitted || !canReceiveMiniIpc(win)) {
      sendCatchupSnapshot(win);
    }
  });
  win.on('restore', () => {
    sendCatchupSnapshot(win);
  });
  win.on('hide', () => engine.setSurfaceState({ miniOpen: false }));
  let moveSaveTimer: NodeJS.Timeout | null = null;
  win.on('moved', () => {
    if (win.isDestroyed()) return;
    if (moveSaveTimer) clearTimeout(moveSaveTimer);
    moveSaveTimer = setTimeout(() => {
      if (win.isDestroyed()) return;
      const [mx, my] = win.getPosition();
      engine.updateSettings({ miniBounds: { x: mx, y: my } });
    }, 450);
  });
  win.on('closed', () => {
    if (moveSaveTimer) clearTimeout(moveSaveTimer);
    miniWin = null;
    engine.setSurfaceState({ miniOpen: false });
  });

  miniWin = win;
  return win;
}

function toggleMiniDropBox(): void {
  if (miniWin && !miniWin.isDestroyed() && miniWin.isVisible()) {
    miniWin.hide();
    engine.setSurfaceState({ miniOpen: false });
  } else {
    const win = createMiniWindow();
    win.show();
    win.focus();
    engine.setSurfaceState({ miniOpen: true });
  }
}

function setMiniExpanded(expanded: boolean): void {
  if (!miniWin || miniWin.isDestroyed()) return;
  const [curX, curY] = miniWin.getPosition();
  const [curW, curH] = miniWin.getSize();
  const targetH = expanded ? 380 : 204;
  if (curH === targetH) return;

  // Anchor bottom edge so the pill grows upward smoothly above the Windows taskbar
  const workArea = screen.getDisplayNearestPoint({ x: curX, y: curY }).workArea;
  const bottomY = curY + curH;
  let nextY = bottomY - targetH;
  if (nextY < workArea.y + 12) nextY = workArea.y + 12;
  if (nextY + targetH > workArea.y + workArea.height - 8) {
    nextY = workArea.y + workArea.height - targetH - 8;
  }

  miniWin.setBounds({ x: curX, y: Math.round(nextY), width: curW, height: targetH }, true);
}

function registerConfiguredHotkey(): void {
  if (registeredHotkey) {
    try {
      globalShortcut.unregister(registeredHotkey);
    } catch {
      // ignore
    }
    registeredHotkey = null;
  }

  const desired = engine.getSettings().globalHotkey?.trim();
  if (!desired) {
    engine.setHotkeyStatus({ ok: true, hotkey: '' });
    return;
  }

  try {
    const ok = globalShortcut.register(desired, async () => {
      const clipText = clipboard.readText().trim();
      const urls = extractUrlsFromText(clipText);
      if (urls.length === 0) {
        // No URL on clipboard — summon Mini Drop-Box ready for pasting!
        const win = createMiniWindow();
        win.show();
        win.focus();
        showNotification('Siphon Quick-Grab', 'Copy a video link first, or paste it into the Drop-Box.');
        return;
      }
      const res = await engine.quickGrab({
        input: clipText,
        fromSurface: 'hotkey',
      });
      if (res.error) {
        showNotification('Siphon Quick-Grab', res.error);
      }
    });

    if (ok) {
      registeredHotkey = desired;
      engine.setHotkeyStatus({ ok: true, hotkey: desired });
    } else {
      engine.setHotkeyStatus({
        ok: false,
        hotkey: desired,
        error: `Shortcut "${desired}" is already in use by another app.`,
      });
    }
  } catch (err) {
    engine.setHotkeyStatus({
      ok: false,
      hotkey: desired,
      error: err instanceof Error ? err.message : 'Invalid hotkey syntax',
    });
  }
}

function syncClipboardWatcher(): void {
  const enabled = engine.getSettings().clipboardWatcherEnabled;
  if (!enabled) {
    if (clipboardTimer) {
      clearInterval(clipboardTimer);
      clipboardTimer = null;
    }
    lastClipboardFingerprint = '';
    appCopiedTexts.clear();
    return;
  }

  if (clipboardTimer) return;
  lastClipboardFingerprint = hasPlainTextFormat(clipboard.availableFormats())
    ? getClipboardFingerprint(clipboard.readText())
    : '';

  clipboardTimer = setInterval(() => {
    if (!hasPlainTextFormat(clipboard.availableFormats())) return;
    const raw = clipboard.readText();
    if (!raw) return;
    const fingerprint = getClipboardFingerprint(raw);
    if (!fingerprint || fingerprint === lastClipboardFingerprint) return;
    lastClipboardFingerprint = fingerprint;

    // Loop guard: ignore text that Siphon itself copied
    if (appCopiedTexts.has(fingerprint)) {
      appCopiedTexts.delete(fingerprint);
      return;
    }

    const scanSample = getClipboardScanSample(raw);
    if (!scanSample) return;
    const urls = extractUrlsFromText(scanSample);
    if (urls.length === 0) return;

    // Only auto-trigger on recognizable video platforms or direct media URLs so normal web browsing links don't spam
    const mediaUrl = urls.find((u) => isKnownVideoHost(u) || isDirectMediaUrl(u).isDirect);
    if (!mediaUrl) return;

    const canon = canonicalizeUrl(mediaUrl);
    const now = Date.now();
    const prevSeen = seenClipboardUrls.get(canon);
    if (prevSeen && now - prevSeen < 5 * 60 * 1000) {
      return; // Cooldown guard — avoid re-triggering on same copied link
    }
    seenClipboardUrls.set(canon, now);
    if (seenClipboardUrls.size > 100) {
      const oldestKey = seenClipboardUrls.keys().next().value;
      if (oldestKey) seenClipboardUrls.delete(oldestKey);
    }

    if (engine.getSettings().clipboardAutoDownload) {
      engine.quickGrab({ input: mediaUrl, fromSurface: 'clipboard' }).catch(() => {});
    } else {
      engine.setClipboardPrompt({
        id: `clip_${now}`,
        url: mediaUrl,
        platform: classifyPlatform(mediaUrl),
        detectedAt: now,
      });
      showNotification(
        `Video Link Detected (${classifyPlatform(mediaUrl)})`,
        'Click to open Siphon or grab from your Drop-Box.'
      );
    }
  }, 950);
}

function refreshTrayMenu(): void {
  if (!tray || tray.isDestroyed()) return;
  const settings = engine.getSettings();
  const activeCount = engine.getActiveCount();
  const miniVisible = Boolean(miniWin && !miniWin.isDestroyed() && miniWin.isVisible());

  const nextKey = computeTrayMenuKey({
    activeCount,
    miniVisible,
    clipboardWatcherEnabled: settings.clipboardWatcherEnabled,
    activePresetId: settings.activePresetId,
    globalHotkey: settings.globalHotkey,
    presets: settings.presets,
  });
  if (nextKey === lastTrayMenuKey) return;
  lastTrayMenuKey = nextKey;

  const presetItems: Electron.MenuItemConstructorOptions[] = settings.presets.map((p) => ({
    label: p.name,
    type: 'radio',
    checked: p.id === settings.activePresetId,
    click: () => {
      engine.updateSettings({ activePresetId: p.id });
    },
  }));

  const menu = Menu.buildFromTemplate([
    {
      label: activeCount > 0 ? `Siphon · ${activeCount} Active` : 'Siphon · Ready',
      enabled: false,
    },
    { type: 'separator' },
    {
      label: 'Open Full Workspace',
      click: () => showWorkspaceWindow(),
    },
    {
      label: miniVisible ? 'Hide Mini Drop-Box' : 'Show Mini Drop-Box',
      click: () => toggleMiniDropBox(),
    },
    {
      label: `Grab Clipboard Now${settings.globalHotkey ? ` (${settings.globalHotkey})` : ''}`,
      click: async () => {
        const text = clipboard.readText().trim();
        const res = await engine.quickGrab({ input: text, fromSurface: 'hotkey' });
        if (res.error) showNotification('Siphon', res.error);
      },
    },
    { type: 'separator' },
    {
      label: 'Clipboard Watcher',
      type: 'checkbox',
      checked: settings.clipboardWatcherEnabled,
      click: (item) => {
        engine.updateSettings({ clipboardWatcherEnabled: item.checked });
        syncClipboardWatcher();
      },
    },
    {
      label: 'Active Preset',
      submenu: presetItems,
    },
    { type: 'separator' },
    {
      label: 'Cancel Active Downloads',
      enabled: activeCount > 0,
      click: () => {
        engine.cancelAllActive().catch(() => {});
      },
    },
    {
      label: 'Open Downloads Folder',
      click: () => {
        shell.openPath(engine.getSettings().downloadDir).catch(() => {});
      },
    },
    { type: 'separator' },
    {
      label: 'Quit Siphon',
      click: () => {
        isQuitting = true;
        app.quit();
      },
    },
  ]);

  tray.setToolTip(activeCount > 0 ? `Siphon — ${activeCount} downloading` : 'Siphon — Universal Video Downloader');
  tray.setContextMenu(menu);
}

function createTray(): void {
  lastTrayMenuKey = '';
  const icon = nativeImage.createFromPath(getIconPath('tray.png'));
  tray = new Tray(icon.isEmpty() ? nativeImage.createFromPath(getIconPath('icon.ico')) : icon);
  tray.on('click', () => {
    if (workspaceWin && !workspaceWin.isDestroyed() && workspaceWin.isVisible()) {
      workspaceWin.focus();
    } else {
      showWorkspaceWindow();
    }
  });
  tray.on('double-click', () => showWorkspaceWindow());
  refreshTrayMenu();
}

function wireIpcHandlers(): void {
  ipcMain.handle('siphon:getSnapshot', () => engine.getSnapshot());

  ipcMain.handle('siphon:inspectInput', (_e, req: InspectRequest) =>
    engine.inspectInput(req.input, req.depth)
  );
  ipcMain.handle('siphon:cancelProbe', (_e, probeId: string) => engine.cancelProbe(probeId));
  ipcMain.handle('siphon:clearProbe', () => engine.clearProbe());

  ipcMain.handle('siphon:quickGrab', (_e, req: QuickGrabRequest) => engine.quickGrab(req));
  ipcMain.handle('siphon:enqueueItems', (_e, items: EnqueueItemRequest[]) => engine.enqueueItems(items));
  ipcMain.handle('siphon:cancelJob', (_e, jobId: string) => engine.cancelJob(jobId));
  ipcMain.handle('siphon:retryJob', (_e, jobId: string, overrideOptions?: Partial<DownloadOptions>) =>
    engine.retryJob(jobId, overrideOptions)
  );
  ipcMain.handle('siphon:removeJob', (_e, jobId: string) => engine.removeJob(jobId));
  ipcMain.handle('siphon:clearFinishedJobs', () => engine.clearFinishedJobs());
  ipcMain.handle('siphon:cancelAllActive', () => engine.cancelAllActive());

  ipcMain.handle('siphon:updateSettings', (_e, patch: Partial<AppSettings>) => {
    const prevHotkey = engine.getSettings().globalHotkey;
    const updated = engine.updateSettings(patch);
    if (patch.globalHotkey !== undefined && patch.globalHotkey !== prevHotkey) {
      registerConfiguredHotkey();
    }
    if (patch.clipboardWatcherEnabled !== undefined) {
      syncClipboardWatcher();
    }
    if (patch.bridgeEnabled !== undefined || patch.bridgePort !== undefined) {
      bridge.syncWithSettings();
      if (!updated.bridgeEnabled) {
        void remoteTunnel?.stop();
      }
    }
    return updated;
  });

  ipcMain.handle('siphon:pickDownloadDirectory', async () => {
    const parent = workspaceWin && !workspaceWin.isDestroyed() ? workspaceWin : undefined;
    const res = await dialog.showOpenDialog(parent ?? undefined!, {
      properties: ['openDirectory', 'createDirectory'],
      defaultPath: engine.getSettings().downloadDir,
      title: 'Choose Siphon Download Folder',
    });
    if (res.canceled || !res.filePaths[0]) return null;
    engine.updateSettings({ downloadDir: res.filePaths[0] });
    return res.filePaths[0];
  });

  ipcMain.handle('siphon:pickCookiesFile', async () => {
    const parent = workspaceWin && !workspaceWin.isDestroyed() ? workspaceWin : undefined;
    const res = await dialog.showOpenDialog(parent ?? undefined!, {
      properties: ['openFile'],
      filters: [{ name: 'Netscape Cookies', extensions: ['txt'] }],
      title: 'Select cookies.txt',
    });
    if (res.canceled || !res.filePaths[0]) return null;
    engine.updateSettings({ cookiesFilePath: res.filePaths[0], cookieSource: 'file' });
    return res.filePaths[0];
  });

  ipcMain.handle('siphon:openSiteLoginWindow', (_e, url: string) => {
    openSiteLoginWindow(url);
    engine.updateSettings({ cookieSource: 'siphon-session' });
  });

  ipcMain.handle('siphon:clearSiphonSessionCookies', async () => {
    await clearSiphonSession();
  });

  ipcMain.handle('siphon:openFile', async (_e, filePath: string) => {
    if (!filePath || !fs.existsSync(filePath)) {
      return { ok: false, error: 'File was moved or deleted from disk. Click Retry to download again.' };
    }
    const err = await shell.openPath(filePath);
    return err ? { ok: false, error: err } : { ok: true };
  });

  ipcMain.handle('siphon:revealInFolder', (_e, filePath: string) => {
    if (filePath && fs.existsSync(filePath)) {
      shell.showItemInFolder(filePath);
      return { ok: true };
    }
    if (fs.existsSync(engine.getSettings().downloadDir)) {
      shell.openPath(engine.getSettings().downloadDir).catch(() => {});
      return { ok: false, error: 'File no longer exists at saved path — opened Downloads folder instead.' };
    }
    return { ok: false, error: 'Download folder not found.' };
  });

  ipcMain.handle('siphon:openDownloadsFolder', async () => {
    const dir = engine.getSettings().downloadDir;
    fs.mkdirSync(dir, { recursive: true });
    await shell.openPath(dir);
  });

  ipcMain.handle('siphon:updateYtDlp', async () => {
    const binOverrideDir = path.join(app.getPath('userData'), 'bin');
    const res = await updateYtDlpBinary(binOverrideDir);
    if (res.ok) {
      await engine.refreshHealth();
    }
    return res;
  });

  ipcMain.handle('siphon:startRemoteTunnel', async () => {
    if (!engine.getSettings().bridgeEnabled) {
      engine.updateSettings({ bridgeEnabled: true });
      bridge.syncWithSettings();
    }
    return remoteTunnel.start(engine.getSettings().bridgePort);
  });

  ipcMain.handle('siphon:stopRemoteTunnel', async () => {
    await remoteTunnel.stop();
  });

  ipcMain.handle('siphon:copyText', (_e, text: string) => {
    recordAppCopiedText(appCopiedTexts, text, engine.getSettings().clipboardWatcherEnabled);
    clipboard.writeText(text);
  });

  ipcMain.handle('siphon:readClipboardText', () => clipboard.readText());

  ipcMain.handle('siphon:dismissClipboardPrompt', () => {
    engine.setClipboardPrompt(null);
  });

  ipcMain.handle('siphon:acceptClipboardPrompt', async (_e, mode: 'grab' | 'inspect') => {
    const prompt = engine.getSnapshot().clipboardPrompt;
    engine.setClipboardPrompt(null);
    if (!prompt) return;
    if (mode === 'inspect') {
      showWorkspaceWindow();
      await engine.inspectInput(prompt.url);
    } else {
      await engine.quickGrab({ input: prompt.url, fromSurface: 'clipboard' });
    }
  });

  ipcMain.handle('siphon:showWorkspace', () => showWorkspaceWindow());
  ipcMain.handle('siphon:toggleMiniDropBox', () => toggleMiniDropBox());
  ipcMain.handle('siphon:setMiniExpanded', (_e, expanded: boolean) => setMiniExpanded(expanded));

  ipcMain.handle(
    'siphon:windowControl',
    (_e, surface: WindowSurface, action: 'minimize' | 'maximize' | 'close' | 'hide') => {
      const target = surface === 'mini' ? miniWin : workspaceWin;
      if (!target || target.isDestroyed()) return;
      if (action === 'minimize') target.minimize();
      else if (action === 'maximize') {
        if (target.isMaximized()) target.unmaximize();
        else target.maximize();
      } else if (action === 'hide') {
        target.hide();
      } else if (action === 'close') {
        if (surface === 'mini') {
          target.hide();
        } else if (engine.getSettings().minimizeToTray) {
          target.hide();
        } else {
          isQuitting = true;
          app.quit();
        }
      }
    }
  );

  ipcMain.handle('siphon:openExternalUrl', (_e, url: string) => {
    if (/^https?:\/\//i.test(url)) {
      shell.openExternal(url).catch(() => {});
    }
  });
}

app.on('second-instance', () => {
  showWorkspaceWindow();
});

app.whenReady().then(() => {
  setUserBinOverrideDir(path.join(app.getPath('userData'), 'bin'));
  const statePath = path.join(app.getPath('userData'), 'siphon-state.json');
  const defaultDl = path.join(app.getPath('downloads'), 'Siphon');

  engine = new EngineStore({
    stateFilePath: statePath,
    version: app.getVersion(),
    defaultDownloadDir: defaultDl,
    callbacks: {
      onSnapshot: broadcastSnapshot,
      onJobProgress: broadcastJobProgress,
      onNotify: showNotification,
      onRequestOpenWorkspacePicker: () => showWorkspaceWindow(),
      sniffFn: sniffPageForMedia,
    },
  });

  bridge = new LocalBridgeServer(engine);
  remoteTunnel = new RemoteTunnelManager(path.join(app.getPath('userData'), 'bin'), (state) => {
    engine.setRemoteTunnelState(state);
  });
  wireIpcHandlers();

  // Create download directory synchronously (fast) and open UI/bridge immediately;
  // binary version probing runs asynchronously in the background and emits live health updates.
  engine.ensureDownloadDir();
  createTray();
  createWorkspaceWindow();
  registerConfiguredHotkey();
  syncClipboardWatcher();
  bridge.syncWithSettings();

  void engine.init().catch(() => {});
});

app.on('window-all-closed', () => {
  // Keep alive in system tray when minimizeToTray is active
  if (!engine?.getSettings().minimizeToTray) {
    app.quit();
  }
});

app.on('before-quit', async (e) => {
  isQuitting = true;
  if (!shutdownStarted) {
    shutdownStarted = true;
    e.preventDefault();
    if (clipboardTimer) clearInterval(clipboardTimer);
    globalShortcut.unregisterAll();
    await remoteTunnel?.stop();
    bridge?.stop();
    await engine?.shutdown();
    tray?.destroy();
    app.exit(0);
  }
});
