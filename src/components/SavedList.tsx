import React, { useState } from 'react';
import {
  ArrowClockwise,
  Copy,
  DotsThree,
  DownloadSimple,
  FilmSlate,
  FolderOpen,
  MusicNotes,
  Play,
  SignIn,
  SplitHorizontal,
  Trash,
} from '@phosphor-icons/react';
import type { DownloadJob, DownloadOptions } from '@shared/types';
import { isAuthRequiredError } from '@shared/linkCheck';
import { formatDuration } from '@shared/urlUtils';

interface SavedListProps {
  jobs: DownloadJob[];
  isDesktop: boolean;
  onPlayOrSave: (job: DownloadJob) => void;
  onRevealFolder: (filePath: string) => void;
  onRetry: (jobId: string, override?: Partial<DownloadOptions>) => void;
  onRemove: (jobId: string) => void;
  onCopyUrl: (url: string) => void;
  onSignInForJob: (job: DownloadJob) => void;
  onClearFinished: () => void;
}

export const SavedList: React.FC<SavedListProps> = ({
  jobs,
  isDesktop,
  onPlayOrSave,
  onRevealFolder,
  onRetry,
  onRemove,
  onCopyUrl,
  onSignInForJob,
  onClearFinished,
}) => {
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);

  const visibleJobs = jobs.slice(0, 40);
  const hasFinished = jobs.some(
    (j) => j.status === 'completed' || j.status === 'failed' || j.status === 'canceled'
  );

  return (
    <section className="paint-card p-5 pb-3 self-start w-full">
      <div className="flex items-center justify-between gap-2 mb-2 px-1">
        <h3 className="font-display text-[25px] text-[#10146B]">Saved</h3>
        {hasFinished && jobs.length > 2 && (
          <button
            type="button"
            onClick={onClearFinished}
            className="text-[13.5px] font-semibold text-[#3D4190] hover:text-[#1D28E0] cursor-pointer"
          >
            Clear list
          </button>
        )}
      </div>

      {visibleJobs.length === 0 ? (
        <div className="py-8 px-2 text-center text-[15.5px] text-[#3D4190]">
          Your saved videos and songs show up here.
        </div>
      ) : (
        <ul className="divide-y divide-[#10146B]/12">
          {visibleJobs.map((job) => {
            const needsLogin = job.status === 'failed' && isAuthRequiredError(job.error);
            const isFailed = job.status === 'failed' || job.status === 'canceled';
            const isDone = job.status === 'completed';
            const menuOpen = openMenuId === job.id;

            const subLine = isDone
              ? [job.platform, job.duration ? formatDuration(job.duration) : null]
                  .filter(Boolean)
                  .join(', ')
              : isFailed
                ? needsLogin
                  ? 'Needs sign-in'
                  : job.status === 'canceled'
                    ? 'Stopped'
                    : 'Could not save'
                : `${Math.round(job.progress)}% · ${job.platform}`;

            return (
              <li key={job.id} className="relative flex items-center gap-3 py-2.5">
                {/* Thumbnail */}
                <div className="w-[62px] h-[46px] rounded-xl overflow-hidden bg-[#E9EBFF] shrink-0 grid place-items-center">
                  {job.thumbnail ? (
                    <img
                      src={job.thumbnail}
                      alt=""
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                      loading="lazy"
                    />
                  ) : job.isAudioOnly || job.options.outputMode === 'audio-only' ? (
                    <MusicNotes size={22} className="text-[#1D28E0]" />
                  ) : (
                    <FilmSlate size={22} className="text-[#1D28E0]" />
                  )}
                </div>

                {/* Title & subtitle */}
                <div className="flex-1 min-w-0">
                  <b className="block text-[16px] font-bold text-[#10146B] truncate">
                    {job.title}
                  </b>
                  <span
                    className={`block text-[14px] truncate ${
                      isFailed ? 'text-[#D92D2D] font-medium' : 'text-[#3D4190]'
                    }`}
                  >
                    {subLine}
                  </span>
                </div>

                {/* Primary row button */}
                {isDone ? (
                  <button
                    type="button"
                    onClick={() => onPlayOrSave(job)}
                    className="paint-btn paint-btn-sm shrink-0"
                  >
                    {isDesktop ? (
                      <>
                        <Play size={15} weight="fill" />
                        <span>Play</span>
                      </>
                    ) : (
                      <>
                        <DownloadSimple size={15} weight="bold" />
                        <span>Save here</span>
                      </>
                    )}
                  </button>
                ) : needsLogin ? (
                  <button
                    type="button"
                    onClick={() => onSignInForJob(job)}
                    className="paint-btn paint-btn-sm shrink-0"
                  >
                    <SignIn size={15} weight="bold" />
                    <span>Sign in</span>
                  </button>
                ) : isFailed ? (
                  <button
                    type="button"
                    onClick={() => onRetry(job.id)}
                    className="paint-btn paint-btn-sm shrink-0"
                  >
                    <ArrowClockwise size={15} weight="bold" />
                    <span>Try again</span>
                  </button>
                ) : null}

                {/* Overflow menu button */}
                <button
                  type="button"
                  aria-label="More options"
                  onClick={() => setOpenMenuId(menuOpen ? null : job.id)}
                  className="paint-ib !w-9 !h-9"
                >
                  <DotsThree size={22} weight="bold" />
                </button>

                {menuOpen && (
                  <div
                    onMouseLeave={() => setOpenMenuId(null)}
                    className="absolute right-1 top-12 z-30 w-52 bg-white rounded-2xl p-1.5 shadow-[0_14px_34px_-10px_rgba(16,20,107,0.35),0_0_0_1.5px_rgba(16,20,107,0.14)] text-left"
                  >
                    {isDesktop && job.primaryFilePath && (
                      <button
                        type="button"
                        onClick={() => {
                          setOpenMenuId(null);
                          onRevealFolder(job.primaryFilePath!);
                        }}
                        className="w-full px-3 py-2 rounded-xl hover:bg-[#E9EBFF] text-[14.5px] font-semibold text-[#10146B] flex items-center gap-2.5 cursor-pointer"
                      >
                        <FolderOpen size={16} />
                        <span>Show in folder</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setOpenMenuId(null);
                        onRetry(job.id, { outputMode: 'audio-only' });
                      }}
                      className="w-full px-3 py-2 rounded-xl hover:bg-[#E9EBFF] text-[14.5px] font-semibold text-[#10146B] flex items-center gap-2.5 cursor-pointer"
                    >
                      <MusicNotes size={16} />
                      <span>Save sound only</span>
                    </button>
                    {isDesktop && (
                      <button
                        type="button"
                        onClick={() => {
                          setOpenMenuId(null);
                          onRetry(job.id, { outputMode: 'separate' });
                        }}
                        className="w-full px-3 py-2 rounded-xl hover:bg-[#E9EBFF] text-[14.5px] font-semibold text-[#10146B] flex items-center gap-2.5 cursor-pointer"
                      >
                        <SplitHorizontal size={16} />
                        <span>Split video + sound</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setOpenMenuId(null);
                        onCopyUrl(job.sourceUrl);
                      }}
                      className="w-full px-3 py-2 rounded-xl hover:bg-[#E9EBFF] text-[14.5px] font-semibold text-[#10146B] flex items-center gap-2.5 cursor-pointer"
                    >
                      <Copy size={16} />
                      <span>Copy link</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setOpenMenuId(null);
                        onRemove(job.id);
                      }}
                      className="w-full px-3 py-2 rounded-xl hover:bg-[#FEE2E2] text-[14.5px] font-semibold text-[#D92D2D] flex items-center gap-2.5 cursor-pointer"
                    >
                      <Trash size={16} />
                      <span>Remove</span>
                    </button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
};
