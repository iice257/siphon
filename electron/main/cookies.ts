import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { CookieSource } from '../../shared/types';

export const SNIFFER_PARTITION = 'persist:siphon-sniffer';

export interface CookieArgResolution {
  ytDlpArgs: string[];
  cookieHeaderForUrl?: (url: string) => Promise<string | undefined>;
  tempFileToCleanup?: string;
  label: string;
}

/**
 * Exports Electron's persistent Siphon login session cookies to a Netscape cookies.txt file
 * so yt-dlp can reuse sites the user signed into inside Siphon (immune to Edge/Chrome App-Bound locks).
 */
export async function exportSiphonSessionCookiesToNetscape(): Promise<string | null> {
  try {
    // Dynamic import so unit tests running in pure Node can import cookies.ts cleanly
    const electron = await import('electron');
    const ses = electron.session.fromPartition(SNIFFER_PARTITION);
    const cookies = await ses.cookies.get({});
    if (!cookies || cookies.length === 0) return null;

    const lines: string[] = [
      '# Netscape HTTP Cookie File',
      '# Exported by Siphon Desktop Session',
      '',
    ];

    for (const c of cookies) {
      if (!c.domain || !c.name) continue;
      const domain = c.domain;
      const includeSubdomains = domain.startsWith('.') ? 'TRUE' : 'FALSE';
      const cookiePath = c.path || '/';
      const secure = c.secure ? 'TRUE' : 'FALSE';
      const expiry = c.expirationDate ? Math.floor(c.expirationDate) : 0;
      const value = (c.value || '').replace(/[\r\n\t]/g, '');
      lines.push([domain, includeSubdomains, cookiePath, secure, String(expiry), c.name, value].join('\t'));
    }

    const tmpPath = path.join(
      os.tmpdir(),
      `siphon-session-cookies-${process.pid}-${crypto.randomBytes(6).toString('hex')}.txt`
    );
    fs.writeFileSync(tmpPath, lines.join('\n'), 'utf8');
    return tmpPath;
  } catch {
    return null;
  }
}

export function cleanupTempCookieFile(filePath?: string): void {
  if (!filePath) return;
  try {
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
  } catch {
    // ignore cleanup failure
  }
}

export async function getSiphonSessionCookieHeader(targetUrl: string): Promise<string | undefined> {
  try {
    const electron = await import('electron');
    const ses = electron.session.fromPartition(SNIFFER_PARTITION);
    const cookies = await ses.cookies.get({ url: targetUrl });
    if (!cookies.length) return undefined;
    return cookies.map((c) => `${c.name}=${c.value}`).join('; ');
  } catch {
    return undefined;
  }
}

export async function resolveCookieArgs(
  source: CookieSource,
  cookiesFilePath?: string
): Promise<CookieArgResolution> {
  if (source === 'none') {
    return { ytDlpArgs: [], label: 'No cookies' };
  }

  if (source === 'edge' || source === 'chrome' || source === 'firefox' || source === 'brave') {
    return {
      ytDlpArgs: ['--cookies-from-browser', source],
      label: `Browser cookies (${source})`,
    };
  }

  if (source === 'file') {
    if (cookiesFilePath && fs.existsSync(cookiesFilePath)) {
      return {
        ytDlpArgs: ['--cookies', cookiesFilePath],
        label: `Cookies file (${path.basename(cookiesFilePath)})`,
      };
    }
    return { ytDlpArgs: [], label: 'Cookies file missing' };
  }

  if (source === 'siphon-session') {
    const netscapePath = await exportSiphonSessionCookiesToNetscape();
    if (netscapePath) {
      return {
        ytDlpArgs: ['--cookies', netscapePath],
        cookieHeaderForUrl: getSiphonSessionCookieHeader,
        tempFileToCleanup: netscapePath,
        label: 'Siphon Built-in Session',
      };
    }
    return { ytDlpArgs: [], label: 'Siphon Session (empty)' };
  }

  return { ytDlpArgs: [], label: 'No cookies' };
}

export function isCookieAccessError(stderr: string): boolean {
  const low = stderr.toLowerCase();
  return (
    low.includes('could not copy chrome cookie database') ||
    low.includes('could not copy edge cookie database') ||
    low.includes('failed to decrypt with dpapi') ||
    low.includes('app-bound') ||
    low.includes('permission denied') && low.includes('cookies') ||
    low.includes('could not find') && low.includes('cookies database')
  );
}
