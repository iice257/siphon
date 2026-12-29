import { describe, expect, it } from 'vitest';
import {
  checkLink,
  formatFriendlyEta,
  friendlyErrorSummary,
  getSignInSiteInfo,
  isAuthRequiredError,
} from '../shared/linkCheck';

describe('shared/linkCheck pre-flight link classifier', () => {
  it('classifies empty input cleanly', () => {
    const v = checkLink('   ', { hasDesktopEngine: false });
    expect(v.kind).toBe('empty');
    expect(v.tone).toBe('empty');
    expect(v.headline).toBe('Save any video or song');
    expect(v.paintLevel).toBe(26);
  });

  it('flags non-URL text as bad (red)', () => {
    const v = checkLink('my favourite song', { hasDesktopEngine: false });
    expect(v.kind).toBe('bad');
    expect(v.tone).toBe('bad');
    expect(v.headline).toBe("That isn't a link");
    expect(v.paintLevel).toBe(10);
  });

  it('blocks DRM streaming sites immediately even on desktop', () => {
    for (const [url, site] of [
      ['https://www.netflix.com/watch/80100172', 'Netflix'],
      ['https://www.disneyplus.com/video/123', 'Disney+'],
      ['https://www.primevideo.com/detail/xyz', 'Prime Video'],
      ['https://www.hulu.com/watch/abc', 'Hulu'],
    ]) {
      const v = checkLink(url, { hasDesktopEngine: true });
      expect(v.kind).toBe('never');
      expect(v.tone).toBe('bad');
      expect(v.site).toBe(site);
      expect(v.headline).toBe(`${site} can't be saved`);
    }
  });

  it('marks standalone cloud sites as ok on web without PC', () => {
    const tikTok = checkLink('https://www.tiktok.com/@someone/video/7301', {
      hasDesktopEngine: false,
    });
    expect(tikTok.kind).toBe('ok');
    expect(tikTok.route).toBe('cloud');
    expect(tikTok.site).toBe('TikTok');

    const spotify = checkLink('https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC', {
      hasDesktopEngine: false,
    });
    expect(spotify.kind).toBe('ok');
    expect(spotify.what).toBe('song');
    expect(spotify.subtext).toContain('SoundCloud');
  });

  it('routes YouTube to pc on web, and ok on desktop or linked PC', () => {
    const webYt = checkLink('https://www.youtube.com/watch?v=dQw4w9WgXcQ', {
      hasDesktopEngine: false,
    });
    expect(webYt.kind).toBe('pc');
    expect(webYt.route).toBe('pc');
    expect(webYt.headline).toBe('This video needs your PC');

    const deskYt = checkLink('https://www.youtube.com/watch?v=dQw4w9WgXcQ', {
      hasDesktopEngine: true,
    });
    expect(deskYt.kind).toBe('ok');
    expect(deskYt.route).toBe('desktop');
  });

  it('handles direct video/audio files standalone on web', () => {
    const mp4 = checkLink('https://example.com/clips/sunset.mp4', { hasDesktopEngine: false });
    expect(mp4.kind).toBe('ok');
    expect(mp4.route).toBe('direct');
    expect(mp4.file).toBe('sunset.mp4');
    expect(mp4.what).toBe('video');

    const mp3 = checkLink('https://example.com/audio/track.mp3', { hasDesktopEngine: false });
    expect(mp3.kind).toBe('ok');
    expect(mp3.what).toBe('song');
  });

  it('extracts URLs embedded inside copied share captions', () => {
    const shared = checkLink('Check out this video https://x.com/user/status/123456', {
      hasDesktopEngine: false,
    });
    expect(shared.kind).toBe('ok');
    expect(shared.site).toBe('X');
  });

  it('detects sign-in errors and produces friendly copy & ETA', () => {
    expect(isAuthRequiredError('ERROR: Sign in to confirm your age')).toBe(true);
    expect(isAuthRequiredError('HTTP 404 Not Found')).toBe(false);
    expect(getSignInSiteInfo('https://x.com/i/status/1').site).toBe('X');
    expect(friendlyErrorSummary('HTTP 403 sign in required', 'X')).toContain('Sign in once');
    expect(formatFriendlyEta(14)).toBe('14 seconds left');
    expect(formatFriendlyEta(1)).toBe('1 second left');
    expect(formatFriendlyEta(125)).toBe('3 minutes left');
  });
});
