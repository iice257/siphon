import type { DownloadPreset } from './types';

export const DEFAULT_PRESETS: DownloadPreset[] = [
  {
    id: 'preset-1080-mp4',
    name: '1080p Studio MP4',
    description: 'Balanced 1080p video + AAC audio muxed into MP4',
    builtIn: true,
    options: {
      outputMode: 'video+audio',
      resolution: '1080',
      videoContainer: 'mp4',
      audioFormat: 'm4a',
      audioBitrate: '256k',
      embedThumbnail: true,
      downloadSubtitles: false,
      perSiteSubfolder: false,
      extractionDepth: 'auto',
    },
  },
  {
    id: 'preset-best-4k',
    name: 'Max Resolution',
    description: 'Highest available video (up to 4K/8K) + best audio',
    builtIn: true,
    options: {
      outputMode: 'video+audio',
      resolution: 'best',
      videoContainer: 'mp4',
      audioFormat: 'm4a',
      audioBitrate: '320k',
      embedThumbnail: true,
      downloadSubtitles: false,
      perSiteSubfolder: false,
      extractionDepth: 'auto',
    },
  },
  {
    id: 'preset-audio-mp3',
    name: 'Audio Only · MP3 320k',
    description: 'Extract pure sound track as high-bitrate MP3',
    builtIn: true,
    options: {
      outputMode: 'audio-only',
      resolution: 'best',
      videoContainer: 'mp4',
      audioFormat: 'mp3',
      audioBitrate: '320k',
      embedThumbnail: true,
      downloadSubtitles: false,
      perSiteSubfolder: false,
      extractionDepth: 'auto',
    },
  },
  {
    id: 'preset-separate-edit',
    name: 'Edit Kit · Separate V + A',
    description: 'Outputs clean video-only MP4 plus separate lossless WAV audio',
    builtIn: true,
    options: {
      outputMode: 'separate',
      resolution: '1080',
      videoContainer: 'mp4',
      audioFormat: 'wav',
      audioBitrate: '320k',
      embedThumbnail: false,
      downloadSubtitles: false,
      perSiteSubfolder: false,
      extractionDepth: 'auto',
    },
  },
  {
    id: 'preset-silent-broll',
    name: 'Silent B-Roll (Video Only)',
    description: 'Stripped video track with zero audio for quick edits',
    builtIn: true,
    options: {
      outputMode: 'video-only',
      resolution: '1080',
      videoContainer: 'mp4',
      audioFormat: 'm4a',
      audioBitrate: '192k',
      embedThumbnail: false,
      downloadSubtitles: false,
      perSiteSubfolder: false,
      extractionDepth: 'auto',
    },
  },
];

const DIRECT_VIDEO_EXTS = new Set(['mp4', 'webm', 'mkv', 'mov', 'm4v', 'avi', 'flv', 'ts', 'ogv', '3gp']);
const DIRECT_AUDIO_EXTS = new Set(['mp3', 'm4a', 'wav', 'flac', 'ogg', 'opus', 'aac', 'wma']);
const STREAM_MANIFEST_EXTS = new Set(['m3u8', 'mpd']);

const TRACKING_QUERY_PARAMS = new Set([
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_term',
  'utm_content',
  'fbclid',
  'gclid',
  'igshid',
  'si',
  's',
  'is_from_webapp',
  'sender_device',
  'web_id',
  '_r',
  '_t',
  'share_id',
  'ref',
  'ref_src',
  'ref_url',
]);

const RESERVED_WIN_NAMES = new Set([
  'CON', 'PRN', 'AUX', 'NUL',
  'COM1', 'COM2', 'COM3', 'COM4', 'COM5', 'COM6', 'COM7', 'COM8', 'COM9',
  'LPT1', 'LPT2', 'LPT3', 'LPT4', 'LPT5', 'LPT6', 'LPT7', 'LPT8', 'LPT9',
]);

/**
 * Extracts all http(s) URLs (plus Spotify URIs like spotify:track:<id>) from arbitrary pasted text
 * (single links, multi-line lists, or messy TikTok/X/Spotify share copy).
 */
export function extractUrlsFromText(raw: string): string[] {
  if (!raw || typeof raw !== 'string') return [];

  const preprocessed = raw.replace(
    /\bspotify:(track|album|playlist|episode):([A-Za-z0-9]{16,32})\b/gi,
    (_m, kind: string, id: string) => `https://open.spotify.com/${kind.toLowerCase()}/${id}`
  );

  const matches = preprocessed.match(/https?:\/\/[^\s<>"'`]+/gi) ?? [];
  const seen = new Set<string>();
  const out: string[] = [];

  for (let m of matches) {
    // Strip common trailing punctuation from pasted prose/markdown
    m = m.replace(/[),.;!?\]}]+$/g, '');
    try {
      const parsed = new URL(m);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') continue;
      if (!parsed.hostname || !parsed.hostname.includes('.')) {
        if (parsed.hostname !== 'localhost' && !/^\d{1,3}(\.\d{1,3}){3}$/.test(parsed.hostname)) {
          continue;
        }
      }
      const normalized = parsed.toString();
      if (!seen.has(normalized)) {
        seen.add(normalized);
        out.push(normalized);
      }
    } catch {
      // Ignore malformed fragments
    }
  }
  return out;
}

/**
 * Produces a canonical URL used strictly for deduplication (retains signed CDN query params
 * like token/expires/sig and video IDs like v/id, while stripping pure analytics tags).
 */
export function canonicalizeUrl(rawUrl: string): string {
  try {
    const u = new URL(rawUrl);
    u.hash = '';
    u.hostname = u.hostname.toLowerCase().replace(/^www\./, '');
    if (u.hostname === 'twitter.com' || u.hostname === 'mobile.twitter.com' || u.hostname === 'mobile.x.com') {
      u.hostname = 'x.com';
    }
    if (u.hostname === 'fxtwitter.com' || u.hostname === 'vxtwitter.com' || u.hostname === 'fixupx.com') {
      u.hostname = 'x.com';
    }
    if (u.hostname === 'm.youtube.com') {
      u.hostname = 'youtube.com';
    }
    for (const key of Array.from(u.searchParams.keys())) {
      if (TRACKING_QUERY_PARAMS.has(key.toLowerCase())) {
        u.searchParams.delete(key);
      }
    }
    u.searchParams.sort();
    // Normalize trailing slash on non-root paths
    if (u.pathname.length > 1 && u.pathname.endsWith('/')) {
      u.pathname = u.pathname.slice(0, -1);
    }
    return u.toString();
  } catch {
    return rawUrl.trim();
  }
}

export function normalizeSocialUrl(rawUrl: string): string {
  try {
    const u = new URL(rawUrl);
    const host = u.hostname.toLowerCase();
    // Convert vxtwitter/fxtwitter/fixupx share wrappers cleanly to x.com for yt-dlp
    if (host === 'fxtwitter.com' || host === 'vxtwitter.com' || host === 'fixupx.com' || host === 'twitter.com' || host === 'mobile.twitter.com') {
      u.hostname = 'x.com';
      return u.toString();
    }
    return rawUrl;
  } catch {
    return rawUrl;
  }
}

export function isDirectMediaUrl(rawUrl: string): {
  isDirect: boolean;
  kind: 'video' | 'audio' | 'hls' | 'dash' | null;
  ext: string | null;
} {
  try {
    const u = new URL(rawUrl);
    const pathname = u.pathname.toLowerCase();
    const lastSeg = pathname.split('/').pop() || '';
    const dotIdx = lastSeg.lastIndexOf('.');
    const ext = dotIdx > 0 ? lastSeg.slice(dotIdx + 1) : '';

    if (STREAM_MANIFEST_EXTS.has(ext)) {
      return { isDirect: true, kind: ext === 'm3u8' ? 'hls' : 'dash', ext };
    }
    if (DIRECT_VIDEO_EXTS.has(ext)) {
      return { isDirect: true, kind: 'video', ext };
    }
    if (DIRECT_AUDIO_EXTS.has(ext)) {
      return { isDirect: true, kind: 'audio', ext };
    }
    // Check query param hints like ?format=mp4 or /manifest.m3u8 inside path
    if (pathname.includes('.m3u8')) return { isDirect: true, kind: 'hls', ext: 'm3u8' };
    if (pathname.includes('.mpd')) return { isDirect: true, kind: 'dash', ext: 'mpd' };
    return { isDirect: false, kind: null, ext: ext || null };
  } catch {
    return { isDirect: false, kind: null, ext: null };
  }
}

export function classifyMediaContentType(contentType: string | null | undefined): {
  isDirect: boolean;
  kind: 'video' | 'audio' | 'hls' | 'dash' | null;
  ext: string | null;
} {
  if (!contentType) return { isDirect: false, kind: null, ext: null };
  const ct = contentType.toLowerCase().split(';')[0].trim();
  if (ct === 'application/vnd.apple.mpegurl' || ct === 'application/x-mpegurl' || ct === 'audio/mpegurl') {
    return { isDirect: true, kind: 'hls', ext: 'm3u8' };
  }
  if (ct === 'application/dash+xml') {
    return { isDirect: true, kind: 'dash', ext: 'mpd' };
  }
  if (ct.startsWith('video/')) {
    const sub = ct.slice(6);
    const ext = sub === 'quicktime' ? 'mov' : sub === 'x-matroska' ? 'mkv' : sub === 'mp2t' ? 'ts' : sub.replace(/^x-/, '') || 'mp4';
    return { isDirect: true, kind: 'video', ext };
  }
  if (ct.startsWith('audio/')) {
    const sub = ct.slice(6);
    const ext = sub === 'mpeg' ? 'mp3' : sub === 'mp4' ? 'm4a' : sub === 'x-wav' ? 'wav' : sub.replace(/^x-/, '') || 'm4a';
    return { isDirect: true, kind: 'audio', ext };
  }
  return { isDirect: false, kind: null, ext: null };
}

export function classifyPlatform(rawUrl: string): string {
  try {
    const host = new URL(rawUrl).hostname.toLowerCase().replace(/^www\./, '');
    if (host === 'music.youtube.com') return 'YouTube Music';
    if (host.includes('youtube.com') || host === 'youtu.be') return 'YouTube';
    if (host.includes('spotify.com') || host === 'spotify.link' || host === 'spoti.fi') return 'Spotify';
    if (host === 'music.apple.com') return 'Apple Music';
    if (host.includes('soundcloud.com') || host === 'snd.sc') return 'SoundCloud';
    if (host.endsWith('.bandcamp.com') || host === 'bandcamp.com') return 'Bandcamp';
    if (host.includes('mixcloud.com')) return 'Mixcloud';
    if (host.includes('audiomack.com')) return 'Audiomack';
    if (host.includes('tidal.com')) return 'Tidal';
    if (host === 'x.com' || host.endsWith('.x.com') || host.includes('twitter.com') || host === 't.co' || host.includes('fxtwitter') || host.includes('vxtwitter')) return 'X';
    if (host.includes('tiktok.com') || host.includes('tiktokv.com')) return 'TikTok';
    if (host.includes('instagram.com') || host === 'instagr.am') return 'Instagram';
    if (host.includes('reddit.com') || host === 'redd.it' || host === 'v.redd.it') return 'Reddit';
    if (host.includes('vimeo.com')) return 'Vimeo';
    if (host.includes('twitch.tv') || host === 'clips.twitch.tv') return 'Twitch';
    if (host.includes('facebook.com') || host === 'fb.watch') return 'Facebook';
    if (host.includes('threads.net') || host.includes('threads.com')) return 'Threads';
    if (host.includes('linkedin.com')) return 'LinkedIn';
    if (host.includes('dailymotion.com') || host === 'dai.ly') return 'Dailymotion';
    if (host.includes('streamable.com')) return 'Streamable';
    if (host.includes('bilibili.com') || host === 'b23.tv') return 'Bilibili';
    if (host.includes('loom.com')) return 'Loom';
    if (host.includes('wistia.com') || host.includes('wistia.net')) return 'Wistia';
    if (host.includes('rumble.com')) return 'Rumble';
    if (host.includes('kick.com')) return 'Kick';
    const direct = isDirectMediaUrl(rawUrl);
    if (direct.isDirect) return direct.kind === 'audio' ? 'Direct Audio' : 'Direct Media';
    return host;
  } catch {
    return 'Web';
  }
}

export function isMusicPlatform(rawUrlOrPlatform: string): boolean {
  const p = rawUrlOrPlatform.includes('://') ? classifyPlatform(rawUrlOrPlatform) : rawUrlOrPlatform;
  return [
    'YouTube Music',
    'Spotify',
    'Apple Music',
    'SoundCloud',
    'Bandcamp',
    'Mixcloud',
    'Audiomack',
    'Tidal',
    'Direct Audio',
  ].includes(p);
}

export function isKnownVideoHost(rawUrl: string): boolean {
  const p = classifyPlatform(rawUrl);
  return [
    'YouTube', 'YouTube Music', 'Spotify', 'Apple Music', 'SoundCloud', 'Bandcamp',
    'Mixcloud', 'Audiomack', 'Tidal',
    'X', 'TikTok', 'Instagram', 'Reddit', 'Vimeo', 'Twitch',
    'Facebook', 'Threads', 'Dailymotion', 'Streamable', 'Bilibili', 'Loom',
    'Wistia', 'Rumble', 'Kick',
  ].includes(p);
}

/**
 * Scores candidate links found on a page for 1-hop video discovery.
 * Higher score = more likely to lead directly to a video or watch page.
 * Returns <= 0 for irrelevant links (auth, legal, static non-media assets).
 */
export function scoreCandidateLink(href: string, linkText: string, baseUrl: string): number {
  let target: URL;
  let base: URL;
  try {
    target = new URL(href, baseUrl);
    base = new URL(baseUrl);
  } catch {
    return -100;
  }

  if (target.protocol !== 'http:' && target.protocol !== 'https:') return -100;
  if (canonicalizeUrl(target.toString()) === canonicalizeUrl(base.toString())) return -100;

  const pathLower = target.pathname.toLowerCase();
  const fullLower = target.toString().toLowerCase();
  const textLower = (linkText || '').toLowerCase();

  // Reject static non-media assets and utility pages
  if (/\.(css|js|mjs|map|png|jpe?g|gif|webp|svg|ico|woff2?|ttf|eot|pdf|zip|rar|7z|dmg|exe|json|xml)(\?|$)/i.test(pathLower)) {
    return -100;
  }
  if (/\/(login|signin|signup|register|auth|privacy|terms|tos|cookie|about|contact|careers|pricing|help|support|faq|legal|dmca|settings|account|logout)\b/i.test(pathLower)) {
    return -100;
  }

  let score = 0;

  // Direct media links are top priority
  const direct = isDirectMediaUrl(target.toString());
  if (direct.isDirect) return 100;

  // Known video platforms linked from an aggregator / blog / landing page
  if (isKnownVideoHost(target.toString())) {
    if (/\/(watch|video|videos|reel|reels|shorts|clip|clips|status|p|tv|embed|v)\b/i.test(pathLower) || target.searchParams.has('v')) {
      score += 85;
    } else if (target.hostname !== base.hostname) {
      score += 45;
    }
  }

  // Video-indicative path segments on any site
  if (/\/(watch|video|videos|clip|clips|reel|reels|episode|stream|embed|player|media|movie|film|vod|play)\b/i.test(pathLower)) {
    score += 55;
  }

  // Video-indicative anchor text
  if (/\b(watch|video|play|clip|trailer|episode|download|stream|full video|mirror|source)\b/i.test(textLower)) {
    score += 25;
  }

  // Same-origin deep content links (e.g. an article/gallery item one click deep)
  if (target.hostname === base.hostname && pathLower.split('/').filter(Boolean).length >= 2) {
    score += 12;
  }

  // Penalize root homepages
  if (pathLower === '/' || pathLower === '') {
    score -= 40;
  }

  // Avoid share intent links
  if (/\/intent\/|sharer\.php|share\?url=/i.test(fullLower)) {
    return -100;
  }

  return score;
}

export function sanitizeFilename(name: string, maxLen = 120): string {
  let clean = (name || 'video')
    .replace(/[\u0000-\u001f<>:"/\\|?*]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/g, '');

  if (!clean) clean = 'video';
  if (RESERVED_WIN_NAMES.has(clean.toUpperCase())) {
    clean = `${clean}_file`;
  }
  if (clean.length > maxLen) {
    clean = clean.slice(0, maxLen).trim().replace(/[. ]+$/g, '');
  }
  return clean || 'video';
}

export function formatBytes(bytes?: number): string {
  if (bytes === undefined || bytes === null || !Number.isFinite(bytes) || bytes <= 0) return '—';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let idx = 0;
  let val = bytes;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx++;
  }
  return `${val >= 100 || idx === 0 ? val.toFixed(0) : val.toFixed(1)} ${units[idx]}`;
}

export function formatSpeed(bytesPerSec?: number): string {
  if (!bytesPerSec || !Number.isFinite(bytesPerSec) || bytesPerSec <= 0) return '—';
  return `${formatBytes(bytesPerSec)}/s`;
}

export function formatDuration(seconds?: number): string {
  if (seconds === undefined || seconds === null || !Number.isFinite(seconds) || seconds < 0) return '—';
  const s = Math.floor(seconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
  }
  return `${m}:${String(sec).padStart(2, '0')}`;
}

export function formatEta(seconds?: number): string {
  if (seconds === undefined || seconds === null || !Number.isFinite(seconds) || seconds < 0) return '—';
  if (seconds < 60) return `${Math.ceil(seconds)}s`;
  const m = Math.floor(seconds / 60);
  const s = Math.ceil(seconds % 60);
  return `${m}m ${String(s).padStart(2, '0')}s`;
}

/**
 * Parses flexible clip timestamps ("42", "1:15", "01:02:30") into seconds, or returns null if empty/invalid.
 */
export function parseClipTimestamp(raw?: string): number | null {
  if (!raw) return null;
  const clean = raw.trim();
  if (!clean) return null;
  if (/^\d+(\.\d+)?$/.test(clean)) {
    const n = Number(clean);
    return Number.isFinite(n) && n >= 0 ? n : null;
  }
  const parts = clean.split(':');
  if (parts.length < 2 || parts.length > 3) return null;
  if (!parts.every((p) => /^\d+(\.\d+)?$/.test(p))) return null;
  const nums = parts.map(Number);
  if (parts.length === 2) return nums[0] * 60 + nums[1];
  return nums[0] * 3600 + nums[1] * 60 + nums[2];
}

export function formatClipTimestamp(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
  return `${m}:${String(sec).padStart(2, '0')}`;
}

/**
 * Identifies URLs that are unambiguously a single downloadable media asset (direct file or
 * single-video watch URL without playlist/carousel ambiguity), allowing quickGrab() to enqueue
 * immediately without paying a redundant full pre-probe subprocess spawn.
 */
export function isFastQuickGrabUrl(rawUrl: string): {
  fast: boolean;
  kind: 'direct' | 'single-video' | null;
  isAudioOnly: boolean;
  suggestedTitle: string;
} {
  try {
    const u = new URL(rawUrl);
    const direct = isDirectMediaUrl(rawUrl);
    if (direct.isDirect && (direct.kind === 'video' || direct.kind === 'audio')) {
      const lastSeg = decodeURIComponent(u.pathname.split('/').pop() || '').replace(/\.[^.]+$/, '');
      return {
        fast: true,
        kind: 'direct',
        isAudioOnly: direct.kind === 'audio',
        suggestedTitle: sanitizeFilename(lastSeg || 'Direct Media', 110),
      };
    }

    const host = u.hostname.toLowerCase().replace(/^www\./, '');
    const hasPlaylistParam = u.searchParams.has('list') || u.searchParams.has('index');

    if ((host === 'youtube.com' || host === 'm.youtube.com' || host === 'music.youtube.com') && !hasPlaylistParam) {
      const vid = u.searchParams.get('v');
      if (u.pathname === '/watch' && vid && /^[A-Za-z0-9_-]{6,20}$/.test(vid)) {
        return {
          fast: true,
          kind: 'single-video',
          isAudioOnly: host === 'music.youtube.com',
          suggestedTitle: `${host === 'music.youtube.com' ? 'YouTube Music' : 'YouTube'} ${vid}`,
        };
      }
      const shortsMatch = /^\/shorts\/([A-Za-z0-9_-]{6,20})\/?$/.exec(u.pathname);
      if (shortsMatch) {
        return {
          fast: true,
          kind: 'single-video',
          isAudioOnly: false,
          suggestedTitle: `YouTube Short ${shortsMatch[1]}`,
        };
      }
    }

    if (host === 'youtu.be' && !hasPlaylistParam) {
      const id = u.pathname.replace(/^\/+|\/+$/g, '');
      if (/^[A-Za-z0-9_-]{6,20}$/.test(id)) {
        return {
          fast: true,
          kind: 'single-video',
          isAudioOnly: false,
          suggestedTitle: `YouTube ${id}`,
        };
      }
    }

    if (host === 'tiktok.com' || host === 'm.tiktok.com') {
      const ttMatch = /^\/@[^/]+\/video\/(\d+)\/?$/.exec(u.pathname);
      if (ttMatch) {
        return {
          fast: true,
          kind: 'single-video',
          isAudioOnly: false,
          suggestedTitle: `TikTok ${ttMatch[1]}`,
        };
      }
    }

    if (host === 'vimeo.com') {
      const vmMatch = /^\/(\d+)\/?$/.exec(u.pathname);
      if (vmMatch) {
        return {
          fast: true,
          kind: 'single-video',
          isAudioOnly: false,
          suggestedTitle: `Vimeo ${vmMatch[1]}`,
        };
      }
    }

    return { fast: false, kind: null, isAudioOnly: false, suggestedTitle: '' };
  } catch {
    return { fast: false, kind: null, isAudioOnly: false, suggestedTitle: '' };
  }
}
