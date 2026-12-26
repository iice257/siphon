import http from 'node:http';
import type { DownloadOptions, ExtractionDepth } from '../../shared/types';
import type { EngineStore } from './store';

export class LocalBridgeServer {
  private server: http.Server | null = null;
  private engine: EngineStore;
  private activePort = 0;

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

  private start(port: number): void {
    const server = http.createServer(async (req, res) => {
      // Allow browser Vercel companion & localhost dev to connect
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');

      if (req.method === 'OPTIONS') {
        res.writeHead(204);
        res.end();
        return;
      }

      const url = new URL(req.url || '/', `http://127.0.0.1:${port}`);

      const sendJson = (status: number, body: unknown) => {
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(body));
      };

      if (url.pathname === '/api/health' && req.method === 'GET') {
        const snap = this.engine.getSnapshot();
        sendJson(200, {
          ok: true,
          app: 'Siphon',
          version: snap.version,
          activeDownloads: this.engine.getActiveCount(),
        });
        return;
      }

      // All other routes require the Siphon pairing token
      const token = this.engine.getSettings().bridgeToken;
      const auth = req.headers.authorization || '';
      if (!token || auth !== `Bearer ${token}`) {
        sendJson(401, { error: 'Invalid or missing Siphon bridge token.' });
        return;
      }

      try {
        if (url.pathname === '/api/snapshot' && req.method === 'GET') {
          sendJson(200, this.engine.getSnapshot());
          return;
        }

        const readBody = async (): Promise<Record<string, unknown>> => {
          const chunks: Buffer[] = [];
          for await (const chunk of req) {
            chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
            if (chunks.reduce((s, c) => s + c.length, 0) > 256_000) {
              throw new Error('Payload too large');
            }
          }
          const raw = Buffer.concat(chunks).toString('utf8').trim();
          return raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
        };

        if (url.pathname === '/api/grab' && req.method === 'POST') {
          const body = await readBody();
          const result = await this.engine.quickGrab({
            input: String(body.input || ''),
            options: body.options as Partial<DownloadOptions> | undefined,
            fromSurface: 'bridge',
          });
          sendJson(200, result);
          return;
        }

        if (url.pathname === '/api/inspect' && req.method === 'POST') {
          const body = await readBody();
          const batch = await this.engine.inspectInput(
            String(body.input || ''),
            body.depth as ExtractionDepth | undefined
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

        sendJson(404, { error: 'Not found' });
      } catch (err) {
        sendJson(500, { error: err instanceof Error ? err.message : String(err) });
      }
    });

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
    if (this.server) {
      try {
        this.server.close();
      } catch {
        // ignore
      }
      this.server = null;
      this.activePort = 0;
    }
  }
}
