import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CalendarClock,
  Check,
  Film,
  Loader2,
  RefreshCw,
  Search,
  Upload,
  X,
} from 'lucide-react';
import {
  ALL_PLATFORMS,
  PLATFORM_CHAR_LIMITS,
  PLATFORM_LABELS,
  type ConnectionSummary,
  type FacebookFormat,
  type Platform,
  type PublishJobRecord,
  type VideoAssetRecord,
  type WorkspaceRole,
  type YouTubeFormat,
} from '../types';
import {
  apiBulkCreatePublishJobs,
  apiFetchVideos,
  type BulkPublishJobInput,
} from '../lib/api';
import { formatBytes, formatDuration, parseHashtagInput } from '../lib/format';
import { PlatformIcon } from './PlatformIcons';

interface BulkScheduleModalProps {
  open: boolean;
  onClose: () => void;
  defaultDateKey: string;
  connections: ConnectionSummary[];
  workspaceRole?: WorkspaceRole;
  isTeamWorkspace?: boolean;
  requireApproval?: boolean;
  onOpenUpload: () => void;
  onJobsCreated: (jobs: PublishJobRecord[], startDayKey: string) => void;
}

const INTERVAL_OPTIONS: Array<{ hours: number; label: string }> = [
  { hours: 1, label: '1 hr apart' },
  { hours: 2, label: '2 hrs apart' },
  { hours: 4, label: '4 hrs apart' },
  { hours: 6, label: '6 hrs apart' },
  { hours: 12, label: '12 hrs apart' },
  { hours: 24, label: '1 day apart' },
];

const MAX_BULK_JOBS = 100;

function toLocalDateTimeValue(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function getDefaultStartValue(dayKey: string): string {
  const [y, m, d] = dayKey.split('-').map(Number);
  const candidate = new Date(y, (m || 1) - 1, d || 1, 10, 0, 0, 0);
  const minFuture = new Date(Date.now() + 30 * 60_000);
  if (candidate.getTime() <= minFuture.getTime()) {
    const bumpedMs = Math.ceil(minFuture.getTime() / (30 * 60_000)) * (30 * 60_000);
    return toLocalDateTimeValue(new Date(bumpedMs));
  }
  return toLocalDateTimeValue(candidate);
}

function deriveTitleFromFile(fileName: string): string {
  return fileName.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim().slice(0, 100);
}

function toDayKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function BulkScheduleModal({
  open,
  onClose,
  defaultDateKey,
  connections,
  workspaceRole = 'owner',
  isTeamWorkspace = false,
  requireApproval = false,
  onOpenUpload,
  onJobsCreated,
}: BulkScheduleModalProps) {
  const [videos, setVideos] = useState<VideoAssetRecord[]>([]);
  const [loadingVideos, setLoadingVideos] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');

  const [selectedVideoIds, setSelectedVideoIds] = useState<string[]>([]);
  const [selectedPlatforms, setSelectedPlatforms] = useState<Platform[]>([]);
  const [youtubeFormat, setYoutubeFormat] = useState<YouTubeFormat>('shorts');
  const [facebookFormat, setFacebookFormat] = useState<FacebookFormat>('reels');

  const [startDateTime, setStartDateTime] = useState(() => getDefaultStartValue(defaultDateKey));
  const [cadence, setCadence] = useState<'same' | 'stagger'>('stagger');
  const [intervalHours, setIntervalHours] = useState<number>(2);

  const [caption, setCaption] = useState('');
  const [hashtags, setHashtags] = useState('');
  const [submitForApproval, setSubmitForApproval] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const mustWaitForApproval = isTeamWorkspace && requireApproval && workspaceRole === 'editor';

  const connectionMap = useMemo(
    () => new Map(connections.map((c) => [c.platform, c])),
    [connections],
  );
  const connectedPlatforms = useMemo(
    () => ALL_PLATFORMS.filter((p) => connectionMap.get(p)?.connected),
    [connectionMap],
  );

  const fetchVideos = useCallback(async () => {
    setLoadingVideos(true);
    setLoadError(null);
    try {
      const list = await apiFetchVideos();
      setVideos(list);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Unable to load uploaded videos.');
    } finally {
      setLoadingVideos(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    setStartDateTime(getDefaultStartValue(defaultDateKey));
    setSubmitError(null);
    setSearchQuery('');
    setSelectedPlatforms((prev) =>
      prev.length > 0 ? prev : connectedPlatforms.length > 0 ? connectedPlatforms : ['youtube', 'instagram'],
    );
    void fetchVideos();
  }, [open, defaultDateKey, connectedPlatforms, fetchVideos]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose, submitting]);

  const filteredVideos = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return videos;
    return videos.filter((v) => v.fileName.toLowerCase().includes(q));
  }, [videos, searchQuery]);

  const selectedVideos = useMemo(() => {
    const idSet = new Set(selectedVideoIds);
    return videos.filter((v) => idSet.has(v.id));
  }, [videos, selectedVideoIds]);

  const tightestCharLimit = useMemo(() => {
    if (selectedPlatforms.length === 0) return 2200;
    return Math.min(...selectedPlatforms.map((p) => PLATFORM_CHAR_LIMITS[p]));
  }, [selectedPlatforms]);

  const disconnectedSelected = useMemo(
    () => selectedPlatforms.filter((p) => !connectionMap.get(p)?.connected),
    [selectedPlatforms, connectionMap],
  );

  const schedulePreview = useMemo(() => {
    const base = new Date(startDateTime);
    if (Number.isNaN(base.getTime())) return [];
    return selectedVideos.map((video, idx) => {
      const slot =
        cadence === 'same'
          ? base
          : new Date(base.getTime() + idx * intervalHours * 60 * 60 * 1000);
      return { video, date: slot };
    });
  }, [selectedVideos, startDateTime, cadence, intervalHours]);

  if (!open) return null;

  const totalJobs = selectedVideos.length * selectedPlatforms.length;
  const exceedsBatchCap = totalJobs > MAX_BULK_JOBS;
  const overCharLimit = caption.length > tightestCharLimit;

  const toggleVideo = (videoId: string) => {
    setSelectedVideoIds((prev) =>
      prev.includes(videoId) ? prev.filter((id) => id !== videoId) : [...prev, videoId],
    );
  };

  const toggleSelectAllFiltered = () => {
    const visibleIds = filteredVideos.map((v) => v.id);
    const allSelected = visibleIds.length > 0 && visibleIds.every((id) => selectedVideoIds.includes(id));
    if (allSelected) {
      const visibleSet = new Set(visibleIds);
      setSelectedVideoIds((prev) => prev.filter((id) => !visibleSet.has(id)));
    } else {
      setSelectedVideoIds((prev) => Array.from(new Set([...prev, ...visibleIds])));
    }
  };

  const togglePlatform = (platform: Platform) => {
    setSelectedPlatforms((prev) =>
      prev.includes(platform) ? prev.filter((p) => p !== platform) : [...prev, platform],
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError(null);

    if (selectedVideos.length === 0) {
      setSubmitError('Select at least one uploaded video to schedule.');
      return;
    }
    if (selectedPlatforms.length === 0) {
      setSubmitError('Select at least one target platform.');
      return;
    }
    if (exceedsBatchCap) {
      setSubmitError(
        `Too many jobs in one batch (${totalJobs}). Maximum is ${MAX_BULK_JOBS} jobs per schedule.`,
      );
      return;
    }
    const trimmedCaption = caption.trim();
    if (!trimmedCaption) {
      setSubmitError('Enter a caption to apply across the scheduled videos.');
      return;
    }
    if (overCharLimit) {
      setSubmitError(
        `Caption exceeds the ${tightestCharLimit}-character limit for one of your selected platforms.`,
      );
      return;
    }

    const startDate = new Date(startDateTime);
    if (Number.isNaN(startDate.getTime()) || startDate.getTime() <= Date.now()) {
      setSubmitError('Choose a future start date and time.');
      return;
    }

    const parsedHashtags = parseHashtagInput(hashtags);
    const jobsPayload: BulkPublishJobInput[] = [];

    schedulePreview.forEach(({ video, date }) => {
      const title = deriveTitleFromFile(video.fileName);
      const scheduledIso = date.toISOString();
      for (const platform of selectedPlatforms) {
        jobsPayload.push({
          videoAssetId: video.id,
          platform,
          youtubeFormat: platform === 'youtube' ? youtubeFormat : undefined,
          facebookFormat: platform === 'facebook' ? facebookFormat : undefined,
          title: title || undefined,
          caption: trimmedCaption,
          hashtags: parsedHashtags,
          scheduledAt: scheduledIso,
        });
      }
    });

    setSubmitting(true);
    try {
      const created = await apiBulkCreatePublishJobs(jobsPayload, {
        submitForApproval: isTeamWorkspace ? mustWaitForApproval || submitForApproval : false,
      });
      setSelectedVideoIds([]);
      setCaption('');
      setHashtags('');
      onJobsCreated(created, toDayKey(startDate));
      onClose();
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Unable to bulk schedule videos.');
    } finally {
      setSubmitting(false);
    }
  };

  const allFilteredSelected =
    filteredVideos.length > 0 && filteredVideos.every((v) => selectedVideoIds.includes(v.id));

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#0F172A]/45"
      onClick={() => {
        if (!submitting) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="bulk-schedule-title"
    >
      <form
        onSubmit={handleSubmit}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-5xl max-h-[90vh] bg-white border border-[#E2E8F0] rounded-2xl shadow-xl flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="px-6 py-4 border-b border-[#E2E8F0] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <CalendarClock className="w-5 h-5 text-[#2563EB] shrink-0" />
            <div className="min-w-0">
              <h2 id="bulk-schedule-title" className="text-base font-semibold text-[#0F172A] truncate">
                Bulk schedule uploaded videos
              </h2>
              <p className="text-xs text-[#64748B] truncate">
                Pick multiple uploaded clips and schedule them across your connected platforms in one go.
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            aria-label="Close bulk schedule dialog"
            className="p-1.5 text-[#64748B] hover:text-[#0F172A] rounded-lg transition-colors shrink-0 disabled:opacity-50"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          {submitError && (
            <div
              role="alert"
              className="flex items-start gap-2.5 p-3.5 bg-[#FEF2F2] border border-[#FECACA] rounded-xl text-xs text-[#991B1B]"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <p className="leading-relaxed">{submitError}</p>
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Left column: Uploaded videos selector */}
            <div className="lg:col-span-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-[#0F172A]">
                  1. Select videos
                  <span className="ml-2 text-xs font-mono font-normal text-[#64748B] tabular-nums">
                    {selectedVideos.length} selected
                  </span>
                </h3>
                <div className="flex items-center gap-2">
                  {filteredVideos.length > 0 && (
                    <button
                      type="button"
                      onClick={toggleSelectAllFiltered}
                      className="text-xs font-medium text-[#2563EB] hover:text-[#1D4ED8] whitespace-nowrap"
                    >
                      {allFilteredSelected ? 'Clear all' : 'Select all'}
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={loadingVideos}
                    onClick={() => void fetchVideos()}
                    aria-label="Refresh video library"
                    className="p-1 text-[#64748B] hover:text-[#0F172A] rounded-md"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${loadingVideos ? 'animate-spin' : ''}`} />
                  </button>
                </div>
              </div>

              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search uploaded videos…"
                  className="w-full pl-8 pr-3 py-1.5 text-xs bg-white border border-[#E2E8F0] rounded-lg text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#2563EB] focus:outline-none"
                />
              </div>

              <div className="border border-[#E2E8F0] rounded-xl overflow-hidden bg-white max-h-[360px] overflow-y-auto divide-y divide-[#F1F5F9]">
                {loadingVideos ? (
                  <div className="p-4 space-y-3">
                    {Array.from({ length: 4 }).map((_, i) => (
                      <div key={i} className="flex items-center gap-3 animate-pulse">
                        <div className="w-4 h-4 bg-[#E2E8F0] rounded" />
                        <div className="flex-1 space-y-1.5">
                          <div className="h-3.5 w-3/4 bg-[#E2E8F0] rounded" />
                          <div className="h-2.5 w-1/2 bg-[#F1F5F9] rounded" />
                        </div>
                      </div>
                    ))}
                  </div>
                ) : loadError ? (
                  <div className="p-5 text-center space-y-2">
                    <p className="text-xs text-[#991B1B]">{loadError}</p>
                    <button
                      type="button"
                      onClick={() => void fetchVideos()}
                      className="text-xs font-medium text-[#2563EB] hover:underline"
                    >
                      Retry
                    </button>
                  </div>
                ) : videos.length === 0 ? (
                  <div className="p-6 text-center space-y-2.5">
                    <div className="w-9 h-9 rounded-lg bg-[#F1F5F9] text-[#475569] flex items-center justify-center mx-auto">
                      <Film className="w-4 h-4" />
                    </div>
                    <p className="text-xs font-medium text-[#0F172A]">No uploaded videos yet</p>
                    <p className="text-[11px] text-[#64748B] leading-relaxed">
                      Upload videos in Upload Studio first, then return here to bulk-schedule them across platforms.
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenUpload();
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-lg transition-colors"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      Go to Upload Studio
                    </button>
                  </div>
                ) : filteredVideos.length === 0 ? (
                  <p className="p-5 text-center text-xs text-[#64748B]">
                    No videos match &ldquo;{searchQuery}&rdquo;.
                  </p>
                ) : (
                  filteredVideos.map((video) => {
                    const checked = selectedVideoIds.includes(video.id);
                    return (
                      <label
                        key={video.id}
                        className={`flex items-start gap-3 px-3.5 py-3 cursor-pointer transition-colors ${
                          checked ? 'bg-[#EFF6FF]/70' : 'hover:bg-[#F8FAFC]'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleVideo(video.id)}
                          className="w-4 h-4 mt-0.5 accent-[#2563EB] rounded shrink-0"
                        />
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <p className="text-xs font-medium text-[#0F172A] truncate">
                            {video.fileName}
                          </p>
                          <p className="text-[11px] text-[#64748B] font-mono tabular-nums flex flex-wrap items-center gap-x-1.5">
                            <span>{formatBytes(video.sizeBytes)}</span>
                            <span aria-hidden="true">·</span>
                            <span>{formatDuration(video.durationSeconds)}</span>
                            {video.width && video.height ? (
                              <>
                                <span aria-hidden="true">·</span>
                                <span>
                                  {video.width}×{video.height}
                                </span>
                              </>
                            ) : null}
                            {video.watermarkApplied && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="font-sans text-[#15803D]">Watermarked</span>
                              </>
                            )}
                          </p>
                        </div>
                      </label>
                    );
                  })
                )}
              </div>
            </div>

            {/* Right column: Platforms, schedule cadence, caption */}
            <div className="lg:col-span-7 space-y-5">
              {/* Platforms */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-[#0F172A]">2. Target platforms</h3>
                  {connectedPlatforms.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setSelectedPlatforms(connectedPlatforms)}
                      className="text-xs font-medium text-[#2563EB] hover:text-[#1D4ED8] whitespace-nowrap"
                    >
                      Select all connected ({connectedPlatforms.length})
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {ALL_PLATFORMS.map((platform) => {
                    const checked = selectedPlatforms.includes(platform);
                    const conn = connectionMap.get(platform);
                    return (
                      <button
                        key={platform}
                        type="button"
                        onClick={() => togglePlatform(platform)}
                        className={`flex items-center gap-2 px-3 py-2 text-left rounded-lg border transition-colors min-w-0 ${
                          checked
                            ? 'bg-[#EFF6FF] border-[#93C5FD] text-[#1E3A8A]'
                            : 'bg-white border-[#E2E8F0] text-[#334155] hover:border-[#CBD5E1]'
                        }`}
                      >
                        <PlatformIcon platform={platform} className="w-4 h-4 shrink-0" />
                        <div className="min-w-0 flex-1">
                          <p className="text-xs font-medium truncate">{PLATFORM_LABELS[platform]}</p>
                          <p className="text-[10px] text-[#64748B] truncate">
                            {conn?.connected ? conn.platformAccountName || 'Connected' : 'Not connected'}
                          </p>
                        </div>
                        {checked && <Check className="w-3.5 h-3.5 text-[#2563EB] shrink-0" />}
                      </button>
                    );
                  })}
                </div>

                {(selectedPlatforms.includes('youtube') || selectedPlatforms.includes('facebook')) && (
                  <div className="flex flex-wrap items-center gap-4 pt-1">
                    {selectedPlatforms.includes('youtube') && (
                      <div className="flex items-center gap-2 text-xs">
                        <span className="text-[#64748B]">YouTube:</span>
                        <div className="inline-flex items-center p-0.5 bg-[#F1F5F9] rounded-md">
                          {(['shorts', 'video'] as const).map((fmt) => (
                            <button
                              key={fmt}
                              type="button"
                              onClick={() => setYoutubeFormat(fmt)}
                              className={`px-2 py-0.5 text-[11px] font-medium rounded transition-colors ${
                                youtubeFormat === fmt
                                  ? 'bg-white text-[#0F172A] border border-[#E2E8F0]'
                                  : 'text-[#475569]'
                              }`}
                            >
                              {fmt === 'shorts' ? 'Shorts' : 'Video'}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                    {selectedPlatforms.includes('facebook') && (
                      <div className="flex items-center gap-2 text-xs">
                        <span className="text-[#64748B]">Facebook:</span>
                        <div className="inline-flex items-center p-0.5 bg-[#F1F5F9] rounded-md">
                          {(['reels', 'video'] as const).map((fmt) => (
                            <button
                              key={fmt}
                              type="button"
                              onClick={() => setFacebookFormat(fmt)}
                              className={`px-2 py-0.5 text-[11px] font-medium rounded transition-colors ${
                                facebookFormat === fmt
                                  ? 'bg-white text-[#0F172A] border border-[#E2E8F0]'
                                  : 'text-[#475569]'
                              }`}
                            >
                              {fmt === 'reels' ? 'Reels' : 'Video'}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {disconnectedSelected.length > 0 && (
                  <p className="text-[11px] text-[#B45309] leading-relaxed">
                    {disconnectedSelected.map((p) => PLATFORM_LABELS[p]).join(', ')}{' '}
                    {disconnectedSelected.length === 1 ? 'is' : 'are'} not connected yet. Jobs queued for disconnected accounts will fail on publish until linked.
                  </p>
                )}
              </div>

              {/* Timing & Cadence */}
              <div className="space-y-3 pt-1 border-t border-[#F1F5F9]">
                <h3 className="text-sm font-semibold text-[#0F172A] pt-2">3. Schedule timing</h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label
                      htmlFor="bulk-start-time"
                      className="block text-xs font-medium text-[#475569]"
                    >
                      Start date & time
                    </label>
                    <input
                      id="bulk-start-time"
                      type="datetime-local"
                      value={startDateTime}
                      onChange={(e) => setStartDateTime(e.target.value)}
                      className="w-full px-3 py-2 text-xs font-mono bg-white border border-[#E2E8F0] rounded-lg text-[#0F172A] focus:border-[#2563EB] focus:outline-none"
                    />
                  </div>

                  <div className="space-y-1">
                    <span className="block text-xs font-medium text-[#475569]">Spacing</span>
                    <div className="grid grid-cols-2 gap-1 p-1 bg-[#F1F5F9] rounded-lg">
                      <button
                        type="button"
                        onClick={() => setCadence('same')}
                        className={`py-1.5 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap ${
                          cadence === 'same'
                            ? 'bg-white text-[#0F172A] border border-[#E2E8F0]'
                            : 'text-[#475569]'
                        }`}
                      >
                        Same time
                      </button>
                      <button
                        type="button"
                        onClick={() => setCadence('stagger')}
                        className={`py-1.5 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap ${
                          cadence === 'stagger'
                            ? 'bg-white text-[#0F172A] border border-[#E2E8F0]'
                            : 'text-[#475569]'
                        }`}
                      >
                        Staggered
                      </button>
                    </div>
                  </div>
                </div>

                {cadence === 'stagger' && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    {INTERVAL_OPTIONS.map((opt) => (
                      <button
                        key={opt.hours}
                        type="button"
                        onClick={() => setIntervalHours(opt.hours)}
                        className={`px-2.5 py-1 text-[11px] font-medium rounded-md border transition-colors whitespace-nowrap ${
                          intervalHours === opt.hours
                            ? 'bg-[#EFF6FF] border-[#93C5FD] text-[#1D4ED8]'
                            : 'bg-white border-[#E2E8F0] text-[#475569] hover:border-[#CBD5E1]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                )}

                {schedulePreview.length > 0 && (
                  <div className="bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg px-3 py-2.5 space-y-1">
                    <p className="text-[11px] font-medium text-[#475569]">Slot preview</p>
                    <div className="space-y-1">
                      {schedulePreview.slice(0, 5).map(({ video, date }) => (
                        <div
                          key={video.id}
                          className="flex items-center justify-between gap-2 text-[11px]"
                        >
                          <span className="truncate text-[#0F172A]">{video.fileName}</span>
                          <span className="font-mono tabular-nums text-[#64748B] shrink-0">
                            {date.toLocaleString('en-US', {
                              month: 'short',
                              day: 'numeric',
                              hour: 'numeric',
                              minute: '2-digit',
                            })}
                          </span>
                        </div>
                      ))}
                      {schedulePreview.length > 5 && (
                        <p className="text-[11px] text-[#64748B]">
                          +{schedulePreview.length - 5} more videos
                        </p>
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* Caption & Hashtags */}
              <div className="space-y-3 pt-1 border-t border-[#F1F5F9]">
                <div className="flex items-center justify-between gap-2 pt-2">
                  <label htmlFor="bulk-caption" className="text-sm font-semibold text-[#0F172A]">
                    4. Shared caption
                  </label>
                  <span
                    className={`text-xs font-mono tabular-nums ${
                      overCharLimit ? 'text-[#B91C1C]' : 'text-[#64748B]'
                    }`}
                  >
                    {caption.length} / {tightestCharLimit}
                  </span>
                </div>

                <textarea
                  id="bulk-caption"
                  rows={3}
                  value={caption}
                  onChange={(e) => setCaption(e.target.value)}
                  placeholder="Write a caption applied to each scheduled video. Each clip's title is auto-filled from its filename."
                  className="w-full px-3 py-2 text-xs bg-white border border-[#E2E8F0] rounded-lg text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#2563EB] focus:outline-none resize-y"
                />

                <input
                  type="text"
                  value={hashtags}
                  onChange={(e) => setHashtags(e.target.value)}
                  placeholder="#shorts #reels #creator"
                  aria-label="Shared hashtags"
                  className="w-full px-3 py-2 text-xs font-mono bg-white border border-[#E2E8F0] rounded-lg text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#2563EB] focus:outline-none"
                />

                {isTeamWorkspace && !mustWaitForApproval && (
                  <label className="flex items-center gap-2 text-xs text-[#334155] cursor-pointer pt-1">
                    <input
                      type="checkbox"
                      checked={submitForApproval}
                      onChange={(e) => setSubmitForApproval(e.target.checked)}
                      className="rounded border-[#CBD5E1] accent-[#2563EB]"
                    />
                    <span>Send batch to Team & Approvals queue instead of queueing directly</span>
                  </label>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-[#E2E8F0] bg-[#F8FAFC] flex flex-col sm:flex-row sm:items-center justify-between gap-3 shrink-0">
          <p className={`text-xs ${exceedsBatchCap ? 'text-[#B91C1C] font-medium' : 'text-[#475569]'}`}>
            {totalJobs === 0
              ? 'Select videos and platforms to preview your batch.'
              : exceedsBatchCap
                ? `${totalJobs} jobs exceeds the maximum of ${MAX_BULK_JOBS} jobs per batch.`
                : mustWaitForApproval
                  ? `Submits ${totalJobs} drafts (${selectedVideos.length} × ${selectedPlatforms.length}) for approval.`
                  : `Creates ${totalJobs} scheduled ${totalJobs === 1 ? 'job' : 'jobs'} (${selectedVideos.length} ${selectedVideos.length === 1 ? 'video' : 'videos'} × ${selectedPlatforms.length} ${selectedPlatforms.length === 1 ? 'platform' : 'platforms'}).`}
          </p>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              disabled={submitting}
              onClick={onClose}
              className="px-4 py-2 text-xs font-medium text-[#475569] hover:text-[#0F172A] bg-white border border-[#E2E8F0] rounded-lg transition-colors disabled:opacity-50 whitespace-nowrap"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting || totalJobs === 0 || exceedsBatchCap}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-lg transition-colors disabled:opacity-50 whitespace-nowrap"
            >
              {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              {submitting
                ? 'Scheduling…'
                : mustWaitForApproval || (submitForApproval && isTeamWorkspace)
                  ? `Submit ${totalJobs || ''} for approval`
                  : `Schedule ${totalJobs || ''} ${totalJobs === 1 ? 'job' : 'jobs'}`}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
