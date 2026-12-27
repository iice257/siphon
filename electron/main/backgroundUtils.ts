export const MAX_CLIPBOARD_SCAN_CHARS = 16384;
export const MAX_APP_COPIED_TEXTS = 50;

export interface TrayMenuKeyInput {
  activeCount: number;
  miniVisible: boolean;
  clipboardWatcherEnabled: boolean;
  activePresetId: string;
  globalHotkey?: string;
  presets: ReadonlyArray<{ id: string; name: string }>;
}

export function computeTrayMenuKey(input: TrayMenuKeyInput): string {
  const presetsSig = input.presets.map((p) => `${p.id}\u001f${p.name}`).join('\u001e');
  return [
    input.activeCount,
    input.miniVisible ? 1 : 0,
    input.clipboardWatcherEnabled ? 1 : 0,
    input.activePresetId,
    input.globalHotkey || '',
    presetsSig,
  ].join('|');
}

export function hasPlainTextFormat(formats: readonly string[]): boolean {
  return formats.some((f) => {
    const lower = f.toLowerCase();
    return lower === 'text/plain' || lower.startsWith('text/plain;');
  });
}

export function getClipboardFingerprint(
  raw: string,
  maxLen = MAX_CLIPBOARD_SCAN_CHARS
): string {
  if (!raw) return '';
  if (raw.length <= maxLen) {
    return raw.trim();
  }
  const head = raw.slice(0, 128);
  const midStart = Math.floor(raw.length / 2);
  const mid = raw.slice(midStart, midStart + 64);
  const tail = raw.slice(-128);
  return `len:${raw.length}:${head}|${mid}|${tail}`;
}

export function getClipboardScanSample(
  raw: string,
  maxLen = MAX_CLIPBOARD_SCAN_CHARS
): string {
  if (!raw) return '';
  return (raw.length > maxLen ? raw.slice(0, maxLen) : raw).trim();
}

export function recordAppCopiedText(
  set: Set<string>,
  text: string,
  watcherEnabled: boolean,
  maxEntries = MAX_APP_COPIED_TEXTS
): void {
  if (!watcherEnabled) return;
  const key = getClipboardFingerprint(text);
  if (!key) return;
  if (set.has(key)) set.delete(key);
  set.add(key);
  while (set.size > maxEntries) {
    const oldest = set.values().next().value;
    if (oldest === undefined) break;
    set.delete(oldest);
  }
}
