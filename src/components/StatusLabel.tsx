import { AlertCircle, CheckCircle2, Clock, Loader2, RotateCcw, ShieldAlert } from 'lucide-react';
import type { JobStatus } from '../types';

const STATUS_META: Record<
  JobStatus,
  { label: string; colorClass: string; Icon: typeof Clock; spin?: boolean }
> = {
  pending_approval: {
    label: 'Pending approval',
    colorClass: 'text-[#6D28D9]',
    Icon: ShieldAlert,
  },
  changes_requested: {
    label: 'Changes requested',
    colorClass: 'text-[#C2410C]',
    Icon: RotateCcw,
  },
  queued: {
    label: 'Queued',
    colorClass: 'text-[#B45309]',
    Icon: Clock,
  },
  uploading: {
    label: 'Uploading',
    colorClass: 'text-[#1D4ED8]',
    Icon: Loader2,
    spin: true,
  },
  published: {
    label: 'Published',
    colorClass: 'text-[#15803D]',
    Icon: CheckCircle2,
  },
  failed: {
    label: 'Failed',
    colorClass: 'text-[#B91C1C]',
    Icon: AlertCircle,
  },
};

export function StatusLabel({ status }: { status: JobStatus }) {
  const meta = STATUS_META[status];
  const Icon = meta.Icon;
  return (
    <span className={`inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap ${meta.colorClass}`}>
      <Icon className={`w-3.5 h-3.5 shrink-0 ${meta.spin ? 'animate-spin' : ''}`} />
      <span>{meta.label}</span>
    </span>
  );
}
