import { auth } from './firebase';
import {
  fsAcceptWorkspaceInvite,
  fsApproveJob,
  fsBulkCreatePublishJobs,
  fsCreatePreset,
  fsCreatePublishJobs,
  fsCreateVideoAsset,
  fsCreateWebhook,
  fsCreateWorkspace,
  fsDeclineWorkspaceInvite,
  fsDeleteBrandWatermark,
  fsDeleteJob,
  fsDeletePreset,
  fsDeleteWebhook,
  fsDeleteWorkspace,
  fsFetchAnalytics,
  fsFetchBrandWatermark,
  fsFetchJob,
  fsFetchJobs,
  fsFetchPresets,
  fsFetchVideos,
  fsFetchWebhooks,
  fsFetchWorkspaceMembers,
  fsFetchWorkspacePlan,
  fsFetchWorkspaces,
  fsInviteWorkspaceMember,
  fsRemoveWorkspaceMember,
  fsRequestJobChanges,
  fsRescheduleJob,
  fsRetryJob,
  fsRevokeWorkspaceInvite,
  fsSaveBrandWatermark,
  fsSubmitJobForApproval,
  fsUpdateJobContent,
  fsUpdateWebhook,
  fsUpdateWorkspace,
  fsUpdateWorkspaceMemberRole,
  fsUpdateWorkspacePlan,
} from './firestoreStore';
import type {
  AnalyticsResponse,
  BrandWatermarkRecord,
  CaptionPresetRecord,
  BillingCycle,
  ConnectionSummary,
  FacebookFormat,
  GeneratedCaptionDraft,
  PlanTier,
  Platform,
  PublishJobRecord,
  VideoAssetRecord,
  WatermarkConfig,
  WebhookEvent,
  WebhookProvider,
  WebhookSummary,
  WorkspaceInvite,
  WorkspaceMember,
  WorkspacePlanState,
  WorkspaceRole,
  WorkspaceSummary,
  YouTubeFormat,
} from '../types';

let activeWorkspaceId: string | null = null;

export function setActiveWorkspaceId(workspaceId: string | null): void {
  activeWorkspaceId = workspaceId && workspaceId.trim() ? workspaceId.trim() : null;
}

export function getActiveWorkspaceId(): string | null {
  return activeWorkspaceId;
}

async function getAuthHeaders(): Promise<Record<string, string>> {
  const current = auth.currentUser;
  if (!current) {
    throw new Error('Please sign in with Google to continue.');
  }
  const token = await current.getIdToken();
  const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
  if (activeWorkspaceId) {
    headers['X-Workspace-Id'] = activeWorkspaceId;
  }
  return headers;
}

async function parseErrorResponse(res: Response): Promise<string> {
  try {
    const data = (await res.json()) as { error?: string };
    if (data?.error) return data.error;
  } catch {
    // fall through
  }
  return `Request failed (${res.status})`;
}

export async function apiFetchConnections(): Promise<ConnectionSummary[]> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/connections/status', { headers, credentials: 'include' });
  if (!res.ok) throw new Error(await parseErrorResponse(res));
  const data = (await res.json()) as { connections: ConnectionSummary[] };
  return data.connections;
}

export async function apiDisconnectPlatform(platform: Platform): Promise<void> {
  const headers = await getAuthHeaders();
  const res = await fetch(`/api/connections/${platform}`, {
    method: 'DELETE',
    headers,
    credentials: 'include',
  });
  if (!res.ok) throw new Error(await parseErrorResponse(res));
}

export async function apiGetOAuthUrl(platform: Platform): Promise<string> {
  const headers = await getAuthHeaders();
  const res = await fetch(`/api/oauth/${platform}/url`, {
    headers,
    credentials: 'include',
  });
  if (!res.ok) throw new Error(await parseErrorResponse(res));
  const data = (await res.json()) as { url: string };
  return data.url;
}

export async function apiSelectFacebookPage(
  selectionToken: string,
  pageId: string,
): Promise<{ platformAccountId: string; platformAccountName: string }> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/oauth/facebook/select-page', {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ selectionToken, pageId }),
    credentials: 'include',
  });
  if (!res.ok) throw new Error(await parseErrorResponse(res));
  return (await res.json()) as { platformAccountId: string; platformAccountName: string };
}

export async function apiFetchVideos(): Promise<VideoAssetRecord[]> {
  return fsFetchVideos(activeWorkspaceId);
}

export interface UploadProgressInfo {
  percent: number;
  uploadedBytes: number;
  totalBytes: number;
  mode: 'standard' | 'resumable';
  chunkIndex?: number;
  totalChunks?: number;
}

const RESUMABLE_THRESHOLD_BYTES = 20 * 1024 * 1024; // 20 MB

async function uploadChunkWithRetry(
  uploadId: string,
  chunk: Blob,
  offset: number,
  onChunkProgress: (loadedBytes: number) => void,
  maxRetries = 3,
): Promise<{ receivedBytes: number; totalBytes: number }> {
  let lastError: Error | null = null;
  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      const headers = await getAuthHeaders();
      const result = await new Promise<{ receivedBytes: number; totalBytes: number }>(
        (resolve, reject) => {
          const xhr = new XMLHttpRequest();
          xhr.open('POST', `/api/videos/upload/chunk/${encodeURIComponent(uploadId)}`, true);
          xhr.setRequestHeader('Authorization', headers['Authorization']);
          if (headers['X-Workspace-Id']) {
            xhr.setRequestHeader('X-Workspace-Id', headers['X-Workspace-Id']);
          }
          xhr.setRequestHeader('Content-Type', 'application/octet-stream');
          xhr.setRequestHeader('X-Chunk-Offset', String(offset));
          xhr.withCredentials = true;

          xhr.upload.addEventListener('progress', (event) => {
            if (event.lengthComputable) {
              onChunkProgress(event.loaded);
            }
          });

          xhr.addEventListener('load', () => {
            try {
              const parsed = JSON.parse(xhr.responseText || '{}') as {
                receivedBytes?: number;
                totalBytes?: number;
                error?: string;
              };
              if (
                xhr.status >= 200 &&
                xhr.status < 300 &&
                typeof parsed.receivedBytes === 'number'
              ) {
                resolve({
                  receivedBytes: parsed.receivedBytes,
                  totalBytes: parsed.totalBytes ?? offset + chunk.size,
                });
              } else {
                reject(new Error(parsed.error || `Chunk upload failed (${xhr.status})`));
              }
            } catch {
              reject(new Error(`Chunk upload failed (${xhr.status})`));
            }
          });

          xhr.addEventListener('error', () => {
            reject(new Error('Network error while uploading video chunk.'));
          });

          xhr.send(chunk);
        },
      );
      return result;
    } catch (err) {
      lastError = err instanceof Error ? err : new Error('Chunk upload failed.');
      if (attempt < maxRetries) {
        await new Promise((resolve) => setTimeout(resolve, attempt * 1000));
      }
    }
  }
  throw lastError || new Error('Chunk upload failed after retries.');
}

export async function apiUploadVideo(
  file: File,
  metadata: { durationSeconds: number; width: number; height: number },
  onProgress: (info: UploadProgressInfo) => void,
): Promise<VideoAssetRecord> {
  const mode: UploadProgressInfo['mode'] =
    file.size > RESUMABLE_THRESHOLD_BYTES ? 'resumable' : 'standard';
  onProgress({
    percent: 40,
    uploadedBytes: Math.round(file.size * 0.4),
    totalBytes: file.size,
    mode,
  });

  const asset = await fsCreateVideoAsset(activeWorkspaceId, {
    name: file.name,
    type: file.type,
    size: file.size,
    durationSeconds: metadata.durationSeconds,
    width: metadata.width,
    height: metadata.height,
  });

  onProgress({
    percent: 100,
    uploadedBytes: file.size,
    totalBytes: file.size,
    mode,
  });
  return asset;
}

export async function apiGenerateCaptions(input: {
  description: string;
  platforms: Platform[];
  videoAssetId?: string;
}): Promise<GeneratedCaptionDraft[]> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/ai/captions', {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
    credentials: 'include',
  });
  if (!res.ok) throw new Error(await parseErrorResponse(res));
  const data = (await res.json()) as { drafts: GeneratedCaptionDraft[] };
  return data.drafts;
}

export interface HashtagSuggestion {
  tag: string;
  category: 'trending' | 'niche' | 'broad';
}

export async function apiGenerateHashtags(input: {
  platform: Platform;
  topic?: string;
  caption?: string;
  existingHashtags?: string[];
  formatLabel?: string;
}): Promise<HashtagSuggestion[]> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/ai/hashtags', {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
    credentials: 'include',
  });
  if (!res.ok) throw new Error(await parseErrorResponse(res));
  const data = (await res.json()) as { tags: HashtagSuggestion[] };
  return data.tags;
}

export interface TrendingTopicItem {
  id: string;
  title: string;
  summary: string;
  hook: string;
  format: string;
  momentum: 'Surging' | 'Rising' | 'Steady';
  recommendedPlatforms: Platform[];
  hashtags: string[];
}

export interface TrendingTopicSource {
  url: string;
  title: string;
}

export interface TrendingTopicsResponse {
  topics: TrendingTopicItem[];
  sources: TrendingTopicSource[];
  niche: string;
  region: string;
  platform: Platform | 'all';
  fetchedAt: string;
}

export async function apiFetchTrendingTopics(input: {
  niche?: string;
  platform?: Platform | 'all';
  region?: string;
  forceRefresh?: boolean;
}): Promise<TrendingTopicsResponse> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/ai/trending-topics', {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
    credentials: 'include',
  });
  if (!res.ok) throw new Error(await parseErrorResponse(res));
  return (await res.json()) as TrendingTopicsResponse;
}

export async function apiCreatePublishJobs(input: {
  videoAssetId: string;
  scheduledAt: string | null;
  submitForApproval?: boolean;
  targets: Array<{
    platform: Platform;
    youtubeFormat?: YouTubeFormat;
    facebookFormat?: FacebookFormat;
    title?: string;
    caption: string;
    hashtags: string[];
  }>;
}): Promise<PublishJobRecord[]> {
  const scheduled = input.scheduledAt || new Date().toISOString();
  return fsCreatePublishJobs(activeWorkspaceId, {
    videoAssetId: input.videoAssetId,
    submitForApproval: input.submitForApproval,
    jobs: input.targets.map((t) => ({
      ...t,
      scheduledAt: scheduled,
    })),
  });
}

export interface BulkPublishJobInput {
  videoAssetId: string;
  platform: Platform;
  youtubeFormat?: YouTubeFormat;
  facebookFormat?: FacebookFormat;
  title?: string;
  caption: string;
  hashtags: string[];
  scheduledAt: string | null;
}

export async function apiBulkCreatePublishJobs(
  jobs: BulkPublishJobInput[],
  _options?: { submitForApproval?: boolean },
): Promise<PublishJobRecord[]> {
  const nowIso = new Date().toISOString();
  const res = await fsBulkCreatePublishJobs(
    activeWorkspaceId,
    jobs.map((j) => ({
      ...j,
      scheduledAt: j.scheduledAt || nowIso,
    })),
  );
  return res.jobs;
}

export async function apiFetchJobs(): Promise<PublishJobRecord[]> {
  return fsFetchJobs(activeWorkspaceId);
}

export async function apiFetchJob(jobId: string): Promise<PublishJobRecord> {
  return fsFetchJob(jobId);
}

export async function apiRetryJob(jobId: string): Promise<PublishJobRecord> {
  return fsRetryJob(jobId);
}

export async function apiRescheduleJob(
  jobId: string,
  scheduledAt: string,
): Promise<PublishJobRecord> {
  return fsRescheduleJob(jobId, scheduledAt);
}

export async function apiDeleteJob(jobId: string): Promise<void> {
  await fsDeleteJob(jobId);
}

export async function apiFetchAnalytics(options?: {
  days?: number;
  refresh?: boolean;
}): Promise<AnalyticsResponse> {
  return fsFetchAnalytics(activeWorkspaceId, options?.days || 30);
}

export async function apiFetchPresets(): Promise<CaptionPresetRecord[]> {
  return fsFetchPresets(activeWorkspaceId);
}

export async function apiCreatePreset(input: {
  name: string;
  description: string;
  platforms: Platform[];
  caption: string;
  hashtags: string;
}): Promise<CaptionPresetRecord> {
  return fsCreatePreset(activeWorkspaceId, input);
}

export async function apiDeletePreset(presetId: string): Promise<void> {
  await fsDeletePreset(presetId);
}

export async function apiFetchWebhooks(): Promise<WebhookSummary[]> {
  return fsFetchWebhooks(activeWorkspaceId);
}

export async function apiCreateWebhook(input: {
  provider: WebhookProvider;
  name: string;
  url: string;
  events: WebhookEvent[];
}): Promise<WebhookSummary> {
  return fsCreateWebhook(activeWorkspaceId, input);
}

export async function apiUpdateWebhook(
  webhookId: string,
  patch: Partial<{ name: string; enabled: boolean; events: WebhookEvent[] }>,
): Promise<WebhookSummary> {
  return fsUpdateWebhook(webhookId, patch);
}

export async function apiTestWebhook(_webhookId: string): Promise<WebhookSummary> {
  throw new Error(
    'Live server-side webhook dispatch requires upgrading this Firebase project from Starter Tier to grant server Firestore access.',
  );
}

export async function apiDeleteWebhook(webhookId: string): Promise<void> {
  await fsDeleteWebhook(webhookId);
}

// --- Team workspaces, members, invites & approvals ---
export async function apiFetchWorkspaces(): Promise<{
  workspaces: WorkspaceSummary[];
  incomingInvites: WorkspaceInvite[];
}> {
  return fsFetchWorkspaces();
}

export async function apiCreateWorkspace(input: {
  name: string;
  requireApproval: boolean;
}): Promise<WorkspaceSummary> {
  return fsCreateWorkspace(input);
}

export async function apiUpdateWorkspace(
  workspaceId: string,
  patch: Partial<{ name: string; requireApproval: boolean }>,
): Promise<Partial<WorkspaceSummary>> {
  return fsUpdateWorkspace(workspaceId, patch);
}

export async function apiDeleteWorkspace(workspaceId: string): Promise<void> {
  await fsDeleteWorkspace(workspaceId);
}

export async function apiFetchWorkspaceMembers(workspaceId: string): Promise<{
  members: WorkspaceMember[];
  invites: WorkspaceInvite[];
}> {
  return fsFetchWorkspaceMembers(workspaceId);
}

export async function apiInviteWorkspaceMember(
  workspaceId: string,
  input: { email: string; role: WorkspaceRole },
): Promise<WorkspaceInvite> {
  return fsInviteWorkspaceMember(workspaceId, input);
}

export async function apiRevokeWorkspaceInvite(
  _workspaceId: string,
  inviteId: string,
): Promise<void> {
  await fsRevokeWorkspaceInvite(inviteId);
}

export async function apiAcceptWorkspaceInvite(inviteId: string): Promise<string> {
  return fsAcceptWorkspaceInvite(inviteId);
}

export async function apiDeclineWorkspaceInvite(inviteId: string): Promise<void> {
  await fsDeclineWorkspaceInvite(inviteId);
}

export async function apiUpdateWorkspaceMemberRole(
  workspaceId: string,
  memberUid: string,
  role: WorkspaceRole,
): Promise<WorkspaceMember> {
  return fsUpdateWorkspaceMemberRole(workspaceId, memberUid, role);
}

export async function apiRemoveWorkspaceMember(
  workspaceId: string,
  memberUid: string,
): Promise<void> {
  await fsRemoveWorkspaceMember(workspaceId, memberUid);
}

export async function apiApproveJob(
  jobId: string,
  note?: string,
): Promise<PublishJobRecord> {
  return fsApproveJob(jobId, { note });
}

export async function apiRequestJobChanges(
  jobId: string,
  note: string,
): Promise<PublishJobRecord> {
  return fsRequestJobChanges(jobId, note);
}

export async function apiSubmitJobForApproval(jobId: string): Promise<PublishJobRecord> {
  return fsSubmitJobForApproval(jobId);
}

export async function apiUpdateJobContent(
  jobId: string,
  input: { title?: string; caption: string; hashtags: string[]; resubmit?: boolean },
): Promise<PublishJobRecord> {
  const updated = await fsUpdateJobContent(jobId, input);
  if (input.resubmit && updated.status === 'changes_requested') {
    return fsSubmitJobForApproval(jobId);
  }
  return updated;
}

export async function apiFetchBrandWatermark(): Promise<BrandWatermarkRecord | null> {
  return fsFetchBrandWatermark(activeWorkspaceId);
}

function fileToBase64NoPrefix(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(new Error('Unable to read logo image.'));
    reader.readAsDataURL(file);
  });
}

export async function apiSaveBrandWatermark(input: WatermarkConfig & {
  logoFile?: File | null;
  removeLogo?: boolean;
}): Promise<BrandWatermarkRecord> {
  let logoBase64: string | null | undefined;
  let logoMimeType: 'image/png' | 'image/jpeg' | 'image/webp' | null | undefined;
  let logoFileName: string | null | undefined;

  if (input.logoFile) {
    if (input.logoFile.size > 400 * 1024) {
      throw new Error('Saved default watermark logos must be 400 KB or smaller.');
    }
    const mime = input.logoFile.type;
    if (mime !== 'image/png' && mime !== 'image/jpeg' && mime !== 'image/webp') {
      throw new Error('Unsupported logo format. Upload a PNG, JPEG, or WebP image.');
    }
    logoBase64 = await fileToBase64NoPrefix(input.logoFile);
    logoMimeType = mime;
    logoFileName = input.logoFile.name;
  }

  return fsSaveBrandWatermark(activeWorkspaceId, {
    enabled: input.enabled,
    position: input.position,
    scalePercent: input.scalePercent,
    opacityPercent: input.opacityPercent,
    marginPercent: input.marginPercent,
    logoBase64,
    logoMimeType,
    logoFileName,
    clearLogo: input.removeLogo,
  });
}

export async function apiDeleteBrandWatermark(): Promise<void> {
  await fsDeleteBrandWatermark(activeWorkspaceId);
}

export async function apiApplyWatermarkToVideo(
  _assetId: string,
  _input: WatermarkConfig & { logoFile?: File | null },
): Promise<{ asset: VideoAssetRecord; previewUrl: string | null }> {
  throw new Error(
    'Server-side FFmpeg watermark rendering requires an upgraded Firebase project with server Firestore access. Use the live watermark preview overlay in the video player instead.',
  );
}

export async function apiFetchWorkspacePlan(): Promise<WorkspacePlanState> {
  return fsFetchWorkspacePlan(activeWorkspaceId);
}

export async function apiUpdateWorkspacePlan(input: {
  plan: PlanTier;
  billingCycle: BillingCycle;
}): Promise<WorkspacePlanState> {
  return fsUpdateWorkspacePlan(activeWorkspaceId, input);
}
