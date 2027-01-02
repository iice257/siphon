import React, { useState } from 'react';
import { DownloadSimple, FilmSlate, MusicNotes } from '@phosphor-icons/react';
import type {
  AudioFormat,
  DownloadOptions,
  DownloadPreset,
  OutputMode,
  ResolutionTarget,
  VideoContainer,
} from '@shared/types';
import type { LinkVerdict } from '@shared/linkCheck';

interface OptionsViewProps {
  linkValue: string;
  verdict: LinkVerdict;
  options: DownloadOptions;
  presets: DownloadPreset[];
  activePresetId: string;
  onChangeOptions: (next: DownloadOptions) => void;
  onSelectPreset: (preset: DownloadPreset) => void;
  onDownload: () => void;
  onCancel: () => void;
}

const FILE_TYPE_HINTS: Record<string, string> = {
  mp4: 'Plays on anything',
  mkv: 'Best for high-res & subtitles',
  webm: 'Smaller web file',
  m4a: 'Plays on iPhone & Windows',
  mp3: 'Works on every player',
  wav: 'Uncompressed studio audio',
  flac: 'Lossless audio',
  opus: 'Tiny high-quality audio',
};

export const OptionsView: React.FC<OptionsViewProps> = ({
  linkValue,
  verdict,
  options,
  presets,
  activePresetId,
  onChangeOptions,
  onSelectPreset,
  onDownload,
  onCancel,
}) => {
  const [useClip, setUseClip] = useState(Boolean(options.clipStart || options.clipEnd));
  const isAudioOnly = options.outputMode === 'audio-only';

  const patch = (p: Partial<DownloadOptions>) => {
    onChangeOptions({ ...options, ...p });
  };

  return (
    <main className="relative z-10 flex-1 overflow-y-auto px-5 sm:px-10 pt-2 pb-16">
      <div className="max-w-[960px] mx-auto grid grid-cols-1 md:grid-cols-2 gap-8 md:gap-12 items-start">
        {/* Left: preview & headline */}
        <div className="space-y-5">
          <div className="paint-card overflow-hidden p-5 space-y-4">
            <div className="aspect-[16/9] rounded-2xl bg-gradient-to-br from-[#E9EBFF] via-[#FFF4C2] to-[#FFD6EA] flex flex-col items-center justify-center gap-2 text-[#10146B] px-6 text-center">
              {isAudioOnly || verdict.what === 'song' ? (
                <MusicNotes size={42} weight="duotone" className="text-[#1D28E0]" />
              ) : (
                <FilmSlate size={42} weight="duotone" className="text-[#1D28E0]" />
              )}
              <div className="text-[14px] font-semibold text-[#10146B]/80 truncate max-w-full">
                {verdict.site || 'Ready to save'}
              </div>
            </div>

            <div className="space-y-1">
              <h1 className="font-display text-[30px] sm:text-[38px] text-[#10146B] break-words">
                {verdict.file || (verdict.site ? `${verdict.site} ${verdict.what}` : 'Download options')}
              </h1>
              <p className="text-[15.5px] text-[#3D4190] break-all line-clamp-2">
                {linkValue || 'Choose how Siphon saves your next link.'}
              </p>
            </div>
          </div>

          {presets.length > 0 && (
            <div className="space-y-2">
              <div className="text-[14px] font-semibold text-[#3D4190]">Quick presets</div>
              <div className="flex flex-wrap gap-2">
                {presets.map((p) => {
                  const active = p.id === activePresetId;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => onSelectPreset(p)}
                      className={`min-h-[38px] px-3.5 rounded-full text-[14px] font-semibold transition-colors cursor-pointer ${
                        active
                          ? 'bg-[#10146B] text-white'
                          : 'bg-white text-[#10146B] shadow-[inset_0_0_0_2px_#10146B] hover:bg-[#E9EBFF]'
                      }`}
                    >
                      {p.name}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Right: clean plain-English option rows */}
        <div className="paint-card p-6 sm:p-7 space-y-1">
          {/* Save as */}
          <div className="paint-set-row flex-wrap">
            <div>
              <b className="text-[17px] font-semibold block">Save as</b>
              <span className="text-[14.5px] text-[#3D4190]">
                Video, sound only, or split into two files
              </span>
            </div>
            <select
              aria-label="Save as"
              value={options.outputMode}
              onChange={(e) => patch({ outputMode: e.target.value as OutputMode })}
              className="paint-select"
            >
              <option value="video+audio">Video</option>
              <option value="audio-only">Sound only</option>
              <option value="separate">Video + sound separate</option>
              <option value="video-only">Silent video</option>
            </select>
          </div>

          {/* Quality */}
          {!isAudioOnly && (
            <div className="paint-set-row">
              <div>
                <b className="text-[17px] font-semibold block">Quality</b>
                <span className="text-[14.5px] text-[#3D4190]">
                  Higher quality takes more space
                </span>
              </div>
              <select
                aria-label="Quality"
                value={options.resolution}
                onChange={(e) =>
                  patch({
                    resolution: e.target.value as ResolutionTarget,
                    specificFormatId: undefined,
                  })
                }
                className="paint-select"
              >
                <option value="best">Best</option>
                <option value="2160">4K (2160p)</option>
                <option value="1440">1440p</option>
                <option value="1080">1080p HD</option>
                <option value="720">720p</option>
                <option value="480">480p</option>
                <option value="360">360p</option>
              </select>
            </div>
          )}

          {/* How much (Full vs Clip) */}
          <div className="paint-set-row flex-col !items-stretch gap-3">
            <div className="flex items-center justify-between gap-4">
              <div>
                <b className="text-[17px] font-semibold block">How much</b>
                <span className="text-[14.5px] text-[#3D4190]">
                  Save the whole thing or trim a clip
                </span>
              </div>
              <span className="paint-seg">
                <button
                  type="button"
                  aria-pressed={!useClip}
                  onClick={() => {
                    setUseClip(false);
                    patch({ clipStart: undefined, clipEnd: undefined });
                  }}
                >
                  All of it
                </button>
                <button
                  type="button"
                  aria-pressed={useClip}
                  onClick={() => setUseClip(true)}
                >
                  Clip
                </button>
              </span>
            </div>

            {useClip && (
              <div className="flex items-center gap-3 pt-1">
                <label className="flex-1 space-y-1">
                  <span className="text-[13px] font-semibold text-[#3D4190] block">From</span>
                  <input
                    type="text"
                    placeholder="0:00"
                    value={options.clipStart || ''}
                    onChange={(e) => patch({ clipStart: e.target.value.trim() || undefined })}
                    className="paint-input w-full"
                  />
                </label>
                <label className="flex-1 space-y-1">
                  <span className="text-[13px] font-semibold text-[#3D4190] block">To</span>
                  <input
                    type="text"
                    placeholder="0:30"
                    value={options.clipEnd || ''}
                    onChange={(e) => patch({ clipEnd: e.target.value.trim() || undefined })}
                    className="paint-input w-full"
                  />
                </label>
              </div>
            )}
          </div>

          {/* Subtitles */}
          {!isAudioOnly && (
            <div className="paint-set-row">
              <div>
                <b className="text-[17px] font-semibold block">Subtitles</b>
                <span className="text-[14.5px] text-[#3D4190]">
                  Save captions if the video has them
                </span>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={options.downloadSubtitles}
                aria-label="Subtitles"
                onClick={() => patch({ downloadSubtitles: !options.downloadSubtitles })}
                className="paint-tog"
              >
                <span />
              </button>
            </div>
          )}

          {/* File type */}
          <div className="paint-set-row">
            <div>
              <b className="text-[17px] font-semibold block">File type</b>
              <span className="text-[14.5px] text-[#3D4190]">
                {isAudioOnly
                  ? FILE_TYPE_HINTS[options.audioFormat] || 'Audio file'
                  : FILE_TYPE_HINTS[options.videoContainer] || 'Video file'}
              </span>
            </div>
            {isAudioOnly ? (
              <select
                aria-label="Audio file type"
                value={options.audioFormat}
                onChange={(e) => patch({ audioFormat: e.target.value as AudioFormat })}
                className="paint-select"
              >
                <option value="m4a">M4A</option>
                <option value="mp3">MP3</option>
                <option value="wav">WAV</option>
                <option value="flac">FLAC</option>
                <option value="opus">Opus</option>
              </select>
            ) : (
              <select
                aria-label="Video file type"
                value={options.videoContainer}
                onChange={(e) => patch({ videoContainer: e.target.value as VideoContainer })}
                className="paint-select"
              >
                <option value="mp4">MP4</option>
                <option value="mkv">MKV</option>
                <option value="webm">WebM</option>
              </select>
            )}
          </div>

          {/* Action footer */}
          <div className="pt-5 flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={onDownload}
              disabled={!linkValue.trim()}
              className="paint-btn paint-btn-go"
            >
              <DownloadSimple size={20} weight="bold" />
              <span>Download</span>
            </button>
            <button type="button" onClick={onCancel} className="paint-link">
              Cancel
            </button>
          </div>
        </div>
      </div>
    </main>
  );
};
