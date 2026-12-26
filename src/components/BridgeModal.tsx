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
import { loadBridgeConfig, webCompanionClient } from '@/lib/siphonClient';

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
    <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-md flex items-center justify-center p-4">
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
              <div className="inline-flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.12em] text-[#85B8FF] mb-1">
                <Desktop size={12} />
                <span>Siphon Web Companion</span>
              </div>
              <h3 className="text-[16px] font-semibold tracking-[-0.02em] text-[#F4F5F7]">
                Connect to Siphon Desktop or Download .exe
              </h3>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="w-7 h-7 rounded-md hover:bg-white/[0.08] text-[#8E95A3] hover:text-white flex items-center justify-center"
            >
              <X size={14} />
            </button>
          </div>

          <p className="text-[12.5px] text-[#8E95A3] leading-relaxed">
            Pair this browser tab with your running Siphon Windows app to dispatch X, TikTok, 1-hop crawled pages, and FFmpeg track splits straight to your PC — or grab the standalone signed Windows build.
          </p>

          <form onSubmit={handleConnect} className="space-y-3 border-t border-white/[0.06] pt-4">
            <div className="space-y-1">
              <label className="block text-[11.5px] text-[#9AA2B1]">Desktop Bridge URL</label>
              <input
                type="text"
                value={bridgeUrl}
                onChange={(e) => setBridgeUrl(e.target.value)}
                placeholder="http://127.0.0.1:47821"
                className="w-full h-9 px-3 rounded-lg bg-[#0A0C10] border border-white/[0.08] font-mono text-[12px] text-[#F4F5F7] focus:outline-none focus:border-[#4B91FF]/60"
              />
            </div>

            <div className="space-y-1">
              <label className="block text-[11.5px] text-[#9AA2B1]">
                Pairing Token (Settings &gt; Web Companion Bridge inside Siphon.exe)
              </label>
              <input
                type="password"
                value={token}
                onChange={(e) => setToken(e.target.value)}
                placeholder="Paste your 32-character bridge token..."
                className="w-full h-9 px-3 rounded-lg bg-[#0A0C10] border border-white/[0.08] font-mono text-[12px] text-[#F4F5F7] focus:outline-none focus:border-[#4B91FF]/60"
              />
            </div>

            {error && (
              <div className="p-2.5 rounded-lg bg-[#EF4444]/10 border border-[#EF4444]/25 text-[11.5px] text-[#FCA5A5] flex items-center gap-2">
                <WarningCircle size={15} className="shrink-0" />
                <span>{error}</span>
              </div>
            )}

            {connected && (
              <div className="p-2.5 rounded-lg bg-[#22C55E]/10 border border-[#22C55E]/25 text-[11.5px] text-[#86EFAC] flex items-center gap-2">
                <CheckCircle size={15} weight="fill" className="shrink-0" />
                <span>Live bridge connected — queue and extraction synced with Desktop Engine.</span>
              </div>
            )}

            <div className="flex items-center justify-between pt-1">
              {connected ? (
                <button
                  type="button"
                  onClick={handleDisconnect}
                  className="h-8 px-3 rounded-lg bg-white/[0.05] hover:bg-white/[0.09] text-[12px] text-[#D8DCE3]"
                >
                  Disconnect
                </button>
              ) : (
                <span className="text-[11px] text-[#666E7E]">Direct .mp4/.webm links also work offline</span>
              )}

              <button
                type="submit"
                disabled={connecting || !token.trim()}
                className="h-8 px-4 rounded-full text-[12px] font-semibold bg-[#4B91FF] hover:bg-[#5E9DFF] disabled:opacity-40 text-[#06090F] inline-flex items-center gap-1.5"
              >
                <PlugsConnected size={13} weight="bold" />
                <span>{connecting ? 'Connecting...' : 'Pair Desktop Bridge'}</span>
              </button>
            </div>
          </form>

          {/* Desktop Binary Info Strip */}
          <div className="border-t border-white/[0.06] pt-4 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 text-[11.5px] text-[#8E95A3]">
              <ShieldCheck size={17} className="text-[#4B91FF] shrink-0" />
              <span>Windows x64 Standalone &amp; Installer (.exe) with bundled yt-dlp + FFmpeg + Chromium Sniffer</span>
            </div>
            <a
              href="https://github.com"
              target="_blank"
              rel="noreferrer"
              className="shrink-0 h-8 px-3 rounded-lg bg-white/[0.05] hover:bg-white/[0.09] border border-white/[0.08] text-[11.5px] text-[#E4E7EC] inline-flex items-center gap-1.5"
            >
              <DownloadSimple size={13} />
              <span>Releases</span>
            </a>
          </div>
        </div>
      </motion.div>
    </div>
  );
};
