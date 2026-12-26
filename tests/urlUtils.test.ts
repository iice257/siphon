import { describe, expect, it } from 'vitest';
import {
  canonicalizeUrl,
  classifyMediaContentType,
  classifyPlatform,
  extractUrlsFromText,
  isDirectMediaUrl,
  normalizeSocialUrl,
  parseClipTimestamp,
  sanitizeFilename,
  scoreCandidateLink,
} from '../shared/urlUtils';

describe('urlUtils', () => {
  it('extracts URLs from single links, multi-line lists, and messy social share copy', () => {
    const raw = `
      Look at this clip!! https://vm.tiktok.com/ZM6test123/!
      Also check https://x.com/user/status/123456789?s=20&t=abc,
      and direct video: https://cdn.example.com/media/demo.mp4?token=xyz999.
      Duplicate: https://vm.tiktok.com/ZM6test123/
    `;
    const urls = extractUrlsFromText(raw);
    expect(urls).toEqual([
      'https://vm.tiktok.com/ZM6test123/',
      'https://x.com/user/status/123456789?s=20&t=abc',
      'https://cdn.example.com/media/demo.mp4?token=xyz999',
    ]);
  });

  it('canonicalizes social domains and strips analytics params while preserving media IDs & tokens', () => {
    expect(canonicalizeUrl('https://vxtwitter.com/alice/status/999?s=20&utm_source=share')).toBe(
      'https://x.com/alice/status/999'
    );
    expect(canonicalizeUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ&si=track123')).toBe(
      'https://youtube.com/watch?v=dQw4w9WgXcQ'
    );
    expect(canonicalizeUrl('https://cdn.site.com/v.mp4?token=keepme&utm_medium=web')).toBe(
      'https://cdn.site.com/v.mp4?token=keepme'
    );
    expect(normalizeSocialUrl('https://fxtwitter.com/dev/status/42')).toBe(
      'https://x.com/dev/status/42'
    );
  });

  it('detects direct video, audio, HLS, and DASH URLs & Content-Types', () => {
    expect(isDirectMediaUrl('https://cdn.example.com/clip.mp4?sig=1')).toEqual({
      isDirect: true,
      kind: 'video',
      ext: 'mp4',
    });
    expect(isDirectMediaUrl('https://stream.example.com/live/master.m3u8')).toEqual({
      isDirect: true,
      kind: 'hls',
      ext: 'm3u8',
    });
    expect(isDirectMediaUrl('https://cdn.example.com/track.wav')).toEqual({
      isDirect: true,
      kind: 'audio',
      ext: 'wav',
    });
    expect(isDirectMediaUrl('https://example.com/blog/post')).toEqual({
      isDirect: false,
      kind: null,
      ext: null,
    });
    expect(classifyMediaContentType('application/vnd.apple.mpegurl; charset=utf-8').kind).toBe('hls');
    expect(classifyMediaContentType('video/mp4').ext).toBe('mp4');
    expect(classifyMediaContentType('text/html; charset=utf-8').isDirect).toBe(false);
  });

  it('classifies major social, video, and music platforms cleanly and expands Spotify URIs', () => {
    expect(classifyPlatform('https://x.com/user/status/1')).toBe('X');
    expect(classifyPlatform('https://vm.tiktok.com/ZM123/')).toBe('TikTok');
    expect(classifyPlatform('https://youtu.be/abc123')).toBe('YouTube');
    expect(classifyPlatform('https://music.youtube.com/watch?v=abc123')).toBe('YouTube Music');
    expect(classifyPlatform('https://open.spotify.com/track/4cOdK2wGLETKBW3PvgPWqT')).toBe('Spotify');
    expect(classifyPlatform('https://music.apple.com/us/album/example/123')).toBe('Apple Music');
    expect(classifyPlatform('https://artist.bandcamp.com/track/song')).toBe('Bandcamp');
    expect(classifyPlatform('https://cdn.site.com/song.mp3')).toBe('Direct Audio');
    expect(classifyPlatform('https://www.instagram.com/reel/xyz/')).toBe('Instagram');

    expect(extractUrlsFromText('Play this: spotify:track:4cOdK2wGLETKBW3PvgPWqT')).toEqual([
      'https://open.spotify.com/track/4cOdK2wGLETKBW3PvgPWqT',
    ]);
  });

  it('scores 1-hop video candidates high and rejects static assets / utility pages', () => {
    const base = 'https://curated.example.com/feed';
    expect(scoreCandidateLink('https://cdn.example.com/a.mp4', 'Download', base)).toBe(100);
    expect(scoreCandidateLink('https://curated.example.com/watch/video-1', 'Watch clip', base)).toBeGreaterThan(50);
    expect(scoreCandidateLink('https://x.com/foo/status/1234', 'Source tweet', base)).toBeGreaterThan(50);
    expect(scoreCandidateLink('https://curated.example.com/privacy', 'Privacy Policy', base)).toBeLessThan(0);
    expect(scoreCandidateLink('https://curated.example.com/styles.css', '', base)).toBeLessThan(0);
    expect(scoreCandidateLink('mailto:test@example.com', 'Email', base)).toBeLessThan(0);
  });

  it('sanitizes filenames safely for Windows filesystems', () => {
    expect(sanitizeFilename('My <Cool>: Video? / Part*1...')).toBe('My Cool Video Part 1');
    expect(sanitizeFilename('CON')).toBe('CON_file');
    expect(sanitizeFilename('   ')).toBe('video');
  });

  it('parses flexible clip trim timestamps (SS, MM:SS, HH:MM:SS)', () => {
    expect(parseClipTimestamp('42')).toBe(42);
    expect(parseClipTimestamp('1:15')).toBe(75);
    expect(parseClipTimestamp('01:02:30')).toBe(3750);
    expect(parseClipTimestamp('  ')).toBeNull();
    expect(parseClipTimestamp('invalid')).toBeNull();
  });
});
