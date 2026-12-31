import fs from 'node:fs';
import path from 'node:path';
import { adminDb } from './firebaseAdmin.ts';
import { publishJobToPlatform } from './publishers.ts';
import { dispatchUserWebhooks } from './webhooks.ts';
import { getDestinationLabel, type PublishJobRecord, type StatusHistoryEvent } from '../src/types.ts';

const POLL_INTERVAL_MS = 15_000;
const MAX_ATTEMPTS = 3;
const BACKOFF_DELAYS_MS = [30_000, 120_000, 480_000];
const UPLOAD_ROOT = path.resolve('tmp_uploads');

let timerHandle: ReturnType<typeof setInterval> | null = null;
let isTickRunning = false;

interface StoredVideoAsset {
  userId: string;
  storagePath: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  durationSeconds: number;
  fileDeleted?: boolean;
}

async function cleanupAssetIfComplete(videoAssetId: string): Promise<void> {
  if (!adminDb) return;

  const jobsSnap = await adminDb
    .collection('publishJobs')
    .where('videoAssetId', '==', videoAssetId)
    .get();

  const hasActiveJobs = jobsSnap.docs.some((docSnap) => {
    const status = (docSnap.data() as PublishJobRecord).status;
    return status === 'queued' || status === 'uploading';
  });

  if (hasActiveJobs) return;

  const assetRef = adminDb.collection('videoAssets').doc(videoAssetId);
  const assetSnap = await assetRef.get();
  if (!assetSnap.exists) return;
  const asset = assetSnap.data() as StoredVideoAsset;
  if (asset.fileDeleted) return;

  const resolved = path.resolve(asset.storagePath);
  if (resolved.startsWith(UPLOAD_ROOT + path.sep) && fs.existsSync(resolved)) {
    try {
      fs.unlinkSync(resolved);
    } catch {
      // Ignore unlink errors on ephemeral storage
    }
  }
  await assetRef.update({ fileDeleted: true });
}

async function claimJob(jobId: string): Promise<PublishJobRecord | null> {
  if (!adminDb) return null;
  const ref = adminDb.collection('publishJobs').doc(jobId);

  return adminDb.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return null;
    const data = snap.data() as PublishJobRecord & { manualRetryQueued?: boolean };
    if (data.status !== 'queued') return null;

    const nowMs = Date.now();
    const dueMs = new Date(data.nextAttemptAt || data.scheduledAt).getTime();
    if (Number.isFinite(dueMs) && dueMs > nowMs) return null;

    const nowIso = new Date(nowMs).toISOString();
    const isManualRetry = Boolean(data.manualRetryQueued);
    const nextAttempt = isManualRetry ? Math.max(1, data.attemptCount || 1) : (data.attemptCount || 0) + 1;
    const maxAttempts = Math.max(data.maxAttempts || MAX_ATTEMPTS, nextAttempt);
    const history: StatusHistoryEvent[] = [
      ...(data.statusHistory || []),
      {
        status: 'uploading',
        timestamp: nowIso,
        message:
          nextAttempt === 1
            ? `Starting upload to ${data.platform}.`
            : `Retrying upload to ${data.platform} (attempt ${nextAttempt} of ${maxAttempts}).`,
        attempt: nextAttempt,
      },
    ];

    tx.update(ref, {
      status: 'uploading',
      attemptCount: nextAttempt,
      maxAttempts,
      manualRetryQueued: false,
      errorMessage: null,
      statusHistory: history,
      updatedAt: nowIso,
    });

    return {
      ...data,
      id: snap.id,
      status: 'uploading',
      attemptCount: nextAttempt,
      maxAttempts,
      statusHistory: history,
      updatedAt: nowIso,
    };
  });
}

async function processJob(jobId: string): Promise<void> {
  if (!adminDb) return;
  const job = await claimJob(jobId);
  if (!job) return;

  const ref = adminDb.collection('publishJobs').doc(jobId);

  try {
    const assetSnap = await adminDb.collection('videoAssets').doc(job.videoAssetId).get();
    if (!assetSnap.exists) {
      throw new Error('Associated video asset metadata could not be found.');
    }
    const asset = assetSnap.data() as StoredVideoAsset;

    const result = await publishJobToPlatform({
      jobId: job.id,
      userId: job.userId,
      videoAssetId: job.videoAssetId,
      storagePath: asset.storagePath,
      fileName: asset.fileName,
      mimeType: asset.mimeType,
      sizeBytes: asset.sizeBytes,
      platform: job.platform,
      youtubeFormat: job.youtubeFormat,
      facebookFormat: job.facebookFormat,
      title: job.title,
      caption: job.caption,
      hashtags: job.hashtags,
    });

    const nowIso = new Date().toISOString();
    await ref.update({
      status: 'published',
      platformPostId: result.platformPostId,
      platformPostUrl: result.platformPostUrl || null,
      errorMessage: null,
      statusHistory: [
        ...(job.statusHistory || []),
        {
          status: 'published',
          timestamp: nowIso,
          message: `Published successfully to ${getDestinationLabel(job.platform, {
            youtubeFormat: job.youtubeFormat,
            facebookFormat: job.facebookFormat,
          })}.`,
          attempt: job.attemptCount,
        },
      ],
      updatedAt: nowIso,
    });

    const destination = getDestinationLabel(job.platform, {
      youtubeFormat: job.youtubeFormat,
      facebookFormat: job.facebookFormat,
    });
    void dispatchUserWebhooks(job.userId, 'published', {
      title: job.title || job.videoFileName,
      destination,
      message: `Published successfully to ${destination}.`,
      postUrl: result.platformPostUrl || null,
      attemptCount: job.attemptCount,
    });
  } catch (err) {
    const errorMessage = err instanceof Error ? err.message : 'Publishing failed unexpectedly.';
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const maxAttempts = job.maxAttempts || MAX_ATTEMPTS;

    if (job.attemptCount < maxAttempts) {
      const delayMs = BACKOFF_DELAYS_MS[Math.min(job.attemptCount - 1, BACKOFF_DELAYS_MS.length - 1)];
      const nextAttemptAt = new Date(nowMs + delayMs).toISOString();
      const delaySeconds = Math.round(delayMs / 1000);

      await ref.update({
        status: 'queued',
        errorMessage,
        nextAttemptAt,
        statusHistory: [
          ...(job.statusHistory || []),
          {
            status: 'queued',
            timestamp: nowIso,
            message: `Attempt ${job.attemptCount} failed (${errorMessage}). Retry scheduled in ${delaySeconds}s.`,
            attempt: job.attemptCount,
          },
        ],
        updatedAt: nowIso,
      });
    } else {
      await ref.update({
        status: 'failed',
        errorMessage,
        statusHistory: [
          ...(job.statusHistory || []),
          {
            status: 'failed',
            timestamp: nowIso,
            message: `Failed after ${job.attemptCount} attempts: ${errorMessage}`,
            attempt: job.attemptCount,
          },
        ],
        updatedAt: nowIso,
      });

      const destination = getDestinationLabel(job.platform, {
        youtubeFormat: job.youtubeFormat,
        facebookFormat: job.facebookFormat,
      });
      void dispatchUserWebhooks(job.userId, 'failed', {
        title: job.title || job.videoFileName,
        destination,
        message: `Failed after ${job.attemptCount} attempts.`,
        errorMessage,
        attemptCount: job.attemptCount,
      });
    }
  } finally {
    try {
      await cleanupAssetIfComplete(job.videoAssetId);
    } catch {
      // Do not fail job completion on cleanup errors
    }
  }
}

export async function runSchedulerTick(): Promise<void> {
  if (!adminDb || isTickRunning) return;
  isTickRunning = true;

  try {
    const nowIso = new Date().toISOString();
    const queuedSnap = await adminDb
      .collection('publishJobs')
      .where('status', '==', 'queued')
      .limit(20)
      .get();

    const dueIds = queuedSnap.docs
      .filter((docSnap) => {
        const data = docSnap.data() as PublishJobRecord;
        const targetTime = data.nextAttemptAt || data.scheduledAt;
        return !targetTime || targetTime <= nowIso;
      })
      .map((docSnap) => docSnap.id);

    for (const id of dueIds) {
      await processJob(id);
    }
  } catch {
    // Gracefully skip polling when IAM role isn't granted yet so server logs stay clean
  } finally {
    isTickRunning = false;
  }
}

export function startScheduler(): void {
  if (timerHandle) return;
  timerHandle = setInterval(() => {
    void runSchedulerTick();
  }, POLL_INTERVAL_MS);
  // Kick off one non-blocking tick shortly after boot
  setTimeout(() => {
    void runSchedulerTick();
  }, 4000);
}

export function triggerJobProcessingSoon(): void {
  setTimeout(() => {
    void runSchedulerTick();
  }, 250);
}
