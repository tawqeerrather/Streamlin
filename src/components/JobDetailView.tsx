import { useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Clock,
  ExternalLink,
  Loader2,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import { PLATFORM_LABELS, type PublishJobRecord } from '../types';
import { formatBytes, formatDuration, formatTimestamp, isSafeHttpUrl } from '../lib/format';
import { PlatformIcon } from './PlatformIcons';
import { StatusLabel } from './StatusLabel';

interface JobDetailViewProps {
  job: PublishJobRecord | null;
  loading: boolean;
  error: string | null;
  onBack: () => void;
  onRetry: (jobId: string) => Promise<void>;
  onDelete: (jobId: string) => Promise<void>;
}

export function JobDetailView({
  job,
  loading,
  error,
  onBack,
  onRetry,
  onDelete,
}: JobDetailViewProps) {
  const [retrying, setRetrying] = useState(false);
  const [deleting, setDeleting] = useState(false);

  if (loading && !job) {
    return (
      <div className="space-y-6 animate-pulse">
        <div className="h-5 w-32 bg-[#E2E8F0] rounded" />
        <div className="bg-white border border-[#E2E8F0] rounded-xl p-6 space-y-4">
          <div className="h-6 w-64 bg-[#E2E8F0] rounded" />
          <div className="h-4 w-48 bg-[#F1F5F9] rounded" />
          <div className="h-24 w-full bg-[#F8FAFC] rounded-lg" />
        </div>
      </div>
    );
  }

  if (error || !job) {
    return (
      <div className="space-y-4">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-[#475569] hover:text-[#0F172A]"
        >
          <ArrowLeft className="w-4 h-4" />
          Back to dashboard
        </button>
        <div className="p-6 bg-white border border-[#E2E8F0] rounded-xl text-sm text-[#991B1B] flex items-center gap-2.5">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error || 'This publish job could not be found.'}</span>
        </div>
      </div>
    );
  }

  const handleRetry = async () => {
    setRetrying(true);
    try {
      await onRetry(job.id);
    } finally {
      setRetrying(false);
    }
  };

  const handleDelete = async () => {
    setDeleting(true);
    try {
      await onDelete(job.id);
    } finally {
      setDeleting(false);
    }
  };

  const safePostUrl = isSafeHttpUrl(job.platformPostUrl) ? job.platformPostUrl! : null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-[#475569] hover:text-[#0F172A]"
        >
          <ArrowLeft className="w-4 h-4" />
          Back to dashboard
        </button>

        <div className="flex items-center gap-2">
          {job.status === 'failed' && (
            <button
              type="button"
              disabled={retrying}
              onClick={handleRetry}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-lg transition-colors disabled:opacity-50 whitespace-nowrap"
            >
              {retrying ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <RotateCcw className="w-4 h-4" />
              )}
              Retry now
            </button>
          )}
          {job.status !== 'uploading' && (
            <button
              type="button"
              disabled={deleting}
              onClick={handleDelete}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium text-[#475569] hover:text-[#991B1B] bg-white border border-[#E2E8F0] hover:border-[#FECACA] hover:bg-[#FEF2F2] rounded-lg transition-colors disabled:opacity-50 whitespace-nowrap"
            >
              {deleting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />}
              {job.status === 'queued' ? 'Cancel job' : 'Delete record'}
            </button>
          )}
        </div>
      </div>

      {/* Header card */}
      <section className="bg-white border border-[#E2E8F0] rounded-xl p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
          <div className="space-y-1.5 min-w-0">
            <div className="flex items-center gap-2.5 text-xs text-[#64748B]">
              <PlatformIcon platform={job.platform} className="w-4 h-4 shrink-0" />
              <span className="font-medium text-[#0F172A]">
                {job.platform === 'youtube' && job.youtubeFormat === 'shorts'
                  ? 'YouTube Shorts'
                  : job.platform === 'facebook' && job.facebookFormat === 'reels'
                    ? 'Facebook Reels'
                    : PLATFORM_LABELS[job.platform]}
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">
                Attempt {job.attemptCount} of {job.maxAttempts || 3}
              </span>
            </div>
            <h2 className="text-xl font-semibold text-[#0F172A] break-words">
              {job.title || job.videoFileName}
            </h2>
            <p className="text-xs text-[#64748B] font-mono tabular-nums">
              {job.videoFileName} · {formatBytes(job.videoSizeBytes)} · {formatDuration(job.videoDurationSeconds)}
            </p>
          </div>
          <div className="shrink-0">
            <StatusLabel status={job.status} />
          </div>
        </div>

        {job.status === 'failed' && job.errorMessage && (
          <div
            role="alert"
            className="flex items-start gap-2.5 p-4 bg-[#FEF2F2] border border-[#FECACA] rounded-lg text-sm text-[#991B1B]"
          >
            <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
            <div className="space-y-1">
              <p className="font-medium">Publishing failed</p>
              <p className="leading-relaxed break-words">{job.errorMessage}</p>
            </div>
          </div>
        )}

        {job.status === 'published' && (job.platformPostId || safePostUrl) && (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 bg-[#F0FDF4] border border-[#BBF7D0] rounded-lg text-sm">
            <div className="space-y-0.5 min-w-0">
              <p className="font-medium text-[#15803D]">Published live</p>
              {job.platformPostId && (
                <p className="text-xs font-mono text-[#166534] truncate">
                  Post ID: {job.platformPostId}
                </p>
              )}
            </div>
            {safePostUrl && (
              <a
                href={safePostUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#15803D] bg-white border border-[#86EFAC] hover:bg-[#DCFCE7] rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                View on{' '}
                {job.platform === 'youtube' && job.youtubeFormat === 'shorts'
                  ? 'YouTube Shorts'
                  : job.platform === 'facebook' && job.facebookFormat === 'reels'
                    ? 'Facebook Reels'
                    : PLATFORM_LABELS[job.platform]}
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            )}
          </div>
        )}
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Status Timeline */}
        <section className="lg:col-span-5 bg-white border border-[#E2E8F0] rounded-xl p-6 space-y-4">
          <h3 className="text-sm font-semibold text-[#0F172A]">Status timeline</h3>
          <ol className="space-y-4">
            {(job.statusHistory || []).map((entry, idx) => {
              const Icon =
                entry.status === 'published'
                  ? CheckCircle2
                  : entry.status === 'failed'
                    ? AlertCircle
                    : entry.status === 'uploading'
                      ? Loader2
                      : Clock;
              const colorClass =
                entry.status === 'published'
                  ? 'text-[#15803D]'
                  : entry.status === 'failed'
                    ? 'text-[#B91C1C]'
                    : entry.status === 'uploading'
                      ? 'text-[#1D4ED8]'
                      : 'text-[#B45309]';

              return (
                <li key={`${entry.timestamp}-${idx}`} className="flex items-start gap-3">
                  <Icon className={`w-4 h-4 mt-0.5 shrink-0 ${colorClass}`} />
                  <div className="min-w-0 space-y-0.5">
                    <p className="text-sm text-[#0F172A] leading-snug break-words">
                      {entry.message}
                    </p>
                    <p className="text-xs text-[#64748B] font-mono tabular-nums">
                      {formatTimestamp(entry.timestamp)}
                    </p>
                  </div>
                </li>
              );
            })}
          </ol>
        </section>

        {/* Caption & Schedule Snapshot */}
        <section className="lg:col-span-7 bg-white border border-[#E2E8F0] rounded-xl p-6 space-y-5">
          <div className="space-y-2">
            <h3 className="text-sm font-semibold text-[#0F172A]">Caption</h3>
            <p className="text-sm text-[#334155] whitespace-pre-wrap leading-relaxed">
              {job.caption}
            </p>
          </div>

          {job.hashtags && job.hashtags.length > 0 && (
            <div className="space-y-1.5 border-t border-[#E2E8F0] pt-4">
              <h3 className="text-xs font-medium text-[#64748B]">Hashtags</h3>
              <p className="text-sm font-mono text-[#2563EB] break-words">
                {job.hashtags.join(' ')}
              </p>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 border-t border-[#E2E8F0] pt-4 text-xs">
            <div>
              <p className="text-[#64748B]">Scheduled for</p>
              <p className="mt-0.5 font-mono tabular-nums text-[#0F172A]">
                {formatTimestamp(job.scheduledAt)}
              </p>
            </div>
            <div>
              <p className="text-[#64748B]">Last updated</p>
              <p className="mt-0.5 font-mono tabular-nums text-[#0F172A]">
                {formatTimestamp(job.updatedAt)}
              </p>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
