import type { PlanTier } from '../types';

export interface PlanLimits {
  connectedAccounts: number;
  postsPerMonth: number | null; // null = unlimited
  workspaceMembers: number;
  webhooks: number;
  maxUploadMb: number;
  bulkBatchJobs: number;
  aiGenerationsPerDay: number | null; // null = unlimited
  brandWatermark: boolean;
  teamApprovals: boolean;
  resumableUploads: boolean;
}

export interface PlanDefinition {
  id: PlanTier;
  name: string;
  audience: string;
  monthlyPriceUsd: number;
  annualMonthlyPriceUsd: number;
  description: string;
  limits: PlanLimits;
  highlights: string[];
}

export const PLAN_DEFINITIONS: Record<PlanTier, PlanDefinition> = {
  free: {
    id: 'free',
    name: 'Free',
    audience: 'For solo creators getting started',
    monthlyPriceUsd: 0,
    annualMonthlyPriceUsd: 0,
    description:
      'Essential multi-platform scheduling, live mobile frame previews, and baseline AI drafting at no cost.',
    limits: {
      connectedAccounts: 3,
      postsPerMonth: 15,
      workspaceMembers: 1,
      webhooks: 1,
      maxUploadMb: 200,
      bulkBatchJobs: 5,
      aiGenerationsPerDay: 10,
      brandWatermark: false,
      teamApprovals: false,
      resumableUploads: true,
    },
    highlights: [
      'Up to 3 connected social accounts',
      '15 scheduled or published posts per month',
      '1 workspace member (primary owner)',
      'Uploads up to 200 MB per video',
      'Calendar bulk schedule up to 5 jobs per batch',
      '10 AI caption & hashtag runs per day',
      '1 Discord or Slack webhook endpoint',
      'TikTok & Instagram Reels mobile frame preview',
    ],
  },
  pro: {
    id: 'pro',
    name: 'Pro',
    audience: 'For creators and teams scaling output',
    monthlyPriceUsd: 14,
    annualMonthlyPriceUsd: 9,
    description:
      'Full cross-platform publishing across all 9 channels, automated brand watermarks, team approvals, and bulk scheduling.',
    limits: {
      connectedAccounts: 9,
      postsPerMonth: null,
      workspaceMembers: 10,
      webhooks: 10,
      maxUploadMb: 2048,
      bulkBatchJobs: 100,
      aiGenerationsPerDay: null,
      brandWatermark: true,
      teamApprovals: true,
      resumableUploads: true,
    },
    highlights: [
      'All 9 connected social platforms',
      'Unlimited scheduled & published posts',
      'Up to 10 workspace members (Owner, Admin, Editor, Reviewer)',
      'Large resumable uploads up to 2 GB',
      'Calendar bulk schedule & CSV import up to 100 jobs per batch',
      'Unlimited AI captions, hashtags & live Trends search',
      'Automatic FFmpeg brand watermark stamping',
      'Up to 10 Discord or Slack webhook endpoints',
    ],
  },
};

export interface PlanComparisonRow {
  feature: string;
  free: string;
  pro: string;
}

export const PLAN_COMPARISON_ROWS: PlanComparisonRow[] = [
  { feature: 'Connected social platforms', free: '3 accounts', pro: '9 accounts (all)' },
  { feature: 'Scheduled & published posts', free: '15 / month', pro: 'Unlimited' },
  { feature: 'Workspace members & roles', free: '1 member', pro: 'Up to 10 members' },
  { feature: 'Team approval workflow', free: 'Not included', pro: 'Included' },
  { feature: 'Max video upload size', free: '200 MB', pro: '2 GB (resumable)' },
  { feature: 'Calendar bulk schedule batch', free: '5 jobs / batch', pro: '100 jobs / batch' },
  { feature: 'Brand watermark overlay (FFmpeg)', free: 'Not included', pro: 'Included' },
  { feature: 'AI captions & hashtag suggestions', free: '10 / day', pro: 'Unlimited' },
  { feature: 'Live Trending Topics search', free: 'Included (cached)', pro: 'Included (priority)' },
  { feature: 'TikTok & Reels mobile frame preview', free: 'Included', pro: 'Included' },
  { feature: 'Discord & Slack webhooks', free: '1 endpoint', pro: '10 endpoints' },
  { feature: '30-day performance analytics', free: 'Included', pro: 'Included' },
];

export function formatPlanLimit(value: number | null): string {
  return value === null ? 'Unlimited' : String(value);
}

export function formatMaxUploadMb(maxUploadMb: number): string {
  if (maxUploadMb >= 1024 && maxUploadMb % 1024 === 0) {
    return `${maxUploadMb / 1024} GB`;
  }
  return `${maxUploadMb} MB`;
}
