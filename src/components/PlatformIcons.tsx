import type { Platform } from '../types';

export function BrandMark({ className = 'w-6 h-6' }: { className?: string }) {
  return (
    <svg viewBox="0 0 28 28" fill="none" className={className} aria-hidden="true">
      <rect width="28" height="28" rx="7" fill="#0F172A" />
      <path d="M8 9.5H20" stroke="#FFFFFF" strokeWidth="2.2" strokeLinecap="round" />
      <path d="M8 14H16.5" stroke="#60A5FA" strokeWidth="2.2" strokeLinecap="round" />
      <path d="M8 18.5H13" stroke="#FFFFFF" strokeWidth="2.2" strokeLinecap="round" />
      <path d="M18.5 14.5L22 17L18.5 19.5V14.5Z" fill="#60A5FA" />
    </svg>
  );
}

export function PlatformIcon({
  platform,
  className = 'w-4 h-4',
}: {
  platform: Platform;
  className?: string;
}) {
  if (platform === 'youtube') {
    return (
      <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
        <path
          fill="#FF0000"
          d="M23.5 6.2a3.02 3.02 0 0 0-2.12-2.14C19.5 3.55 12 3.55 12 3.55s-7.5 0-9.38.51A3.02 3.02 0 0 0 .5 6.2 31.4 31.4 0 0 0 0 12a31.4 31.4 0 0 0 .5 5.8 3.02 3.02 0 0 0 2.12 2.14c1.88.51 9.38.51 9.38.51s7.5 0 9.38-.51a3.02 3.02 0 0 0 2.12-2.14A31.4 31.4 0 0 0 24 12a31.4 31.4 0 0 0-.5-5.8Z"
        />
        <path fill="#FFFFFF" d="M9.6 15.6V8.4L15.8 12l-6.2 3.6Z" />
      </svg>
    );
  }
  if (platform === 'instagram') {
    return (
      <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
        <defs>
          <linearGradient id="ig-grad" x1="0%" y1="100%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#F58529" />
            <stop offset="50%" stopColor="#DD2A7B" />
            <stop offset="100%" stopColor="#515BD4" />
          </linearGradient>
        </defs>
        <rect x="2" y="2" width="20" height="20" rx="5.5" fill="url(#ig-grad)" />
        <circle cx="12" cy="12" r="4.2" fill="none" stroke="#FFFFFF" strokeWidth="1.9" />
        <circle cx="17.3" cy="6.7" r="1.2" fill="#FFFFFF" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
      <circle cx="12" cy="12" r="11" fill="#1877F2" />
      <path
        fill="#FFFFFF"
        d="M15.6 15.1l.5-3.2h-3.1V9.8c0-.9.4-1.7 1.8-1.7h1.4V5.4s-1.3-.2-2.5-.2c-2.5 0-4.2 1.5-4.2 4.3v2.4H6.7v3.2h2.8V23a11.1 11.1 0 0 0 3.5 0v-7.9h2.6Z"
      />
    </svg>
  );
}
