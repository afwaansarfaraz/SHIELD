import { useId } from 'react';

interface BrandEmblemProps {
  size?: number;
  className?: string;
  glow?: boolean;
}

/**
 * Brushed-gunmetal hexagonal shield crest with a recessed glowing crimson hexagonal S core.
 * Mirrors Figure 1 of the SHIELD Frontend Blueprint with zero external image assets.
 */
export function BrandEmblem({ size = 32, className = '', glow = true }: BrandEmblemProps) {
  const uid = useId().replace(/:/g, '');
  const metalId = `shield-metal-${uid}`;
  const bevelId = `shield-bevel-${uid}`;
  const coreId = `shield-core-${uid}`;
  const glowId = `shield-glow-${uid}`;

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={metalId} x1="8" y1="6" x2="56" y2="58" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#3B4254" />
          <stop offset="45%" stopColor="#1A202D" />
          <stop offset="100%" stopColor="#0E121B" />
        </linearGradient>
        <linearGradient id={bevelId} x1="12" y1="8" x2="52" y2="56" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="rgba(255,255,255,0.28)" />
          <stop offset="50%" stopColor="rgba(239,68,68,0.45)" />
          <stop offset="100%" stopColor="rgba(255,255,255,0.08)" />
        </linearGradient>
        <radialGradient id={coreId} cx="50%" cy="48%" r="55%">
          <stop offset="0%" stopColor="#FF6B6B" stopOpacity="0.95" />
          <stop offset="45%" stopColor="#EF4444" stopOpacity="0.88" />
          <stop offset="100%" stopColor="#4C1225" stopOpacity="0.95" />
        </radialGradient>
        <filter id={glowId} x="-30%" y="-30%" width="160%" height="160%">
          <feGaussianBlur stdDeviation="2.4" result="blur" />
          <feMerge>
            <feMergeNode in="blur" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
      </defs>

      {/* Outer brushed-metallic hexagonal shield crest */}
      <path
        d="M32 3L57 15.5V35.5C57 47.5 46.5 56.2 32 61C17.5 56.2 7 47.5 7 35.5V15.5L32 3Z"
        fill={`url(#${metalId})`}
        stroke={`url(#${bevelId})`}
        strokeWidth="1.5"
      />

      {/* Inner recessed obsidian facet */}
      <path
        d="M32 9L51 18.8V34.5C51 43.7 42.8 50.6 32 54.6C21.2 50.6 13 43.7 13 34.5V18.8L32 9Z"
        fill="#07090F"
        stroke="rgba(239,68,68,0.32)"
        strokeWidth="1"
      />

      {/* Glowing crimson hexagonal S core */}
      <g filter={glow ? `url(#${glowId})` : undefined}>
        <path
          d="M42.5 21.5H26.5L22.5 25.5V29.5L26 32.5H38L41.5 35.5V40L37.5 44H21.5"
          stroke={`url(#${coreId})`}
          strokeWidth="4.6"
          strokeLinecap="square"
          strokeLinejoin="miter"
        />
        <path
          d="M42.5 21.5H26.5L22.5 25.5V29.5L26 32.5H38L41.5 35.5V40L37.5 44H21.5"
          stroke="#FFE4E6"
          strokeWidth="1.2"
          strokeOpacity="0.82"
          strokeLinecap="square"
          strokeLinejoin="miter"
        />
      </g>
    </svg>
  );
}

