import { extractUrlsFromText, isDirectMediaUrl } from './urlUtils';

export type LinkVerdictKind = 'empty' | 'bad' | 'never' | 'ok' | 'pc';
export type LinkTone = 'empty' | 'ok' | 'bad';
export type LinkRoute = 'none' | 'desktop' | 'direct' | 'cloud' | 'pc';
export type MediaNoun = 'video' | 'song' | 'page';

export interface LinkVerdict {
  kind: LinkVerdictKind;
  tone: LinkTone;
  route: LinkRoute;
  what: MediaNoun;
  site: string;
  file?: string;
  headline: string;
  subtext: string;
  paintLevel: number;
  urlCount: number;
}

const KNOWN_SITES: Array<[RegExp, string, MediaNoun]> = [
  [/spotify\.|spoti\.fi/i, 'Spotify', 'song'],
  [/music\.youtube/i, 'YouTube Music', 'song'],
  [/youtube\.|youtu\.be/i, 'YouTube', 'video'],
  [/tiktok/i, 'TikTok', 'video'],
  [/instagram|instagr\.am/i, 'Instagram', 'video'],
  [/(^|\.)(x|twitter)\.com|^t\.co/i, 'X', 'video'],
  [/soundcloud|snd\.sc/i, 'SoundCloud', 'song'],
  [/music\.apple/i, 'Apple Music', 'song'],
  [/twitch\.tv/i, 'Twitch', 'video'],
  [/facebook|fb\.watch/i, 'Facebook', 'video'],
  [/reddit|redd\.it/i, 'Reddit', 'video'],
  [/vimeo/i, 'Vimeo', 'video'],
  [/bilibili|b23\.tv/i, 'Bilibili', 'video'],
  [/dailymotion|dai\.ly/i, 'Dailymotion', 'video'],
];

/** Sites verified to work standalone via the cloud server without needing the user's home PC. */
export const CLOUD_STANDALONE_SITES = new Set([
  'TikTok',
  'Instagram',
  'X',
  'SoundCloud',
  'Spotify',
  'Twitch',
]);

/** DRM-locked streaming services that can never be downloaded cleanly. */
const DRM_LOCKED_SITES: Array<[RegExp, string]> = [
  [/netflix\./i, 'Netflix'],
  [/disneyplus\./i, 'Disney+'],
  [/primevideo\.|amazon\.[^/]+\/gp\/video/i, 'Prime Video'],
  [/hulu\./i, 'Hulu'],
  [/max\.com|hbomax\./i, 'Max'],
  [/peacocktv\./i, 'Peacock'],
  [/paramountplus\./i, 'Paramount+'],
  [/tv\.apple\.com/i, 'Apple TV+'],
];

export const VERDICT_PAINT_LEVELS: Record<LinkVerdictKind, number> = {
  empty: 26,
  bad: 10,
  never: 5,
  pc: 26,
  ok: 46,
};

export interface CheckLinkOptions {
  /** True when running inside Siphon Desktop app OR when web is paired with a live Home PC. */
  hasDesktopEngine: boolean;
  /** True when running on the web with the cloud resolver available (defaults to true for web UX). */
  cloudEnabled?: boolean;
}

export function checkLink(rawInput: string, opts: CheckLinkOptions): LinkVerdict {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return {
      kind: 'empty',
      tone: 'empty',
      route: 'none',
      what: 'video',
      site: '',
      headline: 'Save any video or song',
      subtext: opts.hasDesktopEngine
        ? 'Works with YouTube, TikTok, Instagram, X, Spotify and most sites.'
        : 'In any app, tap Share, then Copy link. Paste it here and it saves to this device.',
      paintLevel: VERDICT_PAINT_LEVELS.empty,
      urlCount: 0,
    };
  }

  // Extract URLs if the user pasted share text containing a URL (e.g. "Check this out https://...")
  const extractedUrls = extractUrlsFromText(trimmed);
  let candidate = extractedUrls[0] || trimmed;

  // Support bare domains like "tiktok.com/@user/video/123"
  let parsed: URL;
  try {
    parsed = new URL(/^https?:\/\//i.test(candidate) ? candidate : `https://${candidate}`);
  } catch {
    return {
      kind: 'bad',
      tone: 'bad',
      route: 'none',
      what: 'video',
      site: '',
      headline: "That isn't a link",
      subtext: 'Go back to the video or song, tap Share, then Copy link. Paste that here.',
      paintLevel: VERDICT_PAINT_LEVELS.bad,
      urlCount: 0,
    };
  }

  // Reject plain text with spaces when no explicit http(s) URL was extracted
  if (
    !parsed.hostname.includes('.') ||
    (extractedUrls.length === 0 && /\s/.test(trimmed)) ||
    parsed.hostname.startsWith('.') ||
    parsed.hostname.endsWith('.')
  ) {
    return {
      kind: 'bad',
      tone: 'bad',
      route: 'none',
      what: 'video',
      site: '',
      headline: "That isn't a link",
      subtext: 'Go back to the video or song, tap Share, then Copy link. Paste that here.',
      paintLevel: VERDICT_PAINT_LEVELS.bad,
      urlCount: 0,
    };
  }

  const host = parsed.hostname.replace(/^www\./i, '');
  const fullCheck = `${host}${parsed.pathname}`;

  const locked = DRM_LOCKED_SITES.find(([re]) => re.test(fullCheck));
  if (locked) {
    return {
      kind: 'never',
      tone: 'bad',
      route: 'none',
      what: 'video',
      site: locked[1],
      headline: `${locked[1]} can't be saved`,
      subtext: `${locked[1]} locks its videos. Try a link from somewhere else.`,
      paintLevel: VERDICT_PAINT_LEVELS.never,
      urlCount: Math.max(1, extractedUrls.length),
    };
  }

  const direct = isDirectMediaUrl(parsed.toString());
  const matchedSite = KNOWN_SITES.find(([re]) => re.test(host));
  const what: MediaNoun = direct.isDirect
    ? direct.kind === 'audio'
      ? 'song'
      : 'video'
    : matchedSite
      ? matchedSite[2]
      : 'page';
  const site = matchedSite ? matchedSite[1] : host;
  const urlCount = Math.max(1, extractedUrls.length);

  if (direct.isDirect) {
    const file = decodeURIComponent(parsed.pathname.split('/').pop() || 'media');
    return {
      kind: 'ok',
      tone: 'ok',
      route: opts.hasDesktopEngine ? 'desktop' : 'direct',
      what,
      site,
      file,
      headline: urlCount > 1 ? `${urlCount} links ready` : `Your ${what} is ready`,
      subtext: opts.hasDesktopEngine
        ? `${file} is ready to save.`
        : `${file} will be saved to this device.`,
      paintLevel: VERDICT_PAINT_LEVELS.ok,
      urlCount,
    };
  }

  if (opts.hasDesktopEngine) {
    return {
      kind: 'ok',
      tone: 'ok',
      route: 'desktop',
      what,
      site,
      headline: urlCount > 1 ? `${urlCount} links ready` : `Your ${what} is ready`,
      subtext:
        site === 'Spotify'
          ? 'Spotify locks its own files, so Siphon matches the same song cleanly.'
          : `Ready to save from ${site}.`,
      paintLevel: VERDICT_PAINT_LEVELS.ok,
      urlCount,
    };
  }

  const cloudEnabled = opts.cloudEnabled !== false;
  if (cloudEnabled && matchedSite && CLOUD_STANDALONE_SITES.has(matchedSite[1])) {
    return {
      kind: 'ok',
      tone: 'ok',
      route: 'cloud',
      what,
      site: matchedSite[1],
      headline: `Your ${what} is ready`,
      subtext:
        matchedSite[1] === 'Spotify'
          ? 'Spotify locks its own files, so this is the same song from SoundCloud. No PC needed.'
          : `It comes from ${matchedSite[1]} and saves to this device. No PC needed.`,
      paintLevel: VERDICT_PAINT_LEVELS.ok,
      urlCount,
    };
  }

  return {
    kind: 'pc',
    tone: 'ok',
    route: 'pc',
    what,
    site,
    headline: `This ${what} needs your PC`,
    subtext:
      site === 'YouTube' || site === 'YouTube Music'
        ? 'YouTube only sends videos to a home connection. Link your PC once and it saves here.'
        : 'This site has to be opened from your own PC. Link it once and it saves here.',
    paintLevel: VERDICT_PAINT_LEVELS.pc,
    urlCount,
  };
}

export function isAuthRequiredError(errorMessage?: string): boolean {
  if (!errorMessage) return false;
  return /sign in|login|logged in|cookies|age[- ]?restricted|private|confirm your age|authentication|401|403|members[- ]only|nsfw/i.test(
    errorMessage
  );
}

export function getSignInSiteInfo(url: string): { site: string; loginUrl: string } {
  const lower = url.toLowerCase();
  if (lower.includes('x.com') || lower.includes('twitter.com')) {
    return { site: 'X', loginUrl: 'https://x.com/i/flow/login' };
  }
  if (lower.includes('instagram.com') || lower.includes('instagr.am')) {
    return { site: 'Instagram', loginUrl: 'https://www.instagram.com/accounts/login/' };
  }
  if (lower.includes('tiktok.com')) {
    return { site: 'TikTok', loginUrl: 'https://www.tiktok.com/login' };
  }
  if (lower.includes('youtube.com') || lower.includes('youtu.be')) {
    return { site: 'YouTube', loginUrl: 'https://accounts.google.com/ServiceLogin?service=youtube' };
  }
  try {
    const parsed = new URL(url);
    return { site: parsed.hostname.replace(/^www\./, ''), loginUrl: `${parsed.origin}` };
  } catch {
    return { site: 'this site', loginUrl: 'https://x.com/i/flow/login' };
  }
}

export function friendlyErrorSummary(rawError?: string, site?: string): string {
  if (!rawError) return 'Could not save this link right now. Try again in a moment.';
  if (isAuthRequiredError(rawError)) {
    return `Only people signed in to ${site || 'this site'} can see this. Sign in once and Siphon remembers.`;
  }
  if (/private|unavailable|removed|deleted|404/i.test(rawError)) {
    return 'This video was removed or made private by its creator.';
  }
  if (/drm|widevine|encrypted|netflix|disney/i.test(rawError)) {
    return 'This video is locked by the streaming service and cannot be saved.';
  }
  if (/network|enotfound|econnrefused|timeout|fetch/i.test(rawError)) {
    return 'Connection dropped while saving. Check your internet and try again.';
  }
  if (/geo|region|country/i.test(rawError)) {
    return 'This video is blocked in your country.';
  }
  return rawError.length > 140 ? `${rawError.slice(0, 137)}...` : rawError;
}

export function detectVisitorOs(): 'windows' | 'mac' | 'linux' {
  if (typeof navigator === 'undefined') return 'windows';
  const ua = `${navigator.userAgent} ${navigator.platform || ''}`.toLowerCase();
  if (/mac os|macintosh|macintel/.test(ua) && !/iphone|ipad|ipod/.test(ua)) return 'mac';
  if (/linux|x11/.test(ua) && !/android/.test(ua)) return 'linux';
  return 'windows';
}

export function formatFriendlyEta(etaSeconds?: number, phaseLabel?: string): string {
  if (etaSeconds !== undefined && Number.isFinite(etaSeconds) && etaSeconds > 0) {
    if (etaSeconds < 60) {
      const s = Math.max(1, Math.ceil(etaSeconds));
      return `${s} second${s === 1 ? '' : 's'} left`;
    }
    const mins = Math.ceil(etaSeconds / 60);
    return `${mins} minute${mins === 1 ? '' : 's'} left`;
  }
  if (!phaseLabel) return 'Starting...';
  if (/mux|merg/i.test(phaseLabel)) return 'Finishing up...';
  if (/split/i.test(phaseLabel)) return 'Splitting video and sound...';
  if (/resolv|prob|scan/i.test(phaseLabel)) return 'Checking link...';
  if (/queued/i.test(phaseLabel)) return 'Waiting in line...';
  return 'Saving...';
}
