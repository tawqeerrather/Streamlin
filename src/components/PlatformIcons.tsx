import type { Platform } from '../types';
import streamlineLogo from '../assets/images/streamline_logo_1798711024842.jpg';

export function BrandMark({ className = 'w-7 h-7' }: { className?: string }) {
  return (
    <span
      className={`inline-flex items-center justify-center overflow-hidden rounded-[22%] bg-[#0F172A] shrink-0 ${className}`}
    >
      <img
        src={streamlineLogo}
        alt="Streamline logo"
        className="w-full h-full object-cover scale-[1.08]"
      />
    </span>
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
  if (platform === 'tiktok') {
    return (
      <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
        <rect width="24" height="24" rx="5.5" fill="#0F172A" />
        <path
          fill="#25F4EE"
          d="M16.1 8.4c-1.1-.8-1.8-2-1.9-3.4h-2.1v10.2a2.1 2.1 0 1 1-1.5-2V11a4.2 4.2 0 1 0 3.6 4.2V9.8a5.7 5.7 0 0 0 3.2 1V8.8c-.5 0-.9-.1-1.3-.4Z"
          transform="translate(-0.55 -0.45)"
        />
        <path
          fill="#FE2C55"
          d="M16.1 8.4c-1.1-.8-1.8-2-1.9-3.4h-2.1v10.2a2.1 2.1 0 1 1-1.5-2V11a4.2 4.2 0 1 0 3.6 4.2V9.8a5.7 5.7 0 0 0 3.2 1V8.8c-.5 0-.9-.1-1.3-.4Z"
          transform="translate(0.55 0.45)"
        />
        <path
          fill="#FFFFFF"
          d="M16.1 8.4c-1.1-.8-1.8-2-1.9-3.4h-2.1v10.2a2.1 2.1 0 1 1-1.5-2V11a4.2 4.2 0 1 0 3.6 4.2V9.8a5.7 5.7 0 0 0 3.2 1V8.8c-.5 0-.9-.1-1.3-.4Z"
        />
      </svg>
    );
  }
  if (platform === 'linkedin') {
    return (
      <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
        <rect width="24" height="24" rx="5" fill="#0A66C2" />
        <path
          fill="#FFFFFF"
          d="M7.6 9.6h2.2v7.2H7.6V9.6Zm1.1-3.5a1.28 1.28 0 1 1 0 2.56 1.28 1.28 0 0 1 0-2.56Zm2.7 3.5h2.1v1h.03c.3-.56 1.02-1.15 2.1-1.15 2.24 0 2.65 1.48 2.65 3.4v3.95h-2.2v-3.5c0-.84-.02-1.92-1.17-1.92-1.17 0-1.35.92-1.35 1.86v3.56h-2.16V9.6Z"
        />
      </svg>
    );
  }
  if (platform === 'x') {
    return (
      <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
        <rect width="24" height="24" rx="5.5" fill="#0F172A" />
        <path
          fill="#FFFFFF"
          d="M14.2 10.6 18.6 5.5h-1.05l-3.82 4.44-3.05-4.44H7.15l4.61 6.72-4.61 5.36h1.05l4.03-4.69 3.22 4.69h3.53l-4.78-6.98Zm-1.43 1.66-.47-.67L8.58 6.3h1.61l3 4.29.47.67 3.9 5.58h-1.61l-3.18-4.58Z"
        />
      </svg>
    );
  }
  if (platform === 'pinterest') {
    return (
      <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
        <circle cx="12" cy="12" r="11" fill="#E60023" />
        <path
          fill="#FFFFFF"
          d="M12.2 5.7c-3.7 0-5.6 2.5-5.6 4.7 0 1.3.5 2.4 1.6 2.8.2.1.3 0 .4-.2l.3-1.1c0-.1 0-.2-.1-.3-.3-.4-.5-1-.5-1.7 0-2 1.5-3.6 3.8-3.6 2.1 0 3.3 1.3 3.3 3 0 2.3-1.1 4.1-2.6 4.1-.8 0-1.5-.7-1.3-1.5.2-1 .7-2 .7-2.7 0-.6-.3-1.2-1-1.2-.8 0-1.5.8-1.5 1.9 0 .7.2 1.2.2 1.2l-.9 3.9c-.3 1.2 0 2.6 0 2.7 0 .1.2.1.2 0 .1-.1 1.1-1.4 1.5-2.6l.5-2c.3.5 1 1 1.9 1 2.5 0 4.2-2.3 4.2-5.3 0-2.3-2-4.1-5.1-4.1Z"
        />
      </svg>
    );
  }
  if (platform === 'threads') {
    return (
      <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
        <rect width="24" height="24" rx="5.5" fill="#0F172A" />
        <path
          fill="none"
          stroke="#FFFFFF"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
          d="M16.2 11.4c-.3-2.9-2-4.4-4.5-4.4-2.1 0-3.5 1.1-3.9 2.7m4.4 2c-1.8 0-3 .8-3 2s1.1 2 2.7 2c2.2 0 3.5-1.4 3.5-3.6 0-1.1-.4-2.2-1.2-3m-1.4 7.7c-2.5.4-5.2-.9-6-3.7-.7-2.7.5-5.7 3.1-6.9 2.9-1.3 6.5-.2 7.8 2.8 1.2 2.8.1 6-2.4 7.3-.9.5-1.9.7-2.9.6"
        />
      </svg>
    );
  }
  if (platform === 'snapchat') {
    return (
      <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
        <rect width="24" height="24" rx="5.5" fill="#FFFC00" />
        <path
          fill="#FFFFFF"
          stroke="#0F172A"
          strokeWidth="1.25"
          strokeLinejoin="round"
          d="M12 5.2c-2.4 0-3.9 1.7-3.9 4.1 0 .6.1 1.2.1 1.6-.3.1-.8 0-1.1-.1-.3-.1-.6.1-.6.4 0 .3.3.5.7.7.4.1.7.3.6.7-.2.7-1.1 1.8-2.4 2.2-.2.1-.3.3-.2.5.2.3.9.5 1.7.6.1.2.2.6.3.7.1.2.4.2.7.1.4-.1.9-.1 1.5.2.6.3 1.4.8 2.6.8s2-.5 2.6-.8c.6-.3 1.1-.3 1.5-.2.3.1.6.1.7-.1.1-.1.2-.5.3-.7.8-.1 1.5-.3 1.7-.6.1-.2 0-.4-.2-.5-1.3-.4-2.2-1.5-2.4-2.2-.1-.4.2-.6.6-.7.4-.2.7-.4.7-.7 0-.3-.3-.5-.6-.4-.3.1-.8.2-1.1.1 0-.4.1-1 .1-1.6 0-2.4-1.5-4.1-3.9-4.1Z"
        />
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
