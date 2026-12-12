import React from 'react';
import { StudioMode } from '../types';

interface IconProps {
  size?: number;
  className?: string;
}

/** Minimal optical aperture & viewfinder emblem */
export const OpticalMark: React.FC<IconProps> = ({ size = 20, className = '' }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    className={className}
    aria-hidden="true"
  >
    <path
      d="M4.75 8.5V6.75C4.75 5.64543 5.64543 4.75 6.75 4.75H8.5M15.5 4.75H17.25C18.3546 4.75 19.25 5.64543 19.25 6.75V8.5M19.25 15.5V17.25C19.25 18.3546 18.3546 19.25 17.25 19.25H15.5M8.5 19.25H6.75C5.64543 19.25 4.75 18.3546 4.75 17.25V15.5"
      stroke="currentColor"
      strokeWidth="1.65"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeOpacity="0.88"
    />
    <circle
      cx="12"
      cy="12"
      r="3.25"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeOpacity="0.95"
    />
    <circle cx="12" cy="12" r="1.15" fill="currentColor" />
  </svg>
);

interface ModePreviewGraphicProps {
  mode: StudioMode;
  accent: string;
}

/** Precision interactive optical preview illustration for the landing stage */
export const ModePreviewGraphic: React.FC<ModePreviewGraphicProps> = ({ mode, accent }) => {
  if (mode === 'box') {
    return (
      <svg
        viewBox="0 0 320 180"
        fill="none"
        className="preview-svg preview-svg-box"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id="portal-fill" x1="68" y1="34" x2="252" y2="146" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor={accent} stopOpacity="0.22" />
            <stop offset="50%" stopColor="#ffffff" stopOpacity="0.06" />
            <stop offset="100%" stopColor={accent} stopOpacity="0.16" />
          </linearGradient>
        </defs>
        {/* Subtle depth layer behind */}
        <rect
          x="88"
          y="24"
          width="144"
          height="96"
          rx="12"
          stroke="rgba(255,255,255,0.14)"
          strokeWidth="1"
          strokeDasharray="3 4"
        />
        {/* Main 4-point optical portal */}
        <rect
          x="68"
          y="42"
          width="184"
          height="104"
          rx="14"
          fill="url(#portal-fill)"
          stroke={accent}
          strokeOpacity="0.72"
          strokeWidth="1.25"
        />
        {/* Inner optical framing guides */}
        <line x1="160" y1="54" x2="160" y2="134" stroke="rgba(255,255,255,0.14)" strokeWidth="0.75" />
        <line x1="82" y1="94" x2="238" y2="94" stroke="rgba(255,255,255,0.14)" strokeWidth="0.75" />
        {/* 4 Fingertip anchor nodes */}
        {[
          [68, 42],
          [252, 42],
          [68, 146],
          [252, 146],
        ].map(([cx, cy], idx) => (
          <g key={idx}>
            <circle cx={cx} cy={cy} r="7" fill="rgba(0,0,0,0.6)" stroke={accent} strokeWidth="1.2" />
            <circle cx={cx} cy={cy} r="2.2" fill="#ffffff" />
          </g>
        ))}
      </svg>
    );
  }

  if (mode === 'strange') {
    return (
      <svg
        viewBox="0 0 320 180"
        fill="none"
        className="preview-svg preview-svg-strange"
        aria-hidden="true"
      >
        {[106, 214].map((cx, idx) => (
          <g key={idx} className={idx === 0 ? 'preview-spin-cw' : 'preview-spin-ccw'} style={{ transformOrigin: `${cx}px 90px` }}>
            <circle cx={cx} cy="90" r="44" stroke="#FFB340" strokeOpacity="0.65" strokeWidth="1.25" />
            <circle cx={cx} cy="90" r="35" stroke="#FF9F0A" strokeOpacity="0.45" strokeWidth="1" strokeDasharray="4 4" />
            <rect
              x={cx - 24}
              y={90 - 24}
              width="48"
              height="48"
              rx="2"
              stroke="#FFD60A"
              strokeOpacity="0.48"
              strokeWidth="1"
              transform={`rotate(45 ${cx} 90)`}
            />
            <circle cx={cx} cy="90" r="14" fill={accent} fillOpacity="0.18" stroke="#FFFFFF" strokeOpacity="0.55" strokeWidth="1" />
          </g>
        ))}
      </svg>
    );
  }

  if (mode === 'rasengan') {
    return (
      <svg
        viewBox="0 0 320 180"
        fill="none"
        className="preview-svg preview-svg-rasengan"
        aria-hidden="true"
      >
        <defs>
          <radialGradient id="rasengan-core" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.92" />
            <stop offset="32%" stopColor="#64D2FF" stopOpacity="0.55" />
            <stop offset="70%" stopColor="#0A84FF" stopOpacity="0.18" />
            <stop offset="100%" stopColor="#0A84FF" stopOpacity="0" />
          </radialGradient>
        </defs>
        <circle cx="160" cy="90" r="62" fill="url(#rasengan-core)" />
        <g className="preview-spin-cw" style={{ transformOrigin: '160px 90px' }}>
          <ellipse cx="160" cy="90" rx="48" ry="18" stroke="#64D2FF" strokeOpacity="0.7" strokeWidth="1.15" transform="rotate(-24 160 90)" />
          <ellipse cx="160" cy="90" rx="48" ry="18" stroke="#FFFFFF" strokeOpacity="0.5" strokeWidth="1" transform="rotate(34 160 90)" />
          <ellipse cx="160" cy="90" rx="44" ry="26" stroke="#0A84FF" strokeOpacity="0.6" strokeWidth="1" transform="rotate(82 160 90)" />
        </g>
        <circle cx="160" cy="90" r="14" fill="#FFFFFF" fillOpacity="0.9" />
      </svg>
    );
  }

  return (
    <svg
      viewBox="0 0 320 180"
      fill="none"
      className="preview-svg preview-svg-gun"
      aria-hidden="true"
    >
      <line x1="48" y1="90" x2="272" y2="90" stroke="rgba(255,69,58,0.22)" strokeWidth="1" />
      <line x1="160" y1="24" x2="160" y2="156" stroke="rgba(255,69,58,0.22)" strokeWidth="1" />
      <circle cx="160" cy="90" r="46" stroke="rgba(255,255,255,0.22)" strokeWidth="1" strokeDasharray="3 5" />
      <circle cx="160" cy="90" r="24" stroke="#FF453A" strokeOpacity="0.85" strokeWidth="1.35" />
      <path d="M160 56V70M160 110V124M126 90H140M180 90H194" stroke="#FFFFFF" strokeWidth="1.4" strokeLinecap="round" />
      <circle cx="160" cy="90" r="3" fill="#FF453A" />
    </svg>
  );
};
