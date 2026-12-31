export type Platform =
  | 'youtube'
  | 'instagram'
  | 'facebook'
  | 'tiktok'
  | 'linkedin'
  | 'x'
  | 'pinterest'
  | 'threads'
  | 'snapchat';

export const ALL_PLATFORMS: Platform[] = [
  'youtube',
  'instagram',
  'facebook',
  'tiktok',
  'linkedin',
  'x',
  'pinterest',
  'threads',
  'snapchat',
];

export type YouTubeFormat = 'shorts' | 'video';

export type FacebookFormat = 'reels' | 'video';

export type JobStatus =
  | 'pending_approval'
  | 'changes_requested'
  | 'queued'
  | 'uploading'
  | 'published'
  | 'failed';

export type WorkspaceRole = 'owner' | 'admin' | 'editor' | 'reviewer';

export type ApprovalStatus = 'not_required' | 'pending' | 'approved' | 'changes_requested';

export type WorkspacePermission =
  | 'manage_workspace'
  | 'manage_members'
  | 'manage_connections'
  | 'manage_webhooks'
  | 'manage_presets'
  | 'create_jobs'
  | 'approve_jobs'
  | 'delete_jobs'
  | 'retry_jobs'
  | 'reschedule_jobs';

export function hasWorkspacePermission(
  role: WorkspaceRole,
  permission: WorkspacePermission,
): boolean {
  if (role === 'owner') return true;
  if (role === 'admin') {
    return permission !== 'manage_workspace';
  }
  if (role === 'editor') {
    return (
      permission === 'create_jobs' ||
      permission === 'manage_presets' ||
      permission === 'reschedule_jobs'
    );
  }
  // reviewer
  return permission === 'approve_jobs';
}

export interface StatusHistoryEvent {
  status: JobStatus;
  timestamp: string;
  message: string;
  attempt?: number;
}

export interface FacebookPageOption {
  id: string;
  name: string;
  category?: string | null;
}

export interface ConnectionSummary {
  platform: Platform;
  connected: boolean;
  configured: boolean;
  requiredEnvVars: string[];
  callbackUrl: string;
  scopes: string[];
  scopesGranted?: string[];
  platformAccountId?: string;
  platformAccountName?: string;
  expiresAt?: string | null;
  connectedAt?: string | null;
  updatedAt?: string | null;
  setupNote?: string;
}

export type WatermarkPosition =
  | 'top-left'
  | 'top-right'
  | 'bottom-left'
  | 'bottom-right'
  | 'center';

export interface WatermarkConfig {
  enabled: boolean;
  position: WatermarkPosition;
  scalePercent: number;
  opacityPercent: number;
  marginPercent: number;
}

export interface BrandWatermarkRecord extends WatermarkConfig {
  hasLogo: boolean;
  logoFileName?: string | null;
  logoMimeType?: 'image/png' | 'image/jpeg' | 'image/webp' | null;
  logoDataUrl?: string | null;
  updatedAt: string;
}

export interface VideoAssetRecord {
  id: string;
  userId: string;
  fileName: string;
  mimeType: 'video/mp4' | 'video/quicktime' | 'video/webm';
  sizeBytes: number;
  durationSeconds: number;
  width?: number;
  height?: number;
  fileDeleted?: boolean;
  watermarkApplied?: boolean;
  sourceAssetId?: string;
  uploadedAt: string;
}

export interface PublishJobRecord {
  id: string;
  userId: string;
  videoAssetId: string;
  videoFileName: string;
  videoSizeBytes: number;
  videoDurationSeconds: number;
  platform: Platform;
  youtubeFormat?: YouTubeFormat;
  facebookFormat?: FacebookFormat;
  title?: string;
  caption: string;
  hashtags: string[];
  scheduledAt: string;
  nextAttemptAt: string;
  status: JobStatus;
  platformPostId?: string | null;
  platformPostUrl?: string | null;
  errorMessage?: string | null;
  attemptCount: number;
  maxAttempts: number;
  statusHistory: StatusHistoryEvent[];
  workspaceId?: string;
  createdByUid?: string;
  createdByName?: string;
  createdByEmail?: string;
  approvalStatus?: ApprovalStatus;
  reviewNote?: string | null;
  reviewedByUid?: string | null;
  reviewedByName?: string | null;
  reviewedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface GeneratedCaptionDraft {
  platform: Platform;
  caption: string;
  hashtags: string[];
  title?: string;
}

export interface PlatformDraftState {
  enabled: boolean;
  youtubeFormat: YouTubeFormat;
  facebookFormat: FacebookFormat;
  title: string;
  caption: string;
  hashtags: string;
  aiGenerated: boolean;
}

export const PLATFORM_LABELS: Record<Platform, string> = {
  youtube: 'YouTube',
  instagram: 'Instagram Reels',
  facebook: 'Facebook Page',
  tiktok: 'TikTok',
  linkedin: 'LinkedIn',
  x: 'X (Twitter)',
  pinterest: 'Pinterest',
  threads: 'Threads',
  snapchat: 'Snapchat',
};

export const PLATFORM_CHAR_LIMITS: Record<Platform, number> = {
  youtube: 2200,
  instagram: 2200,
  facebook: 2200,
  tiktok: 2200,
  linkedin: 2200,
  x: 280,
  pinterest: 500,
  threads: 500,
  snapchat: 250,
};

export function getDestinationLabel(
  platform: Platform,
  formats?: { youtubeFormat?: YouTubeFormat; facebookFormat?: FacebookFormat },
): string {
  if (platform === 'youtube' && formats?.youtubeFormat === 'shorts') return 'YouTube Shorts';
  if (platform === 'facebook' && formats?.facebookFormat === 'reels') return 'Facebook Reels';
  return PLATFORM_LABELS[platform];
}

export type AnalyticsMetricStatus =
  | 'live'
  | 'no_posts'
  | 'scope_required'
  | 'unsupported'
  | 'error';

export interface AnalyticsDailyPoint {
  date: string; // YYYY-MM-DD
  label: string; // e.g. Dec 1
  views: number;
  likes: number;
  comments: number;
  shares: number;
  posts: number;
  engagementRate: number;
}

export interface AnalyticsPlatformSummary {
  platform: Platform;
  connected: boolean;
  accountName?: string;
  postsCount: number;
  views: number;
  likes: number;
  comments: number;
  shares: number;
  engagementRate: number;
  status: AnalyticsMetricStatus;
  note?: string;
}

export interface AnalyticsPostMetric {
  jobId: string;
  platform: Platform;
  youtubeFormat?: YouTubeFormat;
  facebookFormat?: FacebookFormat;
  title: string;
  publishedAt: string;
  platformPostId: string;
  platformPostUrl?: string | null;
  views: number;
  likes: number;
  comments: number;
  shares: number;
  engagementRate: number;
  metricsAvailable: boolean;
}

export interface AnalyticsResponse {
  days: number;
  generatedAt: string;
  totals: {
    views: number;
    likes: number;
    comments: number;
    shares: number;
    engagementRate: number;
    publishedPosts: number;
    connectedPlatforms: number;
    metricsPlatforms: number;
  };
  dailySeries: AnalyticsDailyPoint[];
  platforms: AnalyticsPlatformSummary[];
  posts: AnalyticsPostMetric[];
}

export interface CaptionPresetRecord {
  id: string;
  userId: string;
  name: string;
  description: string;
  platforms: Platform[];
  hashtags: string;
  caption: string;
  createdAt: string;
  updatedAt: string;
}

export type WebhookProvider = 'discord' | 'slack';

export type WebhookEvent = 'queued' | 'published' | 'failed';

export interface WebhookSummary {
  id: string;
  provider: WebhookProvider;
  name: string;
  maskedUrl: string;
  events: WebhookEvent[];
  enabled: boolean;
  lastStatus?: 'ok' | 'error' | null;
  lastError?: string | null;
  lastTriggeredAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface WorkspaceSummary {
  id: string;
  name: string;
  isPersonal: boolean;
  ownerUserId: string;
  role: WorkspaceRole;
  requireApproval: boolean;
  memberCount: number;
  pendingApprovalsCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface WorkspaceMember {
  workspaceId: string;
  userId: string;
  email: string;
  displayName: string;
  photoURL?: string | null;
  role: WorkspaceRole;
  joinedAt: string;
  updatedAt: string;
}

export interface WorkspaceInvite {
  id: string;
  workspaceId: string;
  workspaceName: string;
  email: string;
  role: WorkspaceRole;
  invitedByUid: string;
  invitedByName: string;
  status: 'pending' | 'accepted' | 'declined' | 'revoked';
  createdAt: string;
  updatedAt: string;
}

export type PlanTier = 'free' | 'pro';

export type BillingCycle = 'monthly' | 'annual';

export interface WorkspacePlanUsage {
  connectedAccounts: number;
  postsThisMonth: number;
  members: number;
  webhooks: number;
}

export interface WorkspacePlanState {
  plan: PlanTier;
  billingCycle: BillingCycle;
  status: 'active' | 'preview';
  isPreviewMode: boolean;
  updatedAt: string | null;
  usage: WorkspacePlanUsage;
}

export type SubtitleFontId =
  | 'montserrat'
  | 'anton'
  | 'bebas-neue'
  | 'oswald'
  | 'dm-sans'
  | 'playfair'
  | 'jetbrains-mono';

export type SubtitlePresetId =
  | 'bold-pop'
  | 'boxed-dark'
  | 'neon-glow'
  | 'clean-minimal'
  | 'editorial'
  | 'retro-yellow';

export type SubtitlePosition = 'top' | 'middle' | 'lower-third' | 'bottom';

export type SubtitleAlignment = 'left' | 'center' | 'right';

export type SubtitleTextTransform = 'none' | 'uppercase';

export interface SubtitleStyleConfig {
  enabled: boolean;
  presetId: SubtitlePresetId;
  fontFamily: SubtitleFontId;
  fontSizePx: number;
  fontWeight: 500 | 600 | 700 | 800;
  textColor: string;
  highlightColor: string;
  backgroundEnabled: boolean;
  backgroundColor: string;
  backgroundOpacity: number;
  outlineEnabled: boolean;
  outlineColor: string;
  outlineWidth: number;
  shadowEnabled: boolean;
  position: SubtitlePosition;
  offsetPercent: number;
  alignment: SubtitleAlignment;
  letterSpacing: number;
  textTransform: SubtitleTextTransform;
  maxWordsPerLine: number;
}


