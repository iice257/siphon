import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';
import type { RemoteTunnelState } from '../../shared/types';
import { killProcessTree } from './binaries';

const TRY_CLOUDFLARE_RE = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/i;
const CLOUDFLARED_WIN_URL =
  'https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe';

function findCloudflaredOnPath(): string | null {
  const pathEnv = process.env.PATH || process.env.Path || '';
  const dirs = pathEnv.split(path.delimiter).filter(Boolean);
  const name = process.platform === 'win32' ? 'cloudflared.exe' : 'cloudflared';
  for (const dir of dirs) {
    const candidate = path.join(dir.replace(/^"+|"+$/g, ''), name);
    try {
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        return candidate;
      }
    } catch {
      // ignore
    }
  }
  return null;
}

export class RemoteTunnelManager {
  private binDir: string;
  private onStateChange: (state: RemoteTunnelState) => void;
  private state: RemoteTunnelState = { status: 'off' };
  private child: ChildProcess | null = null;
  private startPromise: Promise<RemoteTunnelState> | null = null;
  private activePort = 0;

  constructor(binDir: string, onStateChange: (state: RemoteTunnelState) => void) {
    this.binDir = binDir;
    this.onStateChange = onStateChange;
  }

  public getState(): RemoteTunnelState {
    return { ...this.state };
  }

  private setState(next: RemoteTunnelState): void {
    this.state = next;
    this.onStateChange({ ...next });
  }

  private async ensureCloudflaredBinary(): Promise<string> {
    const localBin = path.join(
      this.binDir,
      process.platform === 'win32' ? 'cloudflared.exe' : 'cloudflared'
    );
    if (fs.existsSync(localBin) && fs.statSync(localBin).size > 1_000_000) {
      return localBin;
    }

    const fromPath = findCloudflaredOnPath();
    if (fromPath) return fromPath;

    if (process.platform !== 'win32') {
      throw new Error('Install cloudflared on your PATH to enable Remote HTTPS Tunnel on this OS.');
    }

    await fsp.mkdir(this.binDir, { recursive: true });
    const tmpPath = `${localBin}.${process.pid}.download`;
    const res = await fetch(CLOUDFLARED_WIN_URL, {
      redirect: 'follow',
      signal: AbortSignal.timeout(90_000),
      headers: { 'User-Agent': 'Siphon-Desktop' },
    });
    if (!res.ok || !res.body) {
      throw new Error(`Could not download cloudflared (HTTP ${res.status}).`);
    }

    const ws = fs.createWriteStream(tmpPath);
    const reader = res.body.getReader();
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          if (!ws.write(value)) {
            await new Promise<void>((r) => ws.once('drain', r));
          }
        }
      }
      await new Promise<void>((resolve, reject) => {
        ws.end(() => resolve());
        ws.on('error', reject);
      });
      await fsp.rename(tmpPath, localBin);
      return localBin;
    } catch (err) {
      ws.destroy();
      await fsp.unlink(tmpPath).catch(() => {});
      throw err;
    }
  }

  public async start(port: number): Promise<RemoteTunnelState> {
    if (this.state.status === 'online' && this.activePort === port && this.child && !this.child.killed) {
      return this.getState();
    }
    if (this.startPromise) {
      return this.startPromise;
    }

    this.startPromise = this.startInternal(port).finally(() => {
      this.startPromise = null;
    });
    return this.startPromise;
  }

  private async startInternal(port: number): Promise<RemoteTunnelState> {
    await this.stop();
    this.activePort = port;
    this.setState({ status: 'starting' });

    let binPath: string;
    try {
      binPath = await this.ensureCloudflaredBinary();
    } catch (err) {
      const next: RemoteTunnelState = {
        status: 'error',
        error: err instanceof Error ? err.message : String(err),
      };
      this.setState(next);
      return next;
    }

    return new Promise<RemoteTunnelState>((resolve) => {
      let settled = false;
      const child = spawn(
        binPath,
        ['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${port}`],
        {
          windowsHide: true,
          stdio: ['ignore', 'pipe', 'pipe'],
        }
      );
      this.child = child;

      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          void this.stop();
          const next: RemoteTunnelState = {
            status: 'error',
            error: 'Timed out waiting for Cloudflare Quick Tunnel URL. Check your internet connection.',
          };
          this.setState(next);
          resolve(next);
        }
      }, 25_000);

      const handleOutput = (chunk: Buffer) => {
        const text = chunk.toString('utf8');
        const match = TRY_CLOUDFLARE_RE.exec(text);
        if (match && !settled) {
          settled = true;
          clearTimeout(timer);
          const next: RemoteTunnelState = {
            status: 'online',
            url: match[0],
          };
          this.setState(next);
          resolve(next);
        }
      };

      child.stdout?.on('data', handleOutput);
      child.stderr?.on('data', handleOutput);

      child.on('error', (err) => {
        clearTimeout(timer);
        if (this.child === child) this.child = null;
        const next: RemoteTunnelState = {
          status: 'error',
          error: err.message,
        };
        this.setState(next);
        if (!settled) {
          settled = true;
          resolve(next);
        }
      });

      child.on('close', (code) => {
        clearTimeout(timer);
        if (this.child === child) this.child = null;
        if (!settled) {
          settled = true;
          const next: RemoteTunnelState = {
            status: 'error',
            error: `Remote tunnel exited early (code ${code ?? 'unknown'}).`,
          };
          this.setState(next);
          resolve(next);
        } else if (this.state.status === 'online') {
          this.setState({ status: 'off' });
        }
      });
    });
  }

  public async stop(): Promise<void> {
    const child = this.child;
    this.child = null;
    this.activePort = 0;
    if (child?.pid) {
      await killProcessTree(child.pid);
    }
    if (this.state.status !== 'off') {
      this.setState({ status: 'off' });
    }
  }
}
