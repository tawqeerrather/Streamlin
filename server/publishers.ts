import fs from 'node:fs';
import path from 'node:path';
import axios from 'axios';
import FormData from 'form-data';
import { Timestamp } from 'firebase-admin/firestore';
import { google } from 'googleapis';
import { decryptToken, encryptToken, timestampToIso } from './crypto.ts';
import { adminDb } from './firebaseAdmin.ts';
import { refreshPinterestToken } from './oauth/pinterest.ts';
import { refreshTikTokToken } from './oauth/tiktok.ts';
import { refreshXToken } from './oauth/x.ts';
import { createSignedMediaUrl, getRedirectUri } from './oauthHelpers.ts';
import type { FacebookFormat, Platform, YouTubeFormat } from '../src/types.ts';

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
  facebookFormat?: FacebookFormat;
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
  let containerFailure: string | null = null;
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
        containerFailure =
          statusRes.data.status || `Instagram media container entered state ${code}.`;
        break;
      }
    } catch {
      // Continue polling on transient network blips
    }
  }

  if (containerFailure) {
    throw new Error(containerFailure);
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
      let totalRead = 0;
      while (totalRead < chunkLen) {
        const bytesRead = fs.readSync(
          fd,
          buffer,
          totalRead,
          chunkLen - totalRead,
          startOffset + totalRead,
        );
        if (bytesRead === 0) break;
        totalRead += bytesRead;
      }
      if (totalRead === 0) break;
      const chunkPayload = totalRead === chunkLen ? buffer : buffer.subarray(0, totalRead);

      const transferForm = new FormData();
      transferForm.append('upload_phase', 'transfer');
      transferForm.append('upload_session_id', uploadSessionId);
      transferForm.append('start_offset', String(startOffset));
      transferForm.append('access_token', pageToken);
      transferForm.append('video_file_chunk', chunkPayload, {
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

async function publishToFacebookReels(
  input: PublishInput,
  connection: StoredConnection,
): Promise<PublishResult> {
  const safePath = assertSafeStoragePath(input.storagePath);
  const pageId = connection.platformAccountId;
  const pageToken = connection.accessToken;
  const endpoint = `${GRAPH_BASE}/${encodeURIComponent(pageId)}/video_reels`;
  const description = buildCaptionWithHashtags(input.caption, input.hashtags, 2200);

  // Phase 1: Initialize Reels upload session
  let videoId: string;
  let uploadUrl: string;
  try {
    const startRes = await axios.post<{ video_id?: string; upload_url?: string }>(
      endpoint,
      {
        upload_phase: 'start',
        access_token: pageToken,
      },
      { timeout: 30_000 },
    );
    if (!startRes.data.video_id) {
      throw new Error('Facebook Reels did not return a video_id.');
    }
    videoId = startRes.data.video_id;
    uploadUrl =
      startRes.data.upload_url ||
      `https://rupload.facebook.com/video-upload/${GRAPH_VERSION}/${encodeURIComponent(videoId)}`;

    const parsedUpload = new URL(uploadUrl);
    if (
      parsedUpload.protocol !== 'https:' ||
      !(
        parsedUpload.hostname === 'rupload.facebook.com' ||
        parsedUpload.hostname.endsWith('.facebook.com')
      )
    ) {
      throw new Error('Facebook Reels returned an unexpected upload URL.');
    }
  } catch (err) {
    throw new Error(`Facebook Reels upload start failed: ${extractAxiosError(err, 'Unknown error')}`);
  }

  // Phase 2: Stream video binary to Meta rupload endpoint
  try {
    await axios.post(uploadUrl, fs.createReadStream(safePath), {
      headers: {
        Authorization: `OAuth ${pageToken}`,
        offset: '0',
        file_size: String(input.sizeBytes),
        'Content-Type': 'application/octet-stream',
      },
      maxBodyLength: Infinity,
      maxContentLength: Infinity,
      timeout: 180_000,
    });
  } catch (err) {
    throw new Error(`Facebook Reels video transfer failed: ${extractAxiosError(err, 'Unknown error')}`);
  }

  // Phase 3: Finish and publish Reel
  try {
    const finishRes = await axios.post<{ success?: boolean; post_id?: string; message?: string }>(
      endpoint,
      {
        upload_phase: 'finish',
        video_id: videoId,
        video_state: 'PUBLISHED',
        description,
        access_token: pageToken,
      },
      { timeout: 60_000 },
    );
    if (finishRes.data.success === false) {
      throw new Error(finishRes.data.message || 'Facebook Reels rejected the publish request.');
    }
    const postId = finishRes.data.post_id || videoId;
    return {
      platformPostId: postId,
      platformPostUrl: `https://www.facebook.com/reel/${encodeURIComponent(videoId)}/`,
    };
  } catch (err) {
    throw new Error(`Facebook Reels publish finish failed: ${extractAxiosError(err, 'Unknown error')}`);
  }
}

async function publishToTikTok(
  input: PublishInput,
  connection: StoredConnection,
): Promise<PublishResult> {
  const safePath = assertSafeStoragePath(input.storagePath);
  let token = connection.accessToken;

  // Refresh TikTok access token if expiring within 2 minutes
  const expiresMs = connection.expiresAt ? new Date(connection.expiresAt).getTime() : 0;
  if (connection.refreshToken && expiresMs > 0 && expiresMs - Date.now() < 120_000) {
    const refreshed = await refreshTikTokToken(connection.refreshToken);
    token = refreshed.accessToken;
    if (adminDb) {
      await adminDb
        .collection('socialConnections')
        .doc(`${input.userId}_tiktok`)
        .update({
          accessToken: encryptToken(refreshed.accessToken),
          refreshToken: encryptToken(refreshed.refreshToken),
          expiresAt: refreshed.expiresAt ? Timestamp.fromDate(refreshed.expiresAt) : null,
          updatedAt: Timestamp.now(),
        });
    }
  }

  const title = buildCaptionWithHashtags(input.caption, input.hashtags, 2200);
  const chunkSize = Math.min(input.sizeBytes, 10 * 1024 * 1024);
  const totalChunkCount = Math.max(1, Math.ceil(input.sizeBytes / chunkSize));

  let publishId: string;
  let uploadUrl: string;
  try {
    const initRes = await axios.post<{
      data?: { publish_id?: string; upload_url?: string };
      error?: { code?: string; message?: string };
    }>(
      'https://open.tiktokapis.com/v2/post/publish/video/init/',
      {
        post_info: {
          title,
          privacy_level: 'SELF_ONLY',
          disable_duet: false,
          disable_comment: false,
          disable_stitch: false,
        },
        source_info: {
          source: 'FILE_UPLOAD',
          video_size: input.sizeBytes,
          chunk_size: chunkSize,
          total_chunk_count: totalChunkCount,
        },
      },
      {
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json; charset=UTF-8',
        },
        timeout: 30_000,
      },
    );
    if (!initRes.data.data?.publish_id || !initRes.data.data?.upload_url) {
      throw new Error(initRes.data.error?.message || 'TikTok did not return an upload URL.');
    }
    publishId = initRes.data.data.publish_id;
    uploadUrl = initRes.data.data.upload_url;
  } catch (err) {
    throw new Error(`TikTok upload init failed: ${extractAxiosError(err, 'Unknown error')}`);
  }

  const fd = fs.openSync(safePath, 'r');
  try {
    let offset = 0;
    while (offset < input.sizeBytes) {
      const length = Math.min(chunkSize, input.sizeBytes - offset);
      const buffer = Buffer.alloc(length);
      let read = 0;
      while (read < length) {
        const n = fs.readSync(fd, buffer, read, length - read, offset + read);
        if (n === 0) break;
        read += n;
      }
      if (read === 0) break;
      const chunk = read === length ? buffer : buffer.subarray(0, read);
      const endByte = offset + chunk.length - 1;

      await axios.put(uploadUrl, chunk, {
        headers: {
          'Content-Type': input.mimeType,
          'Content-Length': String(chunk.length),
          'Content-Range': `bytes ${offset}-${endByte}/${input.sizeBytes}`,
        },
        maxBodyLength: Infinity,
        maxContentLength: Infinity,
        timeout: 120_000,
      });
      offset += chunk.length;
    }
  } catch (err) {
    throw new Error(`TikTok video upload failed: ${extractAxiosError(err, 'Unknown error')}`);
  } finally {
    fs.closeSync(fd);
  }

  return {
    platformPostId: publishId,
  };
}

async function publishToLinkedIn(
  input: PublishInput,
  connection: StoredConnection,
): Promise<PublishResult> {
  const safePath = assertSafeStoragePath(input.storagePath);
  const token = connection.accessToken;
  const authorUrn = `urn:li:person:${connection.platformAccountId}`;
  const commentary = buildCaptionWithHashtags(input.caption, input.hashtags, 2200);
  const restHeaders = {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
    'LinkedIn-Version': '202501',
    'X-Restli-Protocol-Version': '2.0.0',
  };

  let videoUrn: string;
  let uploadUrl: string;
  try {
    const initRes = await axios.post<{
      value?: {
        video?: string;
        uploadInstructions?: Array<{ uploadUrl?: string; firstByte?: number; lastByte?: number }>;
      };
    }>(
      'https://api.linkedin.com/rest/videos?action=initializeUpload',
      {
        initializeUploadRequest: {
          owner: authorUrn,
          fileSizeBytes: input.sizeBytes,
          uploadCaptions: false,
          uploadThumbnail: false,
        },
      },
      { headers: restHeaders, timeout: 30_000 },
    );

    const instructions = initRes.data.value?.uploadInstructions || [];
    const first = instructions[0];
    if (!initRes.data.value?.video || !first?.uploadUrl) {
      throw new Error('LinkedIn did not return video upload instructions.');
    }
    videoUrn = initRes.data.value.video;
    uploadUrl = first.uploadUrl;

    const uploadedPartIds: string[] = [];
    const fd = fs.openSync(safePath, 'r');
    try {
      for (const part of instructions) {
        if (!part.uploadUrl) continue;
        const start = part.firstByte ?? 0;
        const end = part.lastByte ?? input.sizeBytes - 1;
        const length = Math.max(0, end - start + 1);
        const buffer = Buffer.alloc(length);
        let totalRead = 0;
        while (totalRead < length) {
          const n = fs.readSync(fd, buffer, totalRead, length - totalRead, start + totalRead);
          if (n === 0) break;
          totalRead += n;
        }
        const chunk = totalRead === length ? buffer : buffer.subarray(0, totalRead);
        const putRes = await axios.put(part.uploadUrl || uploadUrl, chunk, {
          headers: { 'Content-Type': 'application/octet-stream' },
          maxBodyLength: Infinity,
          maxContentLength: Infinity,
          timeout: 120_000,
        });
        const etag = putRes.headers?.['etag'];
        if (typeof etag === 'string' && etag) {
          uploadedPartIds.push(etag);
        }
      }
    } finally {
      fs.closeSync(fd);
    }

    await axios.post(
      'https://api.linkedin.com/rest/videos?action=finalizeUpload',
      {
        finalizeUploadRequest: {
          video: videoUrn,
          uploadToken: '',
          uploadedPartIds,
        },
      },
      { headers: restHeaders, timeout: 30_000 },
    );
  } catch (err) {
    throw new Error(`LinkedIn video upload failed: ${extractAxiosError(err, 'Unknown error')}`);
  }

  try {
    const postRes = await axios.post(
      'https://api.linkedin.com/rest/posts',
      {
        author: authorUrn,
        commentary,
        visibility: 'PUBLIC',
        distribution: {
          feedDistribution: 'MAIN_FEED',
          targetEntities: [],
          thirdPartyDistributionChannels: [],
        },
        content: {
          media: {
            title: (input.title?.trim() || input.fileName.replace(/\.[^.]+$/, '')).slice(0, 120),
            id: videoUrn,
          },
        },
        lifecycleState: 'PUBLISHED',
        isReshareDisabledByAuthor: false,
      },
      { headers: restHeaders, timeout: 30_000 },
    );

    const postId = String(postRes.headers?.['x-restli-id'] || videoUrn);
    return {
      platformPostId: postId,
      platformPostUrl: postId.startsWith('urn:li:')
        ? `https://www.linkedin.com/feed/update/${encodeURIComponent(postId)}/`
        : undefined,
    };
  } catch (err) {
    throw new Error(`LinkedIn post publish failed: ${extractAxiosError(err, 'Unknown error')}`);
  }
}

async function publishToX(
  input: PublishInput,
  connection: StoredConnection,
): Promise<PublishResult> {
  const safePath = assertSafeStoragePath(input.storagePath);
  let token = connection.accessToken;

  const expiresMs = connection.expiresAt ? new Date(connection.expiresAt).getTime() : 0;
  if (connection.refreshToken && expiresMs > 0 && expiresMs - Date.now() < 120_000) {
    const refreshed = await refreshXToken(connection.refreshToken);
    token = refreshed.accessToken;
    if (adminDb) {
      await adminDb
        .collection('socialConnections')
        .doc(`${input.userId}_x`)
        .update({
          accessToken: encryptToken(refreshed.accessToken),
          refreshToken: encryptToken(refreshed.refreshToken),
          expiresAt: refreshed.expiresAt ? Timestamp.fromDate(refreshed.expiresAt) : null,
          updatedAt: Timestamp.now(),
        });
    }
  }

  const authHeaders = { Authorization: `Bearer ${token}` };
  let mediaId: string;
  try {
    const initRes = await axios.post<{ data?: { id?: string } }>(
      'https://api.x.com/2/media/upload/initialize',
      {
        media_type: input.mimeType,
        total_bytes: input.sizeBytes,
        media_category: 'tweet_video',
      },
      {
        headers: { ...authHeaders, 'Content-Type': 'application/json' },
        timeout: 30_000,
      },
    );
    if (!initRes.data.data?.id) {
      throw new Error('X did not return a media upload ID.');
    }
    mediaId = initRes.data.data.id;

    const chunkSize = 4 * 1024 * 1024;
    const fd = fs.openSync(safePath, 'r');
    try {
      let segmentIndex = 0;
      let offset = 0;
      while (offset < input.sizeBytes) {
        const len = Math.min(chunkSize, input.sizeBytes - offset);
        const buffer = Buffer.alloc(len);
        let read = 0;
        while (read < len) {
          const n = fs.readSync(fd, buffer, read, len - read, offset + read);
          if (n === 0) break;
          read += n;
        }
        if (read === 0) break;
        const chunk = read === len ? buffer : buffer.subarray(0, read);

        const form = new FormData();
        form.append('segment_index', String(segmentIndex));
        form.append('media', chunk, { filename: input.fileName, contentType: input.mimeType });

        await axios.post(`https://api.x.com/2/media/upload/${encodeURIComponent(mediaId)}/append`, form, {
          headers: { ...authHeaders, ...form.getHeaders() },
          maxBodyLength: Infinity,
          maxContentLength: Infinity,
          timeout: 120_000,
        });
        segmentIndex += 1;
        offset += chunk.length;
      }
    } finally {
      fs.closeSync(fd);
    }

    const finalizeRes = await axios.post<{
      data?: {
        processing_info?: {
          state?: string;
          check_after_secs?: number;
          error?: { message?: string };
        };
      };
    }>(
      `https://api.x.com/2/media/upload/${encodeURIComponent(mediaId)}/finalize`,
      {},
      { headers: authHeaders, timeout: 30_000 },
    );

    let processingInfo = finalizeRes.data?.data?.processing_info;
    let polls = 0;
    while (
      processingInfo?.state === 'pending' ||
      processingInfo?.state === 'in_progress'
    ) {
      if (polls >= 24) {
        throw new Error('X video processing timed out before publishing.');
      }
      const waitMs = Math.min(Math.max((processingInfo.check_after_secs ?? 5) * 1000, 1000), 15_000);
      await new Promise((resolve) => setTimeout(resolve, waitMs));
      const statusRes = await axios.get<{
        data?: {
          processing_info?: {
            state?: string;
            check_after_secs?: number;
            error?: { message?: string };
          };
        };
      }>('https://api.x.com/2/media/upload', {
        headers: authHeaders,
        params: { command: 'STATUS', media_id: mediaId },
        timeout: 15_000,
      });
      processingInfo = statusRes.data?.data?.processing_info;
      polls += 1;
    }
    if (processingInfo?.state === 'failed') {
      throw new Error(processingInfo.error?.message || 'X video transcoding failed.');
    }
  } catch (err) {
    throw new Error(`X media upload failed: ${extractAxiosError(err, 'Unknown error')}`);
  }

  try {
    const text = buildCaptionWithHashtags(input.caption, input.hashtags, 280);
    const tweetRes = await axios.post<{ data?: { id?: string } }>(
      'https://api.x.com/2/tweets',
      {
        text,
        media: { media_ids: [mediaId] },
      },
      {
        headers: { ...authHeaders, 'Content-Type': 'application/json' },
        timeout: 30_000,
      },
    );
    const postId = tweetRes.data.data?.id;
    if (!postId) {
      throw new Error('X did not return a published post ID.');
    }
    const handle = connection.platformAccountName.replace(/^@/, '');
    return {
      platformPostId: postId,
      platformPostUrl: handle ? `https://x.com/${handle}/status/${postId}` : `https://x.com/i/web/status/${postId}`,
    };
  } catch (err) {
    throw new Error(`X post publish failed: ${extractAxiosError(err, 'Unknown error')}`);
  }
}

async function publishToPinterest(
  input: PublishInput,
  connection: StoredConnection,
): Promise<PublishResult> {
  assertSafeStoragePath(input.storagePath);
  let token = connection.accessToken;

  const expiresMs = connection.expiresAt ? new Date(connection.expiresAt).getTime() : 0;
  if (connection.refreshToken && expiresMs > 0 && expiresMs - Date.now() < 120_000) {
    const refreshed = await refreshPinterestToken(connection.refreshToken);
    token = refreshed.accessToken;
    if (adminDb) {
      await adminDb
        .collection('socialConnections')
        .doc(`${input.userId}_pinterest`)
        .update({
          accessToken: encryptToken(refreshed.accessToken),
          refreshToken: encryptToken(refreshed.refreshToken),
          expiresAt: refreshed.expiresAt ? Timestamp.fromDate(refreshed.expiresAt) : null,
          updatedAt: Timestamp.now(),
        });
    }
  }

  const headers = {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
  };

  let boardId: string;
  try {
    const boardsRes = await axios.get<{ items?: Array<{ id?: string }> }>(
      'https://api.pinterest.com/v5/boards',
      { headers, params: { page_size: 1 }, timeout: 15_000 },
    );
    boardId = boardsRes.data.items?.[0]?.id || '';
    if (!boardId) {
      throw new Error('Create at least one Pinterest board before publishing a Video Pin.');
    }
  } catch (err) {
    throw new Error(`Pinterest board lookup failed: ${extractAxiosError(err, 'Unknown error')}`);
  }

  try {
    const registerRes = await axios.post<{
      media_id?: string;
      upload_url?: string;
      upload_parameters?: Record<string, string>;
    }>(
      'https://api.pinterest.com/v5/media',
      { media_type: 'video' },
      { headers, timeout: 20_000 },
    );
    const mediaId = registerRes.data.media_id;
    const uploadUrl = registerRes.data.upload_url;
    const uploadParams = registerRes.data.upload_parameters;
    if (!mediaId || !uploadUrl) {
      throw new Error('Pinterest did not return a video media upload URL.');
    }

    const safePath = assertSafeStoragePath(input.storagePath);
    const form = new FormData();
    if (uploadParams && typeof uploadParams === 'object') {
      for (const [key, value] of Object.entries(uploadParams)) {
        if (value !== undefined && value !== null) {
          form.append(key, String(value));
        }
      }
    }
    form.append('file', fs.createReadStream(safePath), {
      filename: input.fileName,
      contentType: input.mimeType,
    });
    await axios.post(uploadUrl, form, {
      headers: form.getHeaders(),
      maxBodyLength: Infinity,
      maxContentLength: Infinity,
      timeout: 120_000,
    });

    let mediaReady = false;
    for (let i = 0; i < 24; i++) {
      const statusRes = await axios.get<{ status?: string }>(
        `https://api.pinterest.com/v5/media/${encodeURIComponent(mediaId)}`,
        { headers, timeout: 15_000 },
      );
      if (statusRes.data.status === 'succeeded') {
        mediaReady = true;
        break;
      }
      if (statusRes.data.status === 'failed') {
        throw new Error('Pinterest video processing failed.');
      }
      await new Promise((resolve) => setTimeout(resolve, 5000));
    }
    if (!mediaReady) {
      throw new Error('Pinterest video processing timed out before publishing.');
    }

    const title = (input.title?.trim() || input.fileName.replace(/\.[^.]+$/, '')).slice(0, 100);
    const description = buildCaptionWithHashtags(input.caption, input.hashtags, 500);
    const pinRes = await axios.post<{ id?: string }>(
      'https://api.pinterest.com/v5/pins',
      {
        board_id: boardId,
        title,
        description,
        media_source: {
          source_type: 'video_id',
          media_id: mediaId,
        },
      },
      { headers, timeout: 30_000 },
    );

    const pinId = pinRes.data.id || mediaId;
    return {
      platformPostId: pinId,
      platformPostUrl: `https://www.pinterest.com/pin/${encodeURIComponent(pinId)}/`,
    };
  } catch (err) {
    throw new Error(`Pinterest Video Pin publish failed: ${extractAxiosError(err, 'Unknown error')}`);
  }
}

async function publishToThreads(
  input: PublishInput,
  connection: StoredConnection,
): Promise<PublishResult> {
  assertSafeStoragePath(input.storagePath);
  const userId = connection.platformAccountId;
  const token = connection.accessToken;
  const signedVideoUrl = createSignedMediaUrl(input.videoAssetId);
  const text = buildCaptionWithHashtags(input.caption, input.hashtags, 500);
  const base = `https://graph.threads.net/v1.0/${encodeURIComponent(userId)}`;

  let creationId: string;
  try {
    const createRes = await axios.post<{ id?: string }>(
      `${base}/threads`,
      {
        media_type: 'VIDEO',
        video_url: signedVideoUrl,
        text,
        access_token: token,
      },
      { timeout: 30_000 },
    );
    if (!createRes.data.id) {
      throw new Error('Threads did not return a media container ID.');
    }
    creationId = createRes.data.id;
  } catch (err) {
    throw new Error(`Threads container creation failed: ${extractAxiosError(err, 'Unknown error')}`);
  }

  let ready = false;
  let failure: string | null = null;
  for (let i = 0; i < 24; i++) {
    await new Promise((resolve) => setTimeout(resolve, 5000));
    try {
      const statusRes = await axios.get<{ status?: string; error_message?: string }>(
        `https://graph.threads.net/v1.0/${encodeURIComponent(creationId)}`,
        { params: { fields: 'status,error_message', access_token: token }, timeout: 15_000 },
      );
      if (statusRes.data.status === 'FINISHED') {
        ready = true;
        break;
      }
      if (statusRes.data.status === 'ERROR' || statusRes.data.status === 'EXPIRED') {
        failure = statusRes.data.error_message || `Threads video entered state ${statusRes.data.status}.`;
        break;
      }
    } catch {
      // Retry transient polling blips
    }
  }
  if (failure) throw new Error(failure);
  if (!ready) throw new Error('Threads video processing timed out before reaching FINISHED status.');

  try {
    const publishRes = await axios.post<{ id?: string }>(
      `${base}/threads_publish`,
      { creation_id: creationId, access_token: token },
      { timeout: 30_000 },
    );
    const postId = publishRes.data.id;
    if (!postId) throw new Error('Threads publish completed without returning a post ID.');

    let permalink: string | undefined;
    try {
      const metaRes = await axios.get<{ permalink?: string }>(
        `https://graph.threads.net/v1.0/${encodeURIComponent(postId)}`,
        { params: { fields: 'permalink', access_token: token }, timeout: 10_000 },
      );
      permalink = metaRes.data.permalink;
    } catch {
      // Optional metadata lookup
    }
    return { platformPostId: postId, platformPostUrl: permalink };
  } catch (err) {
    throw new Error(`Threads publish failed: ${extractAxiosError(err, 'Unknown error')}`);
  }
}

async function publishToSnapchat(
  input: PublishInput,
  connection: StoredConnection,
): Promise<PublishResult> {
  assertSafeStoragePath(input.storagePath);
  const safePath = assertSafeStoragePath(input.storagePath);
  const token = connection.accessToken;
  const authHeaders = { Authorization: `Bearer ${token}` };

  // Upload media asset to the creator's authorized Snapchat account
  const orgRes = await axios
    .get<{ organizations?: Array<{ organization?: { id?: string } }> }>(
      'https://adsapi.snapchat.com/v1/me/organizations',
      { headers: authHeaders, params: { with_ad_accounts: true }, timeout: 15_000 },
    )
    .catch((err) => {
      throw new Error(`Snapchat organization lookup failed: ${extractAxiosError(err, 'Unknown error')}`);
    });

  const orgId = orgRes.data.organizations?.[0]?.organization?.id;
  if (!orgId) {
    throw new Error(
      'No Snapchat Public Profile / Business organization was found for this connected account. Link a Snapchat Business account to publish via API.',
    );
  }

  const form = new FormData();
  form.append('file', fs.createReadStream(safePath), {
    filename: input.fileName,
    contentType: input.mimeType,
  });

  const mediaRes = await axios
    .post<{ media?: Array<{ media?: { id?: string } }> }>(
      `https://adsapi.snapchat.com/v1/organizations/${encodeURIComponent(orgId)}/media`,
      form,
      {
        headers: { ...authHeaders, ...form.getHeaders() },
        maxBodyLength: Infinity,
        maxContentLength: Infinity,
        timeout: 120_000,
      },
    )
    .catch((err) => {
      throw new Error(`Snapchat media upload failed: ${extractAxiosError(err, 'Unknown error')}`);
    });

  const mediaId = mediaRes.data.media?.[0]?.media?.id;
  if (!mediaId) {
    throw new Error('Snapchat upload completed without returning a media ID.');
  }
  return { platformPostId: mediaId };
}

export async function publishJobToPlatform(input: PublishInput): Promise<PublishResult> {
  const connection = await getConnection(input.userId, input.platform);
  if (input.platform === 'youtube') {
    return publishToYouTube(input, connection);
  }
  if (input.platform === 'instagram') {
    return publishToInstagramReels(input, connection);
  }
  if (input.platform === 'facebook') {
    if (input.facebookFormat === 'reels') {
      return publishToFacebookReels(input, connection);
    }
    return publishToFacebookPage(input, connection);
  }
  if (input.platform === 'tiktok') {
    return publishToTikTok(input, connection);
  }
  if (input.platform === 'linkedin') {
    return publishToLinkedIn(input, connection);
  }
  if (input.platform === 'x') {
    return publishToX(input, connection);
  }
  if (input.platform === 'pinterest') {
    return publishToPinterest(input, connection);
  }
  if (input.platform === 'threads') {
    return publishToThreads(input, connection);
  }
  return publishToSnapchat(input, connection);
}
