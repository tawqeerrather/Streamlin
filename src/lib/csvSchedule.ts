import {
  ALL_PLATFORMS,
  PLATFORM_CHAR_LIMITS,
  getDestinationLabel,
  type FacebookFormat,
  type Platform,
  type YouTubeFormat,
} from '../types';

export interface ParsedCsvTarget {
  platform: Platform;
  youtubeFormat?: YouTubeFormat;
  facebookFormat?: FacebookFormat;
}

export interface BulkCsvRow {
  id: string;
  lineNumber: number;
  videoFileName: string;
  targets: ParsedCsvTarget[];
  title: string;
  caption: string;
  hashtags: string[];
  scheduledAt: string | null; // ISO UTC string or null for immediate publish
  rawScheduledAt: string;
  parseErrors: string[];
}

const HEADER_ALIASES: Record<string, string> = {
  video_file: 'videoFile',
  videofile: 'videoFile',
  video: 'videoFile',
  filename: 'videoFile',
  file_name: 'videoFile',
  file: 'videoFile',
  platforms: 'platforms',
  platform: 'platforms',
  channels: 'platforms',
  targets: 'platforms',
  title: 'title',
  video_title: 'title',
  caption: 'caption',
  description: 'caption',
  text: 'caption',
  hashtags: 'hashtags',
  tags: 'hashtags',
  scheduled_at: 'scheduledAt',
  scheduledat: 'scheduledAt',
  schedule: 'scheduledAt',
  schedule_time: 'scheduledAt',
  publish_at: 'scheduledAt',
  date_time: 'scheduledAt',
  datetime: 'scheduledAt',
  youtube_format: 'youtubeFormat',
  youtubeformat: 'youtubeFormat',
  facebook_format: 'facebookFormat',
  facebookformat: 'facebookFormat',
};

function normalizeHeader(raw: string): string {
  return raw
    .replace(/^\uFEFF/, '')
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
}

/**
 * RFC 4180 CSV parser supporting quoted cells, escaped double quotes,
 * embedded commas/newlines, and CRLF/LF line endings.
 */
export function parseCsvMatrix(rawText: string): string[][] {
  const text = rawText.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') i += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  return rows.filter((cells) => cells.some((c) => c.trim().length > 0));
}

function parsePlatformToken(
  token: string,
  defaultYtFormat: YouTubeFormat,
  defaultFbFormat: FacebookFormat,
): ParsedCsvTarget | null {
  const cleaned = token
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
  if (!cleaned) return null;

  if (cleaned === 'youtube_shorts' || cleaned === 'yt_shorts' || cleaned === 'shorts') {
    return { platform: 'youtube', youtubeFormat: 'shorts' };
  }
  if (cleaned === 'youtube_video' || cleaned === 'yt_video') {
    return { platform: 'youtube', youtubeFormat: 'video' };
  }
  if (cleaned === 'youtube' || cleaned === 'yt') {
    return { platform: 'youtube', youtubeFormat: defaultYtFormat };
  }
  if (cleaned === 'instagram' || cleaned === 'instagram_reels' || cleaned === 'ig' || cleaned === 'ig_reels') {
    return { platform: 'instagram' };
  }
  if (cleaned === 'facebook_reels' || cleaned === 'fb_reels' || cleaned === 'reels_fb') {
    return { platform: 'facebook', facebookFormat: 'reels' };
  }
  if (cleaned === 'facebook_video' || cleaned === 'facebook_page' || cleaned === 'fb_page' || cleaned === 'fb_video') {
    return { platform: 'facebook', facebookFormat: 'video' };
  }
  if (cleaned === 'facebook' || cleaned === 'fb') {
    return { platform: 'facebook', facebookFormat: defaultFbFormat };
  }
  if (cleaned === 'tiktok' || cleaned === 'tt') {
    return { platform: 'tiktok' };
  }
  if (cleaned === 'linkedin' || cleaned === 'li') {
    return { platform: 'linkedin' };
  }
  if (cleaned === 'x' || cleaned === 'twitter') {
    return { platform: 'x' };
  }
  if (cleaned === 'pinterest' || cleaned === 'pin') {
    return { platform: 'pinterest' };
  }
  if (cleaned === 'threads') {
    return { platform: 'threads' };
  }
  if (cleaned === 'snapchat' || cleaned === 'snap') {
    return { platform: 'snapchat' };
  }
  if ((ALL_PLATFORMS as string[]).includes(cleaned)) {
    return { platform: cleaned as Platform };
  }
  return null;
}

function parseScheduledDate(raw: string): { iso: string | null; error?: string } {
  const trimmed = raw.trim();
  if (!trimmed) return { iso: null };

  // Handle "YYYY-MM-DD HH:mm" or "YYYY-MM-DDTHH:mm" as local time cleanly
  const localMatch = /^(\d{4})-(\d{2})-(\d{2})[T\s](\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(trimmed);
  let parsed: Date;
  if (localMatch) {
    const [, y, m, d, hh, mm, ss] = localMatch;
    parsed = new Date(
      Number(y),
      Number(m) - 1,
      Number(d),
      Number(hh),
      Number(mm),
      Number(ss || 0),
    );
  } else {
    parsed = new Date(trimmed);
  }

  if (Number.isNaN(parsed.getTime())) {
    return { iso: null, error: `Invalid date "${trimmed}". Use YYYY-MM-DD HH:mm or ISO format.` };
  }
  if (parsed.getTime() <= Date.now()) {
    return { iso: null, error: 'Scheduled time must be in the future.' };
  }
  return { iso: parsed.toISOString() };
}

export function parseHashtagList(raw: string): string[] {
  return raw
    .split(/[\s,|;]+/)
    .map((tag) => tag.trim())
    .filter(Boolean)
    .map((tag) => (tag.startsWith('#') ? tag : `#${tag}`))
    .slice(0, 15);
}

export function parseBulkScheduleCsv(csvText: string): {
  rows: BulkCsvRow[];
  fatalError?: string;
} {
  const matrix = parseCsvMatrix(csvText);
  if (matrix.length < 2) {
    return {
      rows: [],
      fatalError: 'CSV must include a header row and at least one video schedule row.',
    };
  }

  const rawHeaders = matrix[0].map((h) => HEADER_ALIASES[normalizeHeader(h)] || '');
  const colIndex = (name: string) => rawHeaders.indexOf(name);

  const fileIdx = colIndex('videoFile');
  const platformsIdx = colIndex('platforms');
  const captionIdx = colIndex('caption');

  if (fileIdx === -1 || platformsIdx === -1 || captionIdx === -1) {
    return {
      rows: [],
      fatalError:
        'Missing required CSV columns. Include at least: video_file, platforms, and caption.',
    };
  }

  const titleIdx = colIndex('title');
  const hashtagsIdx = colIndex('hashtags');
  const scheduledIdx = colIndex('scheduledAt');
  const ytFormatIdx = colIndex('youtubeFormat');
  const fbFormatIdx = colIndex('facebookFormat');

  const rows: BulkCsvRow[] = [];

  for (let r = 1; r < matrix.length; r++) {
    const cells = matrix[r];
    const read = (idx: number) => (idx >= 0 ? (cells[idx] ?? '').trim() : '');

    const videoFileName = read(fileIdx);
    const platformsRaw = read(platformsIdx);
    const caption = read(captionIdx);
    const title = read(titleIdx);
    const hashtags = parseHashtagList(read(hashtagsIdx));
    const rawScheduledAt = read(scheduledIdx);

    const ytFormatRaw = read(ytFormatIdx).toLowerCase();
    const defaultYtFormat: YouTubeFormat = ytFormatRaw === 'video' ? 'video' : 'shorts';
    const fbFormatRaw = read(fbFormatIdx).toLowerCase();
    const defaultFbFormat: FacebookFormat = fbFormatRaw === 'video' ? 'video' : 'reels';

    const parseErrors: string[] = [];

    if (!videoFileName) {
      parseErrors.push('Missing video_file name.');
    }

    const tokens = platformsRaw
      .split(/[\|,;]+/)
      .map((t) => t.trim())
      .filter(Boolean);
    const targets: ParsedCsvTarget[] = [];
    const seen = new Set<string>();
    const unknownTokens: string[] = [];

    for (const token of tokens) {
      const mapped = parsePlatformToken(token, defaultYtFormat, defaultFbFormat);
      if (!mapped) {
        unknownTokens.push(token);
        continue;
      }
      if (!seen.has(mapped.platform)) {
        seen.add(mapped.platform);
        targets.push(mapped);
      }
    }

    if (unknownTokens.length > 0) {
      parseErrors.push(`Unknown platform: ${unknownTokens.join(', ')}.`);
    }
    if (targets.length === 0) {
      parseErrors.push('Specify at least one valid platform.');
    }

    if (!caption) {
      parseErrors.push('Caption cannot be empty.');
    } else {
      for (const target of targets) {
        const limit = PLATFORM_CHAR_LIMITS[target.platform];
        if (caption.length > limit) {
          parseErrors.push(
            `${getDestinationLabel(target.platform, target)} caption exceeds ${limit} chars (${caption.length}).`,
          );
        }
      }
    }

    const scheduleResult = parseScheduledDate(rawScheduledAt);
    if (scheduleResult.error) {
      parseErrors.push(scheduleResult.error);
    }

    rows.push({
      id: `csv-row-${r}-${Date.now()}`,
      lineNumber: r + 1,
      videoFileName,
      targets,
      title,
      caption,
      hashtags,
      scheduledAt: scheduleResult.iso,
      rawScheduledAt,
      parseErrors,
    });
  }

  return { rows };
}

export function buildSampleCsvTemplate(): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  const formatLocal = (hoursAhead: number) => {
    const d = new Date(Date.now() + hoursAhead * 3_600_000);
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:00`;
  };

  const lines = [
    'video_file,platforms,title,caption,hashtags,scheduled_at',
    `clip-01.mp4,"youtube_shorts|instagram|facebook_reels","3 Lighting Fixes","Quick bedroom lighting tweaks that instantly level up talking-head videos.","#filmmaking #creator #lighting","${formatLocal(24)}"`,
    `clip-02.mp4,"tiktok|threads|x","Editing Shortcut","Cut dead air in half the time with this timeline hotkey workflow.","#editing #shorts","${formatLocal(48)}"`,
    `clip-03.mp4,"linkedin|pinterest","Behind the Shoot","How we batch-record a month of short-form videos in one afternoon.","#contentstrategy #video","${formatLocal(72)}"`,
  ];
  return lines.join('\n');
}

export function downloadSampleCsvTemplate(): void {
  const csv = buildSampleCsvTemplate();
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'streamline-bulk-template.csv';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
