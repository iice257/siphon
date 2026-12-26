import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LocalBridgeServer } from '../electron/main/bridgeServer';
import { EngineStore } from '../electron/main/store';

describe('LocalBridgeServer (Vercel Web Companion Pairing)', () => {
  let tmpDir: string;
  let engine: EngineStore;
  let bridge: LocalBridgeServer;
  const testPort = 47913;
  let token = '';

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'siphon-bridge-'));
    engine = new EngineStore({
      stateFilePath: path.join(tmpDir, 'state.json'),
      version: '1.0.0',
      defaultDownloadDir: path.join(tmpDir, 'dl'),
      callbacks: { onSnapshot: () => {} },
    });
    await engine.init();
    engine.updateSettings({ bridgeEnabled: true, bridgePort: testPort });
    token = engine.getSettings().bridgeToken;

    bridge = new LocalBridgeServer(engine);
    bridge.syncWithSettings();
    await new Promise((r) => setTimeout(r, 150));
  });

  afterAll(async () => {
    bridge.stop();
    await engine.shutdown();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('serves /api/health publicly and guards /api/snapshot with Bearer pairing token', async () => {
    const healthRes = await fetch(`http://127.0.0.1:${testPort}/api/health`);
    expect(healthRes.status).toBe(200);
    const health = (await healthRes.json()) as { ok: boolean; app: string; version: string };
    expect(health.ok).toBe(true);
    expect(health.app).toBe('Siphon');

    // Unauthenticated snapshot must be rejected (401)
    const unauthRes = await fetch(`http://127.0.0.1:${testPort}/api/snapshot`);
    expect(unauthRes.status).toBe(401);

    // Wrong token must be rejected (401)
    const wrongRes = await fetch(`http://127.0.0.1:${testPort}/api/snapshot`, {
      headers: { Authorization: 'Bearer wrong-token' },
    });
    expect(wrongRes.status).toBe(401);

    // Valid pairing token returns live EngineSnapshot
    const okRes = await fetch(`http://127.0.0.1:${testPort}/api/snapshot`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(okRes.status).toBe(200);
    const snap = (await okRes.json()) as { version: string; settings: { bridgePort: number } };
    expect(snap.version).toBe('1.0.0');
    expect(snap.settings.bridgePort).toBe(testPort);
  });
});
