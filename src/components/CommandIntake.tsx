import React, { useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import {
  ArrowDown,
  Clipboard,
  Compass,
  FilmStrip,
  GitFork,
  MagnifyingGlass,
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
  { id: 'best', label: 'Max' },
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

export const CommandIntake: React.FC<CommandIntakeProps> = ({
  options,
  onOptionsChange,
  isProbing,
  onInspect,
  onGrabNow,
  onReadClipboard,
  externalInputRef,
}) => {
  const [text, setText] = useState('');
  const [isDragOver, setIsDragOver] = useState(false);
  const localRef = useRef<HTMLTextAreaElement | null>(null);
  const inputRef = externalInputRef || localRef;

  const detectedUrls = useMemo(() => extractUrlsFromText(text), [text]);
  const hasValidUrl = detectedUrls.length > 0;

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
      setText((prev) => (prev.trim() ? `${prev.trim()}\n${clip.trim()}` : clip.trim()));
      inputRef.current?.focus();
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (!hasValidUrl) return;
      if (e.ctrlKey || e.metaKey) {
        onInspect(text);
      } else {
        onGrabNow(text);
        setText('');
      }
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragOver(false);
    const dropped =
      e.dataTransfer.getData('text/uri-list') || e.dataTransfer.getData('text/plain') || '';
    if (dropped.trim()) {
      setText((prev) => (prev.trim() ? `${prev.trim()}\n${dropped.trim()}` : dropped.trim()));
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
        isDragOver ? 'ring-1 ring-[#4B91FF]/70 border-[#4B91FF]/60' : ''
      }`}
    >
      <div className="bezel-inner overflow-hidden">
        {/* Top URL Intake Textarea */}
        <div className="relative px-4 pt-3.5 pb-2.5">
          <div className="flex items-start gap-3">
            <div className="mt-1 w-7 h-7 rounded-lg bg-[#4B91FF]/12 border border-[#4B91FF]/25 flex items-center justify-center text-[#78B0FF] shrink-0">
              <Compass size={15} weight="regular" />
            </div>

            <div className="flex-1 min-w-0">
              <textarea
                ref={inputRef}
                rows={text.includes('\n') ? Math.min(4, text.split('\n').length) : 1}
                value={text}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder="Paste any video, YouTube Music, Spotify, X/TikTok link, direct .mp4/.mp3/.m3u8, or page URL..."
                className="w-full resize-none bg-transparent text-[13.5px] leading-relaxed text-[#F4F5F7] placeholder:text-[#5B6270] focus:outline-none"
              />

              <div className="mt-1.5 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-[11px] text-[#6A7282]">
                  {hasValidUrl ? (
                    <span className="font-mono text-[#85B8FF] bg-[#4B91FF]/12 border border-[#4B91FF]/25 px-2 py-0.5 rounded-md">
                      {detectedUrls.length} URL{detectedUrls.length > 1 ? 's' : ''} ready
                    </span>
                  ) : (
                    <span>
                      Press <kbd className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-white/[0.05] border border-white/[0.08] text-[#9AA2B1]">Ctrl+K</kbd> to focus · <kbd className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-white/[0.05] border border-white/[0.08] text-[#9AA2B1]">Enter</kbd> to grab · <kbd className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-white/[0.05] border border-white/[0.08] text-[#9AA2B1]">Ctrl+Enter</kbd> to inspect
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-1.5">
                  {text && (
                    <button
                      type="button"
                      onClick={() => setText('')}
                      className="h-6 px-2 rounded-md text-[11px] text-[#8E95A3] hover:text-[#F4F5F7] hover:bg-white/[0.06] flex items-center gap-1 transition-colors"
                    >
                      <X size={11} />
                      <span>Clear</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handlePasteClipboard}
                    className="h-6 px-2 rounded-md text-[11px] text-[#9AA2B1] hover:text-[#F4F5F7] bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.07] flex items-center gap-1 transition-colors"
                  >
                    <Clipboard size={11} />
                    <span>Paste</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Recessed Precision Format & Extraction Control Rail */}
        <div className="border-t border-white/[0.06] bg-[#0D0F13]/85 px-3 py-2 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {/* Output Mode Segmented Control */}
            <div className="inline-flex items-center p-0.5 rounded-lg bg-[#090A0D] border border-white/[0.06]">
              {OUTPUT_MODES.map((m) => {
                const active = options.outputMode === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => onOptionsChange({ ...options, outputMode: m.id })}
                    className={`relative h-7 px-2 rounded-md text-[11px] font-medium flex items-center gap-1 whitespace-nowrap transition-colors ${
                      active ? 'text-[#F4F5F7]' : 'text-[#7C8494] hover:text-[#C8CDD6]'
                    }`}
                  >
                    {active && (
                      <motion.span
                        layoutId="intake-output-mode"
                        transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                        className="absolute inset-0 rounded-md bg-white/[0.09] border border-white/[0.11] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]"
                      />
                    )}
                    <span className="relative z-10 flex items-center gap-1">
                      {m.icon}
                      <span>{m.label}</span>
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Resolution Selector */}
            {showVideoControls && (
              <div className="inline-flex items-center gap-1 px-2 h-8 rounded-lg bg-[#090A0D] border border-white/[0.06]">
                <select
                  aria-label="Target Resolution"
                  value={options.resolution}
                  onChange={(e) =>
                    onOptionsChange({ ...options, resolution: e.target.value as ResolutionTarget })
                  }
                  className="bg-transparent font-mono text-[11px] text-[#E4E7EC] focus:outline-none cursor-pointer"
                >
                  {RESOLUTIONS.map((r) => (
                    <option key={r.id} value={r.id} className="bg-[#121419] text-[#F4F5F7]">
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
                  className="bg-transparent font-mono text-[11px] uppercase text-[#9AA2B1] focus:outline-none cursor-pointer"
                >
                  <option value="mp4" className="bg-[#121419]">MP4</option>
                  <option value="mkv" className="bg-[#121419]">MKV</option>
                  <option value="webm" className="bg-[#121419]">WEBM</option>
                </select>
              </div>
            )}

            {/* Audio Codec / Bitrate Selector */}
            {showAudioControls && (
              <div className="inline-flex items-center gap-1 px-2 h-8 rounded-lg bg-[#090A0D] border border-white/[0.06]">
                <select
                  aria-label="Audio Format"
                  value={options.audioFormat}
                  onChange={(e) =>
                    onOptionsChange({ ...options, audioFormat: e.target.value as AudioFormat })
                  }
                  className="bg-transparent font-mono text-[11px] uppercase text-[#E4E7EC] focus:outline-none cursor-pointer"
                >
                  <option value="m4a" className="bg-[#121419]">M4A</option>
                  <option value="mp3" className="bg-[#121419]">MP3</option>
                  <option value="wav" className="bg-[#121419]">WAV</option>
                  <option value="flac" className="bg-[#121419]">FLAC</option>
                  <option value="opus" className="bg-[#121419]">OPUS</option>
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
                      className="bg-transparent font-mono text-[11px] text-[#9AA2B1] focus:outline-none cursor-pointer"
                    >
                      <option value="320k" className="bg-[#121419]">320k</option>
                      <option value="256k" className="bg-[#121419]">256k</option>
                      <option value="192k" className="bg-[#121419]">192k</option>
                      <option value="128k" className="bg-[#121419]">128k</option>
                    </select>
                  </>
                )}
              </div>
            )}

            {/* 3-Tier Depth Selector */}
            <div
              title={DEPTH_MODES.find((d) => d.id === options.extractionDepth)?.hint}
              className="inline-flex items-center gap-1 px-2 h-8 rounded-lg bg-[#090A0D] border border-white/[0.06]"
            >
              <SlidersHorizontal size={11.5} className="text-[#6A7282] shrink-0" />
              <select
                aria-label="Extraction Depth"
                value={options.extractionDepth}
                onChange={(e) =>
                  onOptionsChange({ ...options, extractionDepth: e.target.value as ExtractionDepth })
                }
                className="bg-transparent text-[11px] text-[#B0B7C3] focus:outline-none cursor-pointer"
              >
                {DEPTH_MODES.map((d) => (
                  <option key={d.id} value={d.id} className="bg-[#121419] text-[#F4F5F7]">
                    {d.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Primary Action Buttons */}
          <div className="flex items-center gap-1.5 ml-auto shrink-0">
            <button
              type="button"
              disabled={!hasValidUrl || isProbing}
              onClick={() => onInspect(text)}
              className="h-8 px-2.5 rounded-lg text-[11.5px] font-medium bg-white/[0.045] hover:bg-white/[0.085] disabled:opacity-40 disabled:pointer-events-none border border-white/[0.08] text-[#D8DCE3] flex items-center gap-1.5 whitespace-nowrap transition-all active:scale-[0.98]"
            >
              <MagnifyingGlass size={12.5} weight="regular" />
              <span>Inspect</span>
            </button>

            <button
              type="button"
              disabled={!hasValidUrl || isProbing}
              onClick={() => {
                onGrabNow(text);
                setText('');
              }}
              className="group h-8 pl-3 pr-1.5 rounded-full text-[11.5px] font-semibold bg-[#4B91FF] hover:bg-[#5E9DFF] disabled:opacity-40 disabled:pointer-events-none text-[#06090F] flex items-center gap-1.5 whitespace-nowrap shadow-[inset_0_1px_0_rgba(255,255,255,0.35)] transition-all active:scale-[0.98]"
            >
              <span>{isProbing ? 'Scanning...' : 'Grab Now'}</span>
              <span className="w-5 h-5 rounded-full bg-black/15 flex items-center justify-center transition-transform duration-300 ease-[cubic-bezier(0.32,0.72,0,1)] group-hover:translate-y-[1px]">
                <ArrowDown size={11} weight="bold" />
              </span>
            </button>
          </div>
        </div>
      </div>
    </section>
  );
};
