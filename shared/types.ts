export type OutputMode = 'video+audio' | 'audio-only' | 'separate' | 'video-only';

export type ResolutionTarget = 'best' | '2160' | '1440' | '1080' | '720' | '480' | '360';

export type VideoContainer = 'mp4' | 'mkv' | 'webm';

export type AudioFormat = 'm4a' | 'mp3' | 'opus' | 'wav' | 'flac';

export type AudioBitrate = '320k' | '256k' | '192k' | '128k';

export type ExtractionDepth = 'auto' | 'deep-1hop' | 'force-sniffer';

export type ExtractionTier =
  | 'tier1-direct'
  | 'tier1-ytdlp'
  | 'tier2-page'
  | 'tier2-1hop'
  | 'tier3-sniffer';

export type CookieSource =
  | 'none'
  | 'edge'
  | 'chrome'
  | 'firefox'
  | 'brave'
  | 'siphon-session'
  | 'file';

export type WindowSurface = 'workspace' | 'mini';

export interface DownloadOptions {
  outputMode: OutputMode;
  resolution: ResolutionTarget;
  videoContainer: VideoContainer;
  audioFormat: AudioFormat;
  audioBitrate: AudioBitrate;
  specificFormatId?: string;
  clipStart?: string;
  clipEnd?: string;
  embedThumbnail: boolean;
  downloadSubtitles: boolean;
  perSiteSubfolder: boolean;
  extractionDepth: ExtractionDepth;
}

export interface DownloadPreset {
  id: string;
  name: string;
  description: string;
  options: Omit<DownloadOptions, 'specificFormatId'>;
  builtIn?: boolean;
}

export interface MediaFormatOption {
  formatId: string;
  label: string;
  ext: string;
  height?: number;
  width?: number;
  fps?: number;
  vcodec?: string;
  acodec?: string;
  tbr?: number;
  filesize?: number;
  hasVideo: boolean;
  hasAudio: boolean;
}

export interface ResolvedMediaItem {
  id: string;
  sourceUrl: string;
  downloadUrl: string;
  canonicalUrl: string;
  title: string;
  uploader?: string;
  platform: string;
  duration?: number;
  thumbnail?: string;
  tier: ExtractionTier;
  discoveredVia: string;
  parentPageUrl?: string;
  referer?: string;
  userAgent?: string;
  headers?: Record<string, string>;
  formats: MediaFormatOption[];
  availableHeights: number[];
  isDirectStream: boolean;
  isHlsOrDash: boolean;
  isAudioOnly?: boolean;
  musicMatchQuery?: string;
  isLive?: boolean;
  isPlaylistEntry?: boolean;
  filesizeEstimate?: number;
}

export type ProbeStatus = 'probing' | 'completed' | 'failed' | 'canceled';

export interface ProbeBatch {
  id: string;
  inputRaw: string;
  inputUrls: string[];
  status: ProbeStatus;
  activeTierLabel: string;
  progressMessage: string;
  items: ResolvedMediaItem[];
  errors: Array<{ url: string; message: string }>;
  traceLog: string[];
  createdAt: number;
  completedAt?: number;
}

export type JobStatus =
  | 'queued'
  | 'resolving'
  | 'downloading'
  | 'muxing'
  | 'splitting'
  | 'completed'
  | 'failed'
  | 'canceled';

export interface DownloadJob {
  id: string;
  sourceUrl: string;
  downloadUrl: string;
  canonicalUrl: string;
  title: string;
  uploader?: string;
  platform: string;
  thumbnail?: string;
  duration?: number;
  tier: ExtractionTier;
  discoveredVia: string;
  parentPageUrl?: string;
  referer?: string;
  userAgent?: string;
  headers?: Record<string, string>;
  isAudioOnly?: boolean;
  musicMatchQuery?: string;
  options: DownloadOptions;
  status: JobStatus;
  phaseLabel: string;
  progress: number; // 0..100
  speedBytesPerSec?: number;
  etaSeconds?: number;
  downloadedBytes?: number;
  totalBytes?: number;
  outputDir: string;
  outputPaths: string[];
  primaryFilePath?: string;
  audioFilePath?: string;
  error?: string;
  traceLog: string[];
  createdAt: number;
  startedAt?: number;
  completedAt?: number;
}

export interface BinaryHealth {
  ytDlp: { available: boolean; path: string; version: string; bundled: boolean };
  ffmpeg: { available: boolean; path: string; version: string; bundled: boolean };
  ffprobe: { available: boolean; path: string; version: string; bundled: boolean };
  snifferReady: boolean;
}

export interface AppSettings {
  downloadDir: string;
  maxConcurrentDownloads: number;
  activePresetId: string;
  presets: DownloadPreset[];
  extractionDepth: ExtractionDepth;
  maxOneHopLinks: number;
  cookieSource: CookieSource;
  cookiesFilePath: string;
  clipboardWatcherEnabled: boolean;
  clipboardAutoDownload: boolean;
  globalHotkey: string;
  minimizeToTray: boolean;
  perSiteSubfolder: boolean;
  embedThumbnail: boolean;
  downloadSubtitles: boolean;
  bridgeEnabled: boolean;
  bridgePort: number;
  bridgeToken: string;
  miniBounds?: { x: number; y: number };
}

export interface ClipboardPrompt {
  id: string;
  url: string;
  platform: string;
  detectedAt: number;
}

export interface JobProgressDelta {
  id: string;
  progress: number;
  phaseLabel: string;
  speedBytesPerSec?: number;
  etaSeconds?: number;
  downloadedBytes?: number;
  totalBytes?: number;
}

export interface RemoteTunnelState {
  status: 'off' | 'starting' | 'online' | 'error';
  url?: string;
  error?: string;
}

export interface EngineSnapshot {
  version: string;
  platform: string;
  activeSurface: {
    workspaceOpen: boolean;
    miniOpen: boolean;
  };
  settings: AppSettings;
  health: BinaryHealth;
  activeProbe: ProbeBatch | null;
  jobs: DownloadJob[];
  clipboardPrompt: ClipboardPrompt | null;
  lastHotkeyStatus?: { ok: boolean; hotkey: string; error?: string };
  remoteTunnel?: RemoteTunnelState;
}

export interface InspectRequest {
  input: string;
  depth?: ExtractionDepth;
}

export interface EnqueueItemRequest {
  item: ResolvedMediaItem;
  options: DownloadOptions;
}

export interface QuickGrabRequest {
  input: string;
  options?: Partial<DownloadOptions>;
  fromSurface?: WindowSurface | 'hotkey' | 'clipboard' | 'bridge';
}

export interface SiphonBridgeApi {
  getSnapshot: () => Promise<EngineSnapshot>;
  onSnapshot: (listener: (snapshot: EngineSnapshot) => void) => () => void;
  onJobProgress: (listener: (deltas: JobProgressDelta[]) => void) => () => void;
  inspectInput: (req: InspectRequest) => Promise<ProbeBatch>;
  cancelProbe: (probeId: string) => Promise<void>;
  clearProbe: () => Promise<void>;
  quickGrab: (req: QuickGrabRequest) => Promise<{ queuedCount: number; openedPicker: boolean; error?: string }>;
  enqueueItems: (items: EnqueueItemRequest[]) => Promise<DownloadJob[]>;
  cancelJob: (jobId: string) => Promise<void>;
  retryJob: (jobId: string, overrideOptions?: Partial<DownloadOptions>) => Promise<void>;
  removeJob: (jobId: string) => Promise<void>;
  clearFinishedJobs: () => Promise<void>;
  cancelAllActive: () => Promise<void>;
  updateSettings: (patch: Partial<AppSettings>) => Promise<AppSettings>;
  pickDownloadDirectory: () => Promise<string | null>;
  pickCookiesFile: () => Promise<string | null>;
  openSiteLoginWindow: (url: string) => Promise<void>;
  clearSiphonSessionCookies: () => Promise<void>;
  openFile: (filePath: string) => Promise<{ ok: boolean; error?: string }>;
  revealInFolder: (filePath: string) => Promise<{ ok: boolean; error?: string }>;
  openDownloadsFolder: () => Promise<void>;
  updateYtDlp: () => Promise<{ ok: boolean; version?: string; error?: string }>;
  startRemoteTunnel: () => Promise<RemoteTunnelState>;
  stopRemoteTunnel: () => Promise<void>;
  copyText: (text: string) => Promise<void>;
  readClipboardText: () => Promise<string>;
  dismissClipboardPrompt: () => Promise<void>;
  acceptClipboardPrompt: (mode: 'grab' | 'inspect') => Promise<void>;
  // Window & mode coordination
  showWorkspace: () => Promise<void>;
  toggleMiniDropBox: () => Promise<void>;
  setMiniExpanded: (expanded: boolean) => Promise<void>;
  windowControl: (surface: WindowSurface, action: 'minimize' | 'maximize' | 'close' | 'hide') => Promise<void>;
  openExternalUrl: (url: string) => Promise<void>;
}

declare global {
  interface Window {
    siphon?: SiphonBridgeApi;
  }
}
