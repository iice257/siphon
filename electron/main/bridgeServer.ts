import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import zlib from 'node:zlib';
import type { DownloadOptions, EnqueueItemRequest, ExtractionDepth } from '../../shared/types';
import type { EngineStore } from './store';

const MAX_BODY_BYTES = 256_000;
const REQUEST_TIMEOUT_MS = 10_000;
const HEADERS_TIMEOUT_MS = 5_000;
const KEEP_ALIVE_TIMEOUT_MS = 5_000;
const MAX_CONNECTIONS = 32;

class HttpError extends Error {
  public readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

interface SnapshotCacheEntry {
  revision: number;
  etag: string;
  jsonBuf: Buffer;
  gzipBuf: Buffer | null;
}

function matchesEtag(ifNoneMatch: string | string[] | undefined, etag: string): boolean {
  if (!ifNoneMatch) return false;
  const raw = Array.isArray(ifNoneMatch) ? ifNoneMatch.join(',') : ifNoneMatch;
  const trimmed = raw.trim();
  if (trimmed === etag || trimmed === '*') return true;
  return trimmed.split(',').some((part) => part.trim().replace(/^W\//, '') === etag);
}

function isValidEnqueueItem(entry: unknown): entry is EnqueueItemRequest {
  if (!entry || typeof entry !== 'object') return false;
  const rec = entry as Record<string, unknown>;
  if (!rec.item || typeof rec.item !== 'object') return false;
  if (!rec.options || typeof rec.options !== 'object') return false;
  const item = rec.item as Record<string, unknown>;
  return typeof item.downloadUrl === 'string' && item.downloadUrl.length > 0;
}

export class LocalBridgeServer {
  private server: http.Server | null = null;
  private engine: EngineStore;
  private activePort = 0;
  private snapshotCache: SnapshotCacheEntry | null = null;

  constructor(engine: EngineStore) {
    this.engine = engine;
  }

  public syncWithSettings(): void {
    const { bridgeEnabled, bridgePort } = this.engine.getSettings();
    if (!bridgeEnabled) {
      this.stop();
      return;
    }
    if (this.server && this.activePort === bridgePort) return;
    this.stop();
    this.start(bridgePort);
  }

  private getSnapshotEntry(revision: number, etag: string): SnapshotCacheEntry {
    if (this.snapshotCache && this.snapshotCache.revision === revision) {
      return this.snapshotCache;
    }
    const jsonBuf = Buffer.from(JSON.stringify(this.engine.getSnapshot()), 'utf8');
    const entry: SnapshotCacheEntry = {
      revision,
      etag,
      jsonBuf,
      gzipBuf: null,
    };
    this.snapshotCache = entry;
    return entry;
  }

  private start(port: number): void {
    const server = http.createServer(async (req, res) => {
      // Allow browser Vercel companion & localhost dev to connect (including Chromium PNA)
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Access-Control-Allow-Private-Network', 'true');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, If-None-Match');
      res.setHeader('Access-Control-Expose-Headers', 'ETag, Content-Disposition');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');

      if (req.method === 'OPTIONS') {
        if (!res.writableEnded && !res.destroyed) {
          res.writeHead(204);
          res.end();
        }
        return;
      }

      const url = new URL(req.url || '/', `http://127.0.0.1:${port}`);

      const sendJson = (
        status: number,
        body: unknown,
        extraHeaders?: Record<string, string>
      ) => {
        if (res.writableEnded || res.destroyed) return;
        const payload = Buffer.from(JSON.stringify(body), 'utf8');
        res.writeHead(status, {
          'Content-Type': 'application/json',
          'Content-Length': String(payload.length),
          ...extraHeaders,
        });
        res.end(payload);
      };

      if (url.pathname === '/api/health' && req.method === 'GET') {
        sendJson(200, {
          ok: true,
          app: 'Siphon',
          version: this.engine.getVersion(),
          activeDownloads: this.engine.getActiveCount(),
        });
        return;
      }

      // All other routes require the Siphon pairing token (Bearer header or ?token= for direct file downloads)
      const token = this.engine.getSettings().bridgeToken;
      const auth = req.headers.authorization || '';
      const queryToken = url.searchParams.get('token') || '';
      const isFileRoute = url.pathname.startsWith('/api/file/') && req.method === 'GET';
      const authorized =
        Boolean(token) && (auth === `Bearer ${token}` || (isFileRoute && queryToken === token));
      if (!authorized) {
        sendJson(401, { error: 'Invalid or missing Siphon bridge token.' });
        return;
      }

      try {
        if (isFileRoute) {
          const jobId = decodeURIComponent(url.pathname.slice('/api/file/'.length));
          const fileIndex = Math.max(0, Number(url.searchParams.get('index') || '0') || 0);
          const job = this.engine.getJobById(jobId);
          const filePath = job?.outputPaths?.[fileIndex] || (fileIndex === 0 ? job?.primaryFilePath : undefined);
          if (!job || !filePath || !fs.existsSync(filePath)) {
            sendJson(404, { error: 'File not found on desktop.' });
            return;
          }
          const stat = fs.statSync(filePath);
          const filename = path.basename(filePath).replace(/["\r\n]/g, '');
          const encodedName = encodeURIComponent(filename);
          const rangeHeader = req.headers.range;
          if (rangeHeader) {
            const m = /bytes=(\d+)-(\d*)/.exec(rangeHeader);
            if (m) {
              const start = Number(m[1]);
              const end = m[2] ? Math.min(stat.size - 1, Number(m[2])) : stat.size - 1;
              if (start <= end && start < stat.size) {
                res.writeHead(206, {
                  'Content-Type': 'application/octet-stream',
                  'Content-Length': String(end - start + 1),
                  'Content-Range': `bytes ${start}-${end}/${stat.size}`,
                  'Accept-Ranges': 'bytes',
                  'Content-Disposition': `attachment; filename="${filename}"; filename*=UTF-8''${encodedName}`,
                });
                const stream = fs.createReadStream(filePath, { start, end });
                stream.pipe(res);
                req.on('close', () => stream.destroy());
                return;
              }
            }
          }
          res.writeHead(200, {
            'Content-Type': 'application/octet-stream',
            'Content-Length': String(stat.size),
            'Accept-Ranges': 'bytes',
            'Content-Disposition': `attachment; filename="${filename}"; filename*=UTF-8''${encodedName}`,
          });
          const stream = fs.createReadStream(filePath);
          stream.pipe(res);
          req.on('close', () => stream.destroy());
          return;
        }

        if (url.pathname === '/api/snapshot' && req.method === 'GET') {
          const rev = this.engine.getRevision();
          const etag = `"rev-${rev}"`;

          if (matchesEtag(req.headers['if-none-match'], etag)) {
            if (!res.writableEnded && !res.destroyed) {
              res.writeHead(304, {
                ETag: etag,
                'Cache-Control': 'no-cache',
                Vary: 'Accept-Encoding',
              });
              res.end();
            }
            return;
          }

          const entry = this.getSnapshotEntry(rev, etag);
          if (res.writableEnded || res.destroyed) return;

          const acceptEncoding = String(req.headers['accept-encoding'] || '');
          if (/\bgzip\b/i.test(acceptEncoding)) {
            if (!entry.gzipBuf) {
              entry.gzipBuf = zlib.gzipSync(entry.jsonBuf);
            }
            res.writeHead(200, {
              'Content-Type': 'application/json',
              'Content-Encoding': 'gzip',
              'Content-Length': String(entry.gzipBuf.length),
              ETag: etag,
              'Cache-Control': 'no-cache',
              Vary: 'Accept-Encoding',
            });
            res.end(entry.gzipBuf);
          } else {
            res.writeHead(200, {
              'Content-Type': 'application/json',
              'Content-Length': String(entry.jsonBuf.length),
              ETag: etag,
              'Cache-Control': 'no-cache',
              Vary: 'Accept-Encoding',
            });
            res.end(entry.jsonBuf);
          }
          return;
        }

        const readBody = (): Promise<unknown> =>
          new Promise((resolve, reject) => {
            const declaredLen = Number(req.headers['content-length']);
            if (Number.isFinite(declaredLen) && declaredLen > MAX_BODY_BYTES) {
              reject(new HttpError(413, 'Payload too large'));
              return;
            }

            const chunks: Buffer[] = [];
            let totalBytes = 0;
            let settled = false;

            const cleanup = () => {
              req.off('data', onData);
              req.off('end', onEnd);
              req.off('error', onError);
            };

            const onData = (chunk: Buffer | string) => {
              if (settled) return;
              const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
              totalBytes += buf.length;
              if (totalBytes > MAX_BODY_BYTES) {
                settled = true;
                cleanup();
                reject(new HttpError(413, 'Payload too large'));
                return;
              }
              chunks.push(buf);
            };

            const onEnd = () => {
              if (settled) return;
              settled = true;
              cleanup();
              const raw = Buffer.concat(chunks, totalBytes).toString('utf8').trim();
              if (!raw) {
                resolve({});
                return;
              }
              try {
                resolve(JSON.parse(raw) as unknown);
              } catch {
                reject(new HttpError(400, 'Invalid JSON body'));
              }
            };

            const onError = (err: Error) => {
              if (settled) return;
              settled = true;
              cleanup();
              reject(err);
            };

            req.on('data', onData);
            req.on('end', onEnd);
            req.on('error', onError);
          });

        if (url.pathname === '/api/enqueue' && req.method === 'POST') {
          const parsed = await readBody();
          const rawItems = Array.isArray(parsed)
            ? parsed
            : parsed && typeof parsed === 'object' && Array.isArray((parsed as Record<string, unknown>).items)
              ? (parsed as { items: unknown[] }).items
              : null;

          if (!rawItems || !rawItems.every(isValidEnqueueItem)) {
            sendJson(400, { error: 'Expected an array of enqueue items.' });
            return;
          }

          const created = this.engine.enqueueItems(rawItems);
          sendJson(200, created);
          return;
        }

        if (url.pathname === '/api/grab' && req.method === 'POST') {
          const body = (await readBody()) as Record<string, unknown>;
          const result = await this.engine.quickGrab({
            input: String(body?.input || ''),
            options: body?.options as Partial<DownloadOptions> | undefined,
            fromSurface: 'bridge',
          });
          sendJson(200, result);
          return;
        }

        if (url.pathname === '/api/inspect' && req.method === 'POST') {
          const body = (await readBody()) as Record<string, unknown>;
          const batch = await this.engine.inspectInput(
            String(body?.input || ''),
            body?.depth as ExtractionDepth | undefined
          );
          sendJson(200, batch);
          return;
        }

        if (url.pathname.startsWith('/api/cancel/') && req.method === 'POST') {
          const id = decodeURIComponent(url.pathname.slice('/api/cancel/'.length));
          await this.engine.cancelJob(id);
          sendJson(200, { ok: true });
          return;
        }

        if (url.pathname.startsWith('/api/retry/') && req.method === 'POST') {
          const id = decodeURIComponent(url.pathname.slice('/api/retry/'.length));
          const body = (await readBody()) as { overrideOptions?: Partial<DownloadOptions> };
          this.engine.retryJob(id, body?.overrideOptions);
          sendJson(200, { ok: true });
          return;
        }

        if (url.pathname.startsWith('/api/remove/') && req.method === 'POST') {
          const id = decodeURIComponent(url.pathname.slice('/api/remove/'.length));
          this.engine.removeJob(id);
          sendJson(200, { ok: true });
          return;
        }

        if (url.pathname === '/api/clear-finished' && req.method === 'POST') {
          this.engine.clearFinishedJobs();
          sendJson(200, { ok: true });
          return;
        }

        sendJson(404, { error: 'Not found' });
      } catch (err) {
        if (err instanceof HttpError) {
          if (err.status === 413) {
            sendJson(413, { error: err.message });
            if (!req.destroyed) {
              // Discard unread bytes (0 JS buffering) briefly so Windows clients cleanly read 413
              // without kernel TCP RST, then destroy the request to cut off abusive streamers.
              req.resume();
              const destroyTimer = setTimeout(() => {
                if (!req.destroyed) req.destroy();
              }, 50);
              destroyTimer.unref();
              req.once('end', () => {
                clearTimeout(destroyTimer);
                if (!req.destroyed) req.destroy();
              });
            }
            return;
          }
          sendJson(err.status, { error: err.message });
          return;
        }
        sendJson(500, { error: err instanceof Error ? err.message : String(err) });
      }
    });

    server.requestTimeout = REQUEST_TIMEOUT_MS;
    server.headersTimeout = HEADERS_TIMEOUT_MS;
    server.keepAliveTimeout = KEEP_ALIVE_TIMEOUT_MS;
    server.maxConnections = MAX_CONNECTIONS;

    server.on('error', () => {
      // Port busy — fail silently without crashing the desktop app
      this.server = null;
      this.activePort = 0;
    });

    server.listen(port, '127.0.0.1', () => {
      this.server = server;
      this.activePort = port;
    });
  }

  public stop(): void {
    this.snapshotCache = null;
    if (this.server) {
      try {
        this.server.close();
        this.server.closeAllConnections?.();
      } catch {
        // ignore
      }
      this.server = null;
      this.activePort = 0;
    }
  }
}
