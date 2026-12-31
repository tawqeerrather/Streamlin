import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { WatermarkConfig, WatermarkPosition } from '../src/types.ts';

export const ALLOWED_LOGO_MIMES = new Map<string, string>([
  ['image/png', '.png'],
  ['image/jpeg', '.jpg'],
  ['image/webp', '.webp'],
]);

export const MAX_SAVED_LOGO_BYTES = 400 * 1024; // 400 KB (fits safely inside Firestore 1 MB doc limit)
export const MAX_RENDER_LOGO_BYTES = 2 * 1024 * 1024; // 2 MB for one-off renders
const FFMPEG_TIMEOUT_MS = 180_000;
const MAX_CONCURRENT_RENDERS = 2;

let activeRenders = 0;

export function detectImageMimeFromMagicBytes(buf: Buffer): 'image/png' | 'image/jpeg' | 'image/webp' | null {
  if (buf.length < 12) return null;

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return 'image/png';
  }

  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'image/jpeg';
  }

  // WebP: RIFF....WEBP
  if (
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }

  return null;
}

export function isValidLogoDataUrl(url: string): boolean {
  return /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(url);
}

export function clampWatermarkConfig(input: Partial<WatermarkConfig>): WatermarkConfig {
  const validPositions: WatermarkPosition[] = [
    'top-left',
    'top-right',
    'bottom-left',
    'bottom-right',
    'center',
  ];
  const position: WatermarkPosition =
    input.position && validPositions.includes(input.position) ? input.position : 'bottom-right';
  const scalePercent = Math.min(40, Math.max(6, Math.round(Number(input.scalePercent) || 18)));
  const opacityPercent = Math.min(100, Math.max(15, Math.round(Number(input.opacityPercent) || 85)));
  const marginPercent = Math.min(12, Math.max(1, Math.round(Number(input.marginPercent) || 4)));
  const enabled = Boolean(input.enabled);
  return { enabled, position, scalePercent, opacityPercent, marginPercent };
}

interface ProbeResult {
  width: number;
  height: number;
  durationSeconds: number;
}

function runCommandWithTimeout(
  command: string,
  args: string[],
  timeoutMs: number,
): Promise<{ stdout: string; stderr: string; code: number }> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { shell: false, stdio: ['ignore', 'pipe', 'pipe'] });
    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];
    let settled = false;

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill('SIGKILL');
      reject(new Error('Video processing timed out. Try a shorter clip or smaller file.'));
    }, timeoutMs);

    child.stdout.on('data', (chunk: Buffer) => {
      if (stdoutChunks.reduce((sum, c) => sum + c.length, 0) < 256 * 1024) {
        stdoutChunks.push(chunk);
      }
    });

    child.stderr.on('data', (chunk: Buffer) => {
      if (stderrChunks.reduce((sum, c) => sum + c.length, 0) < 256 * 1024) {
        stderrChunks.push(chunk);
      }
    });

    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(err);
    });

    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({
        stdout: Buffer.concat(stdoutChunks).toString('utf8'),
        stderr: Buffer.concat(stderrChunks).toString('utf8'),
        code: code ?? -1,
      });
    });
  });
}

export async function probeVideoFile(videoPath: string): Promise<ProbeResult> {
  try {
    const res = await runCommandWithTimeout(
      'ffprobe',
      [
        '-v',
        'error',
        '-select_streams',
        'v:0',
        '-show_entries',
        'stream=width,height,side_data_list:stream_tags=rotate:format=duration',
        '-of',
        'json',
        videoPath,
      ],
      20_000,
    );
    if (res.code !== 0) return { width: 0, height: 0, durationSeconds: 0 };
    const parsed = JSON.parse(res.stdout || '{}') as {
      streams?: Array<{
        width?: number;
        height?: number;
        tags?: { rotate?: string };
        side_data_list?: Array<{ rotation?: number }>;
      }>;
      format?: { duration?: string };
    };
    const stream = parsed.streams?.[0];
    let width = Number(stream?.width) || 0;
    let height = Number(stream?.height) || 0;
    const tagRotate = Math.abs(Number(stream?.tags?.rotate ?? 0));
    const sideRotate = Math.abs(
      Number(stream?.side_data_list?.find((s) => typeof s.rotation === 'number')?.rotation ?? 0),
    );
    const rotation = tagRotate || sideRotate;
    if (rotation === 90 || rotation === 270) {
      const tmp = width;
      width = height;
      height = tmp;
    }
    const durationSeconds = Number(parsed.format?.duration) || 0;
    return {
      width: Number.isFinite(width) && width > 0 ? Math.round(width) : 0,
      height: Number.isFinite(height) && height > 0 ? Math.round(height) : 0,
      durationSeconds: Number.isFinite(durationSeconds) && durationSeconds >= 0 ? durationSeconds : 0,
    };
  } catch {
    return { width: 0, height: 0, durationSeconds: 0 };
  }
}

function buildOverlayExpression(position: WatermarkPosition, marginPx: number): string {
  switch (position) {
    case 'top-left':
      return `${marginPx}:${marginPx}`;
    case 'top-right':
      return `W-w-${marginPx}:${marginPx}`;
    case 'bottom-left':
      return `${marginPx}:H-h-${marginPx}`;
    case 'center':
      return '(W-w)/2:(H-h)/2';
    case 'bottom-right':
    default:
      return `W-w-${marginPx}:H-h-${marginPx}`;
  }
}

export interface StampVideoOptions {
  uploadRoot: string;
  sourceVideoPath: string;
  fallbackWidth?: number;
  fallbackHeight?: number;
  fallbackDurationSeconds?: number;
  logoBuffer: Buffer;
  logoMime: 'image/png' | 'image/jpeg' | 'image/webp';
  config: WatermarkConfig;
}

export interface StampVideoResult {
  outputPath: string;
  sizeBytes: number;
  width: number;
  height: number;
  durationSeconds: number;
}

export async function stampWatermarkOnVideo(options: StampVideoOptions): Promise<StampVideoResult> {
  if (activeRenders >= MAX_CONCURRENT_RENDERS) {
    throw new Error('Server is busy processing other videos. Please wait a moment and try again.');
  }

  const rootResolved = path.resolve(options.uploadRoot);
  const srcResolved = path.resolve(options.sourceVideoPath);
  if (!srcResolved.startsWith(rootResolved + path.sep) || !fs.existsSync(srcResolved)) {
    throw new Error('Source video file is no longer available on server storage. Please re-upload it.');
  }

  const logoExt = ALLOWED_LOGO_MIMES.get(options.logoMime) || '.png';
  const tempLogoPath = path.resolve(rootResolved, `wm-logo-${crypto.randomUUID()}${logoExt}`);
  const outputPath = path.resolve(rootResolved, `wm-out-${crypto.randomUUID()}.mp4`);

  if (
    !tempLogoPath.startsWith(rootResolved + path.sep) ||
    !outputPath.startsWith(rootResolved + path.sep)
  ) {
    throw new Error('Invalid temporary output path.');
  }

  activeRenders += 1;
  try {
    fs.writeFileSync(tempLogoPath, options.logoBuffer);

    const probed = await probeVideoFile(srcResolved);
    const width = probed.width || (options.fallbackWidth && options.fallbackWidth > 0 ? options.fallbackWidth : 1080);
    const height = probed.height || (options.fallbackHeight && options.fallbackHeight > 0 ? options.fallbackHeight : 1920);
    const durationSeconds = probed.durationSeconds || options.fallbackDurationSeconds || 0;

    // Ensure logo pixel width is an even integer between 24 and video width
    const rawLogoWidth = Math.round((width * options.config.scalePercent) / 100);
    const logoWidthPx = Math.max(24, Math.min(Math.round(width * 0.6), rawLogoWidth));
    const marginPx = Math.max(8, Math.round((Math.min(width, height) * options.config.marginPercent) / 100));
    const alpha = (options.config.opacityPercent / 100).toFixed(2);
    const overlayExpr = buildOverlayExpression(options.config.position, marginPx);

    const filterComplex = `[1:v]scale=${logoWidthPx}:-1,format=rgba,colorchannelmixer=aa=${alpha}[wm];[0:v][wm]overlay=${overlayExpr}:format=auto`;

    const args = [
      '-y',
      '-hide_banner',
      '-loglevel',
      'error',
      '-i',
      srcResolved,
      '-i',
      tempLogoPath,
      '-filter_complex',
      filterComplex,
      '-map',
      '0:v:0',
      '-map',
      '0:a?',
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-crf',
      '22',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-b:a',
      '128k',
      '-movflags',
      '+faststart',
      outputPath,
    ];

    const result = await runCommandWithTimeout('ffmpeg', args, FFMPEG_TIMEOUT_MS);
    if (result.code !== 0 || !fs.existsSync(outputPath)) {
      const detail = result.stderr.trim().split('\n').slice(-2).join(' ').slice(0, 220);
      throw new Error(
        detail
          ? `Failed to apply brand watermark: ${detail}`
          : 'Failed to apply brand watermark to the video.',
      );
    }

    const stat = fs.statSync(outputPath);
    if (stat.size <= 0) {
      throw new Error('Watermarked output file was empty.');
    }

    return {
      outputPath,
      sizeBytes: stat.size,
      width,
      height,
      durationSeconds,
    };
  } catch (err) {
    if (fs.existsSync(outputPath)) {
      try {
        fs.unlinkSync(outputPath);
      } catch {
        // ignore cleanup errors
      }
    }
    throw err;
  } finally {
    activeRenders = Math.max(0, activeRenders - 1);
    if (fs.existsSync(tempLogoPath)) {
      try {
        fs.unlinkSync(tempLogoPath);
      } catch {
        // ignore cleanup errors
      }
    }
  }
}
