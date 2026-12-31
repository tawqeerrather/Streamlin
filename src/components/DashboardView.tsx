import { useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowUpRight,
  CheckCircle2,
  Download,
  Link2,
  RefreshCw,
  RotateCcw,
  Search,
  Upload,
} from 'lucide-react';
import {
  ALL_PLATFORMS,
  PLATFORM_LABELS,
  getDestinationLabel,
  type ConnectionSummary,
  type JobStatus,
  type Platform,
  type PublishJobRecord,
} from '../types';
import { formatDuration, formatTimestamp } from '../lib/format';
import { downloadPublishHistoryCsv } from '../lib/csvExport';
import { PlatformIcon } from './PlatformIcons';
import { StatusLabel } from './StatusLabel';

interface DashboardViewProps {
  jobs: PublishJobRecord[];
  connections: ConnectionSummary[];
  loading: boolean;
  error: string | null;
  onRefresh: () => void;
  onOpenUpload: () => void;
  onOpenConnections: () => void;
  onOpenJob: (jobId: string) => void;
  onRetryJob: (jobId: string) => Promise<void>;
}

const FILTER_OPTIONS: Array<{ value: 'all' | JobStatus; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'pending_approval', label: 'Pending approval' },
  { value: 'changes_requested', label: 'Changes requested' },
  { value: 'queued', label: 'Queued' },
  { value: 'uploading', label: 'Uploading' },
  { value: 'published', label: 'Published' },
  { value: 'failed', label: 'Failed' },
];

export function DashboardView({
  jobs,
  connections,
  loading,
  error,
  onRefresh,
  onOpenUpload,
  onOpenConnections,
  onOpenJob,
  onRetryJob,
}: DashboardViewProps) {
  const [statusFilter, setStatusFilter] = useState<'all' | JobStatus>('all');
  const [platformFilter, setPlatformFilter] = useState<'all' | Platform>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [retryingId, setRetryingId] = useState<string | null>(null);

  const counts = useMemo(() => {
    let queued = 0;
    let uploading = 0;
    let published = 0;
    let failed = 0;
    let pendingApproval = 0;
    for (const job of jobs) {
      if (job.status === 'queued') queued++;
      else if (job.status === 'uploading') uploading++;
      else if (job.status === 'published') published++;
      else if (job.status === 'failed') failed++;
      else if (job.status === 'pending_approval') pendingApproval++;
    }
    return {
      total: jobs.length,
      queued: queued + uploading,
      published,
      failed,
      pendingApproval,
    };
  }, [jobs]);

  const filteredJobs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return jobs.filter((job) => {
      if (statusFilter !== 'all' && job.status !== statusFilter) return false;
      if (platformFilter !== 'all' && job.platform !== platformFilter) return false;
      if (!q) return true;
      return (
        job.videoFileName.toLowerCase().includes(q) ||
        (job.title || '').toLowerCase().includes(q) ||
        job.caption.toLowerCase().includes(q) ||
        PLATFORM_LABELS[job.platform].toLowerCase().includes(q)
      );
    });
  }, [jobs, statusFilter, platformFilter, searchQuery]);

  const handleRetry = async (event: React.MouseEvent, jobId: string) => {
    event.stopPropagation();
    setRetryingId(jobId);
    try {
      await onRetryJob(jobId);
    } finally {
      setRetryingId(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* KPI summary strip — single flat row, hairline dividers */}
      <div className="grid grid-cols-2 lg:grid-cols-4 bg-white border border-[#E2E8F0] rounded-xl divide-y lg:divide-y-0 lg:divide-x divide-[#E2E8F0]">
        <div className="p-5">
          <p className="text-xs font-medium text-[#64748B]">Total jobs</p>
          <p className="mt-1.5 text-2xl font-semibold text-[#0F172A] font-mono tabular-nums">
            {loading ? '—' : counts.total}
          </p>
        </div>
        <div className="p-5">
          <p className="text-xs font-medium text-[#64748B]">In queue or uploading</p>
          <p className="mt-1.5 text-2xl font-semibold text-[#B45309] font-mono tabular-nums">
            {loading ? '—' : counts.queued}
          </p>
        </div>
        <div className="p-5">
          <p className="text-xs font-medium text-[#64748B]">Published</p>
          <p className="mt-1.5 text-2xl font-semibold text-[#15803D] font-mono tabular-nums">
            {loading ? '—' : counts.published}
          </p>
        </div>
        <div className="p-5">
          <p className="text-xs font-medium text-[#64748B]">Needs attention</p>
          <p className="mt-1.5 text-2xl font-semibold text-[#B91C1C] font-mono tabular-nums">
            {loading ? '—' : counts.failed}
          </p>
        </div>
      </div>

      {/* Connected social accounts quick access strip */}
      <section
        aria-label="Social media connections"
        className="bg-white border border-[#E2E8F0] rounded-xl p-5 flex flex-col gap-4"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-[#0F172A]">Social media accounts</h2>
            <p className="text-xs text-[#64748B] mt-0.5">
              Connect the channels where Streamline can publish your videos.
            </p>
          </div>
          <button
            type="button"
            onClick={onOpenConnections}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#0F172A] bg-white border border-[#E2E8F0] hover:bg-[#F8FAFC] rounded-lg transition-colors whitespace-nowrap shrink-0 self-start sm:self-auto"
          >
            <Link2 className="w-3.5 h-3.5" />
            Manage connections
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {ALL_PLATFORMS.map((platform) => {
            const conn = connections.find((c) => c.platform === platform);
            const isConnected = Boolean(conn?.connected);
            return (
              <div
                key={platform}
                className="flex items-center justify-between gap-3 p-3.5 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-8 h-8 rounded-md bg-white border border-[#E2E8F0] flex items-center justify-center shrink-0">
                    <PlatformIcon platform={platform} className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-[#0F172A] truncate">
                      {PLATFORM_LABELS[platform]}
                    </p>
                    {isConnected ? (
                      <p className="text-[11px] text-[#15803D] inline-flex items-center gap-1 truncate max-w-full">
                        <CheckCircle2 className="w-3 h-3 shrink-0" />
                        <span className="truncate">
                          {conn?.platformAccountName || 'Connected'}
                        </span>
                      </p>
                    ) : (
                      <p className="text-[11px] text-[#64748B]">Not connected</p>
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={onOpenConnections}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    isConnected
                      ? 'text-[#475569] bg-white border border-[#E2E8F0] hover:text-[#0F172A] hover:bg-[#F1F5F9]'
                      : 'text-white bg-[#2563EB] hover:bg-[#1D4ED8]'
                  }`}
                >
                  {isConnected ? 'Manage' : 'Connect'}
                </button>
              </div>
            );
          })}
        </div>
      </section>

      {/* Error banner */}
      {error && (
        <div
          role="alert"
          className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 bg-[#FEF2F2] border border-[#FECACA] rounded-xl text-sm text-[#991B1B]"
        >
          <div className="flex items-start gap-2.5">
            <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
            <p className="leading-relaxed">{error}</p>
          </div>
          <button
            type="button"
            onClick={onRefresh}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white border border-[#FCA5A5] text-[#991B1B] hover:bg-[#FEE2E2] rounded-lg transition-colors whitespace-nowrap shrink-0 self-start sm:self-auto"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Retry
          </button>
        </div>
      )}

      {/* Toolbar: segmented status filter + search + refresh */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div
          className="inline-flex items-center gap-1 p-1 bg-[#F1F5F9] rounded-lg overflow-x-auto max-w-full"
          role="tablist"
          aria-label="Filter jobs by status"
        >
          {FILTER_OPTIONS.map((option) => {
            const active = statusFilter === option.value;
            return (
              <button
                key={option.value}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setStatusFilter(option.value)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-white text-[#0F172A] border border-[#E2E8F0]'
                    : 'text-[#475569] hover:text-[#0F172A] border border-transparent'
                }`}
              >
                {option.label}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap sm:flex-nowrap items-center gap-2">
          <select
            value={platformFilter}
            onChange={(e) => setPlatformFilter(e.target.value as 'all' | Platform)}
            aria-label="Filter jobs by platform"
            className="px-3 py-2 text-sm bg-white border border-[#E2E8F0] rounded-lg text-[#0F172A] focus:border-[#2563EB] focus:outline-none shrink-0"
          >
            <option value="all">All platforms</option>
            {ALL_PLATFORMS.map((platform) => (
              <option key={platform} value={platform}>
                {PLATFORM_LABELS[platform]}
              </option>
            ))}
          </select>
          <div className="relative flex-1 min-w-[180px] md:w-64">
            <Search className="w-4 h-4 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search videos or captions"
              className="w-full pl-9 pr-3 py-2 text-sm bg-white border border-[#E2E8F0] rounded-lg text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#2563EB] focus:outline-none"
            />
          </div>
          <button
            type="button"
            disabled={loading || filteredJobs.length === 0}
            onClick={() => downloadPublishHistoryCsv(filteredJobs)}
            title={
              filteredJobs.length === 0
                ? 'No jobs to export'
                : `Export ${filteredJobs.length} ${filteredJobs.length === 1 ? 'job' : 'jobs'} to CSV`
            }
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#0F172A] hover:bg-[#F8FAFC] bg-white border border-[#E2E8F0] rounded-lg transition-colors disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5 text-[#475569]" />
            Export CSV
          </button>
          <button
            type="button"
            onClick={onRefresh}
            aria-label="Refresh publish jobs"
            className="p-2 text-[#475569] hover:text-[#0F172A] bg-white border border-[#E2E8F0] rounded-lg transition-colors shrink-0"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Main jobs table */}
      <div className="bg-white border border-[#E2E8F0] rounded-xl overflow-hidden">
        {loading ? (
          <div className="divide-y divide-[#E2E8F0]">
            {[0, 1, 2, 3].map((idx) => (
              <div key={idx} className="px-5 py-4 flex items-center justify-between gap-4 animate-pulse">
                <div className="space-y-2 flex-1">
                  <div className="h-4 w-56 bg-[#E2E8F0] rounded" />
                  <div className="h-3 w-36 bg-[#F1F5F9] rounded" />
                </div>
                <div className="h-4 w-24 bg-[#F1F5F9] rounded hidden sm:block" />
                <div className="h-4 w-20 bg-[#E2E8F0] rounded" />
              </div>
            ))}
          </div>
        ) : jobs.length === 0 ? (
          <div className="px-6 py-16 text-center max-w-md mx-auto space-y-4">
            <div className="w-11 h-11 rounded-xl bg-[#F1F5F9] border border-[#E2E8F0] flex items-center justify-center mx-auto text-[#475569]">
              <Upload className="w-5 h-5" />
            </div>
            <div className="space-y-1.5">
              <h2 className="text-base font-semibold text-[#0F172A]">No publish jobs yet</h2>
              <p className="text-sm text-[#475569] leading-relaxed">
                Upload a short-form video, generate platform captions with AI, and schedule it across all 9 social platforms.
              </p>
            </div>
            <button
              type="button"
              onClick={onOpenUpload}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <Upload className="w-4 h-4" />
              Upload your first video
            </button>
          </div>
        ) : filteredJobs.length === 0 ? (
          <div className="px-6 py-12 text-center space-y-3">
            <div className="space-y-1">
              <p className="text-sm font-medium text-[#0F172A]">No matching jobs</p>
              <p className="text-xs text-[#64748B]">Try adjusting your status, platform, or search filters.</p>
            </div>
            <button
              type="button"
              onClick={() => {
                setStatusFilter('all');
                setPlatformFilter('all');
                setSearchQuery('');
              }}
              className="inline-flex items-center px-3 py-1.5 text-xs font-medium text-[#334155] bg-[#F8FAFC] hover:bg-[#F1F5F9] border border-[#E2E8F0] rounded-lg transition-colors"
            >
              Reset filters
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-xs font-medium text-[#64748B]">
                  <th className="py-3 px-5">Video & caption</th>
                  <th className="py-3 px-4 whitespace-nowrap">Platform</th>
                  <th className="py-3 px-4 whitespace-nowrap">Status</th>
                  <th className="py-3 px-4 whitespace-nowrap">Scheduled</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">Attempts</th>
                  <th className="py-3 px-5 text-right whitespace-nowrap">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0] text-sm">
                {filteredJobs.map((job) => (
                  <tr
                    key={job.id}
                    onClick={() => onOpenJob(job.id)}
                    className="hover:bg-[#F8FAFC] transition-colors cursor-pointer"
                  >
                    <td className="py-3.5 px-5 max-w-[320px]">
                      <p className="font-medium text-[#0F172A] truncate">
                        {job.title || job.videoFileName}
                      </p>
                      <p className="text-xs text-[#64748B] truncate mt-0.5">
                        {job.videoFileName}
                        <span className="mx-1.5" aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">
                          {formatDuration(job.videoDurationSeconds)}
                        </span>
                      </p>
                      {job.status === 'failed' && job.errorMessage && (
                        <p className="text-xs text-[#B91C1C] truncate mt-1">
                          {job.errorMessage}
                        </p>
                      )}
                    </td>
                    <td className="py-3.5 px-4 whitespace-nowrap">
                      <div className="inline-flex items-center gap-2 text-[#0F172A]">
                        <PlatformIcon platform={job.platform} className="w-4 h-4 shrink-0" />
                        <span className="text-xs font-medium">
                          {getDestinationLabel(job.platform, {
                            youtubeFormat: job.youtubeFormat,
                            facebookFormat: job.facebookFormat,
                          })}
                        </span>
                      </div>
                    </td>
                    <td className="py-3.5 px-4 whitespace-nowrap">
                      <StatusLabel status={job.status} />
                    </td>
                    <td className="py-3.5 px-4 whitespace-nowrap text-xs text-[#475569] font-mono tabular-nums">
                      {formatTimestamp(job.scheduledAt)}
                    </td>
                    <td className="py-3.5 px-4 text-right whitespace-nowrap text-xs text-[#475569] font-mono tabular-nums">
                      {job.attemptCount}/{job.maxAttempts || 3}
                    </td>
                    <td className="py-3.5 px-5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-2">
                        {job.status === 'failed' && (
                          <button
                            type="button"
                            disabled={retryingId === job.id}
                            onClick={(e) => handleRetry(e, job.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-[#0F172A] bg-white border border-[#E2E8F0] hover:bg-[#F1F5F9] rounded-md transition-colors disabled:opacity-50"
                          >
                            <RotateCcw className="w-3 h-3" />
                            {retryingId === job.id ? 'Queuing' : 'Retry'}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onOpenJob(job.id);
                          }}
                          className="inline-flex items-center gap-1 text-xs font-medium text-[#2563EB] hover:text-[#1D4ED8] transition-colors"
                        >
                          Details
                          <ArrowUpRight className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
