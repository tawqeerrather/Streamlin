import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bookmark,
  Camera,
  ChevronDown,
  Clapperboard,
  Film,
  Heart,
  Home,
  Inbox,
  MessageCircle,
  MoreHorizontal,
  Music2,
  Pause,
  Play,
  Plus,
  Search,
  Send,
  Share2,
  ShieldAlert,
  User,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type {
  SubtitleStyleConfig,
  WatermarkConfig,
  WatermarkPosition,
} from '../types';
import { parseHashtagInput } from '../lib/format';
import {
  getPreviewSubtitleWords,
  getSubtitleContainerStyle,
  getSubtitleTextStyle,
} from '../lib/subtitleStyle';
import {
  getWatermarkOverlayStyle,
  isSafeWatermarkPreviewSrc,
} from './BrandWatermarkPanel';

export type MobilePreviewPlatform = 'tiktok' | 'instagram';

interface MobileFeedPreviewProps {
  platform: MobilePreviewPlatform;
  onSelectPlatform: (platform: MobilePreviewPlatform) => void;
  videoSrc: string | null;
  videoMeta: { durationSeconds: number; width: number; height: number };
  accountHandle: string;
  caption: string;
  hashtags: string;
  watermarkConfig: WatermarkConfig;
  watermarkLogoSrc: string | null;
  showingRenderedPreview: boolean;
  subtitleStyle?: SubtitleStyleConfig;
}

interface SafeZoneBox {
  topPercent: number;
  bottomPercent: number;
  rightPercent: number;
  rightStartTopPercent: number;
  rightEndBottomPercent: number;
}

const PLATFORM_SAFE_ZONES: Record<MobilePreviewPlatform, SafeZoneBox> = {
  tiktok: {
    topPercent: 12,
    bottomPercent: 25,
    rightPercent: 18,
    rightStartTopPercent: 40,
    rightEndBottomPercent: 11,
  },
  instagram: {
    topPercent: 11,
    bottomPercent: 22,
    rightPercent: 16,
    rightStartTopPercent: 46,
    rightEndBottomPercent: 10,
  },
};

function sanitizeHandle(raw: string, platform: MobilePreviewPlatform): string {
  const cleaned = raw.trim().replace(/^@+/, '').replace(/\s+/g, '');
  const base = cleaned || (platform === 'tiktok' ? 'yourchannel' : 'yourhandle');
  return platform === 'tiktok' ? `@${base}` : base;
}

function getInitials(raw: string): string {
  const cleaned = raw.trim().replace(/^@+/, '');
  if (!cleaned) return 'ST';
  const parts = cleaned.split(/[\s._-]+/).filter(Boolean);
  if (parts.length >= 2) {
    return (parts[0][0] + parts[1][0]).toUpperCase();
  }
  return cleaned.slice(0, 2).toUpperCase();
}

function getWatermarkOverlapHint(
  position: WatermarkPosition,
  marginPercent: number,
  platform: MobilePreviewPlatform,
): string | null {
  const name = platform === 'tiktok' ? 'TikTok' : 'Instagram Reels';
  if (position === 'bottom-right') {
    return `Bottom-right watermark overlaps ${name}'s right action icons and caption bar. Try Top left or Center.`;
  }
  if (position === 'bottom-left') {
    return `Bottom-left watermark sits behind ${name}'s handle and caption area. Try Top left or Center.`;
  }
  if (position === 'top-right' && marginPercent < 10) {
    return `Top-right watermark is close to ${name}'s top icon bar. Increasing margin or using Center keeps it clear.`;
  }
  if (position === 'top-left' && marginPercent < 8) {
    return `Top-left watermark sits near ${name}'s top navigation. Adding slightly more margin keeps it inside the safe zone.`;
  }
  return null;
}

export function MobileFeedPreview({
  platform,
  onSelectPlatform,
  videoSrc,
  videoMeta,
  accountHandle,
  caption,
  hashtags,
  watermarkConfig,
  watermarkLogoSrc,
  showingRenderedPreview,
  subtitleStyle,
}: MobileFeedPreviewProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [showSafeZones, setShowSafeZones] = useState(false);
  const [expandedCaption, setExpandedCaption] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isMuted, setIsMuted] = useState(true);

  useEffect(() => {
    setExpandedCaption(false);
  }, [platform]);

  useEffect(() => {
    setIsPlaying(false);
  }, [videoSrc]);

  const parsedTags = useMemo(() => parseHashtagInput(hashtags), [hashtags]);
  const displayHandle = sanitizeHandle(accountHandle, platform);
  const initials = getInitials(accountHandle);
  const safeZones = PLATFORM_SAFE_ZONES[platform];

  const hasCaptionText = caption.trim().length > 0;
  const displayCaption = hasCaptionText
    ? caption.trim()
    : 'Your video caption will render here above the navigation bar.';
  const hashtagText = parsedTags.join(' ');
  const combinedLength = displayCaption.length + (hashtagText ? hashtagText.length + 1 : 0);
  const isTruncatable = combinedLength > 72;

  const isLandscape =
    videoMeta.width > 0 && videoMeta.height > 0 && videoMeta.width > videoMeta.height * 1.05;
  const isExactVertical =
    videoMeta.width > 0 &&
    videoMeta.height > 0 &&
    Math.abs(videoMeta.width / videoMeta.height - 9 / 16) < 0.08;

  const showLiveLogoOverlay =
    watermarkConfig.enabled &&
    !showingRenderedPreview &&
    isSafeWatermarkPreviewSrc(watermarkLogoSrc);

  const overlapHint = watermarkConfig.enabled && (showLiveLogoOverlay || showingRenderedPreview)
    ? getWatermarkOverlapHint(watermarkConfig.position, watermarkConfig.marginPercent, platform)
    : null;

  const showSubtitleOverlay = Boolean(subtitleStyle?.enabled);
  const subtitlePreview = showSubtitleOverlay && subtitleStyle
    ? getPreviewSubtitleWords(caption, subtitleStyle.maxWordsPerLine)
    : null;
  const subtitleActiveIdx = subtitlePreview
    ? Math.min(subtitlePreview.words.length - 1, Math.floor(subtitlePreview.words.length / 2))
    : 0;
  const subtitleOverlapHint =
    showSubtitleOverlay &&
    subtitleStyle &&
    subtitleStyle.position === 'bottom' &&
    subtitleStyle.offsetPercent < 24
      ? `Bottom subtitle sits near ${platform === 'tiktok' ? 'TikTok' : 'Instagram Reels'}'s caption bar. Try Lower third, Middle, or increase offset above 24%.`
      : null;

  const togglePlay = () => {
    const el = videoRef.current;
    if (!el) return;
    if (el.paused) {
      el.play()
        .then(() => setIsPlaying(true))
        .catch(() => setIsPlaying(false));
    } else {
      el.pause();
      setIsPlaying(false);
    }
  };

  const toggleMute = () => {
    const el = videoRef.current;
    if (!el) return;
    const next = !isMuted;
    el.muted = next;
    setIsMuted(next);
  };

  const renderVideoBox = () => {
    const videoAspectStyle: React.CSSProperties | undefined =
      !isExactVertical && videoMeta.width > 0 && videoMeta.height > 0
        ? { aspectRatio: `${videoMeta.width} / ${videoMeta.height}` }
        : undefined;

    if (!videoSrc) {
      return (
        <div className="absolute inset-0 bg-gradient-to-b from-[#1E293B] via-[#0F172A] to-[#020617] flex flex-col items-center justify-center px-6 text-center">
          <div className="w-11 h-11 rounded-xl bg-white/10 border border-white/15 flex items-center justify-center text-white/75">
            <Film className="w-5 h-5" />
          </div>
          <p className="mt-3 text-xs font-medium text-white/85">
            Upload a video to preview playback
          </p>
          <p className="mt-1 text-[11px] text-white/55 leading-relaxed">
            Captions, hashtags, and watermark placement update live.
          </p>
          {showLiveLogoOverlay && (
            <div
              className="pointer-events-none absolute"
              style={getWatermarkOverlayStyle(watermarkConfig)}
            >
              <img
                src={watermarkLogoSrc!}
                alt=""
                aria-hidden="true"
                className="w-full h-auto object-contain block drop-shadow"
              />
            </div>
          )}
        </div>
      );
    }

    return (
      <div
        className={`absolute inset-0 bg-[#020617] flex items-center justify-center cursor-pointer`}
        onClick={togglePlay}
        role="button"
        tabIndex={0}
        aria-label={isPlaying ? 'Pause video preview' : 'Play video preview'}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            togglePlay();
          }
        }}
      >
        <div
          className={`relative overflow-hidden ${isExactVertical || !videoAspectStyle ? 'w-full h-full' : 'w-full max-h-full'}`}
          style={videoAspectStyle}
        >
          <video
            key={videoSrc}
            ref={videoRef}
            src={videoSrc}
            loop
            playsInline
            muted={isMuted}
            onPlay={() => setIsPlaying(true)}
            onPause={() => setIsPlaying(false)}
            className={`w-full h-full block ${isExactVertical || !videoAspectStyle ? 'object-cover' : 'object-contain'}`}
          />
          {showLiveLogoOverlay && (
            <div
              className="pointer-events-none absolute z-10"
              style={getWatermarkOverlayStyle(watermarkConfig)}
            >
              <img
                src={watermarkLogoSrc!}
                alt=""
                aria-hidden="true"
                className="w-full h-auto object-contain block drop-shadow"
              />
            </div>
          )}
        </div>

        {!isPlaying && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center z-10">
            <div className="w-11 h-11 rounded-full bg-black/45 border border-white/25 flex items-center justify-center text-white backdrop-blur-[2px]">
              <Play className="w-5 h-5 ml-0.5 fill-white" />
            </div>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="flex flex-col items-center space-y-3 pt-1">
      {/* Compact toolbar directly above the device */}
      <div className="w-full flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex items-center p-0.5 bg-[#F1F5F9] rounded-lg">
          <button
            type="button"
            onClick={() => onSelectPlatform('tiktok')}
            className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              platform === 'tiktok'
                ? 'bg-white text-[#0F172A] border border-[#E2E8F0]'
                : 'text-[#475569] hover:text-[#0F172A]'
            }`}
          >
            TikTok
          </button>
          <button
            type="button"
            onClick={() => onSelectPlatform('instagram')}
            className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              platform === 'instagram'
                ? 'bg-white text-[#0F172A] border border-[#E2E8F0]'
                : 'text-[#475569] hover:text-[#0F172A]'
            }`}
          >
            Instagram Reels
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setShowSafeZones((prev) => !prev)}
            aria-pressed={showSafeZones}
            className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 ${
              showSafeZones
                ? 'bg-[#FEF3C7] border-[#F59E0B] text-[#92400E]'
                : 'bg-white border-[#E2E8F0] text-[#475569] hover:text-[#0F172A]'
            }`}
          >
            <ShieldAlert className="w-3 h-3" />
            Safe zones
          </button>

          {videoSrc && (
            <>
              <button
                type="button"
                onClick={togglePlay}
                aria-label={isPlaying ? 'Pause preview' : 'Play preview'}
                className="p-1.5 bg-white border border-[#E2E8F0] rounded-md text-[#475569] hover:text-[#0F172A] transition-colors"
              >
                {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
              </button>
              <button
                type="button"
                onClick={toggleMute}
                aria-label={isMuted ? 'Unmute preview' : 'Mute preview'}
                className="p-1.5 bg-white border border-[#E2E8F0] rounded-md text-[#475569] hover:text-[#0F172A] transition-colors"
              >
                {isMuted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
              </button>
            </>
          )}
        </div>
      </div>

      {/* Phone hardware frame */}
      <div className="w-full max-w-[292px] mx-auto rounded-[2.25rem] bg-[#0F172A] p-[7px] border border-[#334155]">
        {/* Inner screen */}
        <div className="relative w-full aspect-[9/16] rounded-[1.85rem] overflow-hidden bg-[#020617] text-white select-none">
          {/* Video layer + watermark */}
          {renderVideoBox()}

          {/* Live styled subtitle overlay */}
          {showSubtitleOverlay && subtitleStyle && subtitlePreview && (
            <div
              className="pointer-events-none absolute z-20"
              style={getSubtitleContainerStyle(subtitleStyle, true)}
            >
              <span style={getSubtitleTextStyle(subtitleStyle, 0.85)}>
                {subtitlePreview.words.map((word, idx) => (
                  <span
                    key={`${word}-${idx}`}
                    style={
                      idx === subtitleActiveIdx
                        ? { color: subtitleStyle.highlightColor }
                        : undefined
                    }
                  >
                    {word}
                    {idx < subtitlePreview.words.length - 1 ? ' ' : ''}
                  </span>
                ))}
              </span>
            </div>
          )}

          {/* Optional safe-zone overlay */}
          {showSafeZones && (
            <div className="pointer-events-none absolute inset-0 z-20" aria-hidden="true">
              {/* Top obstructed zone */}
              <div
                className="absolute inset-x-0 top-0 bg-[#F59E0B]/20 border-b border-dashed border-[#FBBF24]"
                style={{ height: `${safeZones.topPercent}%` }}
              />
              {/* Right action rail obstructed zone */}
              <div
                className="absolute right-0 bg-[#F59E0B]/20 border-l border-dashed border-[#FBBF24]"
                style={{
                  width: `${safeZones.rightPercent}%`,
                  top: `${safeZones.rightStartTopPercent}%`,
                  bottom: `${safeZones.rightEndBottomPercent}%`,
                }}
              />
              {/* Bottom caption & nav obstructed zone */}
              <div
                className="absolute inset-x-0 bottom-0 bg-[#EF4444]/20 border-t border-dashed border-[#F87171]"
                style={{ height: `${safeZones.bottomPercent}%` }}
              />
            </div>
          )}

          {/* Readability scrim over bottom and top chrome */}
          <div
            className="pointer-events-none absolute inset-x-0 top-0 h-20 bg-gradient-to-b from-black/60 to-transparent z-20"
            aria-hidden="true"
          />
          <div
            className={`pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 via-black/45 to-transparent z-20 ${
              expandedCaption ? 'h-[58%]' : 'h-[40%]'
            }`}
            aria-hidden="true"
          />

          {/* Device status bar + Dynamic Island */}
          <div className="pointer-events-none absolute inset-x-0 top-0 z-30 flex items-center justify-between px-4 pt-2 text-[9px] font-semibold text-white/95">
            <span className="font-mono tabular-nums">9:41</span>
            <div className="w-[62px] h-[15px] rounded-full bg-black" />
            <div className="flex items-center gap-1">
              <div className="flex items-end gap-[1.5px] h-2">
                <span className="w-[2px] h-[3px] bg-white/90 rounded-[0.5px]" />
                <span className="w-[2px] h-[5px] bg-white/90 rounded-[0.5px]" />
                <span className="w-[2px] h-[7px] bg-white/90 rounded-[0.5px]" />
              </div>
              <div className="w-3.5 h-[7px] border border-white/80 rounded-[1.5px] p-[1px]">
                <div className="w-full h-full bg-white rounded-[0.5px]" />
              </div>
            </div>
          </div>

          {/* Platform Top Chrome */}
          {platform === 'tiktok' ? (
            <div className="pointer-events-none absolute inset-x-0 top-7 z-30 flex items-center justify-between px-3.5">
              <div className="w-5 text-white/85">
                <Film className="w-4 h-4" />
              </div>
              <div className="flex items-center gap-3 text-[11px] font-semibold tracking-tight">
                <span className="text-white/65">Following</span>
                <span className="text-white relative pb-0.5">
                  For You
                  <span className="absolute inset-x-1 -bottom-0.5 h-[2px] bg-white rounded-full" />
                </span>
              </div>
              <Search className="w-4 h-4 text-white/90" />
            </div>
          ) : (
            <div className="pointer-events-none absolute inset-x-0 top-7 z-30 flex items-center justify-between px-3.5">
              <div className="flex items-center gap-0.5">
                <span className="text-[13px] font-bold tracking-tight">Reels</span>
                <ChevronDown className="w-3.5 h-3.5 text-white/90" />
              </div>
              <Camera className="w-4 h-4 text-white/95" />
            </div>
          )}

          {/* Right Action Rail */}
          {platform === 'tiktok' ? (
            <div className="pointer-events-none absolute right-2 bottom-[54px] z-30 flex flex-col items-center gap-3 text-white">
              <div className="relative mb-0.5">
                <div className="w-8 h-8 rounded-full bg-[#334155] border border-white flex items-center justify-center text-[10px] font-bold">
                  {initials}
                </div>
                <div className="absolute -bottom-1.5 left-1/2 -translate-x-1/2 w-3.5 h-3.5 rounded-full bg-[#FE2C55] flex items-center justify-center text-white">
                  <Plus className="w-2.5 h-2.5 stroke-[3]" />
                </div>
              </div>
              <div className="flex flex-col items-center gap-0.5">
                <Heart className="w-5 h-5 fill-white/95 text-white" />
                <span className="text-[9px] font-medium tabular-nums">128K</span>
              </div>
              <div className="flex flex-col items-center gap-0.5">
                <MessageCircle className="w-5 h-5 fill-white/90 text-white" />
                <span className="text-[9px] font-medium tabular-nums">1,402</span>
              </div>
              <div className="flex flex-col items-center gap-0.5">
                <Bookmark className="w-5 h-5 fill-white/90 text-white" />
                <span className="text-[9px] font-medium tabular-nums">8,940</span>
              </div>
              <div className="flex flex-col items-center gap-0.5">
                <Share2 className="w-5 h-5 text-white" />
                <span className="text-[9px] font-medium tabular-nums">3,210</span>
              </div>
              <div className="w-7 h-7 rounded-full bg-[#0F172A] border-[4px] border-[#334155] flex items-center justify-center">
                <Music2 className="w-2.5 h-2.5 text-white/90" />
              </div>
            </div>
          ) : (
            <div className="pointer-events-none absolute right-2.5 bottom-[50px] z-30 flex flex-col items-center gap-3.5 text-white">
              <div className="flex flex-col items-center gap-0.5">
                <Heart className="w-5 h-5 text-white" />
                <span className="text-[9px] font-medium tabular-nums">84.2K</span>
              </div>
              <div className="flex flex-col items-center gap-0.5">
                <MessageCircle className="w-5 h-5 text-white" />
                <span className="text-[9px] font-medium tabular-nums">912</span>
              </div>
              <div className="flex flex-col items-center gap-0.5">
                <Send className="w-5 h-5 text-white" />
                <span className="text-[9px] font-medium tabular-nums">4.1K</span>
              </div>
              <MoreHorizontal className="w-4 h-4 text-white/90" />
              <div className="w-6 h-6 rounded-md bg-[#334155] border border-white/80 flex items-center justify-center text-[8px] font-bold">
                {initials}
              </div>
            </div>
          )}

          {/* Bottom-left Caption & Metadata Block */}
          <div
            className={`absolute left-3 right-14 z-30 text-left ${
              platform === 'tiktok' ? 'bottom-[50px] space-y-1' : 'bottom-[46px] space-y-1.5'
            }`}
          >
            {platform === 'tiktok' ? (
              <p className="text-[11px] font-semibold tracking-tight text-white drop-shadow">
                {displayHandle}
              </p>
            ) : (
              <div className="flex items-center gap-1.5">
                <div className="w-6 h-6 rounded-full bg-[#334155] border border-white/80 flex items-center justify-center text-[9px] font-bold shrink-0">
                  {initials}
                </div>
                <span className="text-[11px] font-semibold text-white truncate drop-shadow">
                  {displayHandle}
                </span>
                <span className="px-1.5 py-[1px] text-[9px] font-semibold border border-white/70 rounded text-white leading-tight shrink-0">
                  Follow
                </span>
              </div>
            )}

            <div className="text-[10.5px] leading-[1.35] text-white/95 drop-shadow">
              <p
                className={`break-words ${
                  expandedCaption
                    ? 'max-h-36 overflow-y-auto pr-1'
                    : hasCaptionText
                      ? 'line-clamp-2'
                      : 'line-clamp-2 text-white/75'
                }`}
              >
                <span>{displayCaption}</span>
                {hashtagText && (
                  <>
                    {' '}
                    <span className="font-semibold text-white">{hashtagText}</span>
                  </>
                )}
              </p>
              {isTruncatable && (
                <button
                  type="button"
                  onClick={() => setExpandedCaption((prev) => !prev)}
                  className="mt-0.5 text-[10px] font-semibold text-white/80 hover:text-white underline-offset-2 hover:underline"
                >
                  {expandedCaption ? 'less' : 'more'}
                </button>
              )}
            </div>

            {platform === 'tiktok' ? (
              <div className="flex items-center gap-1.5 text-[9.5px] text-white/90 pt-0.5">
                <Music2 className="w-3 h-3 shrink-0" />
                <span className="truncate">Original sound · {displayHandle}</span>
              </div>
            ) : (
              <div className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-black/45 border border-white/20 text-[9px] text-white/90 max-w-full">
                <Music2 className="w-2.5 h-2.5 shrink-0" />
                <span className="truncate">Original audio</span>
              </div>
            )}
          </div>

          {/* Platform Bottom Navigation Bar */}
          {platform === 'tiktok' ? (
            <div className="pointer-events-none absolute inset-x-0 bottom-0 h-[40px] bg-black border-t border-white/10 z-30 grid grid-cols-5 items-center text-[8px] text-white/70">
              <div className="flex flex-col items-center gap-0.5 text-white">
                <Home className="w-3.5 h-3.5" />
                <span>Home</span>
              </div>
              <div className="flex flex-col items-center gap-0.5">
                <Search className="w-3.5 h-3.5" />
                <span>Discover</span>
              </div>
              <div className="flex items-center justify-center">
                <div className="relative w-7 h-5 flex items-center justify-center">
                  <span className="absolute left-0 w-5 h-5 rounded-md bg-[#25F4EE]" />
                  <span className="absolute right-0 w-5 h-5 rounded-md bg-[#FE2C55]" />
                  <span className="relative w-5 h-5 rounded-md bg-white text-black flex items-center justify-center">
                    <Plus className="w-3.5 h-3.5 stroke-[2.5]" />
                  </span>
                </div>
              </div>
              <div className="flex flex-col items-center gap-0.5">
                <Inbox className="w-3.5 h-3.5" />
                <span>Inbox</span>
              </div>
              <div className="flex flex-col items-center gap-0.5">
                <User className="w-3.5 h-3.5" />
                <span>Profile</span>
              </div>
            </div>
          ) : (
            <div className="pointer-events-none absolute inset-x-0 bottom-0 h-[36px] bg-black border-t border-white/10 z-30 grid grid-cols-5 items-center text-white/75">
              <div className="flex items-center justify-center">
                <Home className="w-4 h-4" />
              </div>
              <div className="flex items-center justify-center">
                <Search className="w-4 h-4" />
              </div>
              <div className="flex items-center justify-center">
                <Plus className="w-4 h-4" />
              </div>
              <div className="flex items-center justify-center text-white">
                <Clapperboard className="w-4 h-4" />
              </div>
              <div className="flex items-center justify-center">
                <User className="w-4 h-4" />
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Quiet contextual notes beneath the device */}
      <div className="w-full max-w-[292px] space-y-1.5 text-left">
        <p className="text-[11px] text-[#64748B] text-center">
          {showingRenderedPreview
            ? 'Showing rendered watermarked MP4'
            : watermarkConfig.enabled && showLiveLogoOverlay
              ? 'Live watermark preview'
              : 'Simulated 9:16 mobile feed'}
          <span className="mx-1.5" aria-hidden="true">·</span>
          {platform === 'tiktok' ? 'TikTok layout' : 'Reels layout'}
        </p>

        {overlapHint && (
          <p className="flex items-start gap-1.5 text-[11px] text-[#92400E] bg-[#FEF3C7]/60 border border-[#FCD34D] rounded-lg px-2.5 py-1.5 leading-snug">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-[#D97706]" />
            <span>{overlapHint}</span>
          </p>
        )}

        {subtitleOverlapHint && (
          <p className="flex items-start gap-1.5 text-[11px] text-[#92400E] bg-[#FEF3C7]/60 border border-[#FCD34D] rounded-lg px-2.5 py-1.5 leading-snug">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-[#D97706]" />
            <span>{subtitleOverlapHint}</span>
          </p>
        )}

        {isLandscape && (
          <p className="text-[11px] text-[#64748B] leading-snug text-center">
            This video is landscape ({videoMeta.width}×{videoMeta.height}). Shown at its true ratio inside the 9:16 feed to match watermark stamp coordinates.
          </p>
        )}
      </div>
    </div>
  );
}
