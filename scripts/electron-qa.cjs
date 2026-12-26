// Real Electron runtime integration + visual QA capture script.
// Tests: (1) Real Tier-3 Chromium Network Sniffer against a local JS-injected video page,
// (2) Full Workspace & Mini Drop-Box rendering across all major states via webContents.capturePage(),
// (3) Zero renderer console errors / uncaught page errors.
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { app, BrowserWindow } = require('electron');

// Keep Electron alive between closing the Tier-3 sniffer window and opening QA capture windows
app.on('window-all-closed', (e) => e.preventDefault());

const outDir = process.env.SIPHON_QA_DIR || path.resolve(__dirname, '..', 'qa-screenshots');
fs.mkdirSync(outDir, { recursive: true });

const { sniffPageForMedia } = require('../dist-electron/electron/main/sniffer.js');
const { DEFAULT_PRESETS } = require('../dist-electron/shared/urlUtils.js');

function buildDemoSnapshot(mode) {
  const now = Date.now();
  const baseSettings = {
    downloadDir: 'C:\\Users\\0\\Downloads\\Siphon',
    maxConcurrentDownloads: 3,
    activePresetId: DEFAULT_PRESETS[0].id,
    presets: DEFAULT_PRESETS,
    extractionDepth: 'auto',
    maxOneHopLinks: 10,
    cookieSource: 'siphon-session',
    cookiesFilePath: '',
    clipboardWatcherEnabled: true,
    clipboardAutoDownload: false,
    globalHotkey: 'Alt+Shift+S',
    minimizeToTray: true,
    perSiteSubfolder: false,
    embedThumbnail: true,
    downloadSubtitles: false,
    bridgeEnabled: true,
    bridgePort: 47821,
    bridgeToken: 'siphon-demo-token-9f4e2a1b8c',
  };

  const health = {
    ytDlp: { available: true, path: 'resources/bin/yt-dlp.exe', version: '2026.12.12', bundled: true },
    ffmpeg: { available: true, path: 'resources/bin/ffmpeg.exe', version: '6.1.1-essentials', bundled: true },
    ffprobe: { available: true, path: 'resources/bin/ffprobe.exe', version: '6.1.1-essentials', bundled: true },
    snifferReady: true,
  };

  const sampleJobs =
    mode === 'empty'
      ? []
      : [
          {
            id: 'job_active_1',
            sourceUrl: 'https://x.com/cinematography/status/1892347891234',
            downloadUrl: 'https://x.com/cinematography/status/1892347891234',
            canonicalUrl: 'https://x.com/cinematography/status/1892347891234',
            title: 'Anamorphic Night Tokyo — 65mm Grading Breakdown',
            uploader: '@cinematography',
            platform: 'X',
            duration: 142,
            tier: 'tier1-ytdlp',
            discoveredVia: 'Twitter extractor',
            options: { ...DEFAULT_PRESETS[3].options },
            status: 'splitting',
            phaseLabel: 'Downloading WAV audio track (2/2)...',
            progress: 74.6,
            speedBytesPerSec: 18_400_000,
            etaSeconds: 9,
            downloadedBytes: 148_000_000,
            totalBytes: 198_500_000,
            outputDir: baseSettings.downloadDir,
            outputPaths: [],
            traceLog: ['[Queued] Twitter extractor (tier1-ytdlp)', '[Split] Splitting video & WAV audio'],
            createdAt: now - 18_000,
          },
          {
            id: 'job_done_1',
            sourceUrl: 'https://www.tiktok.com/@soundcraft/video/741928371923',
            downloadUrl: 'https://www.tiktok.com/@soundcraft/video/741928371923',
            canonicalUrl: 'https://tiktok.com/@soundcraft/video/741928371923',
            title: 'Analog Tape Foley Pack — Mechanical Switches',
            uploader: '@soundcraft',
            platform: 'TikTok',
            duration: 47,
            tier: 'tier1-ytdlp',
            discoveredVia: 'TikTok extractor',
            options: { ...DEFAULT_PRESETS[2].options },
            status: 'completed',
            phaseLabel: 'Saved Analog Tape Foley Pack [audio].mp3',
            progress: 100,
            totalBytes: 2_940_000,
            outputDir: baseSettings.downloadDir,
            outputPaths: ['C:\\Users\\0\\Downloads\\Siphon\\Analog Tape Foley Pack [audio].mp3'],
            primaryFilePath: 'C:\\Users\\0\\Downloads\\Siphon\\Analog Tape Foley Pack [audio].mp3',
            audioFilePath: 'C:\\Users\\0\\Downloads\\Siphon\\Analog Tape Foley Pack [audio].mp3',
            traceLog: ['[Queued] TikTok extractor', '[ExtractAudio] MP3 320k complete'],
            createdAt: now - 120_000,
            completedAt: now - 110_000,
          },
          {
            id: 'job_done_2',
            sourceUrl: 'https://editorial.studio/reels/autumn-2026',
            downloadUrl: 'https://cdn.editorial.studio/hls/master.m3u8',
            canonicalUrl: 'https://cdn.editorial.studio/hls/master.m3u8',
            title: 'Autumn 2026 Motion Direction Reel (Master HLS)',
            platform: 'editorial.studio',
            duration: 218,
            tier: 'tier3-sniffer',
            discoveredVia: 'Chromium network sniffer (network, M3U8)',
            parentPageUrl: 'https://editorial.studio/reels/autumn-2026',
            options: { ...DEFAULT_PRESETS[3].options },
            status: 'completed',
            phaseLabel: 'Saved 2 files',
            progress: 100,
            totalBytes: 412_300_000,
            outputDir: baseSettings.downloadDir,
            outputPaths: [
              'C:\\Users\\0\\Downloads\\Siphon\\Autumn 2026 Motion Direction Reel [1080p video].mp4',
              'C:\\Users\\0\\Downloads\\Siphon\\Autumn 2026 Motion Direction Reel [audio].wav',
            ],
            primaryFilePath: 'C:\\Users\\0\\Downloads\\Siphon\\Autumn 2026 Motion Direction Reel [1080p video].mp4',
            audioFilePath: 'C:\\Users\\0\\Downloads\\Siphon\\Autumn 2026 Motion Direction Reel [audio].wav',
            traceLog: [
              '[Tier 1] yt-dlp unsupported on custom player',
              '[Tier 3] Chromium network sniffer captured master.m3u8 with Referer',
              '[Split] Saved clean silent MP4 + 24-bit WAV audio',
            ],
            createdAt: now - 360_000,
            completedAt: now - 330_000,
          },
        ];

  const activeProbe =
    mode === 'staging'
      ? {
          id: 'probe_demo',
          inputRaw: 'https://showcase.studio/motion-archive',
          inputUrls: ['https://showcase.studio/motion-archive'],
          status: 'completed',
          activeTierLabel: 'Ready',
          progressMessage: 'Found 3 media items (1 Page Embed, 1 1-Hop Link, 1 Sniffed)',
          items: [
            {
              id: 'm1',
              sourceUrl: 'https://showcase.studio/motion-archive',
              downloadUrl: 'https://cdn.showcase.studio/hero-4k.mp4',
              canonicalUrl: 'https://cdn.showcase.studio/hero-4k.mp4',
              title: 'Kinetic Typography Showreel — Opening Sequence',
              platform: 'showcase.studio',
              duration: 64,
              tier: 'tier2-page',
              discoveredVia: 'Page HTML media embed',
              formats: [
                { formatId: 'f2160', label: '2160p60 · MP4', ext: 'mp4', height: 2160, fps: 60, filesize: 184_000_000, hasVideo: true, hasAudio: true },
                { formatId: 'f1080', label: '1080p60 · MP4', ext: 'mp4', height: 1080, fps: 60, filesize: 62_400_000, hasVideo: true, hasAudio: true },
              ],
              availableHeights: [2160, 1080],
              isDirectStream: true,
              isHlsOrDash: false,
              filesizeEstimate: 184_000_000,
            },
            {
              id: 'm2',
              sourceUrl: 'https://x.com/motionlab/status/19011223344',
              downloadUrl: 'https://x.com/motionlab/status/19011223344',
              canonicalUrl: 'https://x.com/motionlab/status/19011223344',
              title: 'Behind the Scenes: Shader Pass Breakdown',
              platform: 'X',
              duration: 92,
              tier: 'tier2-1hop',
              discoveredVia: '1-hop: Watch Shader Breakdown on X',
              parentPageUrl: 'https://showcase.studio/motion-archive',
              formats: [
                { formatId: 'x1080', label: '1080p · MP4', ext: 'mp4', height: 1080, filesize: 28_500_000, hasVideo: true, hasAudio: true },
                { formatId: 'x720', label: '720p · MP4', ext: 'mp4', height: 720, filesize: 13_100_000, hasVideo: true, hasAudio: true },
              ],
              availableHeights: [1080, 720],
              isDirectStream: false,
              isHlsOrDash: false,
              filesizeEstimate: 28_500_000,
            },
            {
              id: 'm3',
              sourceUrl: 'https://showcase.studio/motion-archive',
              downloadUrl: 'https://stream.showcase.studio/behind/master.m3u8',
              canonicalUrl: 'https://stream.showcase.studio/behind/master.m3u8',
              title: 'Director Cut — Hidden HLS Stream',
              platform: 'showcase.studio',
              duration: 188,
              tier: 'tier3-sniffer',
              discoveredVia: 'Chromium network sniffer (network, M3U8)',
              parentPageUrl: 'https://showcase.studio/motion-archive',
              formats: [
                { formatId: 'hls-1080p', label: '1080p · HLS', ext: 'mp4', height: 1080, hasVideo: true, hasAudio: true },
                { formatId: 'hls-720p', label: '720p · HLS', ext: 'mp4', height: 720, hasVideo: true, hasAudio: true },
              ],
              availableHeights: [1080, 720],
              isDirectStream: false,
              isHlsOrDash: true,
            },
          ],
          errors: [],
          traceLog: [
            '[Tier 1B] yt-dlp generic skipped on showcase.studio',
            '[Tier 2] Parsed page: 1 direct media, 0 iframe(s), 4 1-hop link candidate(s)',
            '[Tier 2 · 1-Hop] Resolved X video via 1-hop link',
            '[Tier 3] Captured 1 HLS master stream',
          ],
          createdAt: now - 4000,
          completedAt: now - 1000,
        }
      : null;

  return {
    version: '1.0.0',
    platform: 'win32',
    activeSurface: { workspaceOpen: true, miniOpen: true },
    settings: baseSettings,
    health,
    activeProbe,
    jobs: sampleJobs,
    clipboardPrompt:
      mode === 'active'
        ? {
            id: 'clip_demo',
            url: 'https://x.com/designcraft/status/19088776655',
            platform: 'X',
            detectedAt: now,
          }
        : null,
    lastHotkeyStatus: { ok: true, hotkey: 'Alt+Shift+S' },
  };
}

async function testTier3RealSniffer() {
  // Spin up a local server with a JS-only page that injects a <video> and requests a .mp4 dynamically
  const fakeMp4 = Buffer.alloc(40_000, 0x00);
  const server = http.createServer((req, res) => {
    if (req.url === '/secret-stream.mp4') {
      res.writeHead(200, {
        'Content-Type': 'video/mp4',
        'Content-Length': String(fakeMp4.length),
      });
      res.end(fakeMp4);
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><html><head><title>Dynamic JS Player</title></head><body>
      <div id="player"></div>
      <script>
        setTimeout(() => {
          const v = document.createElement('video');
          v.muted = true;
          v.src = '/secret-stream.mp4';
          document.getElementById('player').appendChild(v);
          fetch('/secret-stream.mp4');
        }, 250);
      </script>
    </body></html>`);
  });

  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const pageUrl = `http://127.0.0.1:${port}/watch`;

  try {
    const res = await sniffPageForMedia(pageUrl, { timeoutMs: 8000, settleMs: 1800 });
    const found = res.media.some((m) => m.url.includes('/secret-stream.mp4'));
    console.log(`[QA:Tier3] Sniffed title="${res.pageTitle}", mediaCount=${res.media.length}, foundDynamicMp4=${found}`);
    if (!found) {
      throw new Error('Tier 3 real Chromium sniffer did not capture dynamically injected /secret-stream.mp4');
    }
  } finally {
    await new Promise((r) => server.close(r));
  }
}

async function captureSurface(name, opts) {
  const snapJson = JSON.stringify(opts.snapshot);
  const preloadTmp = path.join(outDir, `_qa_preload_${name}.cjs`);
  fs.writeFileSync(
    preloadTmp,
    `
    window.siphon = {
      getSnapshot: async () => (${snapJson}),
      onSnapshot: () => () => {},
      inspectInput: async () => null,
      cancelProbe: async () => {},
      clearProbe: async () => {},
      quickGrab: async () => ({ queuedCount: 0, openedPicker: false }),
      enqueueItems: async () => [],
      cancelJob: async () => {},
      retryJob: async () => {},
      removeJob: async () => {},
      clearFinishedJobs: async () => {},
      cancelAllActive: async () => {},
      updateSettings: async (p) => p,
      pickDownloadDirectory: async () => null,
      pickCookiesFile: async () => null,
      openSiteLoginWindow: async () => {},
      clearSiphonSessionCookies: async () => {},
      openFile: async () => ({ ok: true }),
      revealInFolder: async () => ({ ok: true }),
      openDownloadsFolder: async () => {},
      updateYtDlp: async () => ({ ok: true, version: '2026.12.12' }),
      copyText: async () => {},
      readClipboardText: async () => '',
      dismissClipboardPrompt: async () => {},
      acceptClipboardPrompt: async () => {},
      showWorkspace: async () => {},
      toggleMiniDropBox: async () => {},
      setMiniExpanded: async () => {},
      windowControl: async () => {},
      openExternalUrl: async () => {},
    };
    `,
    'utf8'
  );

  const consoleErrors = [];
  const realWin = new BrowserWindow({
    width: opts.width,
    height: opts.height,
    show: true,
    x: -3000,
    y: 100,
    frame: false,
    transparent: Boolean(opts.transparent),
    backgroundColor: opts.transparent ? '#00000000' : '#0B0C0E',
    webPreferences: {
      preload: preloadTmp,
      contextIsolation: false,
      nodeIntegration: false,
      sandbox: false,
      backgroundThrottling: false,
    },
  });

  realWin.webContents.on('console-message', (details) => {
    if (details.level === 'error') consoleErrors.push(details.message);
  });

  const distHtml = path.resolve(__dirname, '..', 'dist', 'index.html');
  await realWin.loadFile(distHtml, opts.hash ? { hash: opts.hash } : undefined);
  await new Promise((r) => setTimeout(r, 2400));

  if (opts.afterLoadJs) {
    await realWin.webContents.executeJavaScript(opts.afterLoadJs);
    await new Promise((r) => setTimeout(r, 900));
  }

  const image = await realWin.webContents.capturePage();
  const outPng = path.join(outDir, `${name}.png`);
  fs.writeFileSync(outPng, image.toPNG());
  console.log(`[QA:Visual] Captured ${name}.png (${image.getSize().width}x${image.getSize().height}) | errors=${consoleErrors.length}`);
  if (consoleErrors.length > 0) {
    console.error(`[QA:Visual] Console errors in ${name}:`, consoleErrors);
  }
  realWin.destroy();
  fs.unlinkSync(preloadTmp);
  return consoleErrors;
}

app.whenReady().then(async () => {
  try {
    await testTier3RealSniffer();

    const errs = [];
    errs.push(
      ...(await captureSurface('01-workspace-staging', {
        width: 1260,
        height: 820,
        snapshot: buildDemoSnapshot('staging'),
      }))
    );

    errs.push(
      ...(await captureSurface('02-workspace-inspector', {
        width: 1260,
        height: 820,
        snapshot: buildDemoSnapshot('active'),
        afterLoadJs: `
          const row = document.querySelector('[data-job-row="job_done_2"]');
          if (row) row.click();
        `,
      }))
    );

    errs.push(
      ...(await captureSurface('03-workspace-settings', {
        width: 1260,
        height: 820,
        snapshot: buildDemoSnapshot('active'),
        afterLoadJs: `
          const btns = Array.from(document.querySelectorAll('aside nav button'));
          const settingsBtn = btns.find((b) => b.textContent.includes('Settings'));
          if (settingsBtn) settingsBtn.click();
        `,
      }))
    );

    errs.push(
      ...(await captureSurface('04-mini-dropbox-expanded', {
        width: 436,
        height: 344,
        transparent: true,
        hash: 'mini',
        snapshot: buildDemoSnapshot('active'),
        afterLoadJs: `
          const btn = document.querySelector('button[title="Show Recent Transfers"]');
          if (btn) btn.click();
        `,
      }))
    );

    if (errs.length > 0) {
      process.exitCode = 1;
    }
  } catch (err) {
    console.error('[QA] Failed:', err);
    process.exitCode = 1;
  } finally {
    app.quit();
  }
});
