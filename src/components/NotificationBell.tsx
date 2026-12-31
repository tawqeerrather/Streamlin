import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, Bell, CheckCheck, CheckCircle2 } from 'lucide-react';
import { getDestinationLabel, type PublishJobRecord } from '../types';
import { formatTimestamp } from '../lib/format';
import { PlatformIcon } from './PlatformIcons';

interface NotificationBellProps {
  userId: string;
  jobs: PublishJobRecord[];
  onOpenJob: (jobId: string) => void;
}

interface NotificationItem {
  id: string;
  jobId: string;
  status: 'published' | 'failed';
  title: string;
  destination: string;
  platform: PublishJobRecord['platform'];
  message: string;
  timestamp: string;
  timestampMs: number;
}

function getStorageKey(userId: string): string {
  return `streamline_notif_seen_${userId}`;
}

export function NotificationBell({ userId, jobs, onOpenJob }: NotificationBellProps) {
  const [open, setOpen] = useState(false);
  const [lastSeenMs, setLastSeenMs] = useState<number>(() => {
    try {
      const saved = window.localStorage.getItem(getStorageKey(userId));
      return saved ? Number(saved) || 0 : 0;
    } catch {
      return 0;
    }
  });
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(getStorageKey(userId));
      setLastSeenMs(saved ? Number(saved) || 0 : 0);
    } catch {
      setLastSeenMs(0);
    }
  }, [userId]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [open]);

  const notifications = useMemo<NotificationItem[]>(() => {
    const items: NotificationItem[] = [];
    for (const job of jobs) {
      if (job.status !== 'published' && job.status !== 'failed') continue;
      const history = job.statusHistory || [];
      let ts = job.updatedAt || job.scheduledAt || job.createdAt;
      let msg =
        job.status === 'published'
          ? 'Published live.'
          : job.errorMessage || 'Publishing failed after retries.';

      for (let i = history.length - 1; i >= 0; i--) {
        if (history[i].status === job.status) {
          ts = history[i].timestamp || ts;
          msg = history[i].message || msg;
          break;
        }
      }

      const timestampMs = new Date(ts).getTime();
      items.push({
        id: `${job.id}_${job.status}_${ts}`,
        jobId: job.id,
        status: job.status,
        title: job.title || job.videoFileName,
        destination: getDestinationLabel(job.platform, {
          youtubeFormat: job.youtubeFormat,
          facebookFormat: job.facebookFormat,
        }),
        platform: job.platform,
        message: msg,
        timestamp: ts,
        timestampMs: Number.isNaN(timestampMs) ? 0 : timestampMs,
      });
    }

    return items.sort((a, b) => b.timestampMs - a.timestampMs).slice(0, 15);
  }, [jobs]);

  const unreadCount = useMemo(
    () => notifications.filter((item) => item.timestampMs > lastSeenMs).length,
    [notifications, lastSeenMs],
  );

  const markAllRead = () => {
    const newest = notifications.reduce((max, item) => Math.max(max, item.timestampMs), Date.now());
    setLastSeenMs(newest);
    try {
      window.localStorage.setItem(getStorageKey(userId), String(newest));
    } catch {
      // Ignore storage quota/privacy errors
    }
  };

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-label={unreadCount > 0 ? `Notifications (${unreadCount} unread)` : 'Notifications'}
        aria-expanded={open}
        className="relative p-2 text-[#475569] hover:text-[#0F172A] bg-white border border-[#E2E8F0] hover:bg-[#F8FAFC] rounded-lg transition-colors"
      >
        <Bell className="w-4 h-4" />
        {unreadCount > 0 && (
          <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-[#DC2626] text-white text-[10px] font-mono font-semibold flex items-center justify-center leading-none tabular-nums">
            {unreadCount > 9 ? '9+' : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Recent publish notifications"
          className="absolute right-0 mt-2 w-80 sm:w-96 bg-white border border-[#E2E8F0] rounded-xl shadow-lg z-40 overflow-hidden"
        >
          <div className="px-4 py-3 border-b border-[#E2E8F0] flex items-center justify-between gap-2">
            <h2 className="text-xs font-semibold text-[#0F172A]">Publish alerts</h2>
            {unreadCount > 0 && (
              <button
                type="button"
                onClick={markAllRead}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-[#2563EB] hover:text-[#1D4ED8]"
              >
                <CheckCheck className="w-3.5 h-3.5" />
                Mark all read
              </button>
            )}
          </div>

          {notifications.length === 0 ? (
            <div className="px-4 py-8 text-center space-y-1">
              <p className="text-xs font-medium text-[#0F172A]">No alerts yet</p>
              <p className="text-[11px] text-[#64748B]">
                Published videos and failed job alerts will appear here.
              </p>
            </div>
          ) : (
            <div className="max-h-80 overflow-y-auto divide-y divide-[#E2E8F0]">
              {notifications.map((item) => {
                const isUnread = item.timestampMs > lastSeenMs;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setOpen(false);
                      onOpenJob(item.jobId);
                    }}
                    className={`w-full text-left px-4 py-3 hover:bg-[#F8FAFC] transition-colors flex items-start gap-2.5 ${
                      isUnread ? 'bg-[#EFF6FF]/40' : ''
                    }`}
                  >
                    <div className="shrink-0 mt-0.5">
                      {item.status === 'published' ? (
                        <CheckCircle2 className="w-4 h-4 text-[#16A34A]" />
                      ) : (
                        <AlertCircle className="w-4 h-4 text-[#DC2626]" />
                      )}
                    </div>
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <PlatformIcon platform={item.platform} className="w-3.5 h-3.5 shrink-0" />
                        <span className="text-xs font-semibold text-[#0F172A] truncate">
                          {item.title}
                        </span>
                      </div>
                      <p className="text-[11px] text-[#475569] line-clamp-2 leading-snug">
                        {item.destination} — {item.message}
                      </p>
                      <p className="text-[10px] font-mono text-[#94A3B8] tabular-nums">
                        {formatTimestamp(item.timestamp)}
                      </p>
                    </div>
                    {isUnread && (
                      <span
                        className="w-2 h-2 rounded-full bg-[#2563EB] shrink-0 mt-1.5"
                        aria-hidden="true"
                      />
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
