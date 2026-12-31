import { useMemo, useState } from 'react';
import {
  AlertCircle,
  CalendarClock,
  ChevronLeft,
  ChevronRight,
  Clock,
  GripVertical,
  Layers,
  Loader2,
  RefreshCw,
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
  type WorkspaceRole,
} from '../types';
import { PlatformIcon } from './PlatformIcons';
import { StatusLabel } from './StatusLabel';
import { BulkScheduleModal } from './BulkScheduleModal';

type CalendarMode = 'month' | 'week';

interface CalendarViewProps {
  jobs: PublishJobRecord[];
  connections: ConnectionSummary[];
  loading: boolean;
  error: string | null;
  canCreateJobs?: boolean;
  workspaceRole?: WorkspaceRole;
  isTeamWorkspace?: boolean;
  requireApproval?: boolean;
  onRefresh: () => void;
  onOpenUpload: () => void;
  onOpenJob: (jobId: string) => void;
  onRescheduleJob: (jobId: string, scheduledAt: string) => Promise<void>;
  onBulkJobsCreated: (jobs: PublishJobRecord[]) => void;
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const STATUS_DOT_STYLES: Record<JobStatus, string> = {
  pending_approval: 'bg-[#7C3AED]',
  changes_requested: 'bg-[#EA580C]',
  queued: 'bg-[#2563EB]',
  uploading: 'bg-[#0284C7]',
  published: 'bg-[#16A34A]',
  failed: 'bg-[#DC2626]',
};

const CHIP_STYLES: Record<JobStatus, string> = {
  pending_approval:
    'bg-[#F5F3FF] border-[#DDD6FE] text-[#5B21B6] cursor-pointer',
  changes_requested:
    'bg-[#FFF7ED] border-[#FED7AA] text-[#9A3412] cursor-pointer',
  queued:
    'bg-[#EFF6FF] border-[#BFDBFE] text-[#1E3A8A] hover:border-[#60A5FA] cursor-grab active:cursor-grabbing',
  uploading: 'bg-[#F0F9FF] border-[#BAE6FD] text-[#075985] cursor-pointer',
  published: 'bg-[#F0FDF4] border-[#BBF7D0] text-[#166534] cursor-pointer',
  failed: 'bg-[#FEF2F2] border-[#FECACA] text-[#991B1B] cursor-pointer',
};

function toDayKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function toDatetimeLocalValue(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function formatShortTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '--:--';
  return date.toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
  });
}

function startOfDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function startOfWeek(date: Date): Date {
  const d = startOfDay(date);
  d.setDate(d.getDate() - d.getDay());
  return d;
}

function addDays(date: Date, days: number): Date {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  d.setDate(d.getDate() + days);
  return d;
}

function buildMonthGrid(anchor: Date): Date[] {
  const firstOfMonth = new Date(anchor.getFullYear(), anchor.getMonth(), 1);
  const gridStart = addDays(firstOfMonth, -firstOfMonth.getDay());
  const lastOfMonth = new Date(anchor.getFullYear(), anchor.getMonth() + 1, 0);
  const endOffset = 6 - lastOfMonth.getDay();
  const totalDays =
    Math.round((lastOfMonth.getTime() - gridStart.getTime()) / 86_400_000) + 1 + endOffset;
  const cellsCount = Math.max(35, totalDays);
  return Array.from({ length: cellsCount }, (_, idx) => addDays(gridStart, idx));
}

function buildWeekGrid(anchor: Date): Date[] {
  const weekStart = startOfWeek(anchor);
  return Array.from({ length: 7 }, (_, idx) => addDays(weekStart, idx));
}

function formatRangeHeading(mode: CalendarMode, anchor: Date, weekDays: Date[]): string {
  if (mode === 'month') {
    return anchor.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
  }
  const first = weekDays[0];
  const last = weekDays[weekDays.length - 1];
  const sameMonth = first.getMonth() === last.getMonth();
  const sameYear = first.getFullYear() === last.getFullYear();
  if (sameMonth && sameYear) {
    return `${first.toLocaleDateString('en-US', { month: 'short' })} ${first.getDate()}–${last.getDate()}, ${last.getFullYear()}`;
  }
  if (sameYear) {
    return `${first.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} – ${last.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}, ${last.getFullYear()}`;
  }
  return `${first.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })} – ${last.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}`;
}

export function CalendarView({
  jobs,
  connections,
  loading,
  error,
  canCreateJobs = true,
  workspaceRole = 'owner',
  isTeamWorkspace = false,
  requireApproval = false,
  onRefresh,
  onOpenUpload,
  onOpenJob,
  onRescheduleJob,
  onBulkJobsCreated,
}: CalendarViewProps) {
  const today = useMemo(() => startOfDay(new Date()), []);
  const todayKey = toDayKey(today);

  const [mode, setMode] = useState<CalendarMode>('month');
  const [anchorDate, setAnchorDate] = useState<Date>(today);
  const [selectedDayKey, setSelectedDayKey] = useState<string>(todayKey);
  const [platformFilter, setPlatformFilter] = useState<'all' | Platform>('all');
  const [bulkModalOpen, setBulkModalOpen] = useState(false);

  const [draggingJobId, setDraggingJobId] = useState<string | null>(null);
  const [hoverDayKey, setHoverDayKey] = useState<string | null>(null);
  const [savingJobId, setSavingJobId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const [editingJobId, setEditingJobId] = useState<string | null>(null);
  const [editingDateTime, setEditingDateTime] = useState<string>('');

  const filteredJobs = useMemo(() => {
    if (platformFilter === 'all') return jobs;
    return jobs.filter((job) => job.platform === platformFilter);
  }, [jobs, platformFilter]);

  const jobsByDay = useMemo(() => {
    const map = new Map<string, PublishJobRecord[]>();
    for (const job of filteredJobs) {
      const date = new Date(job.scheduledAt);
      if (Number.isNaN(date.getTime())) continue;
      const key = toDayKey(date);
      const list = map.get(key) || [];
      list.push(job);
      map.set(key, list);
    }
    for (const [, list] of map) {
      list.sort((a, b) => new Date(a.scheduledAt).getTime() - new Date(b.scheduledAt).getTime());
    }
    return map;
  }, [filteredJobs]);

  const monthDays = useMemo(() => buildMonthGrid(anchorDate), [anchorDate]);
  const weekDays = useMemo(() => buildWeekGrid(anchorDate), [anchorDate]);
  const visibleDays = mode === 'month' ? monthDays : weekDays;

  const selectedDateObj = useMemo(() => {
    const [y, m, d] = selectedDayKey.split('-').map(Number);
    return new Date(y, (m || 1) - 1, d || 1);
  }, [selectedDayKey]);

  const selectedDayJobs = jobsByDay.get(selectedDayKey) || [];

  const queuedCount = useMemo(
    () => filteredJobs.filter((j) => j.status === 'queued').length,
    [filteredJobs],
  );

  const handleNavigate = (dir: -1 | 1) => {
    setActionError(null);
    if (mode === 'month') {
      setAnchorDate((prev) => new Date(prev.getFullYear(), prev.getMonth() + dir, 1));
    } else {
      setAnchorDate((prev) => addDays(prev, dir * 7));
    }
  };

  const handleJumpToday = () => {
    setActionError(null);
    setAnchorDate(today);
    setSelectedDayKey(todayKey);
  };

  const handleDragStart = (event: React.DragEvent, job: PublishJobRecord) => {
    if (job.status !== 'queued') {
      event.preventDefault();
      return;
    }
    setActionError(null);
    setDraggingJobId(job.id);
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', job.id);
  };

  const handleDragEnd = () => {
    setDraggingJobId(null);
    setHoverDayKey(null);
  };

  const handleDragOverDay = (event: React.DragEvent, dayKey: string) => {
    if (!draggingJobId) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    if (hoverDayKey !== dayKey) {
      setHoverDayKey(dayKey);
    }
  };

  const handleDropOnDay = async (event: React.DragEvent, targetDay: Date) => {
    event.preventDefault();
    const jobId = draggingJobId || event.dataTransfer.getData('text/plain');
    setHoverDayKey(null);
    setDraggingJobId(null);
    if (!jobId) return;

    const job = jobs.find((j) => j.id === jobId);
    if (!job || job.status !== 'queued') return;

    const targetKey = toDayKey(targetDay);
    const original = new Date(job.scheduledAt);
    const originalKey = Number.isNaN(original.getTime()) ? '' : toDayKey(original);
    if (targetKey === originalKey) return;

    setActionError(null);

    const isPastDay = startOfDay(targetDay).getTime() < today.getTime();
    if (isPastDay) {
      setActionError('Cannot reschedule to a past date. Choose today or a future date.');
      return;
    }

    let nextDate = new Date(
      targetDay.getFullYear(),
      targetDay.getMonth(),
      targetDay.getDate(),
      Number.isNaN(original.getTime()) ? 12 : original.getHours(),
      Number.isNaN(original.getTime()) ? 0 : original.getMinutes(),
      0,
      0,
    );

    if (nextDate.getTime() <= Date.now()) {
      // If dropped onto today after the original time passed, bump to the next 30-min slot today.
      const bumpedMs = Math.ceil((Date.now() + 15 * 60_000) / (30 * 60_000)) * (30 * 60_000);
      const bumped = new Date(bumpedMs);
      if (toDayKey(bumped) === targetKey) {
        nextDate = bumped;
      } else {
        setActionError('No future time slot remains today. Choose tomorrow or a later date.');
        return;
      }
    }

    setSavingJobId(job.id);
    setSelectedDayKey(targetKey);
    try {
      await onRescheduleJob(job.id, nextDate.toISOString());
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to reschedule job.');
    } finally {
      setSavingJobId(null);
    }
  };

  const handleOpenTimeEditor = (job: PublishJobRecord) => {
    setActionError(null);
    setEditingJobId(job.id);
    setEditingDateTime(toDatetimeLocalValue(job.scheduledAt));
  };

  const handleSaveManualReschedule = async (job: PublishJobRecord) => {
    if (!editingDateTime) {
      setActionError('Select a date and time.');
      return;
    }
    const parsed = new Date(editingDateTime);
    if (Number.isNaN(parsed.getTime()) || parsed.getTime() <= Date.now()) {
      setActionError('Choose a future date and time to reschedule this job.');
      return;
    }

    setActionError(null);
    setSavingJobId(job.id);
    try {
      await onRescheduleJob(job.id, parsed.toISOString());
      setSelectedDayKey(toDayKey(parsed));
      setEditingJobId(null);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to reschedule job.');
    } finally {
      setSavingJobId(null);
    }
  };

  const displayError = actionError || error;

  return (
    <div className="space-y-6">
      {displayError && (
        <div
          role="alert"
          className="flex items-start gap-2.5 p-4 bg-[#FEF2F2] border border-[#FECACA] rounded-xl text-sm text-[#991B1B]"
        >
          <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
          <p className="leading-relaxed">{displayError}</p>
        </div>
      )}

      {/* Calendar toolbar */}
      <section className="bg-white border border-[#E2E8F0] rounded-xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="inline-flex items-center p-1 bg-[#F1F5F9] rounded-lg">
            {(['month', 'week'] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setMode(m)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors capitalize whitespace-nowrap ${
                  mode === m
                    ? 'bg-white text-[#0F172A] border border-[#E2E8F0]'
                    : 'text-[#475569] hover:text-[#0F172A]'
                }`}
              >
                {m}
              </button>
            ))}
          </div>

          <div className="inline-flex items-center gap-1">
            <button
              type="button"
              onClick={() => handleNavigate(-1)}
              aria-label={mode === 'month' ? 'Previous month' : 'Previous week'}
              className="p-1.5 text-[#475569] hover:text-[#0F172A] hover:bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg transition-colors"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={handleJumpToday}
              className="px-3 py-1.5 text-xs font-medium text-[#0F172A] hover:bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg transition-colors whitespace-nowrap"
            >
              Today
            </button>
            <button
              type="button"
              onClick={() => handleNavigate(1)}
              aria-label={mode === 'month' ? 'Next month' : 'Next week'}
              className="p-1.5 text-[#475569] hover:text-[#0F172A] hover:bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg transition-colors"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>

          <h2 className="text-base font-semibold text-[#0F172A] font-display whitespace-nowrap">
            {formatRangeHeading(mode, anchorDate, weekDays)}
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <span className="text-xs text-[#64748B] hidden xl:inline">
            {queuedCount > 0
              ? 'Drag queued jobs onto any day to reschedule'
              : 'Schedule videos to manage them here'}
          </span>

          <select
            aria-label="Filter calendar by platform"
            value={platformFilter}
            onChange={(e) => setPlatformFilter(e.target.value as 'all' | Platform)}
            className="px-3 py-1.5 text-xs font-medium text-[#0F172A] bg-white border border-[#E2E8F0] rounded-lg focus:border-[#2563EB] focus:outline-none"
          >
            <option value="all">All platforms</option>
            {ALL_PLATFORMS.map((platform) => (
              <option key={platform} value={platform}>
                {PLATFORM_LABELS[platform]}
              </option>
            ))}
          </select>

          <button
            type="button"
            disabled={loading}
            onClick={onRefresh}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#475569] hover:text-[#0F172A] bg-white border border-[#E2E8F0] hover:bg-[#F8FAFC] rounded-lg transition-colors disabled:opacity-60 whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>

          {canCreateJobs && (
            <button
              type="button"
              onClick={() => setBulkModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <Layers className="w-3.5 h-3.5" />
              Bulk schedule
            </button>
          )}
        </div>
      </section>

      {jobs.length === 0 && !loading && (
        <div className="bg-white border border-[#E2E8F0] rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-0.5">
            <p className="text-sm font-semibold text-[#0F172A]">No scheduled videos yet</p>
            <p className="text-xs text-[#64748B]">
              Upload a video in Upload Studio and pick a publish time to visualize and drag-reschedule it here.
            </p>
          </div>
          <button
            type="button"
            onClick={onOpenUpload}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-lg transition-colors whitespace-nowrap shrink-0 self-start sm:self-auto"
          >
            <Upload className="w-3.5 h-3.5" />
            Schedule video
          </button>
        </div>
      )}

      {/* Calendar grid */}
      <section className="bg-white border border-[#E2E8F0] rounded-xl overflow-hidden">
        <div className="grid grid-cols-7 border-b border-[#E2E8F0] bg-[#F8FAFC]">
          {WEEKDAYS.map((day) => (
            <div
              key={day}
              className="py-2.5 px-2 text-center text-[11px] font-semibold uppercase tracking-wide text-[#64748B]"
            >
              {day}
            </div>
          ))}
        </div>

        <div className="grid grid-cols-7 divide-x divide-y divide-[#E2E8F0]">
          {visibleDays.map((day) => {
            const key = toDayKey(day);
            const dayJobs = jobsByDay.get(key) || [];
            const isToday = key === todayKey;
            const isSelected = key === selectedDayKey;
            const isCurrentMonth = day.getMonth() === anchorDate.getMonth();
            const isDropTarget = hoverDayKey === key && draggingJobId !== null;
            const isPast = startOfDay(day).getTime() < today.getTime();
            const maxVisible = mode === 'month' ? 3 : 20;
            const shownJobs = dayJobs.slice(0, maxVisible);
            const overflowCount = dayJobs.length - shownJobs.length;

            return (
              <div
                key={key}
                onClick={() => setSelectedDayKey(key)}
                onDragOver={(e) => handleDragOverDay(e, key)}
                onDragLeave={() => {
                  if (hoverDayKey === key) setHoverDayKey(null);
                }}
                onDrop={(e) => void handleDropOnDay(e, day)}
                className={`relative p-1.5 sm:p-2 transition-colors flex flex-col gap-1.5 ${
                  mode === 'month' ? 'min-h-[108px] sm:min-h-[126px]' : 'min-h-[280px] sm:min-h-[340px]'
                } ${
                  isDropTarget
                    ? isPast
                      ? 'bg-[#FEF2F2]/70 outline-2 outline-dashed -outline-offset-2 outline-[#DC2626] z-10'
                      : 'bg-[#EFF6FF]/80 outline-2 outline-dashed -outline-offset-2 outline-[#2563EB] z-10'
                    : isSelected
                      ? 'bg-[#F8FAFC]'
                      : mode === 'month' && !isCurrentMonth
                        ? 'bg-[#F8FAFC]/60'
                        : 'bg-white hover:bg-[#F8FAFC]/70'
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span
                    className={`inline-flex items-center justify-center text-xs font-mono tabular-nums ${
                      isToday
                        ? 'w-6 h-6 rounded-full bg-[#2563EB] text-white font-semibold'
                        : mode === 'month' && !isCurrentMonth
                          ? 'text-[#94A3B8] px-1'
                          : 'text-[#0F172A] font-medium px-1'
                    }`}
                  >
                    {day.getDate()}
                  </span>
                  {dayJobs.length > 0 && mode === 'week' && (
                    <span className="text-[10px] font-mono text-[#64748B] tabular-nums pr-0.5">
                      {dayJobs.length}
                    </span>
                  )}
                </div>

                <div className="flex-1 flex flex-col gap-1 min-w-0">
                  {shownJobs.map((job) => {
                    const isQueued = job.status === 'queued';
                    const isDragging = draggingJobId === job.id;
                    const isSaving = savingJobId === job.id;
                    const label = getDestinationLabel(job.platform, {
                      youtubeFormat: job.youtubeFormat,
                      facebookFormat: job.facebookFormat,
                    });

                    return (
                      <div
                        key={job.id}
                        draggable={isQueued && !isSaving}
                        onDragStart={(e) => handleDragStart(e, job)}
                        onDragEnd={handleDragEnd}
                        onClick={(e) => {
                          e.stopPropagation();
                          if (mode === 'month') {
                            setSelectedDayKey(key);
                          } else {
                            onOpenJob(job.id);
                          }
                        }}
                        title={
                          isQueued
                            ? `${label} · ${formatShortTime(job.scheduledAt)} — Drag to reschedule`
                            : `${label} · ${formatShortTime(job.scheduledAt)} (${job.status})`
                        }
                        className={`group rounded-md border px-1.5 py-1 text-left transition-all ${CHIP_STYLES[job.status]} ${
                          isDragging || isSaving ? 'opacity-50' : ''
                        }`}
                      >
                        <div className="flex items-center gap-1 min-w-0">
                          {isQueued && mode === 'week' && (
                            <GripVertical className="w-3 h-3 text-[#60A5FA] shrink-0 hidden sm:block" />
                          )}
                          <PlatformIcon platform={job.platform} className="w-3.5 h-3.5 shrink-0" />
                          <span className="text-[10px] font-mono tabular-nums font-medium shrink-0">
                            {formatShortTime(job.scheduledAt)}
                          </span>
                          <span
                            className={`w-1.5 h-1.5 rounded-full shrink-0 ml-auto ${STATUS_DOT_STYLES[job.status]}`}
                            aria-hidden="true"
                          />
                        </div>
                        <p className="text-[11px] font-medium leading-tight truncate mt-0.5">
                          {job.title || job.videoFileName}
                        </p>
                        {mode === 'week' && (
                          <p className="text-[10px] opacity-80 truncate mt-0.5 hidden sm:block">
                            {label}
                          </p>
                        )}
                      </div>
                    );
                  })}

                  {overflowCount > 0 && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setSelectedDayKey(key);
                      }}
                      className="text-[11px] font-medium text-[#2563EB] hover:text-[#1D4ED8] text-left px-1 pt-0.5"
                    >
                      +{overflowCount} more
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Selected Day Agenda & precise time editor */}
      <section className="bg-white border border-[#E2E8F0] rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E2E8F0] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <CalendarClock className="w-4 h-4 text-[#2563EB]" />
            <h3 className="text-sm font-semibold text-[#0F172A]">
              {selectedDateObj.toLocaleDateString('en-US', {
                weekday: 'long',
                month: 'long',
                day: 'numeric',
                year: 'numeric',
              })}
            </h3>
            <span className="text-xs font-mono text-[#64748B] tabular-nums">
              {selectedDayJobs.length} {selectedDayJobs.length === 1 ? 'job' : 'jobs'}
            </span>
          </div>
          <div className="flex items-center gap-3">
            {selectedDayKey === todayKey && (
              <span className="text-xs font-medium text-[#2563EB]">Today</span>
            )}
            {canCreateJobs && (
              <button
                type="button"
                onClick={() => setBulkModalOpen(true)}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-[#2563EB] hover:text-[#1D4ED8] whitespace-nowrap"
              >
                <Layers className="w-3.5 h-3.5" />
                Bulk schedule this day
              </button>
            )}
          </div>
        </div>

        {selectedDayJobs.length === 0 ? (
          <div className="px-5 py-8 text-center space-y-2.5">
            <p className="text-sm font-medium text-[#0F172A]">Nothing scheduled for this day</p>
            <p className="text-xs text-[#64748B]">
              Drag a queued job here or bulk-schedule uploaded videos across your connected platforms.
            </p>
            {canCreateJobs && (
              <div className="pt-1">
                <button
                  type="button"
                  onClick={() => setBulkModalOpen(true)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-[#0F172A] bg-white border border-[#CBD5E1] hover:bg-[#F8FAFC] rounded-lg transition-colors whitespace-nowrap"
                >
                  <Layers className="w-3.5 h-3.5 text-[#2563EB]" />
                  Select uploaded videos
                </button>
              </div>
            )}
          </div>
        ) : (
          <div className="divide-y divide-[#E2E8F0]">
            {selectedDayJobs.map((job) => {
              const isQueued = job.status === 'queued';
              const isEditing = editingJobId === job.id;
              const isSaving = savingJobId === job.id;
              const destination = getDestinationLabel(job.platform, {
                youtubeFormat: job.youtubeFormat,
                facebookFormat: job.facebookFormat,
              });

              return (
                <div key={job.id} className="px-5 py-4 space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="flex items-start gap-3 min-w-0">
                      <PlatformIcon platform={job.platform} className="w-5 h-5 shrink-0 mt-0.5" />
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => onOpenJob(job.id)}
                            className="text-sm font-semibold text-[#0F172A] hover:text-[#2563EB] text-left truncate max-w-[360px]"
                          >
                            {job.title || job.videoFileName}
                          </button>
                          <StatusLabel status={job.status} />
                        </div>
                        <p className="text-xs text-[#64748B] font-mono tabular-nums">
                          {formatShortTime(job.scheduledAt)} · {destination}
                        </p>
                        {job.caption && (
                          <p className="text-xs text-[#475569] line-clamp-1 pt-0.5">
                            {job.caption}
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {isQueued && !isEditing && (
                        <button
                          type="button"
                          disabled={isSaving}
                          onClick={() => handleOpenTimeEditor(job)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#0F172A] bg-white border border-[#E2E8F0] hover:bg-[#F8FAFC] rounded-lg transition-colors disabled:opacity-60 whitespace-nowrap"
                        >
                          {isSaving ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin text-[#2563EB]" />
                          ) : (
                            <Clock className="w-3.5 h-3.5 text-[#475569]" />
                          )}
                          Reschedule
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onOpenJob(job.id)}
                        className="px-3 py-1.5 text-xs font-medium text-[#2563EB] hover:bg-[#EFF6FF] rounded-lg transition-colors whitespace-nowrap"
                      >
                        Details
                      </button>
                    </div>
                  </div>

                  {isEditing && (
                    <div className="pl-8 flex flex-wrap items-center gap-2">
                      <input
                        type="datetime-local"
                        value={editingDateTime}
                        onChange={(e) => setEditingDateTime(e.target.value)}
                        aria-label="New scheduled date and time"
                        className="px-3 py-1.5 text-xs font-mono bg-white border border-[#E2E8F0] rounded-lg text-[#0F172A] focus:border-[#2563EB] focus:outline-none"
                      />
                      <button
                        type="button"
                        disabled={isSaving}
                        onClick={() => void handleSaveManualReschedule(job)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-lg transition-colors disabled:opacity-60"
                      >
                        {isSaving && <Loader2 className="w-3 h-3 animate-spin" />}
                        Save time
                      </button>
                      <button
                        type="button"
                        disabled={isSaving}
                        onClick={() => setEditingJobId(null)}
                        className="px-3 py-1.5 text-xs font-medium text-[#475569] hover:text-[#0F172A] rounded-lg transition-colors"
                      >
                        Cancel
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Legend */}
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-[#64748B] px-1">
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2 h-2 rounded-full bg-[#2563EB]" />
          Queued (draggable)
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2 h-2 rounded-full bg-[#0284C7]" />
          Uploading
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2 h-2 rounded-full bg-[#16A34A]" />
          Published
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2 h-2 rounded-full bg-[#DC2626]" />
          Failed
        </span>
      </div>

      <BulkScheduleModal
        open={bulkModalOpen}
        onClose={() => setBulkModalOpen(false)}
        defaultDateKey={selectedDayKey}
        connections={connections}
        workspaceRole={workspaceRole}
        isTeamWorkspace={isTeamWorkspace}
        requireApproval={requireApproval}
        onOpenUpload={onOpenUpload}
        onJobsCreated={(created, startDayKey) => {
          onBulkJobsCreated(created);
          setSelectedDayKey(startDayKey);
          const [y, m, d] = startDayKey.split('-').map(Number);
          if (y && m && d) {
            setAnchorDate(new Date(y, m - 1, d));
          }
        }}
      />
    </div>
  );
}
