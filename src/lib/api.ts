import { auth } from './firebase';
import type {
  ConnectionSummary,
  FacebookFormat,
  GeneratedCaptionDraft,
  Platform,
  PublishJobRecord,
  VideoAssetRecord,
  YouTubeFormat,
} from '../types';

async function getAuthHeaders(): Promise<Record<string, string>> {
  const current = auth.currentUser;
  if (!current) {
    throw new Error('Please sign in with Google to continue.');
  }
  const token = await current.getIdToken();
  return { Authorization: `Bearer ${token}` };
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
  const res = await fetch('/api/connections', { headers, credentials: 'include' });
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
  // Large files (>20 MB, including 100 MB+) use chunked resumable upload to stay under proxy body limits
  if (file.size > RESUMABLE_THRESHOLD_BYTES) {
    const headers = await getAuthHeaders();
    const initRes = await fetch('/api/videos/upload/init', {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fileName: file.name,
        mimeType: file.type,
        sizeBytes: file.size,
        durationSeconds: metadata.durationSeconds || 0,
        width: metadata.width || 0,
        height: metadata.height || 0,
      }),
      credentials: 'include',
    });
    if (!initRes.ok) throw new Error(await parseErrorResponse(initRes));
    const { uploadId, chunkSizeBytes } = (await initRes.json()) as {
      uploadId: string;
      chunkSizeBytes: number;
    };

    const chunkSize = chunkSizeBytes || 8 * 1024 * 1024;
    const totalChunks = Math.ceil(file.size / chunkSize);

    for (let index = 0; index < totalChunks; index++) {
      const start = index * chunkSize;
      const end = Math.min(start + chunkSize, file.size);
      const blob = file.slice(start, end);

      await uploadChunkWithRetry(uploadId, blob, start, (loaded) => {
        const uploadedBytes = Math.min(file.size, start + loaded);
        onProgress({
          percent: Math.min(99, Math.round((uploadedBytes / file.size) * 100)),
          uploadedBytes,
          totalBytes: file.size,
          mode: 'resumable',
          chunkIndex: index + 1,
          totalChunks,
        });
      });

      onProgress({
        percent: Math.min(99, Math.round((end / file.size) * 100)),
        uploadedBytes: end,
        totalBytes: file.size,
        mode: 'resumable',
        chunkIndex: index + 1,
        totalChunks,
      });
    }

    const completeHeaders = await getAuthHeaders();
    const completeRes = await fetch(`/api/videos/upload/complete/${encodeURIComponent(uploadId)}`, {
      method: 'POST',
      headers: completeHeaders,
      credentials: 'include',
    });
    if (!completeRes.ok) throw new Error(await parseErrorResponse(completeRes));
    const completed = (await completeRes.json()) as { asset: VideoAssetRecord };
    onProgress({
      percent: 100,
      uploadedBytes: file.size,
      totalBytes: file.size,
      mode: 'resumable',
      chunkIndex: totalChunks,
      totalChunks,
    });
    return completed.asset;
  }

  // Standard single-request multipart upload for smaller files (<=20 MB)
  const headers = await getAuthHeaders();

  return new Promise<VideoAssetRecord>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/videos/upload', true);
    xhr.setRequestHeader('Authorization', headers['Authorization']);
    xhr.withCredentials = true;

    xhr.upload.addEventListener('progress', (event) => {
      if (event.lengthComputable && event.total > 0) {
        onProgress({
          percent: Math.min(100, Math.round((event.loaded / event.total) * 100)),
          uploadedBytes: event.loaded,
          totalBytes: event.total,
          mode: 'standard',
        });
      }
    });

    xhr.addEventListener('load', () => {
      try {
        const parsed = JSON.parse(xhr.responseText || '{}') as {
          asset?: VideoAssetRecord;
          error?: string;
        };
        if (xhr.status >= 200 && xhr.status < 300 && parsed.asset) {
          onProgress({
            percent: 100,
            uploadedBytes: file.size,
            totalBytes: file.size,
            mode: 'standard',
          });
          resolve(parsed.asset);
        } else {
          reject(new Error(parsed.error || `Upload failed (${xhr.status})`));
        }
      } catch {
        reject(new Error(`Upload failed (${xhr.status})`));
      }
    });

    xhr.addEventListener('error', () => {
      reject(new Error('Network error occurred while uploading the video.'));
    });

    xhr.addEventListener('abort', () => {
      reject(new Error('Video upload was cancelled.'));
    });

    const formData = new FormData();
    formData.append('video', file);
    formData.append('durationSeconds', String(metadata.durationSeconds || 0));
    formData.append('width', String(metadata.width || 0));
    formData.append('height', String(metadata.height || 0));
    xhr.send(formData);
  });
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

export async function apiCreatePublishJobs(input: {
  videoAssetId: string;
  scheduledAt: string | null;
  targets: Array<{
    platform: Platform;
    youtubeFormat?: YouTubeFormat;
    facebookFormat?: FacebookFormat;
    title?: string;
    caption: string;
    hashtags: string[];
  }>;
}): Promise<PublishJobRecord[]> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/jobs', {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
    credentials: 'include',
  });
  if (!res.ok) throw new Error(await parseErrorResponse(res));
  const data = (await res.json()) as { jobs: PublishJobRecord[] };
  return data.jobs;
}

export async function apiFetchJobs(): Promise<PublishJobRecord[]> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/jobs', { headers, credentials: 'include' });
  if (!res.ok) throw new Error(await parseErrorResponse(res));
  const data = (await res.json()) as { jobs: PublishJobRecord[] };
  return data.jobs;
}

export async function apiFetchJob(jobId: string): Promise<PublishJobRecord> {
  const headers = await getAuthHeaders();
  const res = await fetch(`/api/jobs/${encodeURIComponent(jobId)}`, {
    headers,
    credentials: 'include',
  });
  if (!res.ok) throw new Error(await parseErrorResponse(res));
  const data = (await res.json()) as { job: PublishJobRecord };
  return data.job;
}

export async function apiRetryJob(jobId: string): Promise<PublishJobRecord> {
  const headers = await getAuthHeaders();
  const res = await fetch(`/api/jobs/${encodeURIComponent(jobId)}/retry`, {
    method: 'POST',
    headers,
    credentials: 'include',
  });
  if (!res.ok) throw new Error(await parseErrorResponse(res));
  const data = (await res.json()) as { job: PublishJobRecord };
  return data.job;
}

export async function apiDeleteJob(jobId: string): Promise<void> {
  const headers = await getAuthHeaders();
  const res = await fetch(`/api/jobs/${encodeURIComponent(jobId)}`, {
    method: 'DELETE',
    headers,
    credentials: 'include',
  });
  if (!res.ok) throw new Error(await parseErrorResponse(res));
}
