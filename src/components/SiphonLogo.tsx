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
      <linearGradient id="siphon-bg-g" x1="128" y1="12" x2="128" y2="244" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#1B202A" />
        <stop offset="55%" stopColor="#11141B" />
        <stop offset="100%" stopColor="#090B0E" />
      </linearGradient>
      <linearGradient id="siphon-ring-g" x1="128" y1="12" x2="128" y2="244" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.22" />
        <stop offset="50%" stopColor="#FFFFFF" stopOpacity="0.06" />
        <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0.12" />
      </linearGradient>
      <linearGradient id="siphon-cobalt-g" x1="128" y1="56" x2="128" y2="196" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#8BC0FF" />
        <stop offset="50%" stopColor="#4B91FF" />
        <stop offset="100%" stopColor="#2563EB" />
      </linearGradient>
    </defs>
    <rect x="12" y="12" width="232" height="232" rx="56" fill="url(#siphon-bg-g)" />
    <rect x="14" y="14" width="228" height="228" rx="54" stroke="url(#siphon-ring-g)" strokeWidth="4" />
    <path
      d="M74 86L128 134L182 86"
      stroke="#F4F5F7"
      strokeOpacity="0.92"
      strokeWidth="20"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <path
      d="M74 134L128 182L182 134"
      stroke="url(#siphon-cobalt-g)"
      strokeWidth="20"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <path
      d="M96 204H160"
      stroke="#4B91FF"
      strokeOpacity="0.65"
      strokeWidth="12"
      strokeLinecap="round"
    />
  </svg>
);
