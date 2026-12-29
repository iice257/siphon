import React, { useId } from 'react';

interface SiphonLogoProps {
  size?: number;
  className?: string;
}

/**
 * Siphon "Into the paint" mark (Logo 3, pink/white swapped):
 * Cobalt rounded tile, pink upper chevron + yellow lower chevron dropping into white & mint paint waves.
 */
export const SiphonLogo: React.FC<SiphonLogoProps> = ({ size = 32, className = '' }) => {
  const clipId = useId();
  const strokeWidth = size <= 24 ? 32 : 28;

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 256 256"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <defs>
        <clipPath id={clipId}>
          <rect width="256" height="256" rx="62" />
        </clipPath>
      </defs>
      <g clipPath={`url(#${clipId})`}>
        <path d="M0 0H256V213H0z" fill="#1D28E0" />
        <path
          d="M68 48L128 96L188 48"
          stroke="#FF7AB8"
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M68 104L128 152L188 104"
          stroke="#FFD93B"
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M0 204C40 188 74 192 128 200S218 212 256 194V239H0z"
          fill="#FFFFFF"
        />
        <path
          d="M0 236C44 218 88 236 132 230S214 222 256 232V256H0z"
          fill="#35D39A"
        />
      </g>
    </svg>
  );
};
