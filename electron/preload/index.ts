import { contextBridge, ipcRenderer } from 'electron';
import type {
  AppSettings,
  DownloadOptions,
  EngineSnapshot,
  EnqueueItemRequest,
  InspectRequest,
  JobProgressDelta,
  QuickGrabRequest,
  SiphonBridgeApi,
  WindowSurface,
} from '../../shared/types';

const api: SiphonBridgeApi = {
  getSnapshot: () => ipcRenderer.invoke('siphon:getSnapshot'),
  onSnapshot: (listener: (snapshot: EngineSnapshot) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, snap: EngineSnapshot) => {
      listener(snap);
    };
    ipcRenderer.on('siphon:snapshot', handler);
    return () => {
      ipcRenderer.removeListener('siphon:snapshot', handler);
    };
  },
  onJobProgress: (listener: (deltas: JobProgressDelta[]) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, deltas: JobProgressDelta[]) => {
      listener(deltas);
    };
    ipcRenderer.on('siphon:jobProgress', handler);
    return () => {
      ipcRenderer.removeListener('siphon:jobProgress', handler);
    };
  },
  inspectInput: (req: InspectRequest) => ipcRenderer.invoke('siphon:inspectInput', req),
  cancelProbe: (probeId: string) => ipcRenderer.invoke('siphon:cancelProbe', probeId),
  clearProbe: () => ipcRenderer.invoke('siphon:clearProbe'),
  quickGrab: (req: QuickGrabRequest) => ipcRenderer.invoke('siphon:quickGrab', req),
  enqueueItems: (items: EnqueueItemRequest[]) => ipcRenderer.invoke('siphon:enqueueItems', items),
  cancelJob: (jobId: string) => ipcRenderer.invoke('siphon:cancelJob', jobId),
  retryJob: (jobId: string, overrideOptions?: Partial<DownloadOptions>) =>
    ipcRenderer.invoke('siphon:retryJob', jobId, overrideOptions),
  removeJob: (jobId: string) => ipcRenderer.invoke('siphon:removeJob', jobId),
  clearFinishedJobs: () => ipcRenderer.invoke('siphon:clearFinishedJobs'),
  cancelAllActive: () => ipcRenderer.invoke('siphon:cancelAllActive'),
  updateSettings: (patch: Partial<AppSettings>) => ipcRenderer.invoke('siphon:updateSettings', patch),
  pickDownloadDirectory: () => ipcRenderer.invoke('siphon:pickDownloadDirectory'),
  pickCookiesFile: () => ipcRenderer.invoke('siphon:pickCookiesFile'),
  openSiteLoginWindow: (url: string) => ipcRenderer.invoke('siphon:openSiteLoginWindow', url),
  clearSiphonSessionCookies: () => ipcRenderer.invoke('siphon:clearSiphonSessionCookies'),
  openFile: (filePath: string) => ipcRenderer.invoke('siphon:openFile', filePath),
  revealInFolder: (filePath: string) => ipcRenderer.invoke('siphon:revealInFolder', filePath),
  openDownloadsFolder: () => ipcRenderer.invoke('siphon:openDownloadsFolder'),
  updateYtDlp: () => ipcRenderer.invoke('siphon:updateYtDlp'),
  startRemoteTunnel: () => ipcRenderer.invoke('siphon:startRemoteTunnel'),
  stopRemoteTunnel: () => ipcRenderer.invoke('siphon:stopRemoteTunnel'),
  copyText: (text: string) => ipcRenderer.invoke('siphon:copyText', text),
  readClipboardText: () => ipcRenderer.invoke('siphon:readClipboardText'),
  dismissClipboardPrompt: () => ipcRenderer.invoke('siphon:dismissClipboardPrompt'),
  acceptClipboardPrompt: (mode: 'grab' | 'inspect') =>
    ipcRenderer.invoke('siphon:acceptClipboardPrompt', mode),
  showWorkspace: () => ipcRenderer.invoke('siphon:showWorkspace'),
  toggleMiniDropBox: () => ipcRenderer.invoke('siphon:toggleMiniDropBox'),
  setMiniExpanded: (expanded: boolean) => ipcRenderer.invoke('siphon:setMiniExpanded', expanded),
  windowControl: (surface: WindowSurface, action: 'minimize' | 'maximize' | 'close' | 'hide') =>
    ipcRenderer.invoke('siphon:windowControl', surface, action),
  openExternalUrl: (url: string) => ipcRenderer.invoke('siphon:openExternalUrl', url),
};

contextBridge.exposeInMainWorld('siphon', api);
