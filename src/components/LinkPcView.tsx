import React, { useRef, useState } from 'react';
import { CheckCircle, LinkSimple, WarningCircle } from '@phosphor-icons/react';
import { loadBridgeConfig, parseMagicPairInput, webCompanionClient } from '@/lib/siphonClient';

interface LinkPcViewProps {
  onConnected: () => void;
  onDisconnected: () => void;
  onCancel: () => void;
}

export const LinkPcView: React.FC<LinkPcViewProps> = ({
  onConnected,
  onDisconnected,
  onCancel,
}) => {
  const initial = loadBridgeConfig();
  const [digits, setDigits] = useState<string[]>(['', '', '', '', '', '']);
  const [showManual, setShowManual] = useState(false);
  const [bridgeUrl, setBridgeUrl] = useState(initial.url);
  const [token, setToken] = useState(initial.token);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [connected, setConnected] = useState(webCompanionClient.getBridgeState().connected);
  const inputsRef = useRef<Array<HTMLInputElement | null>>([]);

  const submitCode = async (rawCode: string) => {
    setBusy(true);
    setError(null);
    const res = await webCompanionClient.connectWithPairCode(rawCode);
    setBusy(false);
    if (res.ok) {
      setConnected(true);
      onConnected();
    } else {
      setError(res.error || 'Could not link with that code.');
    }
  };

  const handleDigitChange = (idx: number, raw: string) => {
    const clean = raw.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
    if (!clean) {
      const next = [...digits];
      next[idx] = '';
      setDigits(next);
      return;
    }

    // Handle pasting full 6-char code into any box
    if (clean.length > 1) {
      const filled = clean.slice(0, 6).split('');
      const next = ['', '', '', '', '', ''];
      for (let i = 0; i < filled.length; i++) next[i] = filled[i];
      setDigits(next);
      const focusIdx = Math.min(5, filled.length);
      inputsRef.current[focusIdx]?.focus();
      if (filled.length === 6) void submitCode(next.join(''));
      return;
    }

    const next = [...digits];
    next[idx] = clean[0];
    setDigits(next);
    if (idx < 5) {
      inputsRef.current[idx + 1]?.focus();
    }
    const full = next.join('');
    if (full.length === 6) {
      void submitCode(full);
    }
  };

  const handleKeyDown = (idx: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace' && !digits[idx] && idx > 0) {
      inputsRef.current[idx - 1]?.focus();
    } else if (e.key === 'Enter') {
      const full = digits.join('');
      if (full.length === 6) void submitCode(full);
    }
  };

  const handleManualSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const res = await webCompanionClient.connectBridge(bridgeUrl, token);
    setBusy(false);
    if (res.ok) {
      setConnected(true);
      onConnected();
    } else {
      setError(res.error || 'Could not reach your PC.');
    }
  };

  const handleManualUrlChange = (val: string) => {
    const parsed = parseMagicPairInput(val);
    if (parsed.token) {
      setBridgeUrl(parsed.url);
      setToken(parsed.token);
    } else {
      setBridgeUrl(val);
    }
  };

  return (
    <main className="relative z-10 flex-1 overflow-y-auto px-5 sm:px-10 pt-4 pb-20 flex flex-col items-center justify-center text-center">
      <div className="max-w-[560px] w-full space-y-6">
        <div className="space-y-2.5">
          <h1 className="font-display text-[38px] sm:text-[58px] text-[#10146B]">
            Type the code from your PC
          </h1>
          <p className="text-[18px] text-[#10146B]/85">
            On your PC, open Siphon and press <b>Link a phone</b>.
          </p>
        </div>

        {connected && (
          <div className="paint-card p-4 flex items-center justify-between gap-3 text-left">
            <div className="flex items-center gap-2.5 text-[#1F9D5B] font-semibold">
              <CheckCircle size={22} weight="fill" />
              <span>Linked to your Home PC</span>
            </div>
            <button
              type="button"
              onClick={() => {
                webCompanionClient.disconnectBridge();
                setConnected(false);
                onDisconnected();
              }}
              className="paint-btn paint-btn-sm"
            >
              Unlink
            </button>
          </div>
        )}

        {!showManual ? (
          <div className="space-y-5">
            <div className="flex items-center justify-center gap-2">
              {digits.map((d, idx) => (
                <input
                  key={idx}
                  ref={(el) => {
                    inputsRef.current[idx] = el;
                  }}
                  type="text"
                  inputMode="text"
                  maxLength={6}
                  value={d}
                  aria-label={`Code character ${idx + 1}`}
                  onChange={(e) => handleDigitChange(idx, e.target.value)}
                  onKeyDown={(e) => handleKeyDown(idx, e)}
                  className={`w-[46px] sm:w-[58px] h-[60px] sm:h-[72px] rounded-2xl bg-white text-center text-[28px] sm:text-[32px] font-bold text-[#10146B] shadow-[inset_0_0_0_2.5px_#10146B] focus:shadow-[inset_0_0_0_3px_#1D28E0] outline-none uppercase ${
                    idx === 2 ? 'mr-2 sm:mr-3' : ''
                  }`}
                />
              ))}
            </div>

            {error && (
              <div className="inline-flex items-center gap-2 px-4 py-2.5 rounded-2xl bg-white text-[#D92D2D] text-[15px] font-medium shadow-[inset_0_0_0_2px_#D92D2D]">
                <WarningCircle size={18} weight="fill" className="shrink-0" />
                <span>{error}</span>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-center gap-4 pt-1">
              <button
                type="button"
                disabled={busy || digits.join('').length < 6}
                onClick={() => submitCode(digits.join(''))}
                className="paint-btn paint-btn-go"
              >
                {busy ? 'Linking...' : 'Link'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowManual(true);
                  setError(null);
                }}
                className="paint-link"
              >
                Paste a link from your PC instead
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleManualSubmit} className="paint-card p-6 text-left space-y-4">
            <div className="space-y-1.5">
              <label className="block text-[14.5px] font-semibold text-[#10146B]">
                Pair link or PC address
              </label>
              <input
                type="text"
                value={bridgeUrl}
                onChange={(e) => handleManualUrlChange(e.target.value)}
                placeholder="Paste the pair link or http://127.0.0.1:47821"
                className="paint-input w-full"
              />
            </div>

            <div className="space-y-1.5">
              <label className="block text-[14.5px] font-semibold text-[#10146B]">
                Token (fills automatically from a pair link)
              </label>
              <input
                type="password"
                value={token}
                onChange={(e) => setToken(e.target.value)}
                placeholder="Paste pairing token"
                className="paint-input w-full"
              />
            </div>

            {error && (
              <div className="flex items-center gap-2 text-[#D92D2D] text-[14.5px] font-medium">
                <WarningCircle size={18} weight="fill" className="shrink-0" />
                <span>{error}</span>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <button
                type="button"
                onClick={() => {
                  setShowManual(false);
                  setError(null);
                }}
                className="paint-link text-[14.5px]"
              >
                Use 6-letter code instead
              </button>
              <button
                type="submit"
                disabled={busy || !bridgeUrl.trim() || !token.trim()}
                className="paint-btn paint-btn-go !min-h-[48px] !text-[16px]"
              >
                <LinkSimple size={18} weight="bold" />
                <span>{busy ? 'Linking...' : 'Link PC'}</span>
              </button>
            </div>
          </form>
        )}

        <div>
          <button type="button" onClick={onCancel} className="paint-link text-[14.5px]">
            Back
          </button>
        </div>
      </div>
    </main>
  );
};
