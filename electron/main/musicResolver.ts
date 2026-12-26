import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import type { ResolvedMediaItem } from '../../shared/types';
import { canonicalizeUrl } from '../../shared/urlUtils';
import { killProcessTree, resolveBinary } from './binaries';
import { DEFAULT_USER_AGENT } from './sniffer';

export interface ParsedSpotifyTarget {
  kind: 'track' | 'album' | 'playlist' | 'episode';
  id: string;
}

export function parseSpotifyUrl(rawUrl: string): ParsedSpotifyTarget | null {
  try {
    const u = new URL(rawUrl);
    const host = u.hostname.toLowerCase().replace(/^www\./, '');
    if (!host.includes('spotify.com')) return null;
    // Matches /track/<id>, /intl-en/track/<id>, /embed/playlist/<id>, /album/<id>, /episode/<id>
    const m = u.pathname.match(/\/(?:intl-[a-z-]+\/)?(?:embed\/)?(track|album|playlist|episode)\/([A-Za-z0-9]{16,32})/i);
    if (!m) return null;
    return {
      kind: m[1].toLowerCase() as ParsedSpotifyTarget['kind'],
      id: m[2],
    };
  } catch {
    return null;
  }
}

export function isAppleMusicUrl(rawUrl: string): boolean {
  try {
    return new URL(rawUrl).hostname.toLowerCase() === 'music.apple.com';
  } catch {
    return false;
  }
}

function makeId(): string {
  return `media_${crypto.randomBytes(6).toString('hex')}`;
}

interface SearchCandidate {
  id?: string;
  url?: string;
  webpage_url?: string;
  title?: string;
  uploader?: string;
  channel?: string;
  duration?: number;
}

/**
 * Resolves a music track ("Artist - Title") to the closest matching official audio URL on YouTube/YouTube Music
 * using duration-proximity + official-channel scoring (avoiding slowed/reverb/1-hour/karaoke traps).
 */
export async function matchMusicTrackToYoutube(
  query: string,
  expectedDurationSec: number | undefined,
  signal: AbortSignal,
  log: (m: string) => void
): Promise<{ watchUrl: string; matchedTitle?: string } | null> {
  const yt = await resolveBinary('yt-dlp');
  if (!yt.exists) return null;

  const cleanQuery = query.replace(/\s+/g, ' ').trim();
  const searchTerm = `ytsearch5:${cleanQuery} audio`;
  log(`[Music Match] Searching YouTube Music audio for "${cleanQuery}"`);

  return new Promise((resolve) => {
    const child = spawn(
      yt.path,
      ['--dump-single-json', '--flat-playlist', '--no-warnings', '--socket-timeout', '12', searchTerm],
      { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }
    );

    let stdout = '';
    let settled = false;
    const finish = (val: { watchUrl: string; matchedTitle?: string } | null) => {
      if (settled) return;
      settled = true;
      signal.removeEventListener('abort', onAbort);
      clearTimeout(timer);
      resolve(val);
    };

    const onAbort = () => {
      killProcessTree(child.pid).catch(() => {});
      finish(null);
    };
    signal.addEventListener('abort', onAbort, { once: true });

    const timer = setTimeout(() => {
      killProcessTree(child.pid).catch(() => {});
      finish(null);
    }, 30_000);

    child.stdout.on('data', (c: Buffer) => {
      stdout += c.toString('utf8');
    });
    child.on('error', () => finish(null));
    child.on('close', () => {
      try {
        const parsed = JSON.parse(stdout.trim()) as { entries?: SearchCandidate[] };
        const entries = (parsed.entries || []).filter((e) => Boolean(e && (e.url || e.webpage_url || e.id)));
        if (entries.length === 0) {
          finish(null);
          return;
        }

        const queryLow = cleanQuery.toLowerCase();
        const penaltyWords = ['slowed', 'reverb', 'nightcore', 'karaoke', '1 hour', '10 hour', '8d audio', 'sped up', 'instrumental', 'cover'];

        let best: SearchCandidate = entries[0];
        let bestScore = -Infinity;

        for (let i = 0; i < entries.length; i++) {
          const e = entries[i];
          let score = 20 - i * 3;
          const titleLow = (e.title || '').toLowerCase();
          const chanLow = (e.channel || e.uploader || '').toLowerCase();

          // Prefer auto-generated YouTube Music "Topic" tracks & VEVO / official audio
          if (chanLow.endsWith('- topic') || chanLow.includes('vevo')) score += 28;
          if (titleLow.includes('official audio') || titleLow.includes('provided to youtube')) score += 16;
          if (titleLow.includes('official video')) score += 6;

          // Penalize remix/cover/slowed variants unless explicitly in the track title
          for (const w of penaltyWords) {
            if (titleLow.includes(w) && !queryLow.includes(w)) {
              score -= 35;
            }
          }

          // Duration proximity is the strongest signal for studio track fidelity
          if (expectedDurationSec && expectedDurationSec > 10 && typeof e.duration === 'number' && e.duration > 0) {
            const diff = Math.abs(e.duration - expectedDurationSec);
            if (diff <= 4) score += 45;
            else if (diff <= 10) score += 30;
            else if (diff <= 25) score += 10;
            else if (diff > 60) score -= 40;
          }

          if (score > bestScore) {
            bestScore = score;
            best = e;
          }
        }

        const watchUrl =
          best.webpage_url ||
          (best.url && best.url.startsWith('http')
            ? best.url
            : best.id
              ? `https://music.youtube.com/watch?v=${best.id}`
              : '');

        if (!watchUrl) {
          finish(null);
          return;
        }
        log(`[Music Match] Selected "${best.title || watchUrl}" (score ${bestScore})`);
        finish({ watchUrl, matchedTitle: best.title });
      } catch {
        finish(null);
      }
    });
  });
}

interface SpotifyEmbedEntity {
  type?: string;
  name?: string;
  title?: string;
  subtitle?: string;
  duration?: number;
  artists?: Array<{ name?: string }>;
  visualIdentity?: { image?: Array<{ url?: string }> };
  coverArt?: { sources?: Array<{ url?: string }> };
  trackList?: Array<{
    uri?: string;
    title?: string;
    subtitle?: string;
    duration?: number;
  }>;
}

/**
 * Resolves Spotify tracks, albums, playlists, and episodes using Spotify's public embed payload
 * (zero API key required) and wires high-fidelity YouTube Music audio matching.
 */
export async function resolveSpotifyMedia(
  rawUrl: string,
  signal: AbortSignal,
  log: (m: string) => void
): Promise<ResolvedMediaItem[]> {
  const target = parseSpotifyUrl(rawUrl);
  if (!target) return [];

  const embedUrl = `https://open.spotify.com/embed/${target.kind}/${target.id}`;
  log(`[Music · Spotify] Fetching Spotify ${target.kind} metadata (${target.id})`);

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 10_000);
  const onAbort = () => ctrl.abort();
  signal.addEventListener('abort', onAbort, { once: true });

  let html = '';
  try {
    const res = await fetch(embedUrl, {
      signal: ctrl.signal,
      headers: {
        'User-Agent': DEFAULT_USER_AGENT,
        'Accept-Language': 'en-US,en;q=0.9',
      },
    });
    if (!res.ok) {
      log(`[Music · Spotify] Embed returned HTTP ${res.status}`);
      return [];
    }
    html = await res.text();
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', onAbort);
  }

  const nextMatch = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/i);
  if (!nextMatch) {
    log('[Music · Spotify] Could not locate Spotify embed metadata payload');
    return [];
  }

  let entity: SpotifyEmbedEntity | undefined;
  try {
    const parsed = JSON.parse(nextMatch[1]);
    entity = parsed?.props?.pageProps?.state?.data?.entity as SpotifyEmbedEntity | undefined;
  } catch {
    return [];
  }
  if (!entity) return [];

  const cover =
    entity.visualIdentity?.image?.[0]?.url ||
    entity.coverArt?.sources?.[0]?.url ||
    undefined;

  // Single track or episode
  if (target.kind === 'track' || target.kind === 'episode' || !entity.trackList?.length) {
    const title = (entity.name || entity.title || 'Spotify Track').trim();
    const artist =
      (entity.artists || []).map((a) => a.name).filter(Boolean).join(', ') ||
      (entity.subtitle || '').replace(/\u00A0/g, ' ').trim();
    const durationSec = entity.duration ? Math.round(entity.duration / 1000) : undefined;
    const displayTitle = artist ? `${artist} - ${title}` : title;
    const matchQuery = artist ? `${artist} - ${title}` : title;

    // Eagerly resolve single tracks right away so user sees confirmed YouTube Music stream
    const matched = await matchMusicTrackToYoutube(matchQuery, durationSec, signal, log);
    const resolvedDownloadUrl = matched?.watchUrl || `ytsearch1:${matchQuery} official audio`;

    return [
      {
        id: makeId(),
        sourceUrl: rawUrl,
        downloadUrl: resolvedDownloadUrl,
        canonicalUrl: canonicalizeUrl(rawUrl),
        title: displayTitle,
        uploader: artist || 'Spotify',
        platform: 'Spotify',
        duration: durationSec,
        thumbnail: cover,
        tier: 'tier1-ytdlp',
        discoveredVia: matched
          ? 'Spotify track -> YouTube Music audio match'
          : 'Spotify track -> YouTube audio search',
        formats: [
          {
            formatId: 'bestaudio',
            label: 'Best Audio (MP3 / M4A / FLAC / WAV)',
            ext: 'm4a',
            hasVideo: false,
            hasAudio: true,
          },
        ],
        availableHeights: [],
        isDirectStream: false,
        isHlsOrDash: false,
        isAudioOnly: true,
        musicMatchQuery: matchQuery,
      },
    ];
  }

  // Album or Playlist -> instant multi-track staging picker (up to 50 tracks; lazy YouTube match on download!)
  const listTitle = (entity.name || entity.title || 'Spotify Collection').trim();
  const tracks = entity.trackList.slice(0, 50);
  log(`[Music · Spotify] Parsed ${tracks.length} track(s) from ${target.kind} "${listTitle}"`);

  return tracks.map((t, idx) => {
    const tName = (t.title || `Track ${idx + 1}`).trim();
    const tArtist = (t.subtitle || '').replace(/\u00A0/g, ' ').trim();
    const durationSec = t.duration ? Math.round(t.duration / 1000) : undefined;
    const displayTitle = tArtist ? `${tArtist} - ${tName}` : tName;
    const matchQuery = tArtist ? `${tArtist} - ${tName}` : tName;
    const trackIdMatch = (t.uri || '').match(/spotify:track:([A-Za-z0-9]+)/i);
    const trackUrl = trackIdMatch ? `https://open.spotify.com/track/${trackIdMatch[1]}` : `${rawUrl}#track-${idx + 1}`;

    return {
      id: makeId(),
      sourceUrl: trackUrl,
      downloadUrl: `siphon-music-match://${encodeURIComponent(matchQuery)}`,
      canonicalUrl: canonicalizeUrl(trackUrl),
      title: displayTitle,
      uploader: tArtist || listTitle,
      platform: 'Spotify',
      duration: durationSec,
      thumbnail: cover,
      tier: 'tier2-page',
      discoveredVia: `Spotify ${target.kind}: ${listTitle} (${idx + 1}/${tracks.length})`,
      parentPageUrl: rawUrl,
      formats: [
        {
          formatId: 'bestaudio',
          label: 'Best Audio (MP3 / M4A / FLAC / WAV)',
          ext: 'm4a',
          hasVideo: false,
          hasAudio: true,
        },
      ],
      availableHeights: [],
      isDirectStream: false,
      isHlsOrDash: false,
      isAudioOnly: true,
      isPlaylistEntry: true,
      musicMatchQuery: matchQuery,
    };
  });
}

let cheerioMod: typeof import('cheerio') | null = null;
function getCheerio(): typeof import('cheerio') {
  return (cheerioMod ??= require('cheerio') as typeof import('cheerio'));
}

/**
 * Resolves Apple Music song/album links via HTML JSON-LD / OpenGraph -> YouTube Music audio match.
 */
export async function resolveAppleMusicMedia(
  rawUrl: string,
  signal: AbortSignal,
  log: (m: string) => void
): Promise<ResolvedMediaItem[]> {
  log(`[Music · Apple Music] Fetching page metadata for ${rawUrl}`);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 9000);
  const onAbort = () => ctrl.abort();
  signal.addEventListener('abort', onAbort, { once: true });

  let html = '';
  try {
    const res = await fetch(rawUrl, {
      signal: ctrl.signal,
      headers: { 'User-Agent': DEFAULT_USER_AGENT, 'Accept-Language': 'en-US,en;q=0.9' },
    });
    if (!res.ok) return [];
    html = (await res.text()).slice(0, 1_000_000);
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', onAbort);
  }

  const $ = getCheerio().load(html);
  const ogTitle = ($('meta[property="og:title"]').attr('content') || $('title').text() || '')
    .replace(/\s*on Apple Music\s*$/i, '')
    .replace(/\s*-\s*Song by\s*/i, ' - ')
    .trim();
  const cover = $('meta[property="og:image"]').attr('content') || undefined;

  if (!ogTitle) return [];

  const matched = await matchMusicTrackToYoutube(ogTitle, undefined, signal, log);
  return [
    {
      id: makeId(),
      sourceUrl: rawUrl,
      downloadUrl: matched?.watchUrl || `siphon-music-match://${encodeURIComponent(ogTitle)}`,
      canonicalUrl: canonicalizeUrl(rawUrl),
      title: ogTitle,
      uploader: 'Apple Music',
      platform: 'Apple Music',
      thumbnail: cover,
      tier: 'tier2-page',
      discoveredVia: 'Apple Music -> YouTube Music audio match',
      formats: [
        {
          formatId: 'bestaudio',
          label: 'Best Audio (MP3 / M4A / FLAC / WAV)',
          ext: 'm4a',
          hasVideo: false,
          hasAudio: true,
        },
      ],
      availableHeights: [],
      isDirectStream: false,
      isHlsOrDash: false,
      isAudioOnly: true,
      musicMatchQuery: ogTitle,
    },
  ];
}
