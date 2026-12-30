import fs from 'node:fs';
import path from 'node:path';
import axios from 'axios';
import FormData from 'form-data';
import { Timestamp } from 'firebase-admin/firestore';
import { google } from 'googleapis';
import { decryptToken, encryptToken, timestampToIso } from './crypto.ts';
import { adminDb } from './firebaseAdmin.ts';
import { createSignedMediaUrl, getRedirectUri } from './oauthHelpers.ts';
import type { Platform, YouTubeFormat } from '../src/types.ts';

const GRAPH_VERSION = 'v23.0';
const GRAPH_BASE = `https://graph.facebook.com/${GRAPH_VERSION}`;
const GRAPH_VIDEO_BASE = `https://graph-video.facebook.com/${GRAPH_VERSION}`;
const UPLOAD_ROOT = path.resolve('tmp_uploads');

export interface StoredConnection {
  userId: string;
  platform: Platform;
  accessToken: string;
  refreshToken?: string | null;
  expiresAt?: string | null;
  platformAccountId: string;
  platformAccountName: string;
  linkedPageId?: string | null;
  updatedAt: string;
}

export interface PublishInput {
  jobId: string;
  userId: string;
  videoAssetId: string;
  storagePath: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  platform: Platform;
  youtubeFormat?: YouTubeFormat;
  title?: string;
  caption: string;
  hashtags: string[];
}

export interface PublishResult {
  platformPostId: string;
  platformPostUrl?: string;
}

function assertSafeStoragePath(storagePath: string): string {
  const resolved = path.resolve(storagePath);
  if (!resolved.startsWith(UPLOAD_ROOT + path.sep)) {
    throw new Error('Invalid video storage path reference.');
  }
  if (!fs.existsSync(resolved)) {
    throw new Error('Temporary video file is no longer available on server disk. Please re-upload the video.');
  }
  return resolved;
}

function buildCaptionWithHashtags(caption: string, hashtags: string[], maxLen = 2200): string {
  const normalizedTags = hashtags
    .map((t) => t.trim())
    .filter(Boolean)
    .map((t) => (t.startsWith('#') ? t : `#${t}`));
  const tagLine = normalizedTags.join(' ');
  const combined = tagLine ? `${caption.trim()}\n\n${tagLine}` : caption.trim();
  return combined.slice(0, maxLen);
}

function extractAxiosError(err: unknown, fallback: string): string {
  if (axios.isAxiosError(err)) {
    const data = err.response?.data as
      | { error?: { message?: string; error_user_msg?: string }; message?: string }
      | undefined;
    const msg = data?.error?.error_user_msg || data?.error?.message || data?.message;
    if (msg) return msg;
    return err.message || fallback;
  }
  return err instanceof Error ? err.message : fallback;
}

async function getConnection(userId: string, platform: Platform): Promise<StoredConnection> {
  if (!adminDb) {
    throw new Error('Firestore Admin SDK is not initialized.');
  }
  const snap = await adminDb.collection('socialConnections').doc(`${userId}_${platform}`).get();
  if (!snap.exists) {
    throw new Error(`No connected ${platform} account found. Please connect it on the Connections page.`);
  }
  const raw = snap.data() as Record<string, unknown>;
  return {
    userId: String(raw['userId'] || userId),
    platform,
    accessToken: decryptToken(String(raw['accessToken'] || '')),
    refreshToken:
      typeof raw['refreshToken'] === 'string' && raw['refreshToken']
        ? decryptToken(raw['refreshToken'])
        : null,
    expiresAt: timestampToIso(raw['expiresAt']),
    platformAccountId: String(raw['platformAccountId'] || ''),
    platformAccountName: String(raw['platformAccountName'] || ''),
    linkedPageId: typeof raw['linkedPageId'] === 'string' ? raw['linkedPageId'] : null,
    updatedAt: timestampToIso(raw['updatedAt']) || new Date().toISOString(),
  };
}

async function publishToYouTube(input: PublishInput, connection: StoredConnection): Promise<PublishResult> {
  const clientId = process.env['YOUTUBE_CLIENT_ID'];
  const clientSecret = process.env['YOUTUBE_CLIENT_SECRET'];
  if (!clientId || !clientSecret) {
    throw new Error('YOUTUBE_CLIENT_ID or YOUTUBE_CLIENT_SECRET is missing in Settings > Secrets.');
  }

  const safePath = assertSafeStoragePath(input.storagePath);

  const oauth2Client = new google.auth.OAuth2(clientId, clientSecret, getRedirectUri('youtube'));
  oauth2Client.setCredentials({
    access_token: connection.accessToken,
    refresh_token: connection.refreshToken || undefined,
    expiry_date: connection.expiresAt ? new Date(connection.expiresAt).getTime() : undefined,
  });

  // Refresh token automatically if expiring within 2 minutes
  const expiresMs = connection.expiresAt ? new Date(connection.expiresAt).getTime() : 0;
  if (connection.refreshToken && expiresMs > 0 && expiresMs - Date.now() < 120_000) {
    const refreshed = await oauth2Client.refreshAccessToken();
    const creds = refreshed.credentials;
    if (creds.access_token && adminDb) {
      oauth2Client.setCredentials(creds);
      const nextRefresh = creds.refresh_token || connection.refreshToken;
      await adminDb
        .collection('socialConnections')
        .doc(`${input.userId}_youtube`)
        .update({
          accessToken: encryptToken(creds.access_token),
          refreshToken: nextRefresh ? encryptToken(nextRefresh) : null,
          expiresAt: creds.expiry_date
            ? Timestamp.fromDate(new Date(creds.expiry_date))
            : connection.expiresAt
              ? Timestamp.fromDate(new Date(connection.expiresAt))
              : null,
          updatedAt: Timestamp.now(),
        });
    }
  }

  const youtube = google.youtube({ version: 'v3', auth: oauth2Client });
  const isShorts = input.youtubeFormat === 'shorts';
  const baseTitle = (input.title?.trim() || input.fileName.replace(/\.[^.]+$/, '')).slice(0, 90);
  const finalTitle =
    isShorts && !baseTitle.toLowerCase().includes('#shorts')
      ? `${baseTitle} #Shorts`.slice(0, 100)
      : baseTitle;

  const description = buildCaptionWithHashtags(
    input.caption,
    isShorts && !input.hashtags.some((h) => h.toLowerCase() === '#shorts')
      ? [...input.hashtags, '#Shorts']
      : input.hashtags,
    5000,
  );

  const tags = input.hashtags
    .map((h) => h.replace(/^#/, '').trim())
    .filter(Boolean)
    .slice(0, 15);

  const response = await youtube.videos.insert(
    {
      part: ['snippet', 'status'],
      uploadType: 'resumable',
      requestBody: {
        snippet: {
          title: finalTitle,
          description,
          tags,
          categoryId: '22',
        },
        status: {
          privacyStatus: 'public',
          selfDeclaredMadeForKids: false,
        },
      },
      media: {
        mimeType: input.mimeType,
        body: fs.createReadStream(safePath),
      },
    },
    {
      timeout: 0,
    },
  );

  const videoId = response.data.id;
  if (!videoId) {
    throw new Error('YouTube upload finished without returning a video ID.');
  }

  return {
    platformPostId: videoId,
    platformPostUrl: isShorts
      ? `https://www.youtube.com/shorts/${videoId}`
      : `https://www.youtube.com/watch?v=${videoId}`,
  };
}

async function publishToInstagramReels(
  input: PublishInput,
  connection: StoredConnection,
): Promise<PublishResult> {
  // Confirm temporary file still exists before registering the signed URL with Meta
  assertSafeStoragePath(input.storagePath);

  const igUserId = connection.platformAccountId;
  const token = connection.accessToken;
  const signedVideoUrl = createSignedMediaUrl(input.videoAssetId);
  const caption = buildCaptionWithHashtags(input.caption, input.hashtags, 2200);

  let creationId: string;
  try {
    const createRes = await axios.post<{ id?: string }>(
      `${GRAPH_BASE}/${encodeURIComponent(igUserId)}/media`,
      {
        media_type: 'REELS',
        video_url: signedVideoUrl,
        caption,
        share_to_feed: true,
        access_token: token,
      },
      { timeout: 30_000 },
    );
    if (!createRes.data.id) {
      throw new Error('Instagram did not return a media container ID.');
    }
    creationId = createRes.data.id;
  } catch (err) {
    throw new Error(`Instagram container creation failed: ${extractAxiosError(err, 'Unknown error')}`);
  }

  // Poll container status up to ~2.5 minutes until FINISHED
  const maxPolls = 30;
  let ready = false;
  for (let attempt = 0; attempt < maxPolls; attempt++) {
    await new Promise((resolve) => setTimeout(resolve, 5000));
    try {
      const statusRes = await axios.get<{ status_code?: string; status?: string }>(
        `${GRAPH_BASE}/${encodeURIComponent(creationId)}`,
        {
          params: { fields: 'status_code,status', access_token: token },
          timeout: 15_000,
        },
      );
      const code = statusRes.data.status_code;
      if (code === 'FINISHED') {
        ready = true;
        break;
      }
      if (code === 'ERROR' || code === 'EXPIRED') {
        throw new Error(statusRes.data.status || `Instagram media container entered state ${code}.`);
      }
    } catch (err) {
      const message = extractAxiosError(err, 'Status check failed');
      if (message.includes('ERROR') || message.includes('EXPIRED')) {
        throw new Error(message);
      }
      // Continue polling on transient network blips
    }
  }

  if (!ready) {
    throw new Error('Instagram Reel processing timed out before reaching FINISHED status.');
  }

  try {
    const publishRes = await axios.post<{ id?: string }>(
      `${GRAPH_BASE}/${encodeURIComponent(igUserId)}/media_publish`,
      {
        creation_id: creationId,
        access_token: token,
      },
      { timeout: 30_000 },
    );
    const postId = publishRes.data.id;
    if (!postId) {
      throw new Error('Instagram publish completed without returning a media ID.');
    }
    let permalink: string | undefined;
    try {
      const metaRes = await axios.get<{ permalink?: string }>(
        `${GRAPH_BASE}/${encodeURIComponent(postId)}`,
        { params: { fields: 'permalink', access_token: token }, timeout: 10_000 },
      );
      permalink = metaRes.data.permalink;
    } catch {
      // Optional metadata lookup
    }
    return {
      platformPostId: postId,
      platformPostUrl: permalink,
    };
  } catch (err) {
    throw new Error(`Instagram publish failed: ${extractAxiosError(err, 'Unknown error')}`);
  }
}

async function publishToFacebookPage(
  input: PublishInput,
  connection: StoredConnection,
): Promise<PublishResult> {
  const safePath = assertSafeStoragePath(input.storagePath);
  const pageId = connection.platformAccountId;
  const pageToken = connection.accessToken;
  const endpoint = `${GRAPH_VIDEO_BASE}/${encodeURIComponent(pageId)}/videos`;
  const description = buildCaptionWithHashtags(input.caption, input.hashtags, 2200);
  const title = (input.title?.trim() || input.fileName.replace(/\.[^.]+$/, '')).slice(0, 120);

  // Phase 1: Start resumable upload session
  let uploadSessionId: string;
  let startOffset = 0;
  let endOffset = input.sizeBytes;
  try {
    const startForm = new FormData();
    startForm.append('upload_phase', 'start');
    startForm.append('file_size', String(input.sizeBytes));
    startForm.append('access_token', pageToken);

    const startRes = await axios.post<{
      upload_session_id?: string;
      start_offset?: string;
      end_offset?: string;
    }>(endpoint, startForm, {
      headers: startForm.getHeaders(),
      timeout: 30_000,
    });

    if (!startRes.data.upload_session_id) {
      throw new Error('Facebook did not return an upload_session_id.');
    }
    uploadSessionId = startRes.data.upload_session_id;
    startOffset = Number(startRes.data.start_offset ?? 0);
    endOffset = Number(startRes.data.end_offset ?? input.sizeBytes);
  } catch (err) {
    throw new Error(`Facebook upload start failed: ${extractAxiosError(err, 'Unknown error')}`);
  }

  // Phase 2: Transfer chunks sequentially
  const fd = fs.openSync(safePath, 'r');
  try {
    while (startOffset < endOffset) {
      const chunkLen = endOffset - startOffset;
      const buffer = Buffer.alloc(chunkLen);
      fs.readSync(fd, buffer, 0, chunkLen, startOffset);

      const transferForm = new FormData();
      transferForm.append('upload_phase', 'transfer');
      transferForm.append('upload_session_id', uploadSessionId);
      transferForm.append('start_offset', String(startOffset));
      transferForm.append('access_token', pageToken);
      transferForm.append('video_file_chunk', buffer, {
        filename: input.fileName,
        contentType: input.mimeType,
      });

      const transferRes = await axios.post<{ start_offset?: string; end_offset?: string }>(
        endpoint,
        transferForm,
        {
          headers: transferForm.getHeaders(),
          maxBodyLength: Infinity,
          maxContentLength: Infinity,
          timeout: 120_000,
        },
      );

      const nextStart = Number(transferRes.data.start_offset ?? endOffset);
      const nextEnd = Number(transferRes.data.end_offset ?? input.sizeBytes);
      if (nextStart === startOffset && nextEnd === endOffset) {
        break;
      }
      startOffset = nextStart;
      endOffset = nextEnd;
    }
  } catch (err) {
    throw new Error(`Facebook upload transfer failed: ${extractAxiosError(err, 'Unknown error')}`);
  } finally {
    fs.closeSync(fd);
  }

  // Phase 3: Finish and publish
  try {
    const finishForm = new FormData();
    finishForm.append('upload_phase', 'finish');
    finishForm.append('upload_session_id', uploadSessionId);
    finishForm.append('title', title);
    finishForm.append('description', description);
    finishForm.append('access_token', pageToken);

    const finishRes = await axios.post<{ success?: boolean; video_id?: string; id?: string }>(
      endpoint,
      finishForm,
      {
        headers: finishForm.getHeaders(),
        timeout: 60_000,
      },
    );

    const postId = finishRes.data.video_id || finishRes.data.id || uploadSessionId;
    return {
      platformPostId: postId,
      platformPostUrl: `https://www.facebook.com/${pageId}/videos/${postId}`,
    };
  } catch (err) {
    throw new Error(`Facebook publish finish failed: ${extractAxiosError(err, 'Unknown error')}`);
  }
}

export async function publishJobToPlatform(input: PublishInput): Promise<PublishResult> {
  const connection = await getConnection(input.userId, input.platform);
  if (input.platform === 'youtube') {
    return publishToYouTube(input, connection);
  }
  if (input.platform === 'instagram') {
    return publishToInstagramReels(input, connection);
  }
  return publishToFacebookPage(input, connection);
}
