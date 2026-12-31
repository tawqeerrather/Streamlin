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

export type JobStatus = 'queued' | 'uploading' | 'published' | 'failed';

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
