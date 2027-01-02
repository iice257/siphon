import React, { useState } from 'react';
import {
  ClipboardText,
  Desktop,
  DownloadSimple,
  LinkSimple,
  X,
} from '@phosphor-icons/react';
import type { LinkVerdict } from '@shared/linkCheck';

interface LinkFieldProps {
  value: string;
  onChange: (next: string) => void;
  verdict: LinkVerdict;
  isBusy?: boolean;
  compact?: boolean;
  placeholder?: string;
  inputRef?: React.RefObject<HTMLInputElement | null>;
  onPasteAction: () => void;
  onDownloadAction: () => void;
  onLinkPcAction?: () => void;
  onStopAction?: () => void;
}

export const LinkField: React.FC<LinkFieldProps> = ({
  value,
  onChange,
  verdict,
  isBusy = false,
  compact = false,
  placeholder = 'Paste a link here',
  inputRef,
  onPasteAction,
  onDownloadAction,
  onLinkPcAction,
  onStopAction,
}) => {
  const [focused, setFocused] = useState(false);

  const showCaret = !value && !focused;

  const handlePrimaryClick = () => {
    if (isBusy && onStopAction) {
      onStopAction();
      return;
    }
    if (verdict.kind === 'ok') {
      onDownloadAction();
      return;
    }
    if (verdict.kind === 'pc' && onLinkPcAction) {
      onLinkPcAction();
      return;
    }
    onPasteAction();
  };

  let buttonLabel = 'Paste';
  let buttonIcon: React.ReactNode = <ClipboardText size={compact ? 17 : 20} weight="bold" />;
  if (isBusy && onStopAction) {
    buttonLabel = 'Stop';
    buttonIcon = <X size={compact ? 17 : 20} weight="bold" />;
  } else if (verdict.kind === 'ok') {
    buttonLabel = 'Download';
    buttonIcon = <DownloadSimple size={compact ? 17 : 20} weight="bold" />;
  } else if (verdict.kind === 'pc') {
    buttonLabel = 'Link my PC';
    buttonIcon = <Desktop size={compact ? 17 : 20} weight="bold" />;
  }

  return (
    <div
      className={`paint-field ${compact ? '!py-[5px] !pr-[5px] !pl-[16px]' : ''}`}
      data-tone={verdict.tone}
    >
      <label className="paint-field-input-wrap relative flex-1 block">
        {showCaret && <i className="paint-caret" aria-hidden="true" />}
        <input
          ref={inputRef}
          type="text"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              handlePrimaryClick();
            }
          }}
          placeholder={placeholder}
          aria-label="Video or song link"
          autoComplete="off"
          spellCheck={false}
          className={compact ? '!h-[44px] !text-[16.5px]' : ''}
        />
      </label>

      {value && !isBusy && (
        <button
          type="button"
          onClick={() => onChange('')}
          aria-label="Clear link"
          className="w-8 h-8 rounded-full hover:bg-[#10146B]/8 text-[#75757D] hover:text-[#10146B] flex items-center justify-center shrink-0 transition-colors"
        >
          <X size={16} weight="bold" />
        </button>
      )}

      <span className="paint-lk mr-1" aria-hidden="true">
        <LinkSimple size={compact ? 20 : 22} weight="bold" />
      </span>

      <span className="paint-field-act shrink-0">
        <button
          type="button"
          onClick={handlePrimaryClick}
          className={`paint-btn paint-btn-go ${
            compact ? '!min-h-[44px] !text-[15.5px] !px-[16px]' : ''
          }`}
        >
          {buttonIcon}
          <span>{buttonLabel}</span>
        </button>
      </span>
    </div>
  );
};
