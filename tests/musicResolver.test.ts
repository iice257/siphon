import { describe, expect, it } from 'vitest';
import { parseSpotifyUrl, resolveSpotifyMedia } from '../electron/main/musicResolver';

describe('Music & Audio Platform Resolution (Spotify / YouTube Music)', () => {
  it('parses Spotify track, album, playlist, intl, and embed URLs', () => {
    expect(parseSpotifyUrl('https://open.spotify.com/track/4cOdK2wGLETKBW3PvgPWqT?si=abc')).toEqual({
      kind: 'track',
      id: '4cOdK2wGLETKBW3PvgPWqT',
    });
    expect(parseSpotifyUrl('https://open.spotify.com/intl-en/playlist/37i9dQZF1DXcBWIGoYBM5M')).toEqual({
      kind: 'playlist',
      id: '37i9dQZF1DXcBWIGoYBM5M',
    });
    expect(parseSpotifyUrl('https://open.spotify.com/album/1DFixLWuPkv3KT3TnV35m3')).toEqual({
      kind: 'album',
      id: '1DFixLWuPkv3KT3TnV35m3',
    });
    expect(parseSpotifyUrl('https://example.com/track/123')).toBeNull();
  });

  it('resolves a live Spotify track to clean metadata + duration-matched YouTube Music audio URL', async () => {
    const ctrl = new AbortController();
    const logs: string[] = [];
    const items = await resolveSpotifyMedia(
      'https://open.spotify.com/track/4cOdK2wGLETKBW3PvgPWqT',
      ctrl.signal,
      (m) => logs.push(m)
    );

    expect(items).toHaveLength(1);
    expect(items[0].platform).toBe('Spotify');
    expect(items[0].isAudioOnly).toBe(true);
    expect(items[0].title.toLowerCase()).toContain('rick astley');
    expect(items[0].title.toLowerCase()).toContain('never gonna give you up');
    expect(items[0].thumbnail).toContain('spotifycdn.com');
    expect(items[0].duration).toBeGreaterThan(200);
    expect(items[0].downloadUrl).toMatch(/youtube\.com\/watch\?v=/i);
  }, 25_000);

  it('resolves a live Spotify playlist instantly into multi-track picker items', async () => {
    const ctrl = new AbortController();
    const items = await resolveSpotifyMedia(
      'https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M',
      ctrl.signal,
      () => {}
    );

    expect(items.length).toBeGreaterThan(10);
    expect(items[0].platform).toBe('Spotify');
    expect(items[0].isAudioOnly).toBe(true);
    expect(items[0].isPlaylistEntry).toBe(true);
    expect(items[0].downloadUrl.startsWith('siphon-music-match://')).toBe(true);
  }, 15_000);
});
