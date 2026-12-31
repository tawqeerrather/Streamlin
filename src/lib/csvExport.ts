import { getDestinationLabel, type PublishJobRecord } from '../types';

const FORMULA_PREFIX_RE = /^[=+\-@\t\r]/;

function escapeCsvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '';
  let str = String(value);
  // Neutralize spreadsheet formula injection on untrusted/user-editable strings
  if (typeof value === 'string' && FORMULA_PREFIX_RE.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function getPublishedTimestamp(job: PublishJobRecord): string | null {
  const history = job.statusHistory || [];
  for (let i = history.length - 1; i >= 0; i--) {
    if (history[i].status === 'published' && history[i].timestamp) {
      return history[i].timestamp;
    }
  }
  return null;
}

function getPublishLatencySeconds(job: PublishJobRecord, publishedAt: string | null): number | '' {
  if (!publishedAt) return '';
  const scheduledMs = new Date(job.scheduledAt).getTime();
  const publishedMs = new Date(publishedAt).getTime();
  if (Number.isNaN(scheduledMs) || Number.isNaN(publishedMs)) return '';
  return Math.max(0, Math.round((publishedMs - scheduledMs) / 1000));
}

function formatStatusLog(job: PublishJobRecord): string {
  const history = job.statusHistory || [];
  if (history.length === 0) return '';
  return history
    .map((event) => `${event.timestamp} [${event.status}] ${event.message}`)
    .join(' | ');
}

export function buildPublishHistoryCsv(jobs: PublishJobRecord[]): string {
  const headers = [
    'job_id',
    'status',
    'platform',
    'destination',
    'title',
    'video_file',
    'video_size_bytes',
    'video_duration_seconds',
    'caption',
    'hashtags',
    'scheduled_at',
    'created_at',
    'updated_at',
    'published_at',
    'publish_latency_seconds',
    'attempt_count',
    'max_attempts',
    'platform_post_id',
    'platform_post_url',
    'error_message',
    'status_log',
  ];

  const lines = [headers.join(',')];

  for (const job of jobs) {
    const publishedAt = getPublishedTimestamp(job);
    const latencySeconds = getPublishLatencySeconds(job, publishedAt);
    const destination = getDestinationLabel(job.platform, {
      youtubeFormat: job.youtubeFormat,
      facebookFormat: job.facebookFormat,
    });

    const row = [
      job.id,
      job.status,
      job.platform,
      destination,
      job.title || '',
      job.videoFileName,
      job.videoSizeBytes,
      job.videoDurationSeconds,
      job.caption,
      (job.hashtags || []).join(' '),
      job.scheduledAt,
      job.createdAt,
      job.updatedAt,
      publishedAt || '',
      latencySeconds,
      job.attemptCount,
      job.maxAttempts || 3,
      job.platformPostId || '',
      job.platformPostUrl || '',
      job.errorMessage || '',
      formatStatusLog(job),
    ];

    lines.push(row.map(escapeCsvCell).join(','));
  }

  return lines.join('\r\n');
}

export function downloadPublishHistoryCsv(jobs: PublishJobRecord[]): void {
  const csv = buildPublishHistoryCsv(jobs);
  const blob = new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const todayStamp = new Date().toISOString().slice(0, 10);
  const link = document.createElement('a');
  link.href = url;
  link.download = `streamline-publish-history-${todayStamp}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
