import React, { useState } from 'react';
import { motion } from 'framer-motion';
import {
  CheckCircle,
  Desktop,
  DownloadSimple,
  PlugsConnected,
  ShieldCheck,
  WarningCircle,
  X,
} from '@phosphor-icons/react';
import { loadBridgeConfig, parseMagicPairInput, webCompanionClient } from '@/lib/siphonClient';

interface BridgeModalProps {
  onClose: () => void;
  onConnectionChange: (connected: boolean) => void;
}

export const BridgeModal: React.FC<BridgeModalProps> = ({ onClose, onConnectionChange }) => {
  const initial = loadBridgeConfig();
  const [bridgeUrl, setBridgeUrl] = useState(initial.url);
  const [token, setToken] = useState(initial.token);
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [connected, setConnected] = useState(webCompanionClient.getBridgeState().connected);

  const handleBridgeUrlChange = (val: string) => {
    const parsed = parseMagicPairInput(val);
    if (parsed.token) {
      setBridgeUrl(parsed.url);
      setToken(parsed.token);
    } else {
      setBridgeUrl(val);
    }
  };

  const handleConnect = async (e: React.FormEvent) => {
    e.preventDefault();
    setConnecting(true);
    setError(null);
    const res = await webCompanionClient.connectBridge(bridgeUrl, token);
    setConnecting(false);
    if (res.ok) {
      setConnected(true);
      onConnectionChange(true);
    } else {
      setError(res.error || 'Could not reach Siphon Desktop Bridge');
    }
  };

  const handleDisconnect = () => {
    webCompanionClient.disconnectBridge();
    setConnected(false);
    onConnectionChange(false);
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-md flex items-center justify-center p-4">
      <motion.div
        initial={{ opacity: 0, scale: 0.96, y: 8 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.96, y: 8 }}
        transition={{ duration: 0.22, ease: [0.32, 0.72, 0, 1] }}
        className="w-full max-w-lg bezel-outer"
      >
        <div className="bezel-inner p-5 space-y-5">
          <div className="flex items-start justify-between gap-4">
            <div>
              <div className="inline-flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.14em] text-[#FF7447] mb-1">
                <Desktop size={12} />
                <span>Siphon Web Companion</span>
              </div>
              <h3 className="font-display text-[17px] font-bold tracking-[-0.02em] text-[#F2F0EC]">
                Connect Desktop Bridge or Get Windows App
              </h3>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="w-7 h-7 rounded-md hover:bg-white/[0.08] text-[#8B8881] hover:text-white flex items-center justify-center"
            >
              <X size={14} />
            </button>
          </div>

          <p className="text-[12.5px] text-[#94918A] leading-relaxed">
            Pair this browser tab with your running Siphon desktop deck to dispatch X, TikTok, YouTube, Spotify playlists, 1-hop crawled pages, and FFmpeg track splits — and pull finished files straight to this device.
          </p>

          <div className="p-2.5 rounded-lg bg-white/[0.03] border border-white/[0.07] text-[11.5px] text-[#B6B3AC] leading-relaxed">
            <span className="font-semibold text-[#F2F0EC]">On iPad, phone, or another device?</span>{' '}
            <code className="font-mono text-[10.5px] text-[#FF8C66]">127.0.0.1</code> only works on the same PC. Open{' '}
            <span className="text-[#F2F0EC]">Settings &gt; Remote HTTPS Tunnel</span> inside Siphon Desktop and scan its QR code (or paste the Magic Pair Link below).
          </div>

          <form onSubmit={handleConnect} className="space-y-3 border-t border-white/[0.07] pt-4">
            <div className="space-y-1">
              <label className="block text-[11.5px] text-[#A9A69E]">
                Desktop Bridge URL or Magic Pair Link
              </label>
              <input
                type="text"
                value={bridgeUrl}
                onChange={(e) => handleBridgeUrlChange(e.target.value)}
                placeholder="https://...trycloudflare.com or http://127.0.0.1:47821"
                className="w-full h-9 px-3 rounded-lg hardware-well font-mono text-[12px] text-[#F2F0EC] focus:outline-none focus:border-[#FF541F]/60"
              />
            </div>

            <div className="space-y-1">
              <label className="block text-[11.5px] text-[#A9A69E]">
                Pairing Token (Settings &gt; Web Companion Bridge inside Siphon)
              </label>
              <input
                type="password"
                value={token}
                onChange={(e) => setToken(e.target.value)}
                placeholder="Paste your 32-character bridge token..."
                className="w-full h-9 px-3 rounded-lg hardware-well font-mono text-[12px] text-[#F2F0EC] focus:outline-none focus:border-[#FF541F]/60"
              />
            </div>

            {error && (
              <div className="p-2.5 rounded-lg bg-[#F04438]/10 border border-[#F04438]/25 text-[11.5px] text-[#FCA5A5] flex items-center gap-2">
                <WarningCircle size={15} className="shrink-0" />
                <span>{error}</span>
              </div>
            )}

            {connected && (
              <div className="p-2.5 rounded-lg bg-[#38D399]/10 border border-[#38D399]/25 text-[11.5px] text-[#6EE7B7] flex items-center gap-2">
                <CheckCircle size={15} weight="fill" className="shrink-0" />
                <span>Live bridge connected — queue and extraction synced with Desktop Deck.</span>
              </div>
            )}

            <div className="flex items-center justify-between pt-1">
              {connected ? (
                <button
                  type="button"
                  onClick={handleDisconnect}
                  className="h-8 px-3 rounded-lg milled-key text-[12px] text-[#E2DFD9]"
                >
                  Disconnect
                </button>
              ) : (
                <span className="text-[11px] text-[#6D6A64]">Direct .mp4/.mp3 links also work standalone</span>
              )}

              <button
                type="submit"
                disabled={connecting || !token.trim()}
                className="h-8 px-4 rounded-full text-[12px] font-semibold bg-[#FF541F] hover:bg-[#FF6838] disabled:opacity-40 text-[#0A0807] inline-flex items-center gap-1.5"
              >
                <PlugsConnected size={13} weight="bold" />
                <span>{connecting ? 'Connecting...' : 'Pair Desktop Bridge'}</span>
              </button>
            </div>
          </form>

          <div className="border-t border-white/[0.07] pt-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 text-[11.5px] text-[#94918A]">
              <ShieldCheck size={17} className="text-[#FF7447] shrink-0" />
              <span>Open-source Windows x64 Desktop Deck (MIT) — bundled yt-dlp, FFmpeg &amp; Chromium Sniffer</span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <a
                href="https://github.com/iice257/siphon"
                target="_blank"
                rel="noreferrer"
                className="h-8 px-3 rounded-lg milled-key text-[11.5px] text-[#F2F0EC] inline-flex items-center gap-1.5"
              >
                <DownloadSimple size={13} />
                <span>GitHub Repo</span>
              </a>
              <a
                href="https://github.com/iice257/siphon/blob/main/CONTRIBUTING.md"
                target="_blank"
                rel="noreferrer"
                className="h-8 px-3 rounded-lg milled-key text-[11.5px] text-[#A9A69E] hover:text-[#F2F0EC] inline-flex items-center gap-1.5"
              >
                <span>Contribute</span>
              </a>
            </div>
          </div>
        </div>
      </motion.div>
    </div>
  );
};
