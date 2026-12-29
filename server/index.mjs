/**
 * Siphon Cloud Server (multi-arch Docker: ARM64 + x64, zero npm dependencies).
 *
 * Hosting note for maintainers/agents:
 * - #1 permanent target when free PaaS usage limits or sleep/cold-start caps hit:
 *   Oracle Cloud Always Free Ampere A1 (4 OCPU / 24 GB RAM / 10 TB egress, $0 forever).
 *   Migrate with zero code changes via `server/deploy-oracle.sh` + DNS A record flip.
 * - Card-free interim PaaS hosts (Render / Koyeb / HF Spaces) run the exact same
 *   `server/Dockerfile` using `process.env.PORT` and `GET /health`.
 */
import http from 'node:http';
import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import net from 'node:net';
import { execFile } from 'node:child_process';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const PORT = Number(process.env.PORT || 8787);
const HOST = process.env.HOST || '0.0.0.0';
const ALLOWED_ORIGIN = process.env.CORS_ORIGIN || '*';
const PROXY_SECRET =
  process.env.SIPHON_PROXY_SECRET || crypto.randomBytes(32).toString('hex');
const MAX_PROXY_BYTES = Number(process.env.MAX_PROXY_BYTES || 260 * 1024 * 1024); // 260 MB
const PAIR_TTL_MS = 24 * 60 * 60 * 1000;
const PAIR_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'; // Omits 0,1,I,L,O

const DRM_HOSTS = [
  [/netflix\./i, 'Netflix'],
  [/disneyplus\./i, 'Disney+'],
  [/primevideo\.|amazon\.[^/]+\/gp\/video/i, 'Prime Video'],
  [/hulu\./i, 'Hulu'],
  [/max\.com|hbomax\./i, 'Max'],
  [/peacocktv\./i, 'Peacock'],
  [/paramountplus\./i, 'Paramount+'],
  [/tv\.apple\.com/i, 'Apple TV+'],
];

const PC_REQUIRED_HOSTS = [
  [/youtube\.com|youtu\.be|music\.youtube\.com/i, 'YouTube'],
];

const pairCodes = new Map();
const rateBuckets = new Map();

function checkRateLimit(bucketKey, maxHits, windowMs) {
  const now = Date.now();
  let entry = rateBuckets.get(bucketKey);
  if (!entry || now > entry.resetAt) {
    entry = { count: 0, resetAt: now + windowMs };
    rateBuckets.set(bucketKey, entry);
  }
  entry.count++;
  if (rateBuckets.size > 5000) {
    for (const [k, v] of rateBuckets) {
      if (now > v.resetAt) rateBuckets.delete(k);
    }
  }
  return entry.count <= maxHits;
}

function getClientIp(req) {
  const xff = req.headers['x-forwarded-for'];
  if (typeof xff === 'string' && xff.trim()) {
    return xff.split(',')[0].trim();
  }
  return req.socket?.remoteAddress || 'unknown';
}

export function isPrivateIp(ip) {
  const clean = ip.replace(/^::ffff:/i, '');
  if (clean === '::1' || clean === '::' || clean.startsWith('fe80:') || clean.startsWith('fc') || clean.startsWith('fd')) {
    return true;
  }
  if (net.isIPv4(clean)) {
    const parts = clean.split('.').map(Number);
    const [a, b] = parts;
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    return false;
  }
  return false;
}

export async function assertSafePublicUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('Invalid URL');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only http and https URLs are allowed');
  }
  const host = parsed.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    throw new Error('Local addresses are not allowed');
  }
  if (net.isIP(host)) {
    if (isPrivateIp(host)) throw new Error('Private IP addresses are not allowed');
    return parsed;
  }
  const records = await dns.lookup(host, { all: true }).catch(() => []);
  for (const r of records) {
    if (isPrivateIp(r.address)) {
      throw new Error('Target resolves to a private network address');
    }
  }
  return parsed;
}

export function signProxyToken(payload, secret = PROXY_SECRET) {
  const data = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(data).digest('base64url');
  return `${data}.${sig}`;
}

export function verifyProxyToken(token, secret = PROXY_SECRET) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [data, sig] = parts;
  const expected = crypto.createHmac('sha256', secret).update(data).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(data, 'base64url').toString('utf8'));
    if (parsed.exp && Date.now() > parsed.exp) return null;
    return parsed;
  } catch {
    return null;
  }
}

function generatePairCode() {
  const bytes = crypto.randomBytes(6);
  let out = '';
  for (let i = 0; i < 6; i++) {
    out += PAIR_ALPHABET[bytes[i] % PAIR_ALPHABET.length];
  }
  return out;
}

function setCorsHeaders(res) {
  res.setHeader('Access-Control-Allow-Origin', ALLOWED_ORIGIN);
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, Range');
  res.setHeader('Access-Control-Expose-Headers', 'Content-Length, Content-Range, Content-Disposition');
}

function sendJson(res, status, obj) {
  setCorsHeaders(res);
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(obj));
}

async function readJsonBody(req, maxBytes = 64 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxBytes) throw new Error('Request body too large');
    chunks.push(chunk);
  }
  const text = Buffer.concat(chunks).toString('utf8').trim();
  return text ? JSON.parse(text) : {};
}

function sanitizeFilename(raw, fallback = 'siphon-media') {
  return (
    String(raw || fallback)
      .replace(/[<>:"/\\|?*\x00-\x1F]+/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 90) || fallback
  );
}

async function resolveSpotifyQuery(spotifyUrl) {
  try {
    const oembedUrl = `https://open.spotify.com/oembed?url=${encodeURIComponent(spotifyUrl)}`;
    const res = await fetch(oembedUrl, {
      headers: { 'User-Agent': 'Mozilla/5.0' },
      signal: AbortSignal.timeout(8000),
    });
    if (res.ok) {
      const json = await res.json();
      if (json?.title) return { title: String(json.title), thumbnail: json.thumbnail_url };
    }
  } catch {
    // ignore
  }
  try {
    const htmlRes = await fetch(spotifyUrl, {
      headers: { 'User-Agent': 'Mozilla/5.0' },
      signal: AbortSignal.timeout(8000),
    });
    if (htmlRes.ok) {
      const html = await htmlRes.text();
      const titleMatch = html.match(/<title>([^<]+)<\/title>/i);
      if (titleMatch?.[1]) {
        const cleaned = titleMatch[1]
          .replace(/\s*\|\s*Spotify.*$/i, '')
          .replace(/\s*-\s*song and lyrics by\s+/i, ' - ')
          .trim();
        if (cleaned) return { title: cleaned };
      }
    }
  } catch {
    // ignore
  }
  return null;
}

async function runYtDlpJson(target, mode) {
  const formatSelector =
    mode === 'audio'
      ? 'bestaudio[ext=m4a]/bestaudio[ext=mp3]/bestaudio/best'
      : 'best[ext=mp4][vcodec!=none][acodec!=none]/best[vcodec!=none][acodec!=none]/best';

  const baseArgs = [
    '--dump-single-json',
    '--no-warnings',
    '--no-playlist',
    '--socket-timeout',
    '15',
    '-f',
    formatSelector,
    target,
  ];

  // Try with Chrome TLS impersonation first (essential for TikTok/Instagram), fall back cleanly
  for (const extra of [['--impersonate', 'chrome'], []]) {
    try {
      const { stdout } = await execFileAsync('yt-dlp', [...extra, ...baseArgs], {
        timeout: 28_000,
        maxBuffer: 12 * 1024 * 1024,
      });
      const trimmed = stdout.trim();
      if (trimmed) return JSON.parse(trimmed);
    } catch (err) {
      if (extra.length === 0) throw err;
    }
  }
  throw new Error('Could not resolve media link');
}

function pickBestFormat(info, mode) {
  if (info.url && (!info.requested_formats || info.requested_formats.length <= 1)) {
    return {
      url: info.url,
      ext: info.ext || (mode === 'audio' ? 'm4a' : 'mp4'),
      protocol: info.protocol || '',
      filesize: info.filesize || info.filesize_approx,
      headers: info.http_headers || {},
      isAudioOnly: mode === 'audio' || info.vcodec === 'none',
    };
  }
  const formats = Array.isArray(info.formats) ? info.formats : [];
  if (mode === 'audio') {
    const audioFmts = formats
      .filter((f) => f.url && f.acodec && f.acodec !== 'none' && (!f.vcodec || f.vcodec === 'none'))
      .sort((a, b) => (b.abr || b.tbr || 0) - (a.abr || a.tbr || 0));
    if (audioFmts[0]) {
      return {
        url: audioFmts[0].url,
        ext: audioFmts[0].ext || 'm4a',
        protocol: audioFmts[0].protocol || '',
        filesize: audioFmts[0].filesize || audioFmts[0].filesize_approx,
        headers: audioFmts[0].http_headers || info.http_headers || {},
        isAudioOnly: true,
      };
    }
  }
  const muxed = formats
    .filter((f) => f.url && f.vcodec && f.vcodec !== 'none' && f.acodec && f.acodec !== 'none')
    .sort((a, b) => (b.height || 0) - (a.height || 0) || (b.tbr || 0) - (a.tbr || 0));
  const chosen = muxed[0] || formats.find((f) => f.url);
  if (!chosen) return null;
  return {
    url: chosen.url,
    ext: chosen.ext || 'mp4',
    protocol: chosen.protocol || '',
    filesize: chosen.filesize || chosen.filesize_approx,
    headers: chosen.http_headers || info.http_headers || {},
    isAudioOnly: chosen.vcodec === 'none',
  };
}

let cachedYtDlpVersion = 'unknown';
execFileAsync('yt-dlp', ['--version'], { timeout: 5000 })
  .then(({ stdout }) => {
    cachedYtDlpVersion = stdout.trim() || 'unknown';
  })
  .catch(() => {});

export function createCloudServer(opts = {}) {
  const secret = opts.secret || PROXY_SECRET;
  const resolveImpl = opts.resolveImpl || runYtDlpJson;
  const startedAt = Date.now();

  return http.createServer(async (req, res) => {
    try {
      setCorsHeaders(res);
      if (req.method === 'OPTIONS') {
        res.statusCode = 204;
        res.end();
        return;
      }

      const reqUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
      const pathname = reqUrl.pathname;
      const clientIp = getClientIp(req);

      // 1. Health check
      if (req.method === 'GET' && pathname === '/health') {
        return sendJson(res, 200, {
          ok: true,
          service: 'siphon-cloud',
          ytDlp: cachedYtDlpVersion,
          uptimeSec: Math.round((Date.now() - startedAt) / 1000),
          activePairCodes: pairCodes.size,
        });
      }

      // 2. Register 6-char pairing code from desktop Siphon
      if (req.method === 'POST' && pathname === '/api/pair/register') {
        if (!checkRateLimit(`pair-reg:${clientIp}`, 25, 10 * 60 * 1000)) {
          return sendJson(res, 429, { error: 'Too many pairing requests. Wait a moment.' });
        }
        const body = await readJsonBody(req);
        const bridgeUrl = String(body.bridgeUrl || '').trim().replace(/\/+$/, '');
        const token = String(body.token || '').trim();
        if (!/^https:\/\/[a-z0-9.-]+/i.test(bridgeUrl) || token.length < 12) {
          return sendJson(res, 400, { error: 'Valid https bridgeUrl and token are required.' });
        }
        // Clean expired entries
        const now = Date.now();
        for (const [k, v] of pairCodes) {
          if (now > v.exp) pairCodes.delete(k);
        }
        let code = generatePairCode();
        while (pairCodes.has(code)) code = generatePairCode();
        pairCodes.set(code, { bridgeUrl, token, exp: now + PAIR_TTL_MS });
        return sendJson(res, 200, { code, expiresInSec: Math.round(PAIR_TTL_MS / 1000) });
      }

      // 3. Claim 6-char pairing code from phone / iPad
      if (req.method === 'POST' && pathname === '/api/pair/claim') {
        if (!checkRateLimit(`pair-claim:${clientIp}`, 12, 5 * 60 * 1000)) {
          return sendJson(res, 429, { error: 'Too many attempts. Wait 5 minutes and try again.' });
        }
        const body = await readJsonBody(req);
        const code = String(body.code || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
        const entry = pairCodes.get(code);
        if (!entry || Date.now() > entry.exp) {
          pairCodes.delete(code);
          return sendJson(res, 404, { error: 'That code expired or was mistyped.' });
        }
        return sendJson(res, 200, { bridgeUrl: entry.bridgeUrl, token: entry.token });
      }

      // 4. Resolve a video/song URL on the cloud server
      if (req.method === 'POST' && pathname === '/api/resolve') {
        if (!checkRateLimit(`resolve:${clientIp}`, 35, 5 * 60 * 1000)) {
          return sendJson(res, 429, {
            status: 'error',
            message: 'Too many downloads in a short time. Wait a minute and try again.',
          });
        }
        const body = await readJsonBody(req);
        const rawUrl = String(body.url || '').trim();
        const mode = body.mode === 'audio' ? 'audio' : 'video';
        if (!rawUrl) {
          return sendJson(res, 400, { status: 'error', message: 'Missing URL.' });
        }

        const parsed = await assertSafePublicUrl(rawUrl);
        const hostPath = `${parsed.hostname.replace(/^www\./i, '')}${parsed.pathname}`;

        const drm = DRM_HOSTS.find(([re]) => re.test(hostPath));
        if (drm) {
          return sendJson(res, 200, {
            status: 'locked',
            site: drm[1],
            message: `${drm[1]} locks its videos and cannot be saved.`,
          });
        }

        if (process.env.ALLOW_YOUTUBE !== '1') {
          const pcOnly = PC_REQUIRED_HOSTS.find(([re]) => re.test(hostPath));
          if (pcOnly) {
            return sendJson(res, 200, {
              status: 'pc_required',
              site: pcOnly[1],
              message: `${pcOnly[1]} only sends videos to a home connection. Link your PC once and it saves here.`,
            });
          }
        }

        let ytTarget = parsed.toString();
        let effectiveMode = mode;
        let siteOverride = null;
        let thumbOverride = null;

        // Spotify -> resolve title and match on SoundCloud cleanly
        if (/spotify\.|spoti\.fi/i.test(parsed.hostname)) {
          const meta = await resolveSpotifyQuery(ytTarget);
          if (!meta?.title) {
            return sendJson(res, 200, {
              status: 'pc_required',
              site: 'Spotify',
              message: 'Could not read that Spotify track from the cloud. Link your PC to save it.',
            });
          }
          ytTarget = `scsearch1:${meta.title}`;
          effectiveMode = 'audio';
          siteOverride = 'Spotify';
          thumbOverride = meta.thumbnail || null;
        }

        let info;
        try {
          info = await resolveImpl(ytTarget, effectiveMode);
        } catch (err) {
          const errMsg = err instanceof Error ? err.message : String(err);
          if (/sign in|bot|confirm|login|cookies|403|429/i.test(errMsg)) {
            return sendJson(res, 200, {
              status: 'pc_required',
              message: 'This site requires your home PC connection. Link your PC once to save it.',
            });
          }
          return sendJson(res, 200, {
            status: 'error',
            message: 'Could not find a downloadable video or song at that link.',
          });
        }

        // Unwrap search results (e.g. scsearch1)
        const entry = Array.isArray(info?.entries) && info.entries[0] ? info.entries[0] : info;
        const picked = pickBestFormat(entry, effectiveMode);
        if (!picked?.url) {
          return sendJson(res, 200, {
            status: 'error',
            message: 'No playable stream was returned for that link.',
          });
        }

        const title = sanitizeFilename(entry.title || 'Siphon Media');
        const ext = picked.ext || (picked.isAudioOnly ? 'm4a' : 'mp4');
        const filename = `${title}.${ext}`;
        const isHls =
          /m3u8/i.test(picked.protocol) ||
          /\.m3u8(\?|$)/i.test(picked.url);

        const exp = Date.now() + 15 * 60 * 1000;
        const pickedUrlObj = new URL(picked.url);

        if (isHls) {
          // Sign an HLS segment proxy token locked to the media CDN root domain
          const rootHost = pickedUrlObj.hostname.split('.').slice(-2).join('.');
          const hlsToken = signProxyToken(
            {
              kind: 'hls',
              allowDomain: rootHost,
              headers: {
                'User-Agent': picked.headers?.['User-Agent'] || 'Mozilla/5.0',
                ...(picked.headers?.Referer ? { Referer: picked.headers.Referer } : {}),
              },
              exp,
            },
            secret
          );

          return sendJson(res, 200, {
            status: 'ok',
            delivery: 'hls',
            title,
            site: siteOverride || entry.extractor_key || parsed.hostname.replace(/^www\./i, ''),
            duration: typeof entry.duration === 'number' ? entry.duration : undefined,
            thumbnail: thumbOverride || entry.thumbnail || undefined,
            filename,
            ext: picked.isAudioOnly ? 'mp3' : 'mp4',
            isAudioOnly: picked.isAudioOnly,
            hlsPlaylistUrl: picked.url,
            hlsProxyPrefix: `/api/proxy?token=${encodeURIComponent(hlsToken)}`,
          });
        }

        // Sign a single-target streaming proxy token (guarantees CORS + smooth browser progress bar)
        const proxyToken = signProxyToken(
          {
            kind: 'file',
            url: picked.url,
            filename,
            headers: {
              'User-Agent': picked.headers?.['User-Agent'] || 'Mozilla/5.0',
              ...(picked.headers?.Referer ? { Referer: picked.headers.Referer } : {}),
              ...(picked.headers?.Cookie ? { Cookie: picked.headers.Cookie } : {}),
            },
            exp,
          },
          secret
        );

        return sendJson(res, 200, {
          status: 'ok',
          delivery: 'proxy',
          title,
          site: siteOverride || entry.extractor_key || parsed.hostname.replace(/^www\./i, ''),
          duration: typeof entry.duration === 'number' ? entry.duration : undefined,
          thumbnail: thumbOverride || entry.thumbnail || undefined,
          filename,
          ext,
          isAudioOnly: picked.isAudioOnly,
          filesize: picked.filesize || undefined,
          proxyPath: `/api/proxy?token=${encodeURIComponent(proxyToken)}`,
        });
      }

      // 5. Signed zero-disk streaming proxy
      if (req.method === 'GET' && pathname === '/api/proxy') {
        const token = reqUrl.searchParams.get('token');
        const payload = verifyProxyToken(token, secret);
        if (!payload) {
          return sendJson(res, 401, { error: 'Invalid or expired download token.' });
        }

        let targetUrl = payload.url;
        if (payload.kind === 'hls') {
          targetUrl = reqUrl.searchParams.get('url') || '';
          const parsedSeg = await assertSafePublicUrl(targetUrl);
          if (
            payload.allowDomain &&
            !parsedSeg.hostname.endsWith(payload.allowDomain)
          ) {
            return sendJson(res, 403, { error: 'Segment host does not match signed stream.' });
          }
        } else {
          await assertSafePublicUrl(targetUrl);
        }

        const upstreamHeaders = { ...(payload.headers || {}) };
        if (req.headers.range) {
          upstreamHeaders.Range = req.headers.range;
        }

        const upstream = await fetch(targetUrl, {
          headers: upstreamHeaders,
          redirect: 'follow',
          signal: AbortSignal.timeout(45_000),
        });

        if (!upstream.ok && upstream.status !== 206) {
          return sendJson(res, 502, { error: `Upstream returned HTTP ${upstream.status}` });
        }

        const contentLen = Number(upstream.headers.get('content-length') || 0);
        if (contentLen > MAX_PROXY_BYTES) {
          return sendJson(res, 413, { error: 'File is larger than the cloud streaming limit.' });
        }

        res.statusCode = upstream.status;
        res.setHeader(
          'Content-Type',
          upstream.headers.get('content-type') || 'application/octet-stream'
        );
        if (contentLen > 0) res.setHeader('Content-Length', String(contentLen));
        if (upstream.headers.get('content-range')) {
          res.setHeader('Content-Range', upstream.headers.get('content-range'));
        }
        if (payload.filename) {
          const safeAscii = payload.filename.replace(/[^\x20-\x7E]/g, '_').replace(/"/g, '');
          res.setHeader(
            'Content-Disposition',
            `attachment; filename="${safeAscii}"; filename*=UTF-8''${encodeURIComponent(payload.filename)}`
          );
        }

        if (!upstream.body) {
          res.end();
          return;
        }
        await pipeline(Readable.fromWeb(upstream.body), res);
        return;
      }

      return sendJson(res, 404, { error: 'Not found' });
    } catch (err) {
      if (!res.headersSent) {
        return sendJson(res, 500, {
          error: err instanceof Error ? err.message : 'Internal server error',
        });
      }
      res.end();
    }
  });
}

// Start server when invoked directly (`node index.mjs`)
const isDirectRun =
  process.argv[1] &&
  import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop());

if (isDirectRun) {
  const server = createCloudServer();
  server.listen(PORT, HOST, () => {
    console.log(`[siphon-cloud] listening on http://${HOST}:${PORT} (yt-dlp: ${cachedYtDlpVersion})`);
  });
}
