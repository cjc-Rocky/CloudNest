import { useId } from 'react';

export function BrandMark({ size = 32 }: { size?: number }) {
  const rawId = useId();
  const clipId = `cn-logo-clip-${rawId.replace(/[^a-zA-Z0-9]/g, '')}`;
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" fill="none" aria-hidden="true" className="brand-mark">
      <rect x="6" y="12" width="38" height="39" rx="11" transform="rotate(-9 25 31)" fill="#FF9068" />
      <rect x="20" y="16" width="38" height="39" rx="11" fill="#FFF7E9" />
      <clipPath id={clipId}>
        <rect x="20" y="16" width="38" height="39" rx="11" />
      </clipPath>
      <g clipPath={`url(#${clipId})`}>
        <rect x="20" y="16" width="38" height="39" fill="#F9D9A8" />
        <circle cx="46.5" cy="29" r="5.2" fill="#F3B650" />
        <path d="M17 47.5L30.5 33L38 40.5L44 35L61 48.5V58H17V47.5Z" fill="#4D8B7B" />
        <path d="M17 53L28 45L37 50L47 45.5L61 52V58H17V53Z" fill="#1C4A3E" />
      </g>
    </svg>
  );
}

export function Wordmark({ compact = false }: { compact?: boolean }) {
  return (
    <span className="wordmark">
      <span className="wordmark-cn">云巢</span>
      {!compact && <span className="wordmark-en">CLOUDNEST</span>}
    </span>
  );
}
