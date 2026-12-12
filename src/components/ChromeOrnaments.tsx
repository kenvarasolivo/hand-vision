import React from 'react';

interface IconProps {
  size?: number;
  className?: string;
}

/** Iconic Y2K beveled 4-point chrome star flare */
export const ChromeStar: React.FC<IconProps> = ({ size = 18, className = '' }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 32 32"
    fill="none"
    className={className}
    aria-hidden="true"
  >
    <defs>
      <linearGradient id="hv-chrome-star" x1="2" y1="2" x2="30" y2="30" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#ffffff" />
        <stop offset="35%" stopColor="#b9d6ff" />
        <stop offset="65%" stopColor="#8b7dff" />
        <stop offset="100%" stopColor="#f4f8ff" />
      </linearGradient>
    </defs>
    <path
      d="M16 1C17.4 10.6 21.4 14.6 31 16C21.4 17.4 17.4 21.4 16 31C14.6 21.4 10.6 17.4 1 16C10.6 14.6 14.6 10.6 16 1Z"
      fill="url(#hv-chrome-star)"
    />
    <path
      d="M16 4.5C16.9 11.4 20.6 15.1 27.5 16C20.6 16.9 16.9 20.6 16 27.5C15.1 20.6 11.4 16.9 4.5 16C11.4 15.1 15.1 11.4 16 4.5Z"
      fill="#ffffff"
      fillOpacity="0.65"
    />
  </svg>
);

/** Y2K wireframe globe emblem */
export const WireframeGlobe: React.FC<IconProps> = ({ size = 20, className = '' }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 32 32"
    fill="none"
    className={className}
    aria-hidden="true"
  >
    <circle cx="16" cy="16" r="13.5" stroke="currentColor" strokeWidth="1.15" />
    <ellipse cx="16" cy="16" rx="6.5" ry="13.5" stroke="currentColor" strokeWidth="1.05" />
    <ellipse cx="16" cy="16" rx="13.5" ry="5.5" stroke="currentColor" strokeWidth="1.05" />
    <line x1="16" y1="2.5" x2="16" y2="29.5" stroke="currentColor" strokeWidth="0.95" />
    <line x1="2.5" y1="16" x2="29.5" y2="16" stroke="currentColor" strokeWidth="0.95" />
  </svg>
);

/** Sculptural liquid mercury blob with iridescent chrome reflections for the hero shell */
export const LiquidChromeBlob: React.FC<{ className?: string }> = ({ className = '' }) => (
  <svg
    viewBox="0 0 260 240"
    fill="none"
    className={className}
    aria-hidden="true"
  >
    <defs>
      <radialGradient id="blob-body" cx="35%" cy="28%" r="72%">
        <stop offset="0%" stopColor="#ffffff" stopOpacity="0.95" />
        <stop offset="18%" stopColor="#c9e7ff" stopOpacity="0.88" />
        <stop offset="40%" stopColor="#4c5ce8" stopOpacity="0.72" />
        <stop offset="68%" stopColor="#14142b" stopOpacity="0.95" />
        <stop offset="86%" stopColor="#9c6bff" stopOpacity="0.85" />
        <stop offset="100%" stopColor="#7cf0ff" stopOpacity="0.95" />
      </radialGradient>
      <linearGradient id="blob-rim" x1="20" y1="15" x2="240" y2="225" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#ffffff" />
        <stop offset="28%" stopColor="#6be8ff" />
        <stop offset="56%" stopColor="#c084fc" />
        <stop offset="82%" stopColor="#fde68a" />
        <stop offset="100%" stopColor="#ffffff" />
      </linearGradient>
      <radialGradient id="blob-spec" cx="50%" cy="50%" r="50%">
        <stop offset="0%" stopColor="#ffffff" stopOpacity="0.95" />
        <stop offset="60%" stopColor="#d8f0ff" stopOpacity="0.35" />
        <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
      </radialGradient>
      <filter id="blob-glow" x="-20%" y="-20%" width="140%" height="140%">
        <feGaussianBlur stdDeviation="8" result="blur" />
        <feMerge>
          <feMergeNode in="blur" />
          <feMergeNode in="SourceGraphic" />
        </feMerge>
      </filter>
    </defs>

    {/* Organic liquid mercury silhouette */}
    <path
      d="M126 24C166 14 218 28 228 66C236 96 196 112 190 132C184 152 232 162 218 194C204 226 154 228 112 212C70 196 28 176 22 128C16 80 54 40 94 30C106 27 116 26 126 24Z"
      fill="url(#blob-body)"
      stroke="url(#blob-rim)"
      strokeWidth="2.5"
      filter="url(#blob-glow)"
    />
    {/* Specular glass curves */}
    <path
      d="M54 114C50 78 86 48 134 44C158 42 184 48 198 62"
      stroke="url(#blob-rim)"
      strokeWidth="3.2"
      strokeLinecap="round"
      strokeOpacity="0.72"
    />
    <ellipse cx="96" cy="78" rx="34" ry="15" transform="rotate(-24 96 78)" fill="url(#blob-spec)" />
    <ellipse cx="174" cy="184" rx="22" ry="9" transform="rotate(-18 174 184)" fill="url(#blob-spec)" opacity="0.7" />
    {/* Floating satellite mercury droplets */}
    <circle cx="228" cy="126" r="10" fill="url(#blob-body)" stroke="url(#blob-rim)" strokeWidth="1.5" />
    <circle cx="225" cy="123" r="3" fill="#ffffff" />
    <circle cx="66" cy="24" r="14" fill="url(#blob-body)" stroke="url(#blob-rim)" strokeWidth="1.6" />
    <circle cx="62" cy="20" r="4" fill="#ffffff" />
  </svg>
);

/** Large subtle wireframe sphere backdrop ornament */
export const WireframeOrbBackdrop: React.FC<{ className?: string }> = ({ className = '' }) => (
  <svg viewBox="0 0 320 320" fill="none" className={className} aria-hidden="true">
    <circle cx="160" cy="160" r="148" stroke="currentColor" strokeWidth="0.9" strokeOpacity="0.45" />
    <ellipse cx="160" cy="160" rx="115" ry="148" stroke="currentColor" strokeWidth="0.8" strokeOpacity="0.35" />
    <ellipse cx="160" cy="160" rx="72" ry="148" stroke="currentColor" strokeWidth="0.8" strokeOpacity="0.32" />
    <ellipse cx="160" cy="160" rx="28" ry="148" stroke="currentColor" strokeWidth="0.75" strokeOpacity="0.28" />
    <ellipse cx="160" cy="160" rx="148" ry="110" stroke="currentColor" strokeWidth="0.8" strokeOpacity="0.3" />
    <ellipse cx="160" cy="160" rx="148" ry="64" stroke="currentColor" strokeWidth="0.8" strokeOpacity="0.32" />
    <ellipse cx="160" cy="160" rx="148" ry="22" stroke="currentColor" strokeWidth="0.75" strokeOpacity="0.3" />
    <line x1="12" y1="160" x2="308" y2="160" stroke="currentColor" strokeWidth="0.8" strokeOpacity="0.3" />
    <line x1="160" y1="12" x2="160" y2="308" stroke="currentColor" strokeWidth="0.8" strokeOpacity="0.3" />
  </svg>
);
