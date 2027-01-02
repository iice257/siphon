import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
// @ts-expect-error ESM server file without separate .d.ts
import { createCloudServer, isPrivateIp, signProxyToken, verifyProxyToken } from '../server/index.mjs';

describe('server/index.mjs Siphon Cloud Backend', () => {
  let server: ReturnType<typeof createCloudServer>;
  let baseUrl = '';

  beforeAll(async () => {
    server = createCloudServer({
      secret: 'test-secret-key-for-vitest',
      resolveImpl: async (target: string, mode: string) => {
        if (target.includes('hls-sample')) {
          return {
            title: 'Pink Neon',
            extractor_key: 'Soundcloud',
            duration: 185,
            url: 'https://cf-hls-media.sndcdn.com/playlist/123.m3u8',
            ext: 'mp3',
            protocol: 'm3u8_native',
            vcodec: 'none',
          };
        }
        return {
          title: 'Metaballs Test Clip',
          extractor_key: 'Twitter',
          duration: 12,
          url: 'https://video.twimg.com/ext_tw_video/123/pu/vid/sample.mp4',
          ext: mode === 'audio' ? 'm4a' : 'mp4',
          protocol: 'https',
          filesize: 4_200_000,
        };
      },
    });
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => {
        const addr = server.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('responds cleanly on /health', async () => {
    const res = await fetch(`${baseUrl}/health`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(body.service).toBe('siphon-cloud');
  });

  it('registers and claims 6-character pairing codes', async () => {
    const reg = await fetch(`${baseUrl}/api/pair/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        bridgeUrl: 'https://example-tunnel.trycloudflare.com',
        token: 'abcdef1234567890abcdef1234567890',
      }),
    });
    expect(reg.status).toBe(200);
    const { code } = await reg.json();
    expect(code).toMatch(/^[2-9A-HJ-NP-Z]{6}$/);

    const claim = await fetch(`${baseUrl}/api/pair/claim`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: code.toLowerCase() }),
    });
    expect(claim.status).toBe(200);
    const claimed = await claim.json();
    expect(claimed.bridgeUrl).toBe('https://example-tunnel.trycloudflare.com');
    expect(claimed.token).toBe('abcdef1234567890abcdef1234567890');
  });

  it('rejects DRM sites and flags YouTube as pc_required', async () => {
    const netflix = await fetch(`${baseUrl}/api/resolve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: 'https://www.netflix.com/watch/80100172' }),
    });
    const nfBody = await netflix.json();
    expect(nfBody.status).toBe('locked');
    expect(nfBody.site).toBe('Netflix');

    const yt = await fetch(`${baseUrl}/api/resolve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' }),
    });
    const ytBody = await yt.json();
    expect(ytBody.status).toBe('pc_required');
    expect(ytBody.site).toBe('YouTube');
  });

  it('resolves direct-proxy and HLS streams with signed tokens', async () => {
    const xRes = await fetch(`${baseUrl}/api/resolve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: 'https://x.com/user/status/999', mode: 'video' }),
    });
    const xBody = await xRes.json();
    expect(xBody.status).toBe('ok');
    expect(xBody.delivery).toBe('proxy');
    expect(xBody.proxyPath).toMatch(/^\/api\/proxy\?token=/);

    const scRes = await fetch(`${baseUrl}/api/resolve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: 'https://soundcloud.com/artist/hls-sample', mode: 'audio' }),
    });
    const scBody = await scRes.json();
    expect(scBody.status).toBe('ok');
    expect(scBody.delivery).toBe('hls');
    expect(scBody.hlsProxyPrefix).toMatch(/^\/api\/proxy\?token=/);
  });

  it('blocks private/SSRF targets and verifies HMAC tokens', async () => {
    expect(isPrivateIp('127.0.0.1')).toBe(true);
    expect(isPrivateIp('10.0.0.5')).toBe(true);
    expect(isPrivateIp('169.254.169.254')).toBe(true);
    expect(isPrivateIp('192.168.1.1')).toBe(true);
    expect(isPrivateIp('1.1.1.1')).toBe(false);

    const tok = signProxyToken({ url: 'https://example.com/a.mp4', exp: Date.now() + 60_000 }, 'k');
    expect(verifyProxyToken(tok, 'k')?.url).toBe('https://example.com/a.mp4');
    expect(verifyProxyToken(tok, 'wrong-key')).toBeNull();

    const expired = signProxyToken({ url: 'https://example.com/a.mp4', exp: Date.now() - 10 }, 'k');
    expect(verifyProxyToken(expired, 'k')).toBeNull();

    const ssrf = await fetch(`${baseUrl}/api/resolve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: 'http://169.254.169.254/latest/meta-data/' }),
    });
    expect(ssrf.status).toBe(500);
  });
});
