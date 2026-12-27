import React, { useEffect, useMemo, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  ArrowDown,
  Clipboard,
  FilmStrip,
  GitFork,
  MagnifyingGlass,
  Scissors,
  SlidersHorizontal,
  SpeakerHigh,
  SpeakerSlash,
  X,
} from '@phosphor-icons/react';
import type {
  AudioBitrate,
  AudioFormat,
  DownloadOptions,
  ExtractionDepth,
  OutputMode,
  ResolutionTarget,
  VideoContainer,
} from '@shared/types';
import { extractUrlsFromText } from '@shared/urlUtils';

interface CommandIntakeProps {
  value: string;
  onValueChange: (next: string) => void;
  options: DownloadOptions;
  onOptionsChange: (next: DownloadOptions) => void;
  isProbing: boolean;
  onInspect: (input: string) => void;
  onGrabNow: (input: string) => void;
  onReadClipboard: () => Promise<string>;
  externalInputRef?: React.RefObject<HTMLTextAreaElement | null>;
}

const OUTPUT_MODES: Array<{ id: OutputMode; label: string; icon: React.ReactNode }> = [
  { id: 'video+audio', label: 'Video + Audio', icon: <FilmStrip size={12.5} weight="regular" /> },
  { id: 'audio-only', label: 'Audio', icon: <SpeakerHigh size={12.5} weight="regular" /> },
  { id: 'separate', label: 'Split V+A', icon: <GitFork size={12.5} weight="regular" /> },
  { id: 'video-only', label: 'Silent', icon: <SpeakerSlash size={12.5} weight="regular" /> },
];

const RESOLUTIONS: Array<{ id: ResolutionTarget; label: string }> = [
  { id: 'best', label: 'MAX' },
  { id: '2160', label: '4K' },
  { id: '1440', label: '1440p' },
  { id: '1080', label: '1080p' },
  { id: '720', label: '720p' },
  { id: '480', label: '480p' },
  { id: '360', label: '360p' },
];

const DEPTH_MODES: Array<{ id: ExtractionDepth; label: string; hint: string }> = [
  { id: 'auto', label: 'Auto 3-Tier', hint: 'Direct -> yt-dlp -> Page/1-Hop -> Sniffer' },
  { id: 'deep-1hop', label: 'Deep + 1-Hop', hint: 'Always scan embedded players & 1-hop links' },
  { id: 'force-sniffer', label: 'Browser Sniffer', hint: 'Intercept JS network streams directly' },
];

const CommandIntakeInner: React.FC<CommandIntakeProps> = ({
  value,
  onValueChange,
  options,
  onOptionsChange,
  isProbing,
  onInspect,
  onGrabNow,
  onReadClipboard,
  externalInputRef,
}) => {
  const [isDragOver, setIsDragOver] = useState(false);
  const [trimOpen, setTrimOpen] = useState(Boolean(options.clipStart || options.clipEnd));
  const localRef = useRef<HTMLTextAreaElement | null>(null);
  const inputRef = externalInputRef || localRef;

  const detectedUrls = useMemo(() => extractUrlsFromText(value), [value]);
  const hasValidUrl = detectedUrls.length > 0;
  const hasTrimActive = Boolean(options.clipStart?.trim() || options.clipEnd?.trim());

  // Global Ctrl+K focus shortcut
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        inputRef.current?.focus();
        inputRef.current?.select();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [inputRef]);

  const handlePasteClipboard = async () => {
    const clip = await onReadClipboard();
    if (clip && clip.trim()) {
      onValueChange(value.trim() ? `${value.trim()}\n${clip.trim()}` : clip.trim());
      inputRef.current?.focus();
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (!hasValidUrl || isProbing) return;
      if (e.ctrlKey || e.metaKey) {
        onInspect(value);
      } else {
        onGrabNow(value);
      }
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragOver(false);
    const dropped =
      e.dataTransfer.getData('text/uri-list') || e.dataTransfer.getData('text/plain') || '';
    if (dropped.trim()) {
      onValueChange(value.trim() ? `${value.trim()}\n${dropped.trim()}` : dropped.trim());
      inputRef.current?.focus();
    }
  };

  const showVideoControls = options.outputMode !== 'audio-only';
  const showAudioControls = options.outputMode === 'audio-only' || options.outputMode === 'separate';

  return (
    <section
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragOver(true);
      }}
      onDragLeave={() => setIsDragOver(false)}
      onDrop={handleDrop}
      className={`bezel-outer transition-all duration-300 ${
        isDragOver ? 'ring-1 ring-[#FF541F]/80 border-[#FF541F]/70' : ''
      }`}
    >
      <div className="bezel-inner overflow-hidden">
        {/* Top Recessed Hardware Intake Slot */}
        <div className="px-3.5 pt-3.5 pb-2.5">
          <div className="hardware-well rounded-[10px] px-3.5 py-2.5 flex items-start gap-3 transition-colors focus-within:border-[#FF541F]/45">
            {/* Live Signal Intake LED */}
            <div className="mt-1.5 flex flex-col items-center gap-1 shrink-0">
              <span
                className={`w-2 h-2 rounded-full transition-colors ${
                  isProbing
                    ? 'bg-[#FF541F] animate-siphon-pulse shadow-[0_0_8px_rgba(255,84,31,0.65)]'
                    : hasValidUrl
                      ? 'bg-[#38D399]'
                      : 'bg-[#3D3C39]'
                }`}
              />
              <span className="font-mono text-[8.5px] uppercase tracking-[0.12em] text-[#5B5954]">
                IN
              </span>
            </div>

            <div className="flex-1 min-w-0">
              <textarea
                ref={inputRef}
                rows={value.includes('\n') ? Math.min(4, value.split('\n').length) : 1}
                value={value}
                onChange={(e) => onValueChange(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder="Paste any video, X, TikTok, YouTube Music, Spotify, direct .mp4/.mp3/.m3u8, or page URL..."
                className="w-full resize-none bg-transparent text-[13.5px] leading-relaxed text-[#F2F0EC] placeholder:text-[#5B5954] focus:outline-none"
              />

              <div className="mt-1.5 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-[11px] text-[#6D6A64]">
                  {hasValidUrl ? (
                    <span className="font-mono text-[10.5px] text-[#6EE7B7] bg-[#38D399]/10 border border-[#38D399]/25 px-2 py-0.5 rounded">
                      {detectedUrls.length} SIGNAL{detectedUrls.length > 1 ? 'S' : ''} LOCKED
                    </span>
                  ) : (
                    <span className="hidden sm:inline">
                      <kbd className="font-mono text-[9.5px] px-1.5 py-0.5 rounded bg-white/[0.04] border border-white/[0.08] text-[#94918A]">Ctrl+V</kbd> anywhere ·{' '}
                      <kbd className="font-mono text-[9.5px] px-1.5 py-0.5 rounded bg-white/[0.04] border border-white/[0.08] text-[#94918A]">Enter</kbd> capture ·{' '}
                      <kbd className="font-mono text-[9.5px] px-1.5 py-0.5 rounded bg-white/[0.04] border border-white/[0.08] text-[#94918A]">Ctrl+Enter</kbd> inspect
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-1.5">
                  {value && (
                    <button
                      type="button"
                      onClick={() => onValueChange('')}
                      className="h-6 px-2 rounded text-[10.5px] font-mono uppercase tracking-[0.06em] text-[#8B8881] hover:text-[#F2F0EC] hover:bg-white/[0.06] flex items-center gap-1 transition-colors"
                    >
                      <X size={11} />
                      <span>Clr</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handlePasteClipboard}
                    className="h-6 px-2 rounded text-[10.5px] font-mono uppercase tracking-[0.06em] text-[#A9A69E] hover:text-[#F2F0EC] milled-key flex items-center gap-1 transition-colors"
                  >
                    <Clipboard size={11} />
                    <span>Paste</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Optional Collapsible Clip Trim Bar (Start -> End Cut) */}
        <AnimatePresence initial={false}>
          {trimOpen && (
            <motion.div
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              transition={{ duration: 0.18, ease: [0.32, 0.72, 0, 1] }}
              className="overflow-hidden border-t border-white/[0.06] bg-[#0B0B0D]"
            >
              <div className="px-3.5 py-2 flex flex-wrap items-center justify-between gap-2.5 text-[11.5px]">
                <div className="flex items-center gap-2">
                  <Scissors size={13} className="text-[#FF7447]" />
                  <span className="font-mono text-[10.5px] uppercase tracking-[0.08em] text-[#94918A]">
                    Clip Range
                  </span>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      value={options.clipStart || ''}
                      onChange={(e) => onOptionsChange({ ...options, clipStart: e.target.value })}
                      placeholder="0:00"
                      aria-label="Clip start timestamp"
                      className="w-20 h-7 px-2 rounded bg-[#060607] border border-white/[0.08] font-mono text-[11.5px] text-[#F2F0EC] placeholder:text-[#55534E] focus:outline-none focus:border-[#FF541F]/60"
                    />
                    <span className="font-mono text-[10px] text-[#5B5954]">→</span>
                    <input
                      type="text"
                      value={options.clipEnd || ''}
                      onChange={(e) => onOptionsChange({ ...options, clipEnd: e.target.value })}
                      placeholder="end"
                      aria-label="Clip end timestamp"
                      className="w-20 h-7 px-2 rounded bg-[#060607] border border-white/[0.08] font-mono text-[11.5px] text-[#F2F0EC] placeholder:text-[#55534E] focus:outline-none focus:border-[#FF541F]/60"
                    />
                  </div>
                  <span className="text-[11px] text-[#6D6A64] hidden md:inline">
                    Accepts SS, MM:SS, or HH:MM:SS — cuts cleanly via yt-dlp / FFmpeg
                  </span>
                </div>

                {hasTrimActive && (
                  <button
                    type="button"
                    onClick={() => onOptionsChange({ ...options, clipStart: '', clipEnd: '' })}
                    className="font-mono text-[10.5px] text-[#94918A] hover:text-[#F2F0EC]"
                  >
                    Reset Trim
                  </button>
                )}
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Precision Hardware Control Rail */}
        <div className="border-t border-white/[0.06] bg-[#0C0C0E] px-3 py-2 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {/* Output Mode Selector */}
            <div className="inline-flex items-center p-0.5 rounded-lg bg-[#060607] border border-white/[0.07]">
              {OUTPUT_MODES.map((m) => {
                const active = options.outputMode === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => onOptionsChange({ ...options, outputMode: m.id })}
                    className={`relative h-7 px-2 rounded-md text-[11px] font-medium flex items-center gap-1 whitespace-nowrap transition-colors ${
                      active ? 'text-[#F2F0EC]' : 'text-[#7C7973] hover:text-[#D1CEC7]'
                    }`}
                  >
                    {active && (
                      <motion.span
                        layoutId="intake-output-mode"
                        transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                        className="absolute inset-0 rounded-md bg-[#1B1B1F] border border-white/[0.12] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]"
                      />
                    )}
                    <span className="relative z-10 flex items-center gap-1">
                      <span className={active ? 'text-[#FF6D3E]' : ''}>{m.icon}</span>
                      <span>{m.label}</span>
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Resolution + Container */}
            {showVideoControls && (
              <div className="inline-flex items-center gap-1 px-2 h-8 rounded-lg bg-[#060607] border border-white/[0.07]">
                <select
                  aria-label="Target Resolution"
                  value={options.resolution}
                  onChange={(e) =>
                    onOptionsChange({ ...options, resolution: e.target.value as ResolutionTarget })
                  }
                  className="bg-transparent font-mono text-[11px] text-[#F2F0EC] focus:outline-none cursor-pointer"
                >
                  {RESOLUTIONS.map((r) => (
                    <option key={r.id} value={r.id} className="bg-[#121215] text-[#F2F0EC]">
                      {r.label}
                    </option>
                  ))}
                </select>
                <span className="text-white/[0.12]">/</span>
                <select
                  aria-label="Video Container"
                  value={options.videoContainer}
                  onChange={(e) =>
                    onOptionsChange({ ...options, videoContainer: e.target.value as VideoContainer })
                  }
                  className="bg-transparent font-mono text-[11px] uppercase text-[#94918A] focus:outline-none cursor-pointer"
                >
                  <option value="mp4" className="bg-[#121215]">MP4</option>
                  <option value="mkv" className="bg-[#121215]">MKV</option>
                  <option value="webm" className="bg-[#121215]">WEBM</option>
                </select>
              </div>
            )}

            {/* Audio Codec + Bitrate */}
            {showAudioControls && (
              <div className="inline-flex items-center gap-1 px-2 h-8 rounded-lg bg-[#060607] border border-white/[0.07]">
                <select
                  aria-label="Audio Format"
                  value={options.audioFormat}
                  onChange={(e) =>
                    onOptionsChange({ ...options, audioFormat: e.target.value as AudioFormat })
                  }
                  className="bg-transparent font-mono text-[11px] uppercase text-[#F2F0EC] focus:outline-none cursor-pointer"
                >
                  <option value="m4a" className="bg-[#121215]">M4A</option>
                  <option value="mp3" className="bg-[#121215]">MP3</option>
                  <option value="wav" className="bg-[#121215]">WAV</option>
                  <option value="flac" className="bg-[#121215]">FLAC</option>
                  <option value="opus" className="bg-[#121215]">OPUS</option>
                </select>
                {options.audioFormat !== 'wav' && options.audioFormat !== 'flac' && (
                  <>
                    <span className="text-white/[0.12]">/</span>
                    <select
                      aria-label="Audio Bitrate"
                      value={options.audioBitrate}
                      onChange={(e) =>
                        onOptionsChange({ ...options, audioBitrate: e.target.value as AudioBitrate })
                      }
                      className="bg-transparent font-mono text-[11px] text-[#94918A] focus:outline-none cursor-pointer"
                    >
                      <option value="320k" className="bg-[#121215]">320k</option>
                      <option value="256k" className="bg-[#121215]">256k</option>
                      <option value="192k" className="bg-[#121215]">192k</option>
                      <option value="128k" className="bg-[#121215]">128k</option>
                    </select>
                  </>
                )}
              </div>
            )}

            {/* 3-Tier Depth Selector */}
            <div
              title={DEPTH_MODES.find((d) => d.id === options.extractionDepth)?.hint}
              className="inline-flex items-center gap-1 px-2 h-8 rounded-lg bg-[#060607] border border-white/[0.07]"
            >
              <SlidersHorizontal size={11.5} className="text-[#6D6A64] shrink-0" />
              <select
                aria-label="Extraction Depth"
                value={options.extractionDepth}
                onChange={(e) =>
                  onOptionsChange({ ...options, extractionDepth: e.target.value as ExtractionDepth })
                }
                className="bg-transparent text-[11px] text-[#A9A69E] focus:outline-none cursor-pointer"
              >
                {DEPTH_MODES.map((d) => (
                  <option key={d.id} value={d.id} className="bg-[#121215] text-[#F2F0EC]">
                    {d.label}
                  </option>
                ))}
              </select>
            </div>

            {/* Clip Trim Toggle */}
            <button
              type="button"
              onClick={() => setTrimOpen((v) => !v)}
              title="Trim clip start / end timestamp"
              className={`h-8 px-2 rounded-lg text-[11px] font-mono flex items-center gap-1 transition-all border ${
                trimOpen || hasTrimActive
                  ? 'bg-[#FF541F]/14 border-[#FF541F]/40 text-[#FF8C66]'
                  : 'bg-[#060607] border-white/[0.07] text-[#7C7973] hover:text-[#F2F0EC]'
              }`}
            >
              <Scissors size={12} />
              <span className="hidden xl:inline">{hasTrimActive ? 'Trim ON' : 'Trim'}</span>
            </button>
          </div>

          {/* Right Primary Hardware Actuators */}
          <div className="flex items-center gap-1.5 ml-auto shrink-0">
            <button
              type="button"
              disabled={!hasValidUrl || isProbing}
              onClick={() => onInspect(value)}
              className="h-8 px-2.5 rounded-lg text-[11.5px] font-medium milled-key disabled:opacity-35 disabled:pointer-events-none text-[#E2DFD9] flex items-center gap-1.5 whitespace-nowrap transition-all active:scale-[0.98]"
            >
              <MagnifyingGlass size={12.5} weight="regular" />
              <span>Inspect</span>
            </button>

            <button
              type="button"
              disabled={!hasValidUrl || isProbing}
              onClick={() => onGrabNow(value)}
              className="group h-8 pl-3.5 pr-1.5 rounded-full text-[11.5px] font-semibold tracking-[0.02em] bg-[#FF541F] hover:bg-[#FF6838] disabled:opacity-35 disabled:pointer-events-none text-[#0A0807] flex items-center gap-2 whitespace-nowrap shadow-[inset_0_1px_0_rgba(255,255,255,0.35),0_4px_14px_-4px_rgba(255,84,31,0.5)] transition-all active:translate-y-[1px] active:scale-[0.98]"
            >
              <span>{isProbing ? 'Scanning' : 'Capture'}</span>
              <span className="w-5 h-5 rounded-full bg-black/18 flex items-center justify-center transition-transform duration-300 ease-[cubic-bezier(0.32,0.72,0,1)] group-hover:translate-y-[1px]">
                <ArrowDown size={11} weight="bold" />
              </span>
            </button>
          </div>
        </div>
      </div>
    </section>
  );
};

export const CommandIntake = React.memo(CommandIntakeInner);
CommandIntake.displayName = 'CommandIntake';
