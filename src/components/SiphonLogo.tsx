import React from 'react';

interface SiphonLogoProps {
  size?: number;
  className?: string;
}

export const SiphonLogo: React.FC<SiphonLogoProps> = ({ size = 22, className = '' }) => (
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
      <linearGradient id="siphon-bg-v2" x1="128" y1="12" x2="128" y2="244" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#1D1D20" />
        <stop offset="55%" stopColor="#111113" />
        <stop offset="100%" stopColor="#070708" />
      </linearGradient>
      <linearGradient id="siphon-ring-v2" x1="128" y1="12" x2="128" y2="244" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#F2F0EC" stopOpacity="0.24" />
        <stop offset="50%" stopColor="#F2F0EC" stopOpacity="0.06" />
        <stop offset="100%" stopColor="#F2F0EC" stopOpacity="0.12" />
      </linearGradient>
      <linearGradient id="siphon-verm-v2" x1="128" y1="120" x2="128" y2="196" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#FF7B4E" />
        <stop offset="50%" stopColor="#FF541F" />
        <stop offset="100%" stopColor="#D93B0B" />
      </linearGradient>
    </defs>
    <rect x="12" y="12" width="232" height="232" rx="56" fill="url(#siphon-bg-v2)" />
    <rect x="14" y="14" width="228" height="228" rx="54" stroke="url(#siphon-ring-v2)" strokeWidth="4" />
    <path
      d="M74 84L128 132L182 84"
      stroke="#F2F0EC"
      strokeOpacity="0.95"
      strokeWidth="20"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <path
      d="M74 134L128 182L182 134"
      stroke="url(#siphon-verm-v2)"
      strokeWidth="20"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <path
      d="M96 205H160"
      stroke="#FF541F"
      strokeOpacity="0.78"
      strokeWidth="12"
      strokeLinecap="round"
    />
  </svg>
);
