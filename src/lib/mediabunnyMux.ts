/**
 * Lightweight in-browser HLS segment assembler powered by Mediabunny (~186 KB).
 * Joins SoundCloud / HLS audio or video segments cleanly in the browser without
 * needing a 31 MB ffmpeg.wasm download or server-side re-encoding.
 */

export interface HlsMuxProgress {
  percent: number;
  phase: string;
}

function resolvePlaylistUrl(baseUrl: string, entry: string): string {
  try {
    return new URL(entry, baseUrl).toString();
  } catch {
    return entry;
  }
}

function parseM3u8Lines(text: string): {
  isMaster: boolean;
  variants: Array<{ uri: string; bandwidth: number }>;
  segments: string[];
  initSegment?: string;
} {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const variants: Array<{ uri: string; bandwidth: number }> = [];
  const segments: string[] = [];
  let initSegment: string | undefined;
  let pendingBandwidth: number | null = null;

  for (const line of lines) {
    if (line.startsWith('#EXT-X-STREAM-INF:')) {
      const bwMatch = line.match(/BANDWIDTH=(\d+)/i);
      pendingBandwidth = bwMatch ? Number(bwMatch[1]) : 0;
      continue;
    }
    if (line.startsWith('#EXT-X-MAP:')) {
      const uriMatch = line.match(/URI="([^"]+)"/i);
      if (uriMatch?.[1]) initSegment = uriMatch[1];
      continue;
    }
    if (line.startsWith('#')) continue;

    if (pendingBandwidth !== null) {
      variants.push({ uri: line, bandwidth: pendingBandwidth });
      pendingBandwidth = null;
    } else {
      segments.push(line);
    }
  }

  return {
    isMaster: variants.length > 0 && segments.length === 0,
    variants,
    segments,
    initSegment,
  };
}

function concatBuffers(chunks: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const c of chunks) total += c.byteLength;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}

/**
 * Fetches an HLS playlist, downloads all segments with live progress, and uses
 * Mediabunny when remuxing MPEG-TS/MP4 segments into a clean container.
 */
export async function downloadAndMuxHls(opts: {
  playlistUrl: string;
  proxyBuilder?: (segmentUrl: string) => string;
  preferAudioOnly?: boolean;
  signal?: AbortSignal;
  onProgress?: (p: HlsMuxProgress) => void;
}): Promise<{ blob: Blob; ext: string }> {
  const { playlistUrl, proxyBuilder, preferAudioOnly, signal, onProgress } = opts;
  const fetchUrl = (u: string) => (proxyBuilder ? proxyBuilder(u) : u);

  onProgress?.({ percent: 4, phase: 'Reading stream list...' });
  const firstRes = await fetch(fetchUrl(playlistUrl), { signal });
  if (!firstRes.ok) {
    throw new Error(`Could not load stream playlist (HTTP ${firstRes.status})`);
  }
  let activePlaylistUrl = playlistUrl;
  let parsed = parseM3u8Lines(await firstRes.text());

  // Follow master playlist to highest-bandwidth media playlist
  if (parsed.isMaster && parsed.variants.length > 0) {
    parsed.variants.sort((a, b) => b.bandwidth - a.bandwidth);
    activePlaylistUrl = resolvePlaylistUrl(playlistUrl, parsed.variants[0].uri);
    const subRes = await fetch(fetchUrl(activePlaylistUrl), { signal });
    if (!subRes.ok) {
      throw new Error(`Could not load media playlist (HTTP ${subRes.status})`);
    }
    parsed = parseM3u8Lines(await subRes.text());
  }

  if (parsed.segments.length === 0) {
    throw new Error('No playable segments found in stream.');
  }

  const allUrls: string[] = [];
  if (parsed.initSegment) {
    allUrls.push(resolvePlaylistUrl(activePlaylistUrl, parsed.initSegment));
  }
  for (const seg of parsed.segments) {
    allUrls.push(resolvePlaylistUrl(activePlaylistUrl, seg));
  }

  const chunks: Uint8Array[] = new Array(allUrls.length);
  let completed = 0;
  const concurrency = 4;
  let cursor = 0;

  const worker = async () => {
    while (cursor < allUrls.length) {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      const idx = cursor++;
      const res = await fetch(fetchUrl(allUrls[idx]), { signal });
      if (!res.ok) {
        throw new Error(`Segment ${idx + 1} failed (HTTP ${res.status})`);
      }
      chunks[idx] = new Uint8Array(await res.arrayBuffer());
      completed++;
      const pct = Math.min(86, 6 + Math.round((completed / allUrls.length) * 80));
      onProgress?.({
        percent: pct,
        phase: `Downloading part ${completed} of ${allUrls.length}...`,
      });
    }
  };

  await Promise.all(Array.from({ length: Math.min(concurrency, allUrls.length) }, () => worker()));

  const combined = concatBuffers(chunks);
  const firstSegLower = allUrls[allUrls.length - 1].toLowerCase();

  // Pure MP3 HLS (SoundCloud progressive-hls MP3) needs zero remuxing — concatenated MP3 frames play natively everywhere
  if (firstSegLower.includes('.mp3')) {
    onProgress?.({ percent: 100, phase: 'Saved' });
    return { blob: new Blob([combined.buffer as ArrayBuffer], { type: 'audio/mpeg' }), ext: 'mp3' };
  }

  // Remux MPEG-TS / AAC / fMP4 via Mediabunny into a clean MP4 / M4A container
  onProgress?.({ percent: 90, phase: 'Finishing file...' });
  try {
    const mb = await import('mediabunny');
    const input = new mb.Input({
      source: new mb.BufferSource(combined),
      formats: mb.ALL_FORMATS,
    });
    const target = new mb.BufferTarget();
    const output = new mb.Output({
      format: new mb.Mp4OutputFormat({ fastStart: 'in-memory' }),
      target,
    });
    const conversion = await mb.Conversion.init({
      input,
      output,
      ...(preferAudioOnly ? { video: { discard: true } } : {}),
    });
    if (conversion.isValid) {
      await conversion.execute();
      const buffer = target.buffer;
      if (buffer && buffer.byteLength > 0) {
        onProgress?.({ percent: 100, phase: 'Saved' });
        const ext = preferAudioOnly ? 'm4a' : 'mp4';
        const mime = preferAudioOnly ? 'audio/mp4' : 'video/mp4';
        return { blob: new Blob([buffer], { type: mime }), ext };
      }
    }
  } catch {
    // Clean fallback below if container is already raw MP4/AAC
  }

  onProgress?.({ percent: 100, phase: 'Saved' });
  const fallbackExt = firstSegLower.includes('.aac')
    ? 'aac'
    : preferAudioOnly
      ? 'm4a'
      : firstSegLower.includes('.ts')
        ? 'ts'
        : 'mp4';
  return {
    blob: new Blob([combined.buffer as ArrayBuffer], { type: preferAudioOnly ? 'audio/mp4' : 'video/mp4' }),
    ext: fallbackExt,
  };
}
