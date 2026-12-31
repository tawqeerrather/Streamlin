import axios from 'axios';
import { Timestamp } from 'firebase-admin/firestore';
import { google } from 'googleapis';
import { decryptToken, encryptToken, timestampToIso } from './crypto.ts';
import { adminDb } from './firebaseAdmin.ts';
import { refreshPinterestToken } from './oauth/pinterest.ts';
import { refreshXToken } from './oauth/x.ts';
import { getRedirectUri } from './oauthHelpers.ts';
import type {
  AnalyticsDailyPoint,
  AnalyticsMetricStatus,
  AnalyticsPlatformSummary,
  AnalyticsPostMetric,
  AnalyticsResponse,
  Platform,
  PublishJobRecord,
} from '../src/types.ts';

const GRAPH_VERSION = 'v23.0';
const GRAPH_BASE = `https://graph.facebook.com/${GRAPH_VERSION}`;
const CACHE_TTL_MS = 2 * 60_000;

interface CacheEntry {
  expiresAt: number;
  payload: AnalyticsResponse;
}

const analyticsCache = new Map<string, CacheEntry>();

interface RawConnection {
  platform: Platform;
  accessToken: string;
  refreshToken: string | null;
  expiresAt: string | null;
  platformAccountName: string;
  scopesGranted: string[];
}

interface RawPostMetric {
  views: number;
  likes: number;
  comments: number;
  shares: number;
  available: boolean;
}

function calcEngagementRate(views: number, likes: number, comments: number, shares: number): number {
  if (views <= 0) return 0;
  return Number((((likes + comments + shares) / views) * 100).toFixed(2));
}

function toDayKey(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function getPublishedAtIso(job: PublishJobRecord): string {
  const history = job.statusHistory || [];
  for (let i = history.length - 1; i >= 0; i--) {
    if (history[i].status === 'published' && history[i].timestamp) {
      return history[i].timestamp;
    }
  }
  return job.updatedAt || job.scheduledAt || job.createdAt;
}

function extractErrorText(err: unknown, fallback: string): string {
  if (axios.isAxiosError(err)) {
    const data = err.response?.data as
      | { error?: { message?: string }; message?: string; detail?: string }
      | undefined;
    return data?.error?.message || data?.message || data?.detail || err.message || fallback;
  }
  return err instanceof Error ? err.message : fallback;
}

async function fetchYouTubeMetrics(
  userId: string,
  conn: RawConnection,
  postIds: string[],
): Promise<{ metrics: Map<string, RawPostMetric>; status: AnalyticsMetricStatus; note?: string }> {
  const clientId = process.env['YOUTUBE_CLIENT_ID'];
  const clientSecret = process.env['YOUTUBE_CLIENT_SECRET'];
  if (!clientId || !clientSecret) {
    return {
      metrics: new Map(),
      status: 'error',
      note: 'YouTube OAuth credentials are not configured on the server.',
    };
  }

  const oauth2Client = new google.auth.OAuth2(clientId, clientSecret, getRedirectUri('youtube'));
  oauth2Client.setCredentials({
    access_token: conn.accessToken,
    refresh_token: conn.refreshToken || undefined,
    expiry_date: conn.expiresAt ? new Date(conn.expiresAt).getTime() : undefined,
  });

  const expiresMs = conn.expiresAt ? new Date(conn.expiresAt).getTime() : 0;
  if (conn.refreshToken && expiresMs > 0 && expiresMs - Date.now() < 120_000) {
    try {
      const refreshed = await oauth2Client.refreshAccessToken();
      const creds = refreshed.credentials;
      if (creds.access_token && adminDb) {
        oauth2Client.setCredentials(creds);
        const nextRefresh = creds.refresh_token || conn.refreshToken;
        await adminDb
          .collection('socialConnections')
          .doc(`${userId}_youtube`)
          .update({
            accessToken: encryptToken(creds.access_token),
            refreshToken: nextRefresh ? encryptToken(nextRefresh) : null,
            expiresAt: creds.expiry_date ? Timestamp.fromDate(new Date(creds.expiry_date)) : null,
            updatedAt: Timestamp.now(),
          });
      }
    } catch {
      // Proceed and let the videos.list call report the real auth failure if expired
    }
  }

  const youtube = google.youtube({ version: 'v3', auth: oauth2Client });
  const metrics = new Map<string, RawPostMetric>();

  for (let i = 0; i < postIds.length; i += 50) {
    const chunk = postIds.slice(i, i + 50);
    const res = await youtube.videos.list({
      part: ['statistics'],
      id: chunk,
    });
    for (const item of res.data.items || []) {
      if (!item.id) continue;
      const stats = item.statistics;
      metrics.set(item.id, {
        views: Number(stats?.viewCount || 0),
        likes: Number(stats?.likeCount || 0),
        comments: Number(stats?.commentCount || 0),
        shares: 0,
        available: true,
      });
    }
  }

  return { metrics, status: 'live' };
}

async function fetchInstagramMetrics(
  conn: RawConnection,
  postIds: string[],
): Promise<{ metrics: Map<string, RawPostMetric>; status: AnalyticsMetricStatus; note?: string }> {
  const metrics = new Map<string, RawPostMetric>();
  let anyInsights = false;
  let hadError: string | null = null;

  for (const postId of postIds.slice(0, 30)) {
    try {
      const insightsRes = await axios.get<{
        data?: Array<{ name?: string; values?: Array<{ value?: number }> }>;
      }>(`${GRAPH_BASE}/${encodeURIComponent(postId)}/insights`, {
        params: { metric: 'views,likes,comments,shares', access_token: conn.accessToken },
        timeout: 12_000,
      });
      const entry: RawPostMetric = { views: 0, likes: 0, comments: 0, shares: 0, available: true };
      for (const m of insightsRes.data.data || []) {
        const val = Number(m.values?.[0]?.value || 0);
        if (m.name === 'views') entry.views = val;
        else if (m.name === 'likes') entry.likes = val;
        else if (m.name === 'comments') entry.comments = val;
        else if (m.name === 'shares') entry.shares = val;
      }
      metrics.set(postId, entry);
      anyInsights = true;
    } catch {
      try {
        const basicRes = await axios.get<{ like_count?: number; comments_count?: number }>(
          `${GRAPH_BASE}/${encodeURIComponent(postId)}`,
          {
            params: { fields: 'like_count,comments_count', access_token: conn.accessToken },
            timeout: 12_000,
          },
        );
        metrics.set(postId, {
          views: 0,
          likes: Number(basicRes.data.like_count || 0),
          comments: Number(basicRes.data.comments_count || 0),
          shares: 0,
          available: true,
        });
      } catch (err) {
        hadError = extractErrorText(err, 'Unable to read Instagram insights.');
      }
    }
  }

  if (metrics.size === 0 && hadError) {
    return { metrics, status: 'error', note: hadError };
  }
  return {
    metrics,
    status: 'live',
    note: anyInsights
      ? undefined
      : 'Showing likes and comments (Meta Insights unavailable for these Reels).',
  };
}

async function fetchFacebookMetrics(
  conn: RawConnection,
  postIds: string[],
): Promise<{ metrics: Map<string, RawPostMetric>; status: AnalyticsMetricStatus; note?: string }> {
  const metrics = new Map<string, RawPostMetric>();
  let hadError: string | null = null;

  for (const postId of postIds.slice(0, 30)) {
    try {
      const res = await axios.get<{
        views?: number;
        likes?: { summary?: { total_count?: number } };
        comments?: { summary?: { total_count?: number } };
      }>(`${GRAPH_BASE}/${encodeURIComponent(postId)}`, {
        params: {
          fields: 'views,likes.summary(true),comments.summary(true)',
          access_token: conn.accessToken,
        },
        timeout: 12_000,
      });
      metrics.set(postId, {
        views: Number(res.data.views || 0),
        likes: Number(res.data.likes?.summary?.total_count || 0),
        comments: Number(res.data.comments?.summary?.total_count || 0),
        shares: 0,
        available: true,
      });
    } catch (err) {
      hadError = extractErrorText(err, 'Unable to read Facebook metrics.');
    }
  }

  if (metrics.size === 0 && hadError) {
    return { metrics, status: 'error', note: hadError };
  }
  return { metrics, status: 'live' };
}

async function fetchXMetrics(
  userId: string,
  conn: RawConnection,
  postIds: string[],
): Promise<{ metrics: Map<string, RawPostMetric>; status: AnalyticsMetricStatus; note?: string }> {
  let token = conn.accessToken;
  const expiresMs = conn.expiresAt ? new Date(conn.expiresAt).getTime() : 0;
  if (conn.refreshToken && expiresMs > 0 && expiresMs - Date.now() < 120_000) {
    try {
      const refreshed = await refreshXToken(conn.refreshToken);
      token = refreshed.accessToken;
      if (adminDb) {
        await adminDb
          .collection('socialConnections')
          .doc(`${userId}_x`)
          .update({
            accessToken: encryptToken(refreshed.accessToken),
            refreshToken: encryptToken(refreshed.refreshToken),
            expiresAt: refreshed.expiresAt ? Timestamp.fromDate(refreshed.expiresAt) : null,
            updatedAt: Timestamp.now(),
          });
      }
    } catch {
      // Let API call surface real auth status
    }
  }

  const metrics = new Map<string, RawPostMetric>();
  for (let i = 0; i < postIds.length; i += 100) {
    const chunk = postIds.slice(i, i + 100);
    const res = await axios.get<{
      data?: Array<{
        id?: string;
        public_metrics?: {
          impression_count?: number;
          like_count?: number;
          reply_count?: number;
          retweet_count?: number;
          quote_count?: number;
        };
      }>;
    }>('https://api.x.com/2/tweets', {
      headers: { Authorization: `Bearer ${token}` },
      params: {
        ids: chunk.join(','),
        'tweet.fields': 'public_metrics',
      },
      timeout: 15_000,
    });
    for (const item of res.data.data || []) {
      if (!item.id || !item.public_metrics) continue;
      const pm = item.public_metrics;
      metrics.set(item.id, {
        views: Number(pm.impression_count || 0),
        likes: Number(pm.like_count || 0),
        comments: Number(pm.reply_count || 0),
        shares: Number(pm.retweet_count || 0) + Number(pm.quote_count || 0),
        available: true,
      });
    }
  }

  return { metrics, status: 'live' };
}

async function fetchPinterestMetrics(
  userId: string,
  conn: RawConnection,
  postIds: string[],
): Promise<{ metrics: Map<string, RawPostMetric>; status: AnalyticsMetricStatus; note?: string }> {
  let token = conn.accessToken;
  const expiresMs = conn.expiresAt ? new Date(conn.expiresAt).getTime() : 0;
  if (conn.refreshToken && expiresMs > 0 && expiresMs - Date.now() < 120_000) {
    try {
      const refreshed = await refreshPinterestToken(conn.refreshToken);
      token = refreshed.accessToken;
      if (adminDb) {
        await adminDb
          .collection('socialConnections')
          .doc(`${userId}_pinterest`)
          .update({
            accessToken: encryptToken(refreshed.accessToken),
            refreshToken: encryptToken(refreshed.refreshToken),
            expiresAt: refreshed.expiresAt ? Timestamp.fromDate(refreshed.expiresAt) : null,
            updatedAt: Timestamp.now(),
          });
      }
    } catch {
      // Let call report real status
    }
  }

  const metrics = new Map<string, RawPostMetric>();
  let hadError: string | null = null;
  for (const postId of postIds.slice(0, 20)) {
    try {
      const res = await axios.get<{
        pin_metrics?: {
          all_time?: {
            impression?: number;
            save?: number;
            pin_click?: number;
            reaction?: number;
            comment?: number;
          };
        };
      }>(`https://api.pinterest.com/v5/pins/${encodeURIComponent(postId)}`, {
        headers: { Authorization: `Bearer ${token}` },
        params: { pin_metrics: true },
        timeout: 12_000,
      });
      const allTime = res.data.pin_metrics?.all_time;
      if (allTime) {
        metrics.set(postId, {
          views: Number(allTime.impression || 0),
          likes: Number(allTime.reaction || allTime.save || 0),
          comments: Number(allTime.comment || 0),
          shares: Number(allTime.save || 0),
          available: true,
        });
      }
    } catch (err) {
      hadError = extractErrorText(err, 'Unable to read Pinterest Pin metrics.');
    }
  }

  if (metrics.size === 0) {
    return {
      metrics,
      status: hadError ? 'error' : 'unsupported',
      note: hadError || 'Pinterest Business pin metrics were not returned for these posts.',
    };
  }
  return { metrics, status: 'live' };
}

async function fetchTikTokMetrics(
  conn: RawConnection,
  postIds: string[],
): Promise<{ metrics: Map<string, RawPostMetric>; status: AnalyticsMetricStatus; note?: string }> {
  if (!conn.scopesGranted.includes('video.list')) {
    return {
      metrics: new Map(),
      status: 'scope_required',
      note: 'Requires the TikTok video.list scope to fetch live views and likes.',
    };
  }

  const metrics = new Map<string, RawPostMetric>();
  for (let i = 0; i < postIds.length; i += 20) {
    const chunk = postIds.slice(i, i + 20);
    const res = await axios.post<{
      data?: {
        videos?: Array<{
          id?: string;
          view_count?: number;
          like_count?: number;
          comment_count?: number;
          share_count?: number;
        }>;
      };
    }>(
      'https://open.tiktokapis.com/v2/video/query/',
      { filters: { video_ids: chunk } },
      {
        headers: {
          Authorization: `Bearer ${conn.accessToken}`,
          'Content-Type': 'application/json',
        },
        params: { fields: 'id,view_count,like_count,comment_count,share_count' },
        timeout: 15_000,
      },
    );
    for (const v of res.data.data?.videos || []) {
      if (!v.id) continue;
      metrics.set(v.id, {
        views: Number(v.view_count || 0),
        likes: Number(v.like_count || 0),
        comments: Number(v.comment_count || 0),
        shares: Number(v.share_count || 0),
        available: true,
      });
    }
  }
  return { metrics, status: 'live' };
}

async function fetchThreadsMetrics(
  conn: RawConnection,
  postIds: string[],
): Promise<{ metrics: Map<string, RawPostMetric>; status: AnalyticsMetricStatus; note?: string }> {
  if (!conn.scopesGranted.includes('threads_manage_insights')) {
    return {
      metrics: new Map(),
      status: 'scope_required',
      note: 'Requires the threads_manage_insights scope to fetch live views and likes.',
    };
  }

  const metrics = new Map<string, RawPostMetric>();
  for (const postId of postIds.slice(0, 25)) {
    const res = await axios.get<{
      data?: Array<{ name?: string; values?: Array<{ value?: number }> }>;
    }>(`https://graph.threads.net/v1.0/${encodeURIComponent(postId)}/insights`, {
      params: { metric: 'views,likes,replies,reposts', access_token: conn.accessToken },
      timeout: 12_000,
    });
    const entry: RawPostMetric = { views: 0, likes: 0, comments: 0, shares: 0, available: true };
    for (const m of res.data.data || []) {
      const val = Number(m.values?.[0]?.value || 0);
      if (m.name === 'views') entry.views = val;
      else if (m.name === 'likes') entry.likes = val;
      else if (m.name === 'replies') entry.comments = val;
      else if (m.name === 'reposts') entry.shares = val;
    }
    metrics.set(postId, entry);
  }
  return { metrics, status: 'live' };
}

async function fetchPlatformMetrics(
  userId: string,
  platform: Platform,
  conn: RawConnection | undefined,
  postIds: string[],
): Promise<{ metrics: Map<string, RawPostMetric>; status: AnalyticsMetricStatus; note?: string }> {
  if (postIds.length === 0) {
    if (!conn) {
      return { metrics: new Map(), status: 'no_posts', note: 'Account not connected.' };
    }
    if (platform === 'linkedin' || platform === 'snapchat') {
      return {
        metrics: new Map(),
        status: 'unsupported',
        note: `Post-level video analytics are not exposed under the current ${platform} OAuth scopes.`,
      };
    }
    if (platform === 'tiktok' && !conn.scopesGranted.includes('video.list')) {
      return {
        metrics: new Map(),
        status: 'scope_required',
        note: 'Requires the TikTok video.list scope for live views and likes.',
      };
    }
    if (platform === 'threads' && !conn.scopesGranted.includes('threads_manage_insights')) {
      return {
        metrics: new Map(),
        status: 'scope_required',
        note: 'Requires the threads_manage_insights scope for live views and likes.',
      };
    }
    return {
      metrics: new Map(),
      status: 'no_posts',
      note: 'No published posts in this time range yet.',
    };
  }

  if (!conn) {
    return {
      metrics: new Map(),
      status: 'error',
      note: 'Reconnect this platform to fetch live engagement metrics.',
    };
  }

  try {
    if (platform === 'youtube') return await fetchYouTubeMetrics(userId, conn, postIds);
    if (platform === 'instagram') return await fetchInstagramMetrics(conn, postIds);
    if (platform === 'facebook') return await fetchFacebookMetrics(conn, postIds);
    if (platform === 'x') return await fetchXMetrics(userId, conn, postIds);
    if (platform === 'pinterest') return await fetchPinterestMetrics(userId, conn, postIds);
    if (platform === 'tiktok') return await fetchTikTokMetrics(conn, postIds);
    if (platform === 'threads') return await fetchThreadsMetrics(conn, postIds);
    return {
      metrics: new Map(),
      status: 'unsupported',
      note: `Post-level video analytics are not exposed under the current ${platform} OAuth scopes.`,
    };
  } catch (err) {
    return {
      metrics: new Map(),
      status: 'error',
      note: extractErrorText(err, `Failed to fetch ${platform} metrics.`),
    };
  }
}

export async function getUserAnalytics(
  userId: string,
  options?: { days?: number; forceRefresh?: boolean },
): Promise<AnalyticsResponse> {
  const days = Math.min(90, Math.max(7, Math.round(options?.days || 30)));
  const cacheKey = `${userId}:${days}`;
  const nowMs = Date.now();

  if (!options?.forceRefresh) {
    const cached = analyticsCache.get(cacheKey);
    if (cached && cached.expiresAt > nowMs) {
      return cached.payload;
    }
  }

  if (!adminDb) {
    throw new Error('Firestore Admin SDK is not initialized.');
  }

  const cutoffMs = nowMs - (days - 1) * 86_400_000;
  const cutoffDate = new Date(cutoffMs);
  cutoffDate.setUTCHours(0, 0, 0, 0);

  const [connSnap, jobsSnap] = await Promise.all([
    adminDb.collection('socialConnections').where('userId', '==', userId).get(),
    adminDb.collection('publishJobs').where('userId', '==', userId).limit(300).get(),
  ]);

  const connectionsMap = new Map<Platform, RawConnection>();
  for (const docSnap of connSnap.docs) {
    const raw = docSnap.data() as Record<string, unknown>;
    const platform = String(raw['platform'] || '') as Platform;
    const rawToken = typeof raw['accessToken'] === 'string' ? raw['accessToken'] : '';
    if (!platform || !rawToken) continue;
    connectionsMap.set(platform, {
      platform,
      accessToken: decryptToken(rawToken),
      refreshToken:
        typeof raw['refreshToken'] === 'string' && raw['refreshToken']
          ? decryptToken(raw['refreshToken'])
          : null,
      expiresAt: timestampToIso(raw['expiresAt']),
      platformAccountName: String(raw['platformAccountName'] || ''),
      scopesGranted: Array.isArray(raw['scopesGranted']) ? raw['scopesGranted'].map(String) : [],
    });
  }

  const publishedJobs: Array<{ job: PublishJobRecord; publishedAt: string; dayKey: string }> = [];
  for (const docSnap of jobsSnap.docs) {
    const job = {
      id: docSnap.id,
      ...(docSnap.data() as Omit<PublishJobRecord, 'id'>),
    };
    if (job.status !== 'published') continue;
    const publishedAt = getPublishedAtIso(job);
    const pubMs = new Date(publishedAt).getTime();
    if (Number.isNaN(pubMs) || pubMs < cutoffDate.getTime()) continue;
    publishedJobs.push({ job, publishedAt, dayKey: toDayKey(publishedAt) });
  }

  const relevantPlatforms = new Set<Platform>();
  for (const p of connectionsMap.keys()) relevantPlatforms.add(p);
  for (const entry of publishedJobs) relevantPlatforms.add(entry.job.platform);

  const postIdsByPlatform = new Map<Platform, string[]>();
  for (const entry of publishedJobs) {
    if (!entry.job.platformPostId) continue;
    const list = postIdsByPlatform.get(entry.job.platform) || [];
    list.push(entry.job.platformPostId);
    postIdsByPlatform.set(entry.job.platform, list);
  }

  const platformResults = await Promise.all(
    Array.from(relevantPlatforms).map(async (platform) => {
      const conn = connectionsMap.get(platform);
      const postIds = Array.from(new Set(postIdsByPlatform.get(platform) || []));
      const res = await fetchPlatformMetrics(userId, platform, conn, postIds);
      return { platform, conn, res };
    }),
  );

  // Build contiguous N-day daily series
  const dailyMap = new Map<string, AnalyticsDailyPoint>();
  for (let i = 0; i < days; i++) {
    const d = new Date(cutoffDate.getTime() + i * 86_400_000);
    const key = toDayKey(d.toISOString());
    dailyMap.set(key, {
      date: key,
      label: d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }),
      views: 0,
      likes: 0,
      comments: 0,
      shares: 0,
      posts: 0,
      engagementRate: 0,
    });
  }

  const metricsByPlatform = new Map<Platform, Map<string, RawPostMetric>>();
  for (const item of platformResults) {
    metricsByPlatform.set(item.platform, item.res.metrics);
  }

  const postMetrics: AnalyticsPostMetric[] = [];
  let totalViews = 0;
  let totalLikes = 0;
  let totalComments = 0;
  let totalShares = 0;

  for (const { job, publishedAt, dayKey } of publishedJobs) {
    const pMap = metricsByPlatform.get(job.platform);
    const raw = job.platformPostId ? pMap?.get(job.platformPostId) : undefined;
    const views = raw?.views || 0;
    const likes = raw?.likes || 0;
    const comments = raw?.comments || 0;
    const shares = raw?.shares || 0;

    totalViews += views;
    totalLikes += likes;
    totalComments += comments;
    totalShares += shares;

    const bucket = dailyMap.get(dayKey);
    if (bucket) {
      bucket.posts += 1;
      bucket.views += views;
      bucket.likes += likes;
      bucket.comments += comments;
      bucket.shares += shares;
    }

    postMetrics.push({
      jobId: job.id,
      platform: job.platform,
      youtubeFormat: job.youtubeFormat,
      facebookFormat: job.facebookFormat,
      title: job.title || job.videoFileName,
      publishedAt,
      platformPostId: job.platformPostId || '',
      platformPostUrl: job.platformPostUrl || null,
      views,
      likes,
      comments,
      shares,
      engagementRate: calcEngagementRate(views, likes, comments, shares),
      metricsAvailable: Boolean(raw?.available),
    });
  }

  const dailySeries = Array.from(dailyMap.values()).map((point) => ({
    ...point,
    engagementRate: calcEngagementRate(point.views, point.likes, point.comments, point.shares),
  }));

  const platformSummaries: AnalyticsPlatformSummary[] = platformResults
    .map(({ platform, conn, res }) => {
      const pPosts = postMetrics.filter((p) => p.platform === platform);
      const views = pPosts.reduce((s, p) => s + p.views, 0);
      const likes = pPosts.reduce((s, p) => s + p.likes, 0);
      const comments = pPosts.reduce((s, p) => s + p.comments, 0);
      const shares = pPosts.reduce((s, p) => s + p.shares, 0);
      return {
        platform,
        connected: Boolean(conn),
        accountName: conn?.platformAccountName || undefined,
        postsCount: pPosts.length,
        views,
        likes,
        comments,
        shares,
        engagementRate: calcEngagementRate(views, likes, comments, shares),
        status: res.status,
        note: res.note,
      };
    })
    .sort((a, b) => b.views - a.views || b.postsCount - a.postsCount);

  postMetrics.sort(
    (a, b) =>
      b.views - a.views ||
      b.likes - a.likes ||
      new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime(),
  );

  const payload: AnalyticsResponse = {
    days,
    generatedAt: new Date().toISOString(),
    totals: {
      views: totalViews,
      likes: totalLikes,
      comments: totalComments,
      shares: totalShares,
      engagementRate: calcEngagementRate(totalViews, totalLikes, totalComments, totalShares),
      publishedPosts: publishedJobs.length,
      connectedPlatforms: connectionsMap.size,
      metricsPlatforms: platformSummaries.filter((p) => p.status === 'live').length,
    },
    dailySeries,
    platforms: platformSummaries,
    posts: postMetrics.slice(0, 25),
  };

  analyticsCache.set(cacheKey, {
    expiresAt: nowMs + CACHE_TTL_MS,
    payload,
  });

  return payload;
}
