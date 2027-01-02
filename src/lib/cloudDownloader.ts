import { downloadAndMuxHls } from './mediabunnyMux';

const CLOUD_URL_STORAGE_KEY = 'siphon.cloudUrl.v1';

export function getCloudApiBaseUrl(): string {
  try {
    const override = localStorage.getItem(CLOUD_URL_STORAGE_KEY);
    if (override && /^https?:\/\//i.test(override.trim())) {
      return override.trim().replace(/\/+$/, '');
    }
  } catch {
    // ignore
  }
  const envUrl =
    (import.meta as unknown as { env?: Record<string, string | undefined> }).env
      ?.VITE_SIPHON_CLOUD_URL || '';
  if (envUrl && /^https?:\/\//i.test(envUrl)) {
    return envUrl.replace(/\/+$/, '');
  }
  return 'https://api.siphon.kingsleyaremu.com';
}

export function setCloudApiBaseUrl(url: string): void {
  try {
    if (!url.trim()) localStorage.removeItem(CLOUD_URL_STORAGE_KEY);
    else localStorage.setItem(CLOUD_URL_STORAGE_KEY, url.trim().replace(/\/+$/, ''));
  } catch {
    // ignore
  }
}

export interface CloudResolveResult {
  status: 'ok' | 'pc_required' | 'locked' | 'error';
  delivery?: 'direct' | 'proxy' | 'hls';
  title?: string;
  site?: string;
  duration?: number;
  thumbnail?: string;
  filename?: string;
  ext?: string;
  isAudioOnly?: boolean;
  downloadUrl?: string;
  proxyPath?: string;
  hlsPlaylistUrl?: string;
  hlsProxyPrefix?: string;
  filesize?: number;
  message?: string;
}

export interface CloudDownloadProgress {
  percent: number;
  phase: string;
  downloadedBytes?: number;
  totalBytes?: number;
  speedBytesPerSec?: number;
  etaSeconds?: number;
}

export async function checkCloudHealth(timeoutMs = 3500): Promise<boolean> {
  const base = getCloudApiBaseUrl();
  try {
    const signal =
      typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
        ? AbortSignal.timeout(timeoutMs)
        : undefined;
    const res = await fetch(`${base}/health`, { signal });
    return res.ok;
  } catch {
    return false;
  }
}

export async function resolveUrlOnCloud(
  url: string,
  mode: 'video' | 'audio' = 'video',
  signal?: AbortSignal
): Promise<CloudResolveResult> {
  const base = getCloudApiBaseUrl();
  try {
    const res = await fetch(`${base}/api/resolve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url, mode }),
      signal,
    });
    const data = (await res.json().catch(() => null)) as CloudResolveResult | null;
    if (data && data.status) return data;
    if (!res.ok) {
      return { status: 'error', message: `Cloud server returned HTTP ${res.status}` };
    }
    return { status: 'error', message: 'Unexpected response from Siphon cloud server.' };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    return {
      status: 'pc_required',
      message:
        'Siphon Cloud is not reachable right now. Link your PC or download the desktop app to save this link.',
    };
  }
}

export function triggerBrowserBlobDownload(blob: Blob, filename: string): string {
  const blobUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = blobUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  return blobUrl;
}

export async function downloadResolvedCloudItem(opts: {
  resolved: CloudResolveResult;
  preferAudioOnly?: boolean;
  signal?: AbortSignal;
  onProgress?: (p: CloudDownloadProgress) => void;
}): Promise<{ blobUrl: string; filename: string; sizeBytes: number }> {
  const { resolved, preferAudioOnly, signal, onProgress } = opts;
  const base = getCloudApiBaseUrl();
  const safeBaseName = (resolved.filename || resolved.title || 'siphon-media')
    .replace(/[<>:"/\\|?*]+/g, '')
    .trim()
    .slice(0, 90) || 'siphon-media';

  // Case 1: HLS stream -> assemble cleanly in-browser with Mediabunny
  if (resolved.delivery === 'hls' && resolved.hlsPlaylistUrl) {
    const proxyPrefix = resolved.hlsProxyPrefix
      ? `${base}${resolved.hlsProxyPrefix}`
      : undefined;
    const { blob, ext } = await downloadAndMuxHls({
      playlistUrl: resolved.hlsPlaylistUrl,
      proxyBuilder: proxyPrefix
        ? (segUrl) => `${proxyPrefix}&url=${encodeURIComponent(segUrl)}`
        : undefined,
      preferAudioOnly: preferAudioOnly || resolved.isAudioOnly,
      signal,
      onProgress: (p) => onProgress?.({ percent: p.percent, phase: p.phase }),
    });
    const filename = safeBaseName.endsWith(`.${ext}`) ? safeBaseName : `${safeBaseName}.${ext}`;
    const blobUrl = triggerBrowserBlobDownload(blob, filename);
    return { blobUrl, filename, sizeBytes: blob.size };
  }

  // Case 2: Direct or server-proxied file -> stream via ReadableStream for smooth % progress
  const targetUrl =
    resolved.delivery === 'proxy' && resolved.proxyPath
      ? `${base}${resolved.proxyPath}`
      : resolved.downloadUrl;

  if (!targetUrl) {
    throw new Error('No downloadable file URL was returned.');
  }

  onProgress?.({ percent: 6, phase: 'Connecting...' });
  const res = await fetch(targetUrl, { signal });
  if (!res.ok) {
    throw new Error(`Download failed (HTTP ${res.status})`);
  }

  const totalHeader = Number(res.headers.get('content-length') || 0);
  const totalBytes = totalHeader > 0 ? totalHeader : resolved.filesize || 0;
  const ext = resolved.ext || (preferAudioOnly || resolved.isAudioOnly ? 'm4a' : 'mp4');
  const filename = safeBaseName.endsWith(`.${ext}`) ? safeBaseName : `${safeBaseName}.${ext}`;

  if (!res.body) {
    const blob = await res.blob();
    onProgress?.({ percent: 100, phase: 'Saved', downloadedBytes: blob.size, totalBytes: blob.size });
    const blobUrl = triggerBrowserBlobDownload(blob, filename);
    return { blobUrl, filename, sizeBytes: blob.size };
  }

  const reader = res.body.getReader();
  const chunks: BlobPart[] = [];
  let received = 0;
  const startedAt = Date.now();

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(new Uint8Array(value));
      received += value.byteLength;
      const elapsedSec = Math.max(0.25, (Date.now() - startedAt) / 1000);
      const speed = received / elapsedSec;
      const pct =
        totalBytes > 0
          ? Math.min(99, Math.max(8, Math.round((received / totalBytes) * 100)))
          : Math.min(92, 10 + Math.round(Math.log10(1 + received / 65536) * 28));
      const eta =
        totalBytes > 0 && speed > 0 ? Math.max(1, Math.ceil((totalBytes - received) / speed)) : undefined;
      onProgress?.({
        percent: pct,
        phase: 'Downloading',
        downloadedBytes: received,
        totalBytes: totalBytes || undefined,
        speedBytesPerSec: speed,
        etaSeconds: eta,
      });
    }
  }

  const contentType = res.headers.get('content-type') || (preferAudioOnly ? 'audio/mp4' : 'video/mp4');
  const blob = new Blob(chunks, { type: contentType });
  onProgress?.({
    percent: 100,
    phase: 'Saved',
    downloadedBytes: blob.size,
    totalBytes: blob.size,
  });
  const blobUrl = triggerBrowserBlobDownload(blob, filename);
  return { blobUrl, filename, sizeBytes: blob.size };
}

/**
 * Registers a running desktop bridge tunnel with the Siphon cloud relay to get a
 * short 6-character code (e.g. K7P3XD) that phones/iPads can type instead of a URL + token.
 */
export async function registerPairCodeOnCloud(
  bridgeUrl: string,
  token: string
): Promise<{ ok: boolean; code?: string; error?: string }> {
  const base = getCloudApiBaseUrl();
  try {
    const signal =
      typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
        ? AbortSignal.timeout(5000)
        : undefined;
    const res = await fetch(`${base}/api/pair/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ bridgeUrl, token }),
      signal,
    });
    if (!res.ok) return { ok: false, error: `Relay HTTP ${res.status}` };
    const data = (await res.json()) as { code?: string };
    if (data.code) return { ok: true, code: data.code };
    return { ok: false, error: 'Invalid relay response' };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Cloud relay unavailable' };
  }
}

/**
 * Exchanges a 6-character pairing code typed on a phone/iPad for the PC's bridge URL + token.
 */
export async function claimPairCodeOnCloud(
  code: string
): Promise<{ ok: boolean; bridgeUrl?: string; token?: string; error?: string }> {
  const clean = code.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  if (clean.length !== 6) {
    return { ok: false, error: 'Type the 6 letters and numbers shown on your PC.' };
  }
  const base = getCloudApiBaseUrl();
  try {
    const signal =
      typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
        ? AbortSignal.timeout(6000)
        : undefined;
    const res = await fetch(`${base}/api/pair/claim`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: clean }),
      signal,
    });
    const data = (await res.json().catch(() => null)) as
      | { bridgeUrl?: string; token?: string; error?: string }
      | null;
    if (!res.ok || !data?.bridgeUrl || !data?.token) {
      return {
        ok: false,
        error: data?.error || 'That code expired or was mistyped. Check the code on your PC.',
      };
    }
    return { ok: true, bridgeUrl: data.bridgeUrl, token: data.token };
  } catch {
    return {
      ok: false,
      error: 'Could not reach the Siphon pairing relay. Scan the QR code on your PC instead.',
    };
  }
}
