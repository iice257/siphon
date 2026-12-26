import React, { useState } from 'react';
import { Check, Plus, Sliders, Trash } from '@phosphor-icons/react';
import type {
  AppSettings,
  AudioBitrate,
  AudioFormat,
  DownloadPreset,
  ExtractionDepth,
  OutputMode,
  ResolutionTarget,
  VideoContainer,
} from '@shared/types';

interface PresetsViewProps {
  settings: AppSettings;
  onSelectPreset: (preset: DownloadPreset) => void;
  onSavePresets: (presets: DownloadPreset[], activePresetId?: string) => void;
}

export const PresetsView: React.FC<PresetsViewProps> = ({
  settings,
  onSelectPreset,
  onSavePresets,
}) => {
  const [name, setName] = useState('');
  const [outputMode, setOutputMode] = useState<OutputMode>('video+audio');
  const [resolution, setResolution] = useState<ResolutionTarget>('1080');
  const [videoContainer, setVideoContainer] = useState<VideoContainer>('mp4');
  const [audioFormat, setAudioFormat] = useState<AudioFormat>('m4a');
  const [audioBitrate, setAudioBitrate] = useState<AudioBitrate>('320k');
  const [extractionDepth, setExtractionDepth] = useState<ExtractionDepth>('auto');

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = name.trim();
    if (!cleanName) return;

    const newPreset: DownloadPreset = {
      id: `preset-custom-${Date.now()}`,
      name: cleanName,
      description: `${outputMode} · ${resolution === 'best' ? 'Max' : `${resolution}p`} · ${
        outputMode === 'audio-only' ? audioFormat.toUpperCase() : videoContainer.toUpperCase()
      }`,
      options: {
        outputMode,
        resolution,
        videoContainer,
        audioFormat,
        audioBitrate,
        embedThumbnail: settings.embedThumbnail,
        downloadSubtitles: settings.downloadSubtitles,
        perSiteSubfolder: settings.perSiteSubfolder,
        extractionDepth,
      },
    };

    onSavePresets([...settings.presets, newPreset], newPreset.id);
    setName('');
  };

  const handleDelete = (id: string) => {
    const next = settings.presets.filter((p) => p.id !== id);
    if (next.length === 0) return;
    const nextActive = settings.activePresetId === id ? next[0].id : settings.activePresetId;
    onSavePresets(next, nextActive);
  };

  return (
    <div className="flex-1 overflow-y-auto">
      <div className="px-7 py-6 max-w-4xl">
        <div className="pb-5 border-b border-white/[0.08]">
          <div className="font-mono text-[10px] uppercase tracking-[0.14em] text-[#FF7447] mb-1">
            Capture Profiles
          </div>
          <h2 className="font-display text-[22px] font-bold tracking-[-0.02em] text-[#F2F0EC]">
            Quick-Grab Presets
          </h2>
          <p className="mt-1 text-[12.5px] text-[#8B8881]">
            Your active preset drives the Global Hotkey, Clipboard Watcher, System Tray, and Always-on-Top Mini Drop-Box.
          </p>
        </div>

        {/* Presets List */}
        <div className="divide-y divide-white/[0.06] border-b border-white/[0.06]">
          {settings.presets.map((preset, idx) => {
            const isActive = preset.id === settings.activePresetId;
            return (
              <div
                key={preset.id}
                onClick={() => onSelectPreset(preset)}
                className={`py-3.5 px-3 -mx-3 rounded-lg flex items-center justify-between gap-4 cursor-pointer transition-colors ${
                  isActive ? 'bg-[#FF541F]/[0.07]' : 'hover:bg-white/[0.025]'
                }`}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span className="font-mono text-[10px] text-[#52504C] w-4 shrink-0">
                    {String(idx + 1).padStart(2, '0')}
                  </span>
                  <div
                    className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 border ${
                      isActive
                        ? 'bg-[#FF541F] border-[#FF541F] text-[#0A0807]'
                        : 'bg-[#101012] border-white/[0.08] text-[#8B8881]'
                    }`}
                  >
                    {isActive ? <Check size={15} weight="bold" /> : <Sliders size={15} />}
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-[13.5px] font-medium text-[#F2F0EC]">
                        {preset.name}
                      </span>
                      {isActive && (
                        <span className="font-mono text-[9.5px] uppercase tracking-[0.08em] px-1.5 py-px rounded bg-[#FF541F]/16 text-[#FF8C66]">
                          Active
                        </span>
                      )}
                    </div>
                    <p className="text-[12px] text-[#7C7973] truncate">{preset.description}</p>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <span className="font-mono text-[10.5px] px-2 py-0.5 rounded bg-[#08080A] border border-white/[0.07] text-[#A9A69E]">
                    {preset.options.outputMode} · {preset.options.resolution === 'best' ? 'MAX' : `${preset.options.resolution}p`}
                  </span>
                  {!preset.builtIn && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleDelete(preset.id);
                      }}
                      title="Delete custom preset"
                      className="w-7 h-7 rounded-md hover:bg-[#F04438]/15 text-[#7C7973] hover:text-[#FCA5A5] flex items-center justify-center"
                    >
                      <Trash size={13} />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {/* Create New Custom Preset */}
        <form onSubmit={handleCreate} className="mt-7 space-y-4">
          <div className="font-mono text-[10.5px] font-semibold uppercase tracking-[0.12em] text-[#8B8881]">
            New Custom Profile
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-1.5 md:col-span-2">
              <label className="block text-[11.5px] text-[#A9A69E]">Preset Name</label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Premiere Edit Kit · 1440p + WAV"
                className="w-full h-9 px-3 rounded-lg hardware-well text-[13px] text-[#F2F0EC] placeholder:text-[#5B5954] focus:outline-none focus:border-[#FF541F]/60"
              />
            </div>

            <div className="space-y-1.5">
              <label className="block text-[11.5px] text-[#A9A69E]">Output Mode</label>
              <select
                value={outputMode}
                onChange={(e) => setOutputMode(e.target.value as OutputMode)}
                className="w-full h-9 px-3 rounded-lg hardware-well text-[12.5px] text-[#F2F0EC] focus:outline-none"
              >
                <option value="video+audio" className="bg-[#121215]">Video + Audio (Muxed)</option>
                <option value="audio-only" className="bg-[#121215]">Audio Only (Sound)</option>
                <option value="separate" className="bg-[#121215]">Separate Video + Audio Files</option>
                <option value="video-only" className="bg-[#121215]">Silent Video Only</option>
              </select>
            </div>

            <div className="space-y-1.5">
              <label className="block text-[11.5px] text-[#A9A69E]">Target Resolution</label>
              <select
                value={resolution}
                onChange={(e) => setResolution(e.target.value as ResolutionTarget)}
                className="w-full h-9 px-3 rounded-lg hardware-well font-mono text-[12.5px] text-[#F2F0EC] focus:outline-none"
              >
                <option value="best" className="bg-[#121215]">Max Available (4K / 8K)</option>
                <option value="2160" className="bg-[#121215]">2160p (4K)</option>
                <option value="1440" className="bg-[#121215]">1440p (2K)</option>
                <option value="1080" className="bg-[#121215]">1080p</option>
                <option value="720" className="bg-[#121215]">720p</option>
                <option value="480" className="bg-[#121215]">480p</option>
                <option value="360" className="bg-[#121215]">360p</option>
              </select>
            </div>

            <div className="space-y-1.5">
              <label className="block text-[11.5px] text-[#A9A69E]">Video Container</label>
              <select
                value={videoContainer}
                onChange={(e) => setVideoContainer(e.target.value as VideoContainer)}
                className="w-full h-9 px-3 rounded-lg hardware-well font-mono text-[12.5px] uppercase text-[#F2F0EC] focus:outline-none"
              >
                <option value="mp4" className="bg-[#121215]">MP4</option>
                <option value="mkv" className="bg-[#121215]">MKV</option>
                <option value="webm" className="bg-[#121215]">WEBM</option>
              </select>
            </div>

            <div className="space-y-1.5">
              <label className="block text-[11.5px] text-[#A9A69E]">Audio Format &amp; Bitrate</label>
              <div className="grid grid-cols-2 gap-2">
                <select
                  value={audioFormat}
                  onChange={(e) => setAudioFormat(e.target.value as AudioFormat)}
                  className="h-9 px-3 rounded-lg hardware-well font-mono text-[12.5px] uppercase text-[#F2F0EC] focus:outline-none"
                >
                  <option value="m4a" className="bg-[#121215]">M4A</option>
                  <option value="mp3" className="bg-[#121215]">MP3</option>
                  <option value="wav" className="bg-[#121215]">WAV</option>
                  <option value="flac" className="bg-[#121215]">FLAC</option>
                  <option value="opus" className="bg-[#121215]">OPUS</option>
                </select>
                <select
                  value={audioBitrate}
                  onChange={(e) => setAudioBitrate(e.target.value as AudioBitrate)}
                  className="h-9 px-3 rounded-lg hardware-well font-mono text-[12.5px] text-[#F2F0EC] focus:outline-none"
                >
                  <option value="320k" className="bg-[#121215]">320k</option>
                  <option value="256k" className="bg-[#121215]">256k</option>
                  <option value="192k" className="bg-[#121215]">192k</option>
                  <option value="128k" className="bg-[#121215]">128k</option>
                </select>
              </div>
            </div>

            <div className="space-y-1.5 md:col-span-2">
              <label className="block text-[11.5px] text-[#A9A69E]">Default Extraction Depth</label>
              <select
                value={extractionDepth}
                onChange={(e) => setExtractionDepth(e.target.value as ExtractionDepth)}
                className="w-full h-9 px-3 rounded-lg hardware-well text-[12.5px] text-[#F2F0EC] focus:outline-none"
              >
                <option value="auto" className="bg-[#121215]">Auto 3-Tier (Fastest, escalates automatically)</option>
                <option value="deep-1hop" className="bg-[#121215]">Deep Scan + 1-Hop Link Follower</option>
                <option value="force-sniffer" className="bg-[#121215]">Force Hidden Browser Sniffer</option>
              </select>
            </div>
          </div>

          <button
            type="submit"
            disabled={!name.trim()}
            className="h-9 px-4 rounded-full text-[12px] font-semibold bg-[#FF541F] hover:bg-[#FF6838] disabled:opacity-35 text-[#0A0807] inline-flex items-center gap-1.5 transition-all active:scale-[0.98]"
          >
            <Plus size={14} weight="bold" />
            <span>Save &amp; Activate Preset</span>
          </button>
        </form>
      </div>
    </div>
  );
};
