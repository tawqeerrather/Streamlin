import type { CSSProperties } from 'react';
import type {
  SubtitleAlignment,
  SubtitleFontId,
  SubtitlePosition,
  SubtitlePresetId,
  SubtitleStyleConfig,
  SubtitleTextTransform,
} from '../types';

export interface SubtitleFontOption {
  id: SubtitleFontId;
  label: string;
  cssFamily: string;
  category: string;
  defaultWeight: 500 | 600 | 700 | 800;
}

export const SUBTITLE_FONTS: SubtitleFontOption[] = [
  {
    id: 'montserrat',
    label: 'Montserrat',
    cssFamily: "'Montserrat', 'DM Sans', sans-serif",
    category: 'Creator bold',
    defaultWeight: 800,
  },
  {
    id: 'anton',
    label: 'Anton',
    cssFamily: "'Anton', Impact, sans-serif",
    category: 'Viral hook',
    defaultWeight: 700,
  },
  {
    id: 'bebas-neue',
    label: 'Bebas Neue',
    cssFamily: "'Bebas Neue', 'Oswald', sans-serif",
    category: 'Condensed',
    defaultWeight: 700,
  },
  {
    id: 'oswald',
    label: 'Oswald',
    cssFamily: "'Oswald', sans-serif",
    category: 'Tall crisp',
    defaultWeight: 700,
  },
  {
    id: 'dm-sans',
    label: 'DM Sans',
    cssFamily: "'DM Sans', system-ui, sans-serif",
    category: 'Clean modern',
    defaultWeight: 700,
  },
  {
    id: 'playfair',
    label: 'Playfair',
    cssFamily: "'Playfair Display', Georgia, serif",
    category: 'Editorial',
    defaultWeight: 700,
  },
  {
    id: 'jetbrains-mono',
    label: 'JetBrains Mono',
    cssFamily: "'JetBrains Mono', ui-monospace, monospace",
    category: 'Tech mono',
    defaultWeight: 600,
  },
];

export interface SubtitlePreset {
  id: SubtitlePresetId;
  label: string;
  description: string;
  config: Omit<SubtitleStyleConfig, 'enabled' | 'presetId'>;
}

export const SUBTITLE_PRESETS: SubtitlePreset[] = [
  {
    id: 'bold-pop',
    label: 'Bold Pop',
    description: 'Punchy white captions with dark stroke and yellow accent',
    config: {
      fontFamily: 'montserrat',
      fontSizePx: 18,
      fontWeight: 800,
      textColor: '#FFFFFF',
      highlightColor: '#FACC15',
      backgroundEnabled: false,
      backgroundColor: '#000000',
      backgroundOpacity: 70,
      outlineEnabled: true,
      outlineColor: '#000000',
      outlineWidth: 2,
      shadowEnabled: true,
      position: 'middle',
      offsetPercent: 28,
      alignment: 'center',
      letterSpacing: 0.01,
      textTransform: 'uppercase',
      maxWordsPerLine: 4,
    },
  },
  {
    id: 'boxed-dark',
    label: 'Boxed Dark',
    description: 'High-contrast translucent pill behind crisp text',
    config: {
      fontFamily: 'dm-sans',
      fontSizePx: 15,
      fontWeight: 700,
      textColor: '#FFFFFF',
      highlightColor: '#60A5FA',
      backgroundEnabled: true,
      backgroundColor: '#0F172A',
      backgroundOpacity: 82,
      outlineEnabled: false,
      outlineColor: '#000000',
      outlineWidth: 1,
      shadowEnabled: false,
      position: 'lower-third',
      offsetPercent: 28,
      alignment: 'center',
      letterSpacing: 0,
      textTransform: 'none',
      maxWordsPerLine: 6,
    },
  },
  {
    id: 'neon-glow',
    label: 'Neon Hook',
    description: 'All-caps condensed headline with vibrant lime emphasis',
    config: {
      fontFamily: 'anton',
      fontSizePx: 20,
      fontWeight: 700,
      textColor: '#FFFFFF',
      highlightColor: '#A3E635',
      backgroundEnabled: false,
      backgroundColor: '#000000',
      backgroundOpacity: 60,
      outlineEnabled: true,
      outlineColor: '#09090B',
      outlineWidth: 2,
      shadowEnabled: true,
      position: 'middle',
      offsetPercent: 28,
      alignment: 'center',
      letterSpacing: 0.03,
      textTransform: 'uppercase',
      maxWordsPerLine: 3,
    },
  },
  {
    id: 'clean-minimal',
    label: 'Clean Minimal',
    description: 'Subtle readable subtitles with soft shadow',
    config: {
      fontFamily: 'dm-sans',
      fontSizePx: 14,
      fontWeight: 600,
      textColor: '#F8FAFC',
      highlightColor: '#FFFFFF',
      backgroundEnabled: false,
      backgroundColor: '#000000',
      backgroundOpacity: 40,
      outlineEnabled: false,
      outlineColor: '#000000',
      outlineWidth: 1,
      shadowEnabled: true,
      position: 'lower-third',
      offsetPercent: 28,
      alignment: 'center',
      letterSpacing: 0,
      textTransform: 'none',
      maxWordsPerLine: 7,
    },
  },
  {
    id: 'editorial',
    label: 'Editorial',
    description: 'Serif typography for storytelling & lifestyle reels',
    config: {
      fontFamily: 'playfair',
      fontSizePx: 17,
      fontWeight: 700,
      textColor: '#FFFBEB',
      highlightColor: '#FDE68A',
      backgroundEnabled: true,
      backgroundColor: '#1C1917',
      backgroundOpacity: 55,
      outlineEnabled: false,
      outlineColor: '#000000',
      outlineWidth: 1,
      shadowEnabled: true,
      position: 'lower-third',
      offsetPercent: 28,
      alignment: 'center',
      letterSpacing: 0.01,
      textTransform: 'none',
      maxWordsPerLine: 5,
    },
  },
  {
    id: 'retro-yellow',
    label: 'Classic Yellow',
    description: 'Cinema-style yellow subtitles with crisp black edge',
    config: {
      fontFamily: 'oswald',
      fontSizePx: 17,
      fontWeight: 700,
      textColor: '#FDE047',
      highlightColor: '#FFFFFF',
      backgroundEnabled: false,
      backgroundColor: '#000000',
      backgroundOpacity: 60,
      outlineEnabled: true,
      outlineColor: '#000000',
      outlineWidth: 2,
      shadowEnabled: true,
      position: 'lower-third',
      offsetPercent: 28,
      alignment: 'center',
      letterSpacing: 0.02,
      textTransform: 'none',
      maxWordsPerLine: 6,
    },
  },
];

export const DEFAULT_SUBTITLE_STYLE: SubtitleStyleConfig = {
  enabled: true,
  presetId: 'bold-pop',
  ...SUBTITLE_PRESETS[0].config,
};

export const TEXT_COLOR_SWATCHES = ['#FFFFFF', '#FDE047', '#A3E635', '#38BDF8', '#FDA4AF', '#0F172A'];
export const HIGHLIGHT_COLOR_SWATCHES = ['#FACC15', '#A3E635', '#38BDF8', '#FB7185', '#F97316', '#FFFFFF'];
export const BG_COLOR_SWATCHES = ['#000000', '#0F172A', '#1E3A8A', '#7C2D12', '#14532D', '#FFFFFF'];

const VALID_FONT_IDS = new Set<SubtitleFontId>(SUBTITLE_FONTS.map((f) => f.id));
const VALID_PRESET_IDS = new Set<SubtitlePresetId>(SUBTITLE_PRESETS.map((p) => p.id));
const VALID_POSITIONS = new Set<SubtitlePosition>(['top', 'middle', 'lower-third', 'bottom']);
const VALID_ALIGNMENTS = new Set<SubtitleAlignment>(['left', 'center', 'right']);
const VALID_TRANSFORMS = new Set<SubtitleTextTransform>(['none', 'uppercase']);

function isHexColor(value: unknown): value is string {
  return typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value);
}

function clamp(num: unknown, min: number, max: number, fallback: number): number {
  if (typeof num !== 'number' || !Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, num));
}

export function hexToRgba(hex: string, opacityPercent: number): string {
  const safeHex = isHexColor(hex) ? hex : '#000000';
  const r = parseInt(safeHex.slice(1, 3), 16);
  const g = parseInt(safeHex.slice(3, 5), 16);
  const b = parseInt(safeHex.slice(5, 7), 16);
  const a = Math.max(0, Math.min(1, opacityPercent / 100));
  return `rgba(${r}, ${g}, ${b}, ${a.toFixed(2)})`;
}

export function getSubtitleFontOption(fontId: SubtitleFontId): SubtitleFontOption {
  return SUBTITLE_FONTS.find((f) => f.id === fontId) ?? SUBTITLE_FONTS[0];
}

export function splitCaptionIntoLines(caption: string, maxWordsPerLine: number): string[] {
  const cleaned = caption
    .replace(/\s+/g, ' ')
    .replace(/#[\p{L}\p{N}_]+/gu, '')
    .trim();
  if (!cleaned) return [];

  const words = cleaned.split(' ').filter(Boolean);
  const step = Math.max(3, Math.min(10, Math.round(maxWordsPerLine)));
  const lines: string[] = [];
  for (let i = 0; i < words.length; i += step) {
    lines.push(words.slice(i, i + step).join(' '));
  }
  return lines;
}

export function getPreviewSubtitleWords(
  caption: string,
  maxWordsPerLine: number,
): { words: string[]; isSample: boolean } {
  const lines = splitCaptionIntoLines(caption, maxWordsPerLine);
  if (lines.length === 0) {
    const sample = 'Stop scrolling and try this lighting trick'.split(' ');
    return {
      words: sample.slice(0, Math.max(3, Math.min(sample.length, Math.round(maxWordsPerLine)))),
      isSample: true,
    };
  }
  return { words: lines[0].split(' '), isSample: false };
}

export function buildTextShadow(config: SubtitleStyleConfig, scaleFactor = 1): string | undefined {
  const shadows: string[] = [];
  if (config.outlineEnabled && config.outlineWidth > 0) {
    const w = Math.max(0.6, config.outlineWidth * scaleFactor);
    const c = config.outlineColor;
    const offsets: Array<[number, number]> = [
      [-w, -w],
      [w, -w],
      [-w, w],
      [w, w],
      [0, -w],
      [0, w],
      [-w, 0],
      [w, 0],
    ];
    for (const [dx, dy] of offsets) {
      shadows.push(`${dx.toFixed(1)}px ${dy.toFixed(1)}px 0 ${c}`);
    }
  }
  if (config.shadowEnabled) {
    const blur = (6 * scaleFactor).toFixed(1);
    const y = (2 * scaleFactor).toFixed(1);
    shadows.push(`0 ${y}px ${blur}px rgba(0, 0, 0, 0.72)`);
  }
  return shadows.length > 0 ? shadows.join(', ') : undefined;
}

export function getSubtitleContainerStyle(
  config: SubtitleStyleConfig,
  isMobileChrome = false,
): CSSProperties {
  const alignItems =
    config.alignment === 'left'
      ? 'flex-start'
      : config.alignment === 'right'
        ? 'flex-end'
        : 'center';
  const base: CSSProperties = {
    left: isMobileChrome ? '8%' : '6%',
    right: isMobileChrome ? '16%' : '6%',
    display: 'flex',
    flexDirection: 'column',
    alignItems,
    textAlign: config.alignment,
  };
  const offset = `${clamp(config.offsetPercent, 4, 45, 28)}%`;
  switch (config.position) {
    case 'top':
      return { ...base, top: isMobileChrome ? '16%' : offset };
    case 'middle':
      return { ...base, top: '50%', transform: 'translateY(-50%)' };
    case 'lower-third':
      return { ...base, bottom: isMobileChrome ? '30%' : '20%' };
    case 'bottom':
    default:
      return { ...base, bottom: offset };
  }
}

export function getSubtitleTextStyle(
  config: SubtitleStyleConfig,
  scaleFactor = 1,
): CSSProperties {
  const font = getSubtitleFontOption(config.fontFamily);
  const scaledSize = Math.max(10, Math.round(config.fontSizePx * scaleFactor * 10) / 10);
  const paddingY = Math.max(2, Math.round(4 * scaleFactor));
  const paddingX = Math.max(5, Math.round(8 * scaleFactor));

  return {
    fontFamily: font.cssFamily,
    fontSize: `${scaledSize}px`,
    fontWeight: config.fontWeight,
    color: config.textColor,
    letterSpacing: `${config.letterSpacing}em`,
    textTransform: config.textTransform,
    lineHeight: config.fontFamily === 'bebas-neue' || config.fontFamily === 'anton' ? 1.12 : 1.24,
    textShadow: buildTextShadow(config, scaleFactor),
    backgroundColor: config.backgroundEnabled
      ? hexToRgba(config.backgroundColor, config.backgroundOpacity)
      : 'transparent',
    padding: config.backgroundEnabled ? `${paddingY}px ${paddingX}px` : '0 2px',
    borderRadius: config.backgroundEnabled ? `${Math.max(4, Math.round(6 * scaleFactor))}px` : undefined,
    boxDecorationBreak: 'clone',
    WebkitBoxDecorationBreak: 'clone',
    maxWidth: '100%',
    wordBreak: 'break-word',
  };
}

export function getSubtitleStyleStorageKey(workspaceKey = 'default'): string {
  return `streamline_subtitle_style_v1_${workspaceKey}`;
}

export function loadSavedSubtitleStyle(storageKey: string): SubtitleStyleConfig {
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return { ...DEFAULT_SUBTITLE_STYLE };
    const parsed = JSON.parse(raw) as Partial<SubtitleStyleConfig>;
    return {
      enabled: typeof parsed.enabled === 'boolean' ? parsed.enabled : DEFAULT_SUBTITLE_STYLE.enabled,
      presetId: parsed.presetId && VALID_PRESET_IDS.has(parsed.presetId)
        ? parsed.presetId
        : DEFAULT_SUBTITLE_STYLE.presetId,
      fontFamily: parsed.fontFamily && VALID_FONT_IDS.has(parsed.fontFamily)
        ? parsed.fontFamily
        : DEFAULT_SUBTITLE_STYLE.fontFamily,
      fontSizePx: clamp(parsed.fontSizePx, 12, 28, DEFAULT_SUBTITLE_STYLE.fontSizePx),
      fontWeight:
        parsed.fontWeight === 500 ||
        parsed.fontWeight === 600 ||
        parsed.fontWeight === 700 ||
        parsed.fontWeight === 800
          ? parsed.fontWeight
          : DEFAULT_SUBTITLE_STYLE.fontWeight,
      textColor: isHexColor(parsed.textColor) ? parsed.textColor : DEFAULT_SUBTITLE_STYLE.textColor,
      highlightColor: isHexColor(parsed.highlightColor)
        ? parsed.highlightColor
        : DEFAULT_SUBTITLE_STYLE.highlightColor,
      backgroundEnabled:
        typeof parsed.backgroundEnabled === 'boolean'
          ? parsed.backgroundEnabled
          : DEFAULT_SUBTITLE_STYLE.backgroundEnabled,
      backgroundColor: isHexColor(parsed.backgroundColor)
        ? parsed.backgroundColor
        : DEFAULT_SUBTITLE_STYLE.backgroundColor,
      backgroundOpacity: clamp(parsed.backgroundOpacity, 0, 100, DEFAULT_SUBTITLE_STYLE.backgroundOpacity),
      outlineEnabled:
        typeof parsed.outlineEnabled === 'boolean'
          ? parsed.outlineEnabled
          : DEFAULT_SUBTITLE_STYLE.outlineEnabled,
      outlineColor: isHexColor(parsed.outlineColor)
        ? parsed.outlineColor
        : DEFAULT_SUBTITLE_STYLE.outlineColor,
      outlineWidth: clamp(parsed.outlineWidth, 0, 4, DEFAULT_SUBTITLE_STYLE.outlineWidth),
      shadowEnabled:
        typeof parsed.shadowEnabled === 'boolean'
          ? parsed.shadowEnabled
          : DEFAULT_SUBTITLE_STYLE.shadowEnabled,
      position: parsed.position && VALID_POSITIONS.has(parsed.position)
        ? parsed.position
        : DEFAULT_SUBTITLE_STYLE.position,
      offsetPercent: clamp(parsed.offsetPercent, 4, 45, DEFAULT_SUBTITLE_STYLE.offsetPercent),
      alignment: parsed.alignment && VALID_ALIGNMENTS.has(parsed.alignment)
        ? parsed.alignment
        : DEFAULT_SUBTITLE_STYLE.alignment,
      letterSpacing: clamp(parsed.letterSpacing, -0.02, 0.16, DEFAULT_SUBTITLE_STYLE.letterSpacing),
      textTransform: parsed.textTransform && VALID_TRANSFORMS.has(parsed.textTransform)
        ? parsed.textTransform
        : DEFAULT_SUBTITLE_STYLE.textTransform,
      maxWordsPerLine: clamp(parsed.maxWordsPerLine, 3, 10, DEFAULT_SUBTITLE_STYLE.maxWordsPerLine),
    };
  } catch {
    return { ...DEFAULT_SUBTITLE_STYLE };
  }
}

export function saveSubtitleStyle(storageKey: string, config: SubtitleStyleConfig): void {
  try {
    window.localStorage.setItem(storageKey, JSON.stringify(config));
  } catch {
    // ignore quota / private mode errors
  }
}

function formatSrtTime(totalSeconds: number): string {
  const safe = Math.max(0, totalSeconds);
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = Math.floor(safe % 60);
  const millis = Math.round((safe - Math.floor(safe)) * 1000);
  const pad = (n: number, len = 2) => String(n).padStart(len, '0');
  return `${pad(hours)}:${pad(minutes)}:${pad(seconds)},${pad(millis, 3)}`;
}

export function buildSubtitleSrt(
  caption: string,
  durationSeconds: number,
  config: SubtitleStyleConfig,
): string {
  const lines = splitCaptionIntoLines(caption, config.maxWordsPerLine);
  if (lines.length === 0) return '';

  const totalDuration = durationSeconds > 1 ? durationSeconds : Math.max(6, lines.length * 2.2);
  const cueDuration = totalDuration / lines.length;

  return lines
    .map((line, index) => {
      const start = index * cueDuration;
      const end = index === lines.length - 1 ? totalDuration : (index + 1) * cueDuration;
      const formattedText = config.textTransform === 'uppercase' ? line.toUpperCase() : line;
      return `${index + 1}\n${formatSrtTime(start)} --> ${formatSrtTime(end)}\n${formattedText}`;
    })
    .join('\n\n')
    .concat('\n');
}

export function downloadSubtitleSrt(
  caption: string,
  durationSeconds: number,
  config: SubtitleStyleConfig,
  fileBaseName: string,
): boolean {
  const content = buildSubtitleSrt(caption, durationSeconds, config);
  if (!content) return false;
  const safeBase =
    fileBaseName
      .replace(/\.[^.]+$/, '')
      .replace(/[^a-zA-Z0-9_-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60) || 'streamline-subtitles';
  const blob = new Blob([content], { type: 'application/x-subrip;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${safeBase}.srt`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  return true;
}
