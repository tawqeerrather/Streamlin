import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import axios from 'axios';
import cookieParser from 'cookie-parser';
import express, { type NextFunction, type Request, type Response } from 'express';
import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import multer from 'multer';
import { createServer as createViteServer } from 'vite';
import { z } from 'zod';
import { decryptToken, encryptToken, timestampToIso } from './server/crypto.ts';
import {
  adminAuth,
  adminDb,
  formatServerFirestoreError,
} from './server/firebaseAdmin.ts';
import {
  firewallMiddleware,
  payloadFirewallMiddleware,
  securityHeadersMiddleware,
} from './server/firewall.ts';
import {
  GeminiApiError,
  generatePlatformCaptions,
  generatePlatformHashtags,
  generateTrendingTopics,
  normalizeGeminiError,
  type TrendingTopicsResponse,
} from './server/gemini.ts';
import { getUserAnalytics } from './server/analytics.ts';
import {
  FACEBOOK_SCOPES,
  consumePendingPageSelection,
  exchangeFacebookCodeAndListPages,
  getFacebookAuthUrl,
  savePendingPageSelection,
} from './server/oauth/facebook.ts';
import {
  INSTAGRAM_SCOPES,
  exchangeInstagramCodeAndFetchAccount,
  getInstagramAuthUrl,
  isMetaConfigured,
  revokeMetaPermissions,
} from './server/oauth/instagram.ts';
import {
  LINKEDIN_SCOPES,
  exchangeLinkedInCodeAndFetchAccount,
  getLinkedInAuthUrl,
  isLinkedInConfigured,
} from './server/oauth/linkedin.ts';
import {
  PINTEREST_SCOPES,
  exchangePinterestCodeAndFetchAccount,
  getPinterestAuthUrl,
  isPinterestConfigured,
} from './server/oauth/pinterest.ts';
import {
  SNAPCHAT_SCOPES,
  exchangeSnapchatCodeAndFetchAccount,
  getSnapchatAuthUrl,
  isSnapchatConfigured,
} from './server/oauth/snapchat.ts';
import {
  THREADS_SCOPES,
  exchangeThreadsCodeAndFetchAccount,
  getThreadsAuthUrl,
  isThreadsConfigured,
} from './server/oauth/threads.ts';
import {
  TIKTOK_SCOPES,
  exchangeTikTokCodeAndFetchAccount,
  getTikTokAuthUrl,
  isTikTokConfigured,
  revokeTikTokToken,
} from './server/oauth/tiktok.ts';
import {
  X_SCOPES,
  exchangeXCodeAndFetchAccount,
  getXAuthUrl,
  isXConfigured,
  revokeXToken,
} from './server/oauth/x.ts';
import {
  YOUTUBE_SCOPES,
  exchangeYouTubeCodeAndFetchChannel,
  getYouTubeAuthUrl,
  isYouTubeConfigured,
  revokeYouTubeToken,
} from './server/oauth/youtube.ts';
import {
  STATE_COOKIE_NAME,
  consumeOAuthState,
  createOAuthState,
  createPkcePair,
  createSignedMediaUrl,
  getRedirectUri,
  renderOAuthCallbackHtml,
  verifyMediaSignature,
} from './server/oauthHelpers.ts';
import { startScheduler, triggerJobProcessingSoon } from './server/scheduler.ts';
import {
  ALLOWED_LOGO_MIMES,
  MAX_RENDER_LOGO_BYTES,
  MAX_SAVED_LOGO_BYTES,
  clampWatermarkConfig,
  detectImageMimeFromMagicBytes,
  stampWatermarkOnVideo,
} from './server/watermark.ts';
import {
  dispatchUserWebhooks,
  maskWebhookUrl,
  sendWebhookPayload,
  toWebhookSummary,
  validateWebhookUrl,
} from './server/webhooks.ts';
import {
  ALL_PLATFORMS,
  getDestinationLabel,
  type ApprovalStatus,
  type BrandWatermarkRecord,
  type ConnectionSummary,
  type JobStatus,
  type Platform,
  type PublishJobRecord,
  type StatusHistoryEvent,
  type WatermarkConfig,
  type WorkspacePermission,
} from './src/types.ts';
import {
  WORKSPACE_ID_REGEX,
  WorkspaceHttpError,
  assertWorkspacePermission,
  ensurePersonalWorkspaceRecord,
  generateWorkspaceId,
  isValidInvitableRole,
  isValidWorkspaceRole,
  listUserWorkspaces,
  memberDocId,
  resolveWorkspaceContext,
  toWorkspaceInvite,
  toWorkspaceMember,
  type WorkspaceContext,
} from './server/workspaces.ts';

const UPLOAD_ROOT = path.resolve('tmp_uploads');
const FREE_MAX_VIDEO_BYTES = 200 * 1024 * 1024; // 200 MB on Free plan
const PRO_MAX_VIDEO_BYTES = 2 * 1024 * 1024 * 1024; // 2 GB on Pro plan
const MAX_VIDEO_BYTES = PRO_MAX_VIDEO_BYTES; // Server-wide ceiling

async function getWorkspaceUploadLimit(scopeId: string): Promise<{
  plan: 'free' | 'pro';
  maxBytes: number;
  maxLabel: string;
}> {
  if (!adminDb) {
    return { plan: 'free', maxBytes: FREE_MAX_VIDEO_BYTES, maxLabel: '200 MB' };
  }
  const wsSnap = await adminDb.collection('workspaces').doc(scopeId).get();
  const plan = wsSnap.exists && wsSnap.data()?.['plan'] === 'pro' ? 'pro' : 'free';
  return plan === 'pro'
    ? { plan: 'pro', maxBytes: PRO_MAX_VIDEO_BYTES, maxLabel: '2 GB' }
    : { plan: 'free', maxBytes: FREE_MAX_VIDEO_BYTES, maxLabel: '200 MB' };
}

if (!fs.existsSync(UPLOAD_ROOT)) {
  fs.mkdirSync(UPLOAD_ROOT, { recursive: true });
}

const ALLOWED_VIDEO_MIMES = new Map<string, string>([
  ['video/mp4', '.mp4'],
  ['video/quicktime', '.mov'],
  ['video/webm', '.webm'],
]);

const uploadStorage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    cb(null, UPLOAD_ROOT);
  },
  filename: (_req, file, cb) => {
    const ext = ALLOWED_VIDEO_MIMES.get(file.mimetype) || '.mp4';
    cb(null, `${crypto.randomUUID()}${ext}`);
  },
});

const uploadMiddleware = multer({
  storage: uploadStorage,
  limits: { fileSize: MAX_VIDEO_BYTES },
  fileFilter: (_req, file, cb) => {
    if (!ALLOWED_VIDEO_MIMES.has(file.mimetype)) {
      cb(new Error('Unsupported video format. Upload an MP4, MOV, or WebM file.'));
      return;
    }
    cb(null, true);
  },
});

const logoUploadMiddleware = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_RENDER_LOGO_BYTES },
  fileFilter: (_req, file, cb) => {
    if (!ALLOWED_LOGO_MIMES.has(file.mimetype)) {
      cb(new Error('Unsupported logo format. Upload a PNG, JPEG, or WebP image.'));
      return;
    }
    cb(null, true);
  },
});

interface AuthedRequest extends Request {
  user?: {
    uid: string;
    email?: string;
    emailVerified?: boolean;
    name?: string;
    picture?: string;
  };
  workspace?: WorkspaceContext;
}

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(securityHeadersMiddleware);
app.use(firewallMiddleware);
app.use(express.json({ limit: '2mb' }));
app.use(payloadFirewallMiddleware);
app.use(cookieParser());

const STATE_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: true,
  sameSite: 'none' as const,
  path: '/api/auth',
};

async function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): Promise<void> {
  if (!adminAuth) {
    res.status(503).json({ error: 'Firebase Authentication is not configured on the server.' });
    return;
  }
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required. Please sign in with Google.' });
    return;
  }
  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    res.status(401).json({ error: 'Missing authentication token.' });
    return;
  }
  try {
    const decoded = await adminAuth.verifyIdToken(token);
    req.user = {
      uid: decoded.uid,
      email: decoded.email,
      emailVerified: Boolean(decoded.email_verified),
      name: decoded.name,
      picture: decoded.picture,
    };
    next();
  } catch {
    res.status(401).json({ error: 'Invalid or expired sign-in session. Please sign in again.' });
  }
}

function requireWorkspace(permission?: WorkspacePermission) {
  return async (req: AuthedRequest, res: Response, next: NextFunction): Promise<void> => {
    try {
      const ctx = await resolveWorkspaceContext(req, req.user!);
      if (permission) {
        assertWorkspacePermission(ctx, permission);
      }
      req.workspace = ctx;
      next();
    } catch (err) {
      if (err instanceof WorkspaceHttpError) {
        res.status(err.status).json({ error: err.message });
        return;
      }
      const { status, message } = formatServerFirestoreError(err);
      res.status(status).json({ error: message });
    }
  };
}

function getPlatformConfigStatus(platform: Platform) {
  if (platform === 'youtube') {
    return {
      configured: isYouTubeConfigured(),
      requiredEnvVars: ['YOUTUBE_CLIENT_ID', 'YOUTUBE_CLIENT_SECRET'],
      scopes: YOUTUBE_SCOPES,
      callbackUrl: getRedirectUri('youtube'),
      setupNote:
        'Connect the Google account that owns your YouTube channel. Requires YouTube Data API v3 enabled in Google Cloud Console.',
    };
  }
  if (platform === 'tiktok') {
    return {
      configured: isTikTokConfigured(),
      requiredEnvVars: ['TIKTOK_CLIENT_KEY', 'TIKTOK_CLIENT_SECRET'],
      scopes: TIKTOK_SCOPES,
      callbackUrl: getRedirectUri('tiktok'),
      setupNote:
        'Connect a TikTok creator account. Enable Content Posting API and Login Kit in TikTok for Developers.',
    };
  }
  if (platform === 'linkedin') {
    return {
      configured: isLinkedInConfigured(),
      requiredEnvVars: ['LINKEDIN_CLIENT_ID', 'LINKEDIN_CLIENT_SECRET'],
      scopes: LINKEDIN_SCOPES,
      callbackUrl: getRedirectUri('linkedin'),
      setupNote:
        'Connect a LinkedIn member profile. Enable "Share on LinkedIn" and "Sign In with LinkedIn using OpenID Connect" in LinkedIn Developers.',
    };
  }
  if (platform === 'x') {
    return {
      configured: isXConfigured(),
      requiredEnvVars: ['X_CLIENT_ID', 'X_CLIENT_SECRET'],
      scopes: X_SCOPES,
      callbackUrl: getRedirectUri('x'),
      setupNote:
        'Connect an X (Twitter) account with OAuth 2.0 (read/write + media.write enabled) in the X Developer Portal.',
    };
  }
  if (platform === 'pinterest') {
    return {
      configured: isPinterestConfigured(),
      requiredEnvVars: ['PINTEREST_APP_ID', 'PINTEREST_APP_SECRET'],
      scopes: PINTEREST_SCOPES,
      callbackUrl: getRedirectUri('pinterest'),
      setupNote:
        'Connect a Pinterest creator or business account with at least one board to publish Video Pins.',
    };
  }
  if (platform === 'threads') {
    return {
      configured: isThreadsConfigured(),
      requiredEnvVars: ['THREADS_APP_ID', 'THREADS_APP_SECRET'],
      scopes: THREADS_SCOPES,
      callbackUrl: getRedirectUri('threads'),
      setupNote:
        'Connect a Meta Threads profile via an app with the Threads API product enabled.',
    };
  }
  if (platform === 'snapchat') {
    return {
      configured: isSnapchatConfigured(),
      requiredEnvVars: ['SNAPCHAT_CLIENT_ID', 'SNAPCHAT_CLIENT_SECRET'],
      scopes: SNAPCHAT_SCOPES,
      callbackUrl: getRedirectUri('snapchat'),
      setupNote:
        'Connect a Snapchat Business / Public Profile account configured in Snap Kit / Marketing API.',
    };
  }
  return {
    configured: isMetaConfigured(),
    requiredEnvVars: ['META_APP_ID', 'META_APP_SECRET'],
    scopes: platform === 'instagram' ? INSTAGRAM_SCOPES : FACEBOOK_SCOPES,
    callbackUrl: getRedirectUri(platform),
    setupNote:
      platform === 'instagram'
        ? 'Your Instagram account must be a Business or Creator account connected to a Facebook Page (Personal accounts are not supported by the Instagram Graph API).'
        : 'Lists the Facebook Pages you administer so you can choose which Page to connect.',
  };
}

function isSupportedPlatform(value: string): value is Platform {
  return ALL_PLATFORMS.includes(value as Platform);
}

// --- Public health endpoint ---
app.get('/api/health', (_req, res) => {
  res.json({ ok: true });
});

// --- Signed temporary media stream for Instagram Reels container fetch ---
app.get('/api/media/stream/:assetId', async (req, res) => {
  const assetId = String(req.params['assetId'] || '');
  const exp = typeof req.query['exp'] === 'string' ? req.query['exp'] : undefined;
  const sig = typeof req.query['sig'] === 'string' ? req.query['sig'] : undefined;

  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(assetId) || !verifyMediaSignature(assetId, exp, sig)) {
    res.status(403).json({ error: 'Invalid or expired media link.' });
    return;
  }

  if (!adminDb) {
    res.status(503).json({ error: 'Storage service unavailable.' });
    return;
  }

  try {
    const snap = await adminDb.collection('videoAssets').doc(assetId).get();
    if (!snap.exists) {
      res.status(404).json({ error: 'Video asset not found.' });
      return;
    }
    const asset = snap.data() as { storagePath: string; mimeType: string; sizeBytes: number };
    const resolved = path.resolve(asset.storagePath);
    if (!resolved.startsWith(UPLOAD_ROOT + path.sep) || !fs.existsSync(resolved)) {
      res.status(404).json({ error: 'Temporary video file has expired or been removed.' });
      return;
    }

    const stat = fs.statSync(resolved);
    const total = stat.size;
    const range = req.headers.range;

    res.setHeader('Content-Type', asset.mimeType || 'video/mp4');
    res.setHeader('Accept-Ranges', 'bytes');

    if (range) {
      const match = /bytes=(\d+)-(\d*)/.exec(range);
      if (!match) {
        res.status(416).end();
        return;
      }
      const start = Number(match[1]);
      const end = match[2] ? Math.min(Number(match[2]), total - 1) : total - 1;
      if (start >= total || start > end) {
        res.status(416).end();
        return;
      }
      res.status(206);
      res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
      res.setHeader('Content-Length', String(end - start + 1));
      fs.createReadStream(resolved, { start, end }).pipe(res);
      return;
    }

    res.setHeader('Content-Length', String(total));
    fs.createReadStream(resolved).pipe(res);
  } catch (err) {
    const { status, message } = formatServerFirestoreError(err);
    res.status(status).json({ error: message });
  }
});

// --- User profile sync (runs server-side via Admin SDK to avoid browser WebChannel timeouts) ---
app.post('/api/profile/sync', requireAuth, async (req: AuthedRequest, res) => {
  const user = req.user!;
  if (!adminDb) {
    res.status(503).json({ error: 'Firestore Admin SDK is not initialized.' });
    return;
  }
  if (!user.uid || !user.email) {
    res.status(400).json({ error: 'Authenticated user profile is missing an email address.' });
    return;
  }

  try {
    const ref = adminDb.collection('users').doc(user.uid);
    const snap = await ref.get();
    const displayName = (user.name || user.email.split('@')[0] || 'Creator').slice(0, 120);
    const photoURL = user.picture ? user.picture.slice(0, 512) : undefined;

    if (!snap.exists) {
      await ref.set({
        uid: user.uid,
        email: user.email.slice(0, 254),
        displayName,
        ...(photoURL ? { photoURL } : {}),
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });
    } else {
      const data = snap.data() || {};
      const nameChanged = data['displayName'] !== displayName;
      const photoChanged = Boolean(photoURL && data['photoURL'] !== photoURL);
      if (nameChanged || photoChanged) {
        await ref.update({
          displayName,
          ...(photoURL ? { photoURL } : {}),
          updatedAt: FieldValue.serverTimestamp(),
        });
      }
    }

    res.json({ ok: true });
  } catch (err) {
    const { status, message } = formatServerFirestoreError(err);
    res.status(status).json({ error: message });
  }
});

// --- Workspace Plan & Billing (Free / Pro) ---
const updatePlanSchema = z.object({
  plan: z.enum(['free', 'pro']),
  billingCycle: z.enum(['monthly', 'annual']).default('monthly'),
});

async function computeWorkspacePlanUsage(scopeId: string): Promise<{
  connectedAccounts: number;
  postsThisMonth: number;
  members: number;
  webhooks: number;
}> {
  if (!adminDb) {
    return { connectedAccounts: 0, postsThisMonth: 0, members: 1, webhooks: 0 };
  }
  const monthStart = new Date();
  monthStart.setUTCDate(1);
  monthStart.setUTCHours(0, 0, 0, 0);
  const monthStartMs = monthStart.getTime();

  const [connSnap, jobsSnap, membersSnap, hooksSnap] = await Promise.all([
    adminDb.collection('socialConnections').where('userId', '==', scopeId).limit(20).get(),
    adminDb.collection('publishJobs').where('userId', '==', scopeId).limit(300).get(),
    adminDb.collection('workspaceMembers').where('workspaceId', '==', scopeId).limit(50).get(),
    adminDb.collection('webhooks').where('userId', '==', scopeId).limit(30).get(),
  ]);

  const connectedAccounts = connSnap.docs.filter((d) => d.data()['connected'] === true).length;
  const postsThisMonth = jobsSnap.docs.filter((d) => {
    const created = d.data()['createdAt'];
    const ms = typeof created === 'string' ? Date.parse(created) : 0;
    return Number.isFinite(ms) && ms >= monthStartMs;
  }).length;
  const members = Math.max(1, membersSnap.size);
  const webhooks = hooksSnap.size;

  return { connectedAccounts, postsThisMonth, members, webhooks };
}

app.get('/api/billing/plan', requireAuth, requireWorkspace(), async (req: AuthedRequest, res) => {
  if (!adminDb) {
    res.status(503).json({ error: 'Firestore Admin SDK is not initialized.' });
    return;
  }

  const ctx = req.workspace!;
  const isStripeConfigured = Boolean(process.env['STRIPE_SECRET_KEY']?.trim());

  try {
    const [wsSnap, usage] = await Promise.all([
      adminDb.collection('workspaces').doc(ctx.scopeId).get(),
      computeWorkspacePlanUsage(ctx.scopeId),
    ]);

    const wsData = wsSnap.exists ? wsSnap.data() || {} : {};
    const plan = wsData['plan'] === 'pro' ? 'pro' : 'free';
    const billingCycle = wsData['billingCycle'] === 'annual' ? 'annual' : 'monthly';
    const status = wsData['planStatus'] === 'active' && isStripeConfigured ? 'active' : 'preview';
    const updatedAt =
      typeof wsData['planUpdatedAt'] === 'string'
        ? wsData['planUpdatedAt']
        : timestampToIso(wsData['planUpdatedAt']) || null;

    res.json({
      plan,
      billingCycle,
      status,
      isPreviewMode: !isStripeConfigured,
      updatedAt,
      usage,
    });
  } catch (err) {
    const { status, message } = formatServerFirestoreError(err);
    res.status(status).json({ error: message });
  }
});

app.post('/api/billing/plan', requireAuth, requireWorkspace(), async (req: AuthedRequest, res) => {
  const parsed = updatePlanSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid plan selection.' });
    return;
  }
  if (!adminDb) {
    res.status(503).json({ error: 'Firestore Admin SDK is not initialized.' });
    return;
  }

  const ctx = req.workspace!;
  if (ctx.ownerUserId !== req.user!.uid) {
    res.status(403).json({ error: 'Only the primary workspace owner can change the workspace plan.' });
    return;
  }

  const isStripeConfigured = Boolean(process.env['STRIPE_SECRET_KEY']?.trim());
  const nowIso = new Date().toISOString();
  const nextStatus = isStripeConfigured ? 'active' : 'preview';

  try {
    const wsRef = adminDb.collection('workspaces').doc(ctx.scopeId);
    const existing = await wsRef.get();
    if (!existing.exists && ctx.isPersonal) {
      await ensurePersonalWorkspaceRecord(req.user!);
    }

    await wsRef.set(
      {
        plan: parsed.data.plan,
        billingCycle: parsed.data.billingCycle,
        planStatus: nextStatus,
        planUpdatedAt: nowIso,
        planUpdatedByUid: req.user!.uid,
        updatedAt: nowIso,
      },
      { merge: true },
    );

    const usage = await computeWorkspacePlanUsage(ctx.scopeId);
    res.json({
      plan: parsed.data.plan,
      billingCycle: parsed.data.billingCycle,
      status: nextStatus,
      isPreviewMode: !isStripeConfigured,
      updatedAt: nowIso,
      usage,
    });
  } catch (err) {
    const { status, message } = formatServerFirestoreError(err);
    res.status(status).json({ error: message });
  }
});

// --- Zero-IAM connection configuration status (does not touch adminDb) ---
app.get('/api/connections/status', requireAuth, (req: AuthedRequest, res) => {
  const connections: ConnectionSummary[] = ALL_PLATFORMS.map((platform) => {
    const meta = getPlatformConfigStatus(platform);
    return {
      platform,
      connected: false,
      configured: meta.configured,
      requiredEnvVars: meta.requiredEnvVars,
      callbackUrl: meta.callbackUrl,
      scopes: meta.scopes,
      setupNote:
        meta.setupNote ||
        'Live OAuth account linking and background publishing require upgrading this project from Starter Tier to grant server Firestore access.',
    };
  });
  res.json({ connections });
});

// --- Connections summary (sanitized: never returns tokens) ---
app.get('/api/connections', requireAuth, requireWorkspace(), async (req: AuthedRequest, res) => {
  const userId = req.workspace!.scopeId;
  const platforms: Platform[] = ALL_PLATFORMS;

  if (!adminDb) {
    res.status(503).json({ error: 'Firestore Admin SDK is not initialized.' });
    return;
  }

  try {
    const snap = await adminDb
      .collection('socialConnections')
      .where('userId', '==', userId)
      .get();

    const byPlatform = new Map<string, Record<string, unknown>>();
    for (const docSnap of snap.docs) {
      const data = docSnap.data() as Record<string, unknown>;
      if (typeof data['platform'] === 'string') {
        byPlatform.set(data['platform'], data);
      }
    }

    const connections: ConnectionSummary[] = platforms.map((platform) => {
      const meta = getPlatformConfigStatus(platform);
      const doc = byPlatform.get(platform);
      const scopesGranted = Array.isArray(doc?.['scopesGranted'])
        ? (doc['scopesGranted'] as unknown[]).filter((s): s is string => typeof s === 'string')
        : undefined;

      return {
        platform,
        connected: Boolean(doc),
        configured: meta.configured,
        requiredEnvVars: meta.requiredEnvVars,
        callbackUrl: meta.callbackUrl,
        scopes: meta.scopes,
        scopesGranted,
        setupNote: meta.setupNote,
        platformAccountId: typeof doc?.['platformAccountId'] === 'string' ? doc['platformAccountId'] : undefined,
        platformAccountName: typeof doc?.['platformAccountName'] === 'string' ? doc['platformAccountName'] : undefined,
        expiresAt: timestampToIso(doc?.['expiresAt']),
        connectedAt: timestampToIso(doc?.['connectedAt']),
        updatedAt: timestampToIso(doc?.['updatedAt']),
      };
    });

    res.json({ connections });
  } catch (err) {
    const { status, message } = formatServerFirestoreError(err);
    res.status(status).json({ error: message });
  }
});

// --- Disconnect social platform (revoke tokens remotely + delete Firestore doc) ---
app.delete(
  '/api/connections/:platform',
  requireAuth,
  requireWorkspace('manage_connections'),
  async (req: AuthedRequest, res) => {
  const platform = String(req.params['platform'] || '');
  if (!isSupportedPlatform(platform)) {
    res.status(400).json({ error: 'Unsupported platform.' });
    return;
  }
  if (!adminDb) {
    res.status(503).json({ error: 'Firestore Admin SDK is not initialized.' });
    return;
  }
  try {
    const ref = adminDb.collection('socialConnections').doc(`${req.workspace!.scopeId}_${platform}`);
    const snap = await ref.get();
    if (snap.exists) {
      const data = snap.data() as Record<string, unknown>;
      try {
        const accessToken =
          typeof data['accessToken'] === 'string' ? decryptToken(data['accessToken']) : '';
        const refreshToken =
          typeof data['refreshToken'] === 'string' && data['refreshToken']
            ? decryptToken(data['refreshToken'])
            : null;
        if (platform === 'youtube') {
          await revokeYouTubeToken(accessToken, refreshToken);
        } else if (platform === 'instagram' || platform === 'facebook') {
          await revokeMetaPermissions(accessToken);
        } else if (platform === 'tiktok') {
          await revokeTikTokToken(accessToken);
        } else if (platform === 'x') {
          await revokeXToken(accessToken);
        }
      } catch {
        // Proceed with deleting stored credentials even if provider token already expired
      }
      await ref.delete();
    }
    res.json({ ok: true });
  } catch (err) {
    const { status, message } = formatServerFirestoreError(err);
    res.status(status).json({ error: message });
  }
});

// --- Popup OAuth authorization URL generator ---
app.get(
  '/api/oauth/:platform/url',
  requireAuth,
  requireWorkspace('manage_connections'),
  (req: AuthedRequest, res) => {
  const rawPlatform = String(req.params['platform'] || '');
  if (!isSupportedPlatform(rawPlatform)) {
    res.status(400).json({ error: 'Unsupported platform.' });
    return;
  }
  const platform: Platform = rawPlatform;

  const meta = getPlatformConfigStatus(platform);
  if (!meta.configured) {
    res.status(400).json({
      error: `Missing ${meta.requiredEnvVars.join(' and ')} in AI Studio Settings > Secrets.`,
    });
    return;
  }

  const pkce = platform === 'tiktok' || platform === 'x' ? createPkcePair() : null;
  const { state, nonce } = createOAuthState(req.workspace!.scopeId, platform, pkce?.codeVerifier);
  res.cookie(STATE_COOKIE_NAME, nonce, {
    ...STATE_COOKIE_OPTIONS,
    maxAge: 10 * 60 * 1000,
  });

  if (platform === 'youtube') {
    res.json({ url: getYouTubeAuthUrl(state) });
    return;
  }
  if (platform === 'instagram') {
    res.json({ url: getInstagramAuthUrl(state) });
    return;
  }
  if (platform === 'facebook') {
    res.json({ url: getFacebookAuthUrl(state) });
    return;
  }
  if (platform === 'tiktok') {
    res.json({ url: getTikTokAuthUrl(state, pkce!.codeChallenge) });
    return;
  }
  if (platform === 'linkedin') {
    res.json({ url: getLinkedInAuthUrl(state) });
    return;
  }
  if (platform === 'x') {
    res.json({ url: getXAuthUrl(state, pkce!.codeChallenge) });
    return;
  }
  if (platform === 'pinterest') {
    res.json({ url: getPinterestAuthUrl(state) });
    return;
  }
  if (platform === 'threads') {
    res.json({ url: getThreadsAuthUrl(state) });
    return;
  }
  res.json({ url: getSnapchatAuthUrl(state) });
});

// --- Complete Facebook multi-Page selection ---
const selectPageSchema = z.object({
  selectionToken: z.string().min(16).max(128),
  pageId: z.string().min(1).max(128),
});

app.post(
  '/api/oauth/facebook/select-page',
  requireAuth,
  requireWorkspace('manage_connections'),
  async (req: AuthedRequest, res) => {
  const parsed = selectPageSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid Page selection request.' });
    return;
  }
  if (!adminDb) {
    res.status(503).json({ error: 'Firestore Admin SDK is not initialized.' });
    return;
  }

  const chosen = consumePendingPageSelection(
    parsed.data.selectionToken,
    req.workspace!.scopeId,
    parsed.data.pageId,
  );
  if (!chosen) {
    res.status(404).json({ error: 'Page selection session expired. Please click Connect Facebook again.' });
    return;
  }

  try {
    const now = Timestamp.now();
    await adminDb
      .collection('socialConnections')
      .doc(`${req.workspace!.scopeId}_facebook`)
      .set({
        userId: req.workspace!.scopeId,
        platform: 'facebook',
        accessToken: encryptToken(chosen.page.accessToken),
        refreshToken: null,
        expiresAt: chosen.expiresAt ? Timestamp.fromDate(chosen.expiresAt) : null,
        platformAccountId: chosen.page.id,
        platformAccountName: chosen.page.name,
        linkedPageId: chosen.page.id,
        scopesGranted: chosen.scopesGranted,
        connectedAt: now,
        updatedAt: now,
      });

    res.json({
      ok: true,
      platformAccountId: chosen.page.id,
      platformAccountName: chosen.page.name,
    });
  } catch (err) {
    const { status, message } = formatServerFirestoreError(err);
    res.status(status).json({ error: message });
  }
});

// --- YouTube OAuth callback ---
app.get(['/api/auth/youtube/callback', '/api/auth/youtube/callback/'], async (req, res) => {
  const error = typeof req.query['error'] === 'string' ? req.query['error'] : undefined;
  const code = typeof req.query['code'] === 'string' ? req.query['code'] : undefined;
  const state = typeof req.query['state'] === 'string' ? req.query['state'] : undefined;
  const nonce = req.cookies?.[STATE_COOKIE_NAME] as string | undefined;

  res.clearCookie(STATE_COOKIE_NAME, STATE_COOKIE_OPTIONS);

  const verifiedState = consumeOAuthState(state, nonce, 'youtube');
  if (error || !code || !verifiedState) {
    const msg =
      error === 'access_denied'
        ? 'YouTube permissions were denied. Please allow access to connect your channel.'
        : error || 'Invalid or expired OAuth state.';
    res.status(400).type('html').send(renderOAuthCallbackHtml(false, 'youtube', msg));
    return;
  }

  if (!adminDb) {
    res
      .status(500)
      .type('html')
      .send(renderOAuthCallbackHtml(false, 'youtube', 'Server database is not configured.'));
    return;
  }

  try {
    const account = await exchangeYouTubeCodeAndFetchChannel(code);
    const now = Timestamp.now();

    await adminDb
      .collection('socialConnections')
      .doc(`${verifiedState.userId}_youtube`)
      .set({
        userId: verifiedState.userId,
        platform: 'youtube',
        accessToken: encryptToken(account.accessToken),
        refreshToken: account.refreshToken ? encryptToken(account.refreshToken) : null,
        expiresAt: account.expiresAt ? Timestamp.fromDate(account.expiresAt) : null,
        platformAccountId: account.platformAccountId,
        platformAccountName: account.platformAccountName,
        scopesGranted: account.scopesGranted,
        connectedAt: now,
        updatedAt: now,
      });

    res.type('html').send(renderOAuthCallbackHtml(true, 'youtube'));
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'YouTube token exchange failed.';
    res.status(500).type('html').send(renderOAuthCallbackHtml(false, 'youtube', msg));
  }
});

// --- Instagram OAuth callback ---
app.get(['/api/auth/instagram/callback', '/api/auth/instagram/callback/'], async (req, res) => {
  const error =
    typeof req.query['error_description'] === 'string'
      ? req.query['error_description']
      : typeof req.query['error'] === 'string'
        ? req.query['error']
        : undefined;
  const code = typeof req.query['code'] === 'string' ? req.query['code'] : undefined;
  const state = typeof req.query['state'] === 'string' ? req.query['state'] : undefined;
  const nonce = req.cookies?.[STATE_COOKIE_NAME] as string | undefined;

  res.clearCookie(STATE_COOKIE_NAME, STATE_COOKIE_OPTIONS);

  const verifiedState = consumeOAuthState(state, nonce, 'instagram');
  if (error || !code || !verifiedState) {
    const msg =
      error === 'access_denied'
        ? 'Instagram permissions were denied. Please grant all requested permissions to connect.'
        : error || 'Invalid or expired OAuth state.';
    res.status(400).type('html').send(renderOAuthCallbackHtml(false, 'instagram', msg));
    return;
  }

  if (!adminDb) {
    res
      .status(500)
      .type('html')
      .send(renderOAuthCallbackHtml(false, 'instagram', 'Server database is not configured.'));
    return;
  }

  try {
    const account = await exchangeInstagramCodeAndFetchAccount(code);
    const now = Timestamp.now();

    await adminDb
      .collection('socialConnections')
      .doc(`${verifiedState.userId}_instagram`)
      .set({
        userId: verifiedState.userId,
        platform: 'instagram',
        accessToken: encryptToken(account.accessToken),
        refreshToken: null,
        expiresAt: account.expiresAt ? Timestamp.fromDate(account.expiresAt) : null,
        platformAccountId: account.platformAccountId,
        platformAccountName: account.platformAccountName,
        linkedPageId: account.linkedPageId,
        scopesGranted: account.scopesGranted,
        connectedAt: now,
        updatedAt: now,
      });

    res.type('html').send(renderOAuthCallbackHtml(true, 'instagram'));
  } catch (err) {
    const msg = axios.isAxiosError(err)
      ? (err.response?.data as { error?: { message?: string } })?.error?.message || err.message
      : err instanceof Error
        ? err.message
        : 'Instagram OAuth token exchange failed.';
    res.status(500).type('html').send(renderOAuthCallbackHtml(false, 'instagram', msg));
  }
});

// --- Facebook OAuth callback ---
app.get(['/api/auth/facebook/callback', '/api/auth/facebook/callback/'], async (req, res) => {
  const error =
    typeof req.query['error_description'] === 'string'
      ? req.query['error_description']
      : typeof req.query['error'] === 'string'
        ? req.query['error']
        : undefined;
  const code = typeof req.query['code'] === 'string' ? req.query['code'] : undefined;
  const state = typeof req.query['state'] === 'string' ? req.query['state'] : undefined;
  const nonce = req.cookies?.[STATE_COOKIE_NAME] as string | undefined;

  res.clearCookie(STATE_COOKIE_NAME, STATE_COOKIE_OPTIONS);

  const verifiedState = consumeOAuthState(state, nonce, 'facebook');
  if (error || !code || !verifiedState) {
    const msg =
      error === 'access_denied'
        ? 'Facebook Page permissions were denied. Please allow access to connect a Page.'
        : error || 'Invalid or expired OAuth state.';
    res.status(400).type('html').send(renderOAuthCallbackHtml(false, 'facebook', msg));
    return;
  }

  if (!adminDb) {
    res
      .status(500)
      .type('html')
      .send(renderOAuthCallbackHtml(false, 'facebook', 'Server database is not configured.'));
    return;
  }

  try {
    const result = await exchangeFacebookCodeAndListPages(code);

    // Auto-select when the user administers exactly one Page
    if (result.pages.length === 1) {
      const page = result.pages[0];
      const now = Timestamp.now();
      await adminDb
        .collection('socialConnections')
        .doc(`${verifiedState.userId}_facebook`)
        .set({
          userId: verifiedState.userId,
          platform: 'facebook',
          accessToken: encryptToken(page.accessToken),
          refreshToken: null,
          expiresAt: result.expiresAt ? Timestamp.fromDate(result.expiresAt) : null,
          platformAccountId: page.id,
          platformAccountName: page.name,
          linkedPageId: page.id,
          scopesGranted: result.scopesGranted,
          connectedAt: now,
          updatedAt: now,
        });

      res.type('html').send(renderOAuthCallbackHtml(true, 'facebook'));
      return;
    }

    // Multiple Pages: keep tokens strictly server-side and send only safe metadata to picker
    const selectionToken = savePendingPageSelection(verifiedState.userId, result);
    res.type('html').send(
      renderOAuthCallbackHtml(true, 'facebook', undefined, {
        type: 'OAUTH_PAGE_SELECTION_REQUIRED',
        platform: 'facebook',
        selectionToken,
        pages: result.pages.map((p) => ({
          id: p.id,
          name: p.name,
          category: p.category || null,
        })),
      }),
    );
  } catch (err) {
    const msg = axios.isAxiosError(err)
      ? (err.response?.data as { error?: { message?: string } })?.error?.message || err.message
      : err instanceof Error
        ? err.message
        : 'Facebook OAuth token exchange failed.';
    res.status(500).type('html').send(renderOAuthCallbackHtml(false, 'facebook', msg));
  }
});

// --- TikTok OAuth callback ---
app.get(['/api/auth/tiktok/callback', '/api/auth/tiktok/callback/'], async (req, res) => {
  const error =
    typeof req.query['error_description'] === 'string'
      ? req.query['error_description']
      : typeof req.query['error'] === 'string'
        ? req.query['error']
        : undefined;
  const code = typeof req.query['code'] === 'string' ? req.query['code'] : undefined;
  const state = typeof req.query['state'] === 'string' ? req.query['state'] : undefined;
  const nonce = req.cookies?.[STATE_COOKIE_NAME] as string | undefined;

  res.clearCookie(STATE_COOKIE_NAME, STATE_COOKIE_OPTIONS);

  const verifiedState = consumeOAuthState(state, nonce, 'tiktok');
  if (error || !code || !verifiedState || !verifiedState.codeVerifier) {
    const msg =
      error === 'access_denied'
        ? 'TikTok permissions were denied. Please allow access to connect your account.'
        : error || 'Invalid or expired OAuth state.';
    res.status(400).type('html').send(renderOAuthCallbackHtml(false, 'tiktok', msg));
    return;
  }

  if (!adminDb) {
    res
      .status(500)
      .type('html')
      .send(renderOAuthCallbackHtml(false, 'tiktok', 'Server database is not configured.'));
    return;
  }

  try {
    const account = await exchangeTikTokCodeAndFetchAccount(code, verifiedState.codeVerifier);
    const now = Timestamp.now();

    await adminDb
      .collection('socialConnections')
      .doc(`${verifiedState.userId}_tiktok`)
      .set({
        userId: verifiedState.userId,
        platform: 'tiktok',
        accessToken: encryptToken(account.accessToken),
        refreshToken: account.refreshToken ? encryptToken(account.refreshToken) : null,
        expiresAt: account.expiresAt ? Timestamp.fromDate(account.expiresAt) : null,
        platformAccountId: account.platformAccountId,
        platformAccountName: account.platformAccountName,
        scopesGranted: account.scopesGranted,
        connectedAt: now,
        updatedAt: now,
      });

    res.type('html').send(renderOAuthCallbackHtml(true, 'tiktok'));
  } catch (err) {
    const msg = axios.isAxiosError(err)
      ? (err.response?.data as { error_description?: string; error?: { message?: string } })?.error_description ||
        (err.response?.data as { error?: { message?: string } })?.error?.message ||
        err.message
      : err instanceof Error
        ? err.message
        : 'TikTok token exchange failed.';
    res.status(500).type('html').send(renderOAuthCallbackHtml(false, 'tiktok', msg));
  }
});

// --- LinkedIn OAuth callback ---
app.get(['/api/auth/linkedin/callback', '/api/auth/linkedin/callback/'], async (req, res) => {
  const error =
    typeof req.query['error_description'] === 'string'
      ? req.query['error_description']
      : typeof req.query['error'] === 'string'
        ? req.query['error']
        : undefined;
  const code = typeof req.query['code'] === 'string' ? req.query['code'] : undefined;
  const state = typeof req.query['state'] === 'string' ? req.query['state'] : undefined;
  const nonce = req.cookies?.[STATE_COOKIE_NAME] as string | undefined;

  res.clearCookie(STATE_COOKIE_NAME, STATE_COOKIE_OPTIONS);

  const verifiedState = consumeOAuthState(state, nonce, 'linkedin');
  if (error || !code || !verifiedState) {
    const msg =
      error === 'user_cancelled_authorize' || error === 'access_denied'
        ? 'LinkedIn permissions were denied. Please allow access to connect your profile.'
        : error || 'Invalid or expired OAuth state.';
    res.status(400).type('html').send(renderOAuthCallbackHtml(false, 'linkedin', msg));
    return;
  }

  if (!adminDb) {
    res
      .status(500)
      .type('html')
      .send(renderOAuthCallbackHtml(false, 'linkedin', 'Server database is not configured.'));
    return;
  }

  try {
    const account = await exchangeLinkedInCodeAndFetchAccount(code);
    const now = Timestamp.now();

    await adminDb
      .collection('socialConnections')
      .doc(`${verifiedState.userId}_linkedin`)
      .set({
        userId: verifiedState.userId,
        platform: 'linkedin',
        accessToken: encryptToken(account.accessToken),
        refreshToken: account.refreshToken ? encryptToken(account.refreshToken) : null,
        expiresAt: account.expiresAt ? Timestamp.fromDate(account.expiresAt) : null,
        platformAccountId: account.platformAccountId,
        platformAccountName: account.platformAccountName,
        scopesGranted: account.scopesGranted,
        connectedAt: now,
        updatedAt: now,
      });

    res.type('html').send(renderOAuthCallbackHtml(true, 'linkedin'));
  } catch (err) {
    const msg = axios.isAxiosError(err)
      ? (err.response?.data as { error_description?: string; message?: string })?.error_description ||
        (err.response?.data as { message?: string })?.message ||
        err.message
      : err instanceof Error
        ? err.message
        : 'LinkedIn token exchange failed.';
    res.status(500).type('html').send(renderOAuthCallbackHtml(false, 'linkedin', msg));
  }
});

// --- X (Twitter) OAuth callback ---
app.get(['/api/auth/x/callback', '/api/auth/x/callback/'], async (req, res) => {
  const error =
    typeof req.query['error_description'] === 'string'
      ? req.query['error_description']
      : typeof req.query['error'] === 'string'
        ? req.query['error']
        : undefined;
  const code = typeof req.query['code'] === 'string' ? req.query['code'] : undefined;
  const state = typeof req.query['state'] === 'string' ? req.query['state'] : undefined;
  const nonce = req.cookies?.[STATE_COOKIE_NAME] as string | undefined;

  res.clearCookie(STATE_COOKIE_NAME, STATE_COOKIE_OPTIONS);

  const verifiedState = consumeOAuthState(state, nonce, 'x');
  if (error || !code || !verifiedState || !verifiedState.codeVerifier) {
    const msg =
      error === 'access_denied'
        ? 'X permissions were denied. Please allow access to connect your account.'
        : error || 'Invalid or expired OAuth state.';
    res.status(400).type('html').send(renderOAuthCallbackHtml(false, 'x', msg));
    return;
  }

  if (!adminDb) {
    res
      .status(500)
      .type('html')
      .send(renderOAuthCallbackHtml(false, 'x', 'Server database is not configured.'));
    return;
  }

  try {
    const account = await exchangeXCodeAndFetchAccount(code, verifiedState.codeVerifier);
    const now = Timestamp.now();

    await adminDb
      .collection('socialConnections')
      .doc(`${verifiedState.userId}_x`)
      .set({
        userId: verifiedState.userId,
        platform: 'x',
        accessToken: encryptToken(account.accessToken),
        refreshToken: account.refreshToken ? encryptToken(account.refreshToken) : null,
        expiresAt: account.expiresAt ? Timestamp.fromDate(account.expiresAt) : null,
        platformAccountId: account.platformAccountId,
        platformAccountName: account.platformAccountName,
        scopesGranted: account.scopesGranted,
        connectedAt: now,
        updatedAt: now,
      });

    res.type('html').send(renderOAuthCallbackHtml(true, 'x'));
  } catch (err) {
    const msg = axios.isAxiosError(err)
      ? (err.response?.data as { error_description?: string; detail?: string })?.error_description ||
        (err.response?.data as { detail?: string })?.detail ||
        err.message
      : err instanceof Error
        ? err.message
        : 'X token exchange failed.';
    res.status(500).type('html').send(renderOAuthCallbackHtml(false, 'x', msg));
  }
});

// --- Pinterest OAuth callback ---
app.get(['/api/auth/pinterest/callback', '/api/auth/pinterest/callback/'], async (req, res) => {
  const error =
    typeof req.query['error_description'] === 'string'
      ? req.query['error_description']
      : typeof req.query['error'] === 'string'
        ? req.query['error']
        : undefined;
  const code = typeof req.query['code'] === 'string' ? req.query['code'] : undefined;
  const state = typeof req.query['state'] === 'string' ? req.query['state'] : undefined;
  const nonce = req.cookies?.[STATE_COOKIE_NAME] as string | undefined;

  res.clearCookie(STATE_COOKIE_NAME, STATE_COOKIE_OPTIONS);

  const verifiedState = consumeOAuthState(state, nonce, 'pinterest');
  if (error || !code || !verifiedState) {
    const msg =
      error === 'access_denied'
        ? 'Pinterest permissions were denied. Please allow access to connect your account.'
        : error || 'Invalid or expired OAuth state.';
    res.status(400).type('html').send(renderOAuthCallbackHtml(false, 'pinterest', msg));
    return;
  }

  if (!adminDb) {
    res
      .status(500)
      .type('html')
      .send(renderOAuthCallbackHtml(false, 'pinterest', 'Server database is not configured.'));
    return;
  }

  try {
    const account = await exchangePinterestCodeAndFetchAccount(code);
    const now = Timestamp.now();

    await adminDb
      .collection('socialConnections')
      .doc(`${verifiedState.userId}_pinterest`)
      .set({
        userId: verifiedState.userId,
        platform: 'pinterest',
        accessToken: encryptToken(account.accessToken),
        refreshToken: account.refreshToken ? encryptToken(account.refreshToken) : null,
        expiresAt: account.expiresAt ? Timestamp.fromDate(account.expiresAt) : null,
        platformAccountId: account.platformAccountId,
        platformAccountName: account.platformAccountName,
        scopesGranted: account.scopesGranted,
        connectedAt: now,
        updatedAt: now,
      });

    res.type('html').send(renderOAuthCallbackHtml(true, 'pinterest'));
  } catch (err) {
    const msg = axios.isAxiosError(err)
      ? (err.response?.data as { message?: string })?.message || err.message
      : err instanceof Error
        ? err.message
        : 'Pinterest token exchange failed.';
    res.status(500).type('html').send(renderOAuthCallbackHtml(false, 'pinterest', msg));
  }
});

// --- Threads OAuth callback ---
app.get(['/api/auth/threads/callback', '/api/auth/threads/callback/'], async (req, res) => {
  const error =
    typeof req.query['error_description'] === 'string'
      ? req.query['error_description']
      : typeof req.query['error'] === 'string'
        ? req.query['error']
        : undefined;
  const code = typeof req.query['code'] === 'string' ? req.query['code'] : undefined;
  const state = typeof req.query['state'] === 'string' ? req.query['state'] : undefined;
  const nonce = req.cookies?.[STATE_COOKIE_NAME] as string | undefined;

  res.clearCookie(STATE_COOKIE_NAME, STATE_COOKIE_OPTIONS);

  const verifiedState = consumeOAuthState(state, nonce, 'threads');
  if (error || !code || !verifiedState) {
    const msg =
      error === 'access_denied'
        ? 'Threads permissions were denied. Please allow access to connect your profile.'
        : error || 'Invalid or expired OAuth state.';
    res.status(400).type('html').send(renderOAuthCallbackHtml(false, 'threads', msg));
    return;
  }

  if (!adminDb) {
    res
      .status(500)
      .type('html')
      .send(renderOAuthCallbackHtml(false, 'threads', 'Server database is not configured.'));
    return;
  }

  try {
    const account = await exchangeThreadsCodeAndFetchAccount(code);
    const now = Timestamp.now();

    await adminDb
      .collection('socialConnections')
      .doc(`${verifiedState.userId}_threads`)
      .set({
        userId: verifiedState.userId,
        platform: 'threads',
        accessToken: encryptToken(account.accessToken),
        refreshToken: null,
        expiresAt: account.expiresAt ? Timestamp.fromDate(account.expiresAt) : null,
        platformAccountId: account.platformAccountId,
        platformAccountName: account.platformAccountName,
        scopesGranted: account.scopesGranted,
        connectedAt: now,
        updatedAt: now,
      });

    res.type('html').send(renderOAuthCallbackHtml(true, 'threads'));
  } catch (err) {
    const msg = axios.isAxiosError(err)
      ? (err.response?.data as { error?: { message?: string }; error_message?: string })?.error?.message ||
        (err.response?.data as { error_message?: string })?.error_message ||
        err.message
      : err instanceof Error
        ? err.message
        : 'Threads token exchange failed.';
    res.status(500).type('html').send(renderOAuthCallbackHtml(false, 'threads', msg));
  }
});

// --- Snapchat OAuth callback ---
app.get(['/api/auth/snapchat/callback', '/api/auth/snapchat/callback/'], async (req, res) => {
  const error =
    typeof req.query['error_description'] === 'string'
      ? req.query['error_description']
      : typeof req.query['error'] === 'string'
        ? req.query['error']
        : undefined;
  const code = typeof req.query['code'] === 'string' ? req.query['code'] : undefined;
  const state = typeof req.query['state'] === 'string' ? req.query['state'] : undefined;
  const nonce = req.cookies?.[STATE_COOKIE_NAME] as string | undefined;

  res.clearCookie(STATE_COOKIE_NAME, STATE_COOKIE_OPTIONS);

  const verifiedState = consumeOAuthState(state, nonce, 'snapchat');
  if (error || !code || !verifiedState) {
    const msg =
      error === 'access_denied'
        ? 'Snapchat permissions were denied. Please allow access to connect your account.'
        : error || 'Invalid or expired OAuth state.';
    res.status(400).type('html').send(renderOAuthCallbackHtml(false, 'snapchat', msg));
    return;
  }

  if (!adminDb) {
    res
      .status(500)
      .type('html')
      .send(renderOAuthCallbackHtml(false, 'snapchat', 'Server database is not configured.'));
    return;
  }

  try {
    const account = await exchangeSnapchatCodeAndFetchAccount(code);
    const now = Timestamp.now();

    await adminDb
      .collection('socialConnections')
      .doc(`${verifiedState.userId}_snapchat`)
      .set({
        userId: verifiedState.userId,
        platform: 'snapchat',
        accessToken: encryptToken(account.accessToken),
        refreshToken: account.refreshToken ? encryptToken(account.refreshToken) : null,
        expiresAt: account.expiresAt ? Timestamp.fromDate(account.expiresAt) : null,
        platformAccountId: account.platformAccountId,
        platformAccountName: account.platformAccountName,
        scopesGranted: account.scopesGranted,
        connectedAt: now,
        updatedAt: now,
      });

    res.type('html').send(renderOAuthCallbackHtml(true, 'snapchat'));
  } catch (err) {
    const msg = axios.isAxiosError(err)
      ? (err.response?.data as { error_description?: string; debug_message?: string })?.error_description ||
        (err.response?.data as { debug_message?: string })?.debug_message ||
        err.message
      : err instanceof Error
        ? err.message
        : 'Snapchat token exchange failed.';
    res.status(500).type('html').send(renderOAuthCallbackHtml(false, 'snapchat', msg));
  }
});

// --- List uploaded videos in the active workspace (sanitized: omits storagePath) ---
app.get('/api/videos', requireAuth, requireWorkspace(), async (req: AuthedRequest, res) => {
  if (!adminDb) {
    res.status(503).json({ error: 'Firestore Admin SDK is not initialized.' });
    return;
  }

  try {
    const scopeId = req.workspace!.scopeId;
    const snap = await adminDb
      .collection('videoAssets')
      .where('userId', '==', scopeId)
      .limit(100)
      .get();

    const videos = snap.docs
      .map((docSnap) => {
        const data = docSnap.data() as Record<string, unknown>;
        if (data['fileDeleted'] === true) return null;
        return {
          id: docSnap.id,
          userId: String(data['userId'] || scopeId),
          fileName: String(data['fileName'] || 'video.mp4'),
          mimeType: (data['mimeType'] === 'video/quicktime' || data['mimeType'] === 'video/webm'
            ? data['mimeType']
            : 'video/mp4') as 'video/mp4' | 'video/quicktime' | 'video/webm',
          sizeBytes: typeof data['sizeBytes'] === 'number' ? data['sizeBytes'] : 0,
          durationSeconds: typeof data['durationSeconds'] === 'number' ? data['durationSeconds'] : 0,
          width: typeof data['width'] === 'number' ? data['width'] : 0,
          height: typeof data['height'] === 'number' ? data['height'] : 0,
          fileDeleted: false,
          watermarkApplied: Boolean(data['watermarkApplied']),
          ...(typeof data['sourceAssetId'] === 'string' ? { sourceAssetId: data['sourceAssetId'] } : {}),
          uploadedAt:
            typeof data['uploadedAt'] === 'string'
              ? data['uploadedAt']
              : timestampToIso(data['uploadedAt']) || '',
        };
      })
      .filter((item): item is NonNullable<typeof item> => item !== null)
      .sort((a, b) => (Date.parse(b.uploadedAt) || 0) - (Date.parse(a.uploadedAt) || 0))
      .slice(0, 60);

    res.json({ videos });
  } catch (err) {
    const { status, message } = formatServerFirestoreError(err);
    res.status(status).json({ error: message });
  }
});

// --- Multipart video upload ---
app.post('/api/videos/upload', requireAuth, requireWorkspace('create_jobs'), (req: AuthedRequest, res) => {
  uploadMiddleware.single('video')(req, res, async (uploadErr: unknown) => {
    if (uploadErr) {
      const msg = uploadErr instanceof Error ? uploadErr.message : 'Video upload failed.';
      res.status(400).json({ error: msg });
      return;
    }

    const file = req.file;
    if (!file) {
      res.status(400).json({ error: 'Please select a video file to upload.' });
      return;
    }

    if (!adminDb) {
      if (fs.existsSync(file.path)) fs.unlinkSync(file.path);
      res.status(503).json({ error: 'Firestore Admin SDK is not initialized.' });
      return;
    }

    try {
      const limit = await getWorkspaceUploadLimit(req.workspace!.scopeId);
      if (file.size > limit.maxBytes) {
        if (fs.existsSync(file.path)) fs.unlinkSync(file.path);
        const upgradeHint =
          limit.plan === 'free' ? ' Upgrade to Pro for uploads up to 2 GB.' : '';
        res.status(413).json({
          error: `Video exceeds your ${limit.plan === 'pro' ? 'Pro' : 'Free'} plan limit of ${limit.maxLabel}.${upgradeHint}`,
        });
        return;
      }
    } catch (err) {
      if (fs.existsSync(file.path)) {
        try {
          fs.unlinkSync(file.path);
        } catch {
          // ignore
        }
      }
      const { status, message } = formatServerFirestoreError(err);
      res.status(status).json({ error: message });
      return;
    }

    const rawDuration = Number(req.body?.['durationSeconds'] ?? 0);
    const rawWidth = Number(req.body?.['width'] ?? 0);
    const rawHeight = Number(req.body?.['height'] ?? 0);
    const safeFileName = path.basename(file.originalname).slice(0, 255) || 'video.mp4';
    const assetId = crypto.randomUUID();
    const nowIso = new Date().toISOString();

    try {
      await adminDb.collection('videoAssets').doc(assetId).set({
        userId: req.workspace!.scopeId,
        storagePath: path.resolve(file.path),
        fileName: safeFileName,
        mimeType: file.mimetype,
        sizeBytes: file.size,
        durationSeconds: Number.isFinite(rawDuration) && rawDuration >= 0 ? rawDuration : 0,
        width: Number.isFinite(rawWidth) && rawWidth > 0 ? Math.round(rawWidth) : 0,
        height: Number.isFinite(rawHeight) && rawHeight > 0 ? Math.round(rawHeight) : 0,
        fileDeleted: false,
        uploadedAt: nowIso,
      });

      res.status(201).json({
        asset: {
          id: assetId,
          userId: req.workspace!.scopeId,
          fileName: safeFileName,
          mimeType: file.mimetype,
          sizeBytes: file.size,
          durationSeconds: Number.isFinite(rawDuration) && rawDuration >= 0 ? rawDuration : 0,
          width: Number.isFinite(rawWidth) && rawWidth > 0 ? Math.round(rawWidth) : 0,
          height: Number.isFinite(rawHeight) && rawHeight > 0 ? Math.round(rawHeight) : 0,
          fileDeleted: false,
          uploadedAt: nowIso,
        },
      });
    } catch (err) {
      if (fs.existsSync(file.path)) {
        try {
          fs.unlinkSync(file.path);
        } catch {
          // ignore
        }
      }
      const { status, message } = formatServerFirestoreError(err);
      res.status(status).json({ error: message });
    }
  });
});

// --- Chunked resumable video upload (for large files > 20 MB up to 2 GB) ---
interface ResumableUploadSession {
  userId: string;
  partPath: string;
  fileName: string;
  mimeType: string;
  expectedSize: number;
  receivedBytes: number;
  durationSeconds: number;
  width: number;
  height: number;
  expiresAt: number;
}

const RESUMABLE_TTL_MS = 2 * 60 * 60 * 1000;
const resumableStore = globalThis as typeof globalThis & {
  __streamlineResumableUploads?: Map<string, ResumableUploadSession>;
};
const resumableUploads = (resumableStore.__streamlineResumableUploads ??= new Map());

function cleanupExpiredResumableUploads(): void {
  const now = Date.now();
  for (const [id, session] of resumableUploads.entries()) {
    if (session.expiresAt <= now) {
      resumableUploads.delete(id);
      if (fs.existsSync(session.partPath)) {
        try {
          fs.unlinkSync(session.partPath);
        } catch {
          // ignore
        }
      }
    }
  }
}

const initResumableSchema = z.object({
  fileName: z.string().trim().min(1).max(255),
  mimeType: z.enum(['video/mp4', 'video/quicktime', 'video/webm']),
  sizeBytes: z.number().int().min(1).max(MAX_VIDEO_BYTES),
  durationSeconds: z.number().min(0).optional(),
  width: z.number().int().min(0).optional(),
  height: z.number().int().min(0).optional(),
});

app.post('/api/videos/upload/init', requireAuth, requireWorkspace('create_jobs'), async (req: AuthedRequest, res) => {
  cleanupExpiredResumableUploads();
  const parsed = initResumableSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid upload initialization.' });
    return;
  }

  try {
    const limit = await getWorkspaceUploadLimit(req.workspace!.scopeId);
    if (parsed.data.sizeBytes > limit.maxBytes) {
      const upgradeHint =
        limit.plan === 'free' ? ' Upgrade to Pro for uploads up to 2 GB.' : '';
      res.status(413).json({
        error: `Video exceeds your ${limit.plan === 'pro' ? 'Pro' : 'Free'} plan limit of ${limit.maxLabel}.${upgradeHint}`,
      });
      return;
    }
  } catch (err) {
    const { status, message } = formatServerFirestoreError(err);
    res.status(status).json({ error: message });
    return;
  }

  const uploadId = crypto.randomUUID();
  const partPath = path.resolve(UPLOAD_ROOT, `${uploadId}.part`);
  if (!partPath.startsWith(UPLOAD_ROOT + path.sep)) {
    res.status(400).json({ error: 'Invalid upload path.' });
    return;
  }

  fs.writeFileSync(partPath, Buffer.alloc(0));
  resumableUploads.set(uploadId, {
    userId: req.workspace!.scopeId,
    partPath,
    fileName: path.basename(parsed.data.fileName).slice(0, 255) || 'video.mp4',
    mimeType: parsed.data.mimeType,
    expectedSize: parsed.data.sizeBytes,
    receivedBytes: 0,
    durationSeconds: parsed.data.durationSeconds ?? 0,
    width: parsed.data.width ?? 0,
    height: parsed.data.height ?? 0,
    expiresAt: Date.now() + RESUMABLE_TTL_MS,
  });

  res.status(201).json({ uploadId, chunkSizeBytes: 8 * 1024 * 1024 });
});

app.post(
  '/api/videos/upload/chunk/:uploadId',
  requireAuth,
  requireWorkspace('create_jobs'),
  express.raw({ type: 'application/octet-stream', limit: '16mb' }),
  (req: AuthedRequest, res) => {
    const uploadId = String(req.params['uploadId'] || '');
    if (!/^[a-zA-Z0-9-]{8,64}$/.test(uploadId)) {
      res.status(400).json({ error: 'Invalid upload ID.' });
      return;
    }

    const session = resumableUploads.get(uploadId);
    if (!session || session.expiresAt <= Date.now()) {
      res.status(404).json({ error: 'Upload session expired. Please restart the upload.' });
      return;
    }
    if (session.userId !== req.workspace!.scopeId) {
      res.status(403).json({ error: 'You do not have permission to write to this upload.' });
      return;
    }

    const offsetHeader = req.headers['x-chunk-offset'];
    const offset = Number(Array.isArray(offsetHeader) ? offsetHeader[0] : offsetHeader);
    if (!Number.isInteger(offset) || offset < 0) {
      res.status(400).json({ error: 'Missing or invalid X-Chunk-Offset header.' });
      return;
    }

    const chunk = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    if (chunk.length === 0) {
      res.status(400).json({ error: 'Empty video chunk received.' });
      return;
    }
    if (offset + chunk.length > session.expectedSize) {
      res.status(400).json({ error: 'Uploaded bytes exceed declared file size.' });
      return;
    }
    if (offset > session.receivedBytes) {
      res.status(409).json({
        error: 'Chunk offset is ahead of server received bytes.',
        receivedBytes: session.receivedBytes,
      });
      return;
    }

    // Idempotent write at exact byte offset (supports safe chunk retries and partial writes)
    const fd = fs.openSync(session.partPath, 'r+');
    try {
      let bytesWritten = 0;
      while (bytesWritten < chunk.length) {
        bytesWritten += fs.writeSync(
          fd,
          chunk,
          bytesWritten,
          chunk.length - bytesWritten,
          offset + bytesWritten,
        );
      }
    } finally {
      fs.closeSync(fd);
    }
    session.receivedBytes = Math.max(session.receivedBytes, offset + chunk.length);
    session.expiresAt = Date.now() + RESUMABLE_TTL_MS;

    res.json({ receivedBytes: session.receivedBytes, totalBytes: session.expectedSize });
  },
);

app.post('/api/videos/upload/complete/:uploadId', requireAuth, requireWorkspace('create_jobs'), async (req: AuthedRequest, res) => {
  const uploadId = String(req.params['uploadId'] || '');
  if (!/^[a-zA-Z0-9-]{8,64}$/.test(uploadId)) {
    res.status(400).json({ error: 'Invalid upload ID.' });
    return;
  }

  const session = resumableUploads.get(uploadId);
  if (!session) {
    res.status(404).json({ error: 'Upload session not found or already completed.' });
    return;
  }
  if (session.userId !== req.workspace!.scopeId) {
    res.status(403).json({ error: 'You do not have access to this upload.' });
    return;
  }
  if (session.receivedBytes !== session.expectedSize) {
    res.status(400).json({
      error: `Upload incomplete: received ${session.receivedBytes} of ${session.expectedSize} bytes.`,
    });
    return;
  }
  if (!adminDb) {
    res.status(503).json({ error: 'Firestore Admin SDK is not initialized.' });
    return;
  }

  const ext = ALLOWED_VIDEO_MIMES.get(session.mimeType) || '.mp4';
  const finalPath = path.resolve(UPLOAD_ROOT, `${uploadId}${ext}`);
  if (!finalPath.startsWith(UPLOAD_ROOT + path.sep)) {
    res.status(400).json({ error: 'Invalid final upload path.' });
    return;
  }

  let renamed = false;
  try {
    fs.renameSync(session.partPath, finalPath);
    renamed = true;

    const nowIso = new Date().toISOString();
    await adminDb.collection('videoAssets').doc(uploadId).set({
      userId: req.workspace!.scopeId,
      storagePath: finalPath,
      fileName: session.fileName,
      mimeType: session.mimeType,
      sizeBytes: session.expectedSize,
      durationSeconds: session.durationSeconds,
      width: session.width,
      height: session.height,
      fileDeleted: false,
      uploadedAt: nowIso,
    });

    resumableUploads.delete(uploadId);

    res.status(201).json({
      asset: {
        id: uploadId,
        userId: req.workspace!.scopeId,
        fileName: session.fileName,
        mimeType: session.mimeType,
        sizeBytes: session.expectedSize,
        durationSeconds: session.durationSeconds,
        width: session.width,
        height: session.height,
        fileDeleted: false,
        uploadedAt: nowIso,
      },
    });
  } catch (err) {
    if (renamed && fs.existsSync(finalPath) && !fs.existsSync(session.partPath)) {
      try {
        fs.renameSync(finalPath, session.partPath);
      } catch {
        // Leave file as-is if rollback rename fails
      }
    }
    const { status, message } = formatServerFirestoreError(err);
    res.status(status).json({ error: message });
  }
});

// --- Brand Watermark Default Config (scoped per workspace) ---
interface StoredBrandWatermark extends WatermarkConfig {
  userId: string;
  logoFileName?: string | null;
  logoMimeType?: 'image/png' | 'image/jpeg' | 'image/webp' | null;
  logoBase64?: string | null;
  updatedAt: string;
}

const watermarkConfigSchema = z.object({
  enabled: z.union([z.boolean(), z.enum(['true', 'false'])]).optional(),
  position: z.enum(['top-left', 'top-right', 'bottom-left', 'bottom-right', 'center']).optional(),
  scalePercent: z.coerce.number().int().min(6).max(40).optional(),
  opacityPercent: z.coerce.number().int().min(15).max(100).optional(),
  marginPercent: z.coerce.number().int().min(1).max(12).optional(),
  removeLogo: z.union([z.boolean(), z.enum(['true', 'false'])]).optional(),
});

function toBrandWatermarkResponse(data: StoredBrandWatermark): BrandWatermarkRecord {
  const hasLogo = Boolean(data.logoBase64 && data.logoMimeType);
  return {
    enabled: Boolean(data.enabled),
    position: data.position || 'bottom-right',
    scalePercent: Number(data.scalePercent) || 18,
    opacityPercent: Number(data.opacityPercent) || 85,
    marginPercent: Number(data.marginPercent) || 4,
    hasLogo,
    logoFileName: hasLogo ? data.logoFileName || 'brand-logo.png' : null,
    logoMimeType: hasLogo ? data.logoMimeType || 'image/png' : null,
    logoDataUrl: hasLogo ? `data:${data.logoMimeType};base64,${data.logoBase64}` : null,
    updatedAt: data.updatedAt,
  };
}

app.get('/api/brand-watermark', requireAuth, requireWorkspace(), async (req: AuthedRequest, res) => {
  if (!adminDb) {
    res.status(503).json({ error: 'Firestore Admin SDK is not initialized.' });
    return;
  }
  try {
    const snap = await adminDb.collection('brandWatermarks').doc(req.workspace!.scopeId).get();
    if (!snap.exists) {
      res.json({ watermark: null });
      return;
    }
    const data = snap.data() as StoredBrandWatermark;
    res.json({ watermark: toBrandWatermarkResponse(data) });
  } catch (err) {
    const { status, message } = formatServerFirestoreError(err);
    res.status(status).json({ error: message });
  }
});

app.put('/api/brand-watermark', requireAuth, requireWorkspace('manage_presets'), (req: AuthedRequest, res) => {
  logoUploadMiddleware.single('logo')(req, res, async (uploadErr: unknown) => {
    if (uploadErr) {
      const msg = uploadErr instanceof Error ? uploadErr.message : 'Logo upload failed.';
      res.status(400).json({ error: msg });
      return;
    }
    if (!adminDb) {
      res.status(503).json({ error: 'Firestore Admin SDK is not initialized.' });
      return;
    }

    const parsed = watermarkConfigSchema.safeParse(req.body || {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid watermark settings.' });
      return;
    }

    const scopeId = req.workspace!.scopeId;
    const docRef = adminDb.collection('brandWatermarks').doc(scopeId);

    try {
      const existingSnap = await docRef.get();
      const existing = existingSnap.exists ? (existingSnap.data() as StoredBrandWatermark) : null;

      let logoBase64 = existing?.logoBase64 || null;
      let logoMimeType = existing?.logoMimeType || null;
      let logoFileName = existing?.logoFileName || null;

      const removeLogo = parsed.data.removeLogo === true || parsed.data.removeLogo === 'true';
      if (removeLogo) {
        logoBase64 = null;
        logoMimeType = null;
        logoFileName = null;
      }

      const file = req.file;
      if (file) {
        if (file.size > MAX_SAVED_LOGO_BYTES) {
          res.status(400).json({
            error: 'Saved workspace logo must be 400 KB or smaller. Compress or resize the PNG/WebP and retry.',
          });
          return;
        }
        const detectedMime = detectImageMimeFromMagicBytes(file.buffer);
        if (!detectedMime) {
          res.status(400).json({
            error: 'Invalid image file. Upload a valid PNG, JPEG, or WebP logo.',
          });
          return;
        }
        logoBase64 = file.buffer.toString('base64');
        logoMimeType = detectedMime;
        logoFileName = path.basename(file.originalname).slice(0, 120) || 'brand-logo.png';
      }

      const enabledRaw = parsed.data.enabled;
      const enabled =
        enabledRaw === undefined
          ? existing?.enabled ?? Boolean(logoBase64)
          : enabledRaw === true || enabledRaw === 'true';

      const clamped = clampWatermarkConfig({
        enabled,
        position: parsed.data.position ?? existing?.position ?? 'bottom-right',
        scalePercent: parsed.data.scalePercent ?? existing?.scalePercent ?? 18,
        opacityPercent: parsed.data.opacityPercent ?? existing?.opacityPercent ?? 85,
        marginPercent: parsed.data.marginPercent ?? existing?.marginPercent ?? 4,
      });

      const nowIso = new Date().toISOString();
      const record: StoredBrandWatermark = {
        userId: scopeId,
        ...clamped,
        logoFileName,
        logoMimeType,
        logoBase64,
        updatedAt: nowIso,
      };

      await docRef.set(record);
      res.json({ watermark: toBrandWatermarkResponse(record) });
    } catch (err) {
      const { status, message } = formatServerFirestoreError(err);
      res.status(status).json({ error: message });
    }
  });
});

app.delete('/api/brand-watermark', requireAuth, requireWorkspace('manage_presets'), async (req: AuthedRequest, res) => {
  if (!adminDb) {
    res.status(503).json({ error: 'Firestore Admin SDK is not initialized.' });
    return;
  }
  try {
    await adminDb.collection('brandWatermarks').doc(req.workspace!.scopeId).delete();
    res.json({ ok: true });
  } catch (err) {
    const { status, message } = formatServerFirestoreError(err);
    res.status(status).json({ error: message });
  }
});

// --- Stamp creator logo watermark onto an uploaded video via FFmpeg ---
app.post('/api/videos/:assetId/watermark', requireAuth, requireWorkspace('create_jobs'), (req: AuthedRequest, res) => {
  logoUploadMiddleware.single('logo')(req, res, async (uploadErr: unknown) => {
    if (uploadErr) {
      const msg = uploadErr instanceof Error ? uploadErr.message : 'Logo upload failed.';
      res.status(400).json({ error: msg });
      return;
    }

    if (!adminDb) {
      res.status(503).json({ error: 'Firestore Admin SDK is not initialized.' });
      return;
    }

    const assetId = String(req.params['assetId'] || '');
    if (!/^[a-zA-Z0-9_-]{8,128}$/.test(assetId)) {
      res.status(400).json({ error: 'Invalid video asset ID.' });
      return;
    }

    const parsed = watermarkConfigSchema.safeParse(req.body || {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid watermark settings.' });
      return;
    }

    const scopeId = req.workspace!.scopeId;

    try {
      const assetSnap = await adminDb.collection('videoAssets').doc(assetId).get();
      if (!assetSnap.exists) {
        res.status(404).json({ error: 'Source video asset not found. Please re-upload.' });
        return;
      }

      const sourceAsset = assetSnap.data() as {
        userId: string;
        storagePath: string;
        fileName: string;
        mimeType: string;
        sizeBytes: number;
        durationSeconds: number;
        width?: number;
        height?: number;
        fileDeleted?: boolean;
      };

      if (sourceAsset.userId !== scopeId) {
        res.status(403).json({ error: 'You do not have access to this video asset.' });
        return;
      }
      if (sourceAsset.fileDeleted) {
        res.status(404).json({ error: 'Source video file is no longer available. Please re-upload it.' });
        return;
      }

      let logoBuffer: Buffer | null = null;
      let logoMime: 'image/png' | 'image/jpeg' | 'image/webp' | null = null;

      if (req.file) {
        const detected = detectImageMimeFromMagicBytes(req.file.buffer);
        if (!detected) {
          res.status(400).json({ error: 'Invalid logo image. Upload a valid PNG, JPEG, or WebP file.' });
          return;
        }
        logoBuffer = req.file.buffer;
        logoMime = detected;
      } else {
        const savedSnap = await adminDb.collection('brandWatermarks').doc(scopeId).get();
        if (savedSnap.exists) {
          const saved = savedSnap.data() as StoredBrandWatermark;
          if (saved.logoBase64 && saved.logoMimeType) {
            const decoded = Buffer.from(saved.logoBase64, 'base64');
            const detected = detectImageMimeFromMagicBytes(decoded);
            if (detected) {
              logoBuffer = decoded;
              logoMime = detected;
            }
          }
        }
      }

      if (!logoBuffer || !logoMime) {
        res.status(400).json({ error: 'Upload a creator logo image before applying a brand watermark.' });
        return;
      }

      const config = clampWatermarkConfig({
        enabled: true,
        position: parsed.data.position ?? 'bottom-right',
        scalePercent: parsed.data.scalePercent ?? 18,
        opacityPercent: parsed.data.opacityPercent ?? 85,
        marginPercent: parsed.data.marginPercent ?? 4,
      });

      const stamped = await stampWatermarkOnVideo({
        uploadRoot: UPLOAD_ROOT,
        sourceVideoPath: sourceAsset.storagePath,
        fallbackWidth: sourceAsset.width,
        fallbackHeight: sourceAsset.height,
        fallbackDurationSeconds: sourceAsset.durationSeconds,
        logoBuffer,
        logoMime,
        config,
      });

      const newAssetId = crypto.randomUUID();
      const baseName = sourceAsset.fileName.replace(/\.[^.]+$/, '').slice(0, 200) || 'video';
      const outputFileName = `${baseName}-branded.mp4`;
      const nowIso = new Date().toISOString();

      await adminDb.collection('videoAssets').doc(newAssetId).set({
        userId: scopeId,
        storagePath: stamped.outputPath,
        fileName: outputFileName,
        mimeType: 'video/mp4',
        sizeBytes: stamped.sizeBytes,
        durationSeconds: stamped.durationSeconds,
        width: stamped.width,
        height: stamped.height,
        fileDeleted: false,
        watermarkApplied: true,
        sourceAssetId: assetId,
        uploadedAt: nowIso,
      });

      let previewUrl: string | null = null;
      try {
        const signed = new URL(createSignedMediaUrl(newAssetId, 60 * 60 * 1000));
        previewUrl = `${signed.pathname}${signed.search}`;
      } catch {
        previewUrl = null;
      }

      res.status(201).json({
        asset: {
          id: newAssetId,
          userId: scopeId,
          fileName: outputFileName,
          mimeType: 'video/mp4',
          sizeBytes: stamped.sizeBytes,
          durationSeconds: stamped.durationSeconds,
          width: stamped.width,
          height: stamped.height,
          fileDeleted: false,
          watermarkApplied: true,
          sourceAssetId: assetId,
          uploadedAt: nowIso,
        },
        previewUrl,
      });
    } catch (err) {
      if (err instanceof Error && !('code' in err)) {
        res.status(400).json({ error: err.message });
        return;
      }
      const { status, message } = formatServerFirestoreError(err);
      res.status(status).json({ error: message });
    }
  });
});

// --- Gemini AI Caption Generation ---
const captionRequestSchema = z.object({
  description: z.string().trim().min(5, 'Describe your video in at least 5 characters.').max(1500),
  platforms: z
    .array(
      z.enum([
        'youtube',
        'instagram',
        'facebook',
        'tiktok',
        'linkedin',
        'x',
        'pinterest',
        'threads',
        'snapchat',
      ]),
    )
    .min(1)
    .max(9),
  videoAssetId: z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/).optional(),
});

app.post('/api/ai/captions', requireAuth, requireWorkspace('create_jobs'), async (req: AuthedRequest, res) => {
  const parsed = captionRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid caption request.' });
    return;
  }

  try {
    const drafts = await generatePlatformCaptions(parsed.data.description, parsed.data.platforms);

    if (adminDb && parsed.data.videoAssetId) {
      const assetRef = adminDb.collection('videoAssets').doc(parsed.data.videoAssetId);
      const assetSnap = await assetRef.get();
      if (assetSnap.exists && (assetSnap.data() as { userId?: string }).userId === req.workspace!.scopeId) {
        const nowIso = new Date().toISOString();
        const batch = adminDb.batch();
        for (const draft of drafts) {
          const capRef = adminDb.collection('aiCaptions').doc();
          batch.set(capRef, {
            userId: req.workspace!.scopeId,
            videoAssetId: parsed.data.videoAssetId,
            platform: draft.platform,
            captionText: draft.caption,
            hashtags: draft.hashtags,
            generatedAt: nowIso,
          });
        }
        await batch.commit();
      }
    }

    res.json({ drafts });
  } catch (err) {
    const apiErr = err instanceof GeminiApiError ? err : normalizeGeminiError(err, 'Caption generation failed.');
    res.status(apiErr.status).json({ error: apiErr.message });
  }
});

const hashtagRequestSchema = z
  .object({
    platform: z.enum([
      'youtube',
      'instagram',
      'facebook',
      'tiktok',
      'linkedin',
      'x',
      'pinterest',
      'threads',
      'snapchat',
    ]),
    topic: z.string().max(1500).optional(),
    caption: z.string().max(2200).optional(),
    existingHashtags: z.array(z.string().max(60)).max(20).optional(),
    formatLabel: z.string().max(40).optional(),
  })
  .refine(
    (data) => (data.topic?.trim().length || 0) >= 5 || (data.caption?.trim().length || 0) >= 5,
    { message: 'Enter a short video description or draft caption so Gemini can suggest hashtags.' },
  );

app.post('/api/ai/hashtags', requireAuth, async (req: AuthedRequest, res) => {
  const parsed = hashtagRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid hashtag request.' });
    return;
  }

  try {
    const tags = await generatePlatformHashtags(parsed.data);
    res.json({ tags });
  } catch (err) {
    const apiErr = err instanceof GeminiApiError ? err : normalizeGeminiError(err, 'Hashtag generation failed.');
    res.status(apiErr.status).json({ error: apiErr.message });
  }
});

// --- AI Trending Topics Discovery (Google Search Grounded) ---
const trendingTopicsSchema = z.object({
  niche: z.string().trim().max(80).optional(),
  platform: z
    .enum([
      'all',
      'youtube',
      'instagram',
      'facebook',
      'tiktok',
      'linkedin',
      'x',
      'pinterest',
      'threads',
      'snapchat',
    ])
    .optional(),
  region: z.string().trim().max(80).optional(),
  forceRefresh: z.boolean().optional(),
});

const trendingTopicsCache = new Map<string, { expiresAt: number; payload: TrendingTopicsResponse }>();
const inFlightTrendingRequests = new Map<string, Promise<TrendingTopicsResponse>>();
const TRENDING_CACHE_TTL_MS = 60 * 60 * 1000;

app.post('/api/ai/trending-topics', requireAuth, async (req: AuthedRequest, res) => {
  const parsed = trendingTopicsSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid trending topics request.' });
    return;
  }

  const nicheKey = (parsed.data.niche || 'general').toLowerCase();
  const platformKey = parsed.data.platform || 'all';
  const regionKey = (parsed.data.region || 'global').toLowerCase();
  const cacheKey = `${nicheKey}|${platformKey}|${regionKey}`;

  if (!parsed.data.forceRefresh) {
    const cached = trendingTopicsCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      res.json(cached.payload);
      return;
    }
  }

  try {
    let requestPromise = inFlightTrendingRequests.get(cacheKey);
    if (!requestPromise) {
      requestPromise = generateTrendingTopics({
        niche: parsed.data.niche,
        platform: parsed.data.platform,
        region: parsed.data.region,
      }).finally(() => {
        inFlightTrendingRequests.delete(cacheKey);
      });
      inFlightTrendingRequests.set(cacheKey, requestPromise);
    }
    const payload = await requestPromise;
    if (trendingTopicsCache.size > 60) {
      const oldestKey = trendingTopicsCache.keys().next().value;
      if (oldestKey) trendingTopicsCache.delete(oldestKey);
    }
    trendingTopicsCache.set(cacheKey, {
      expiresAt: Date.now() + TRENDING_CACHE_TTL_MS,
      payload,
    });
    res.json(payload);
  } catch (err) {
    const apiErr = err instanceof GeminiApiError ? err : normalizeGeminiError(err, 'Unable to fetch trending topics.');
    res.status(apiErr.status).json({ error: apiErr.message });
  }
});

// --- Create PublishJobs (one per target platform) ---
const createJobsSchema = z.object({
  videoAssetId: z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/),
  scheduledAt: z.string().datetime().nullable().optional(),
  submitForApproval: z.boolean().optional(),
  targets: z
    .array(
      z.object({
        platform: z.enum([
          'youtube',
          'instagram',
          'facebook',
          'tiktok',
          'linkedin',
          'x',
          'pinterest',
          'threads',
          'snapchat',
        ]),
        youtubeFormat: z.enum(['shorts', 'video']).optional(),
        facebookFormat: z.enum(['reels', 'video']).optional(),
        title: z.string().max(120).optional(),
        caption: z.string().min(1, 'Caption is required for each selected platform.').max(2200),
        hashtags: z.array(z.string().max(60)).max(15).default([]),
      }),
    )
    .min(1)
    .max(9),
});

app.post('/api/jobs', requireAuth, requireWorkspace('create_jobs'), async (req: AuthedRequest, res) => {
  const parsed = createJobsSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid publish request.' });
    return;
  }

  if (!adminDb) {
    res.status(503).json({ error: 'Firestore Admin SDK is not initialized.' });
    return;
  }

  try {
    const ctx = req.workspace!;
    const assetSnap = await adminDb.collection('videoAssets').doc(parsed.data.videoAssetId).get();
    if (!assetSnap.exists) {
      res.status(404).json({ error: 'Uploaded video asset not found. Please re-upload.' });
      return;
    }
    const asset = assetSnap.data() as {
      userId: string;
      fileName: string;
      sizeBytes: number;
      durationSeconds: number;
    };
    if (asset.userId !== ctx.scopeId) {
      res.status(403).json({ error: 'You do not have access to this video asset.' });
      return;
    }

    const nowIso = new Date().toISOString();
    const isFuture =
      Boolean(parsed.data.scheduledAt) && new Date(parsed.data.scheduledAt!).getTime() > Date.now() + 5000;
    const scheduledIso = isFuture ? parsed.data.scheduledAt! : nowIso;
    const needsApproval =
      (ctx.requireApproval && ctx.role === 'editor') || parsed.data.submitForApproval === true;
    const initialStatus: JobStatus = needsApproval ? 'pending_approval' : 'queued';
    const approvalStatus: ApprovalStatus = needsApproval ? 'pending' : 'not_required';
    const creatorName = req.user!.name || req.user!.email || 'Team member';

    const batch = adminDb.batch();
    const createdJobs: PublishJobRecord[] = [];

    for (const target of parsed.data.targets) {
      const jobRef = adminDb.collection('publishJobs').doc();
      const history: StatusHistoryEvent[] = [
        {
          status: initialStatus,
          timestamp: nowIso,
          message: needsApproval
            ? `Submitted by ${creatorName} for team approval.`
            : isFuture
              ? `Scheduled for ${new Date(scheduledIso).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })}.`
              : 'Queued for immediate publishing.',
          attempt: 0,
        },
      ];

      const record: Omit<PublishJobRecord, 'id'> = {
        userId: ctx.scopeId,
        workspaceId: ctx.scopeId,
        createdByUid: req.user!.uid,
        createdByName: creatorName,
        createdByEmail: req.user!.email || '',
        approvalStatus,
        reviewNote: null,
        reviewedByUid: null,
        reviewedByName: null,
        reviewedAt: null,
        videoAssetId: parsed.data.videoAssetId,
        videoFileName: asset.fileName,
        videoSizeBytes: asset.sizeBytes,
        videoDurationSeconds: asset.durationSeconds,
        platform: target.platform,
        youtubeFormat: target.platform === 'youtube' ? target.youtubeFormat || 'shorts' : undefined,
        facebookFormat: target.platform === 'facebook' ? target.facebookFormat || 'reels' : undefined,
        title: target.title?.trim() || asset.fileName.replace(/\.[^.]+$/, '').slice(0, 90),
        caption: target.caption.trim(),
        hashtags: target.hashtags
          .map((h) => h.trim())
          .filter(Boolean)
          .map((h) => (h.startsWith('#') ? h : `#${h}`)),
        scheduledAt: scheduledIso,
        nextAttemptAt: scheduledIso,
        status: initialStatus,
        platformPostId: null,
        platformPostUrl: null,
        errorMessage: null,
        attemptCount: 0,
        maxAttempts: 3,
        statusHistory: history,
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      // Omit undefined keys for Firestore strictness
      const cleanRecord = Object.fromEntries(
        Object.entries(record).filter(([, value]) => value !== undefined),
      );
      batch.set(jobRef, cleanRecord);
      createdJobs.push({ id: jobRef.id, ...record });
    }

    await batch.commit();
    if (!needsApproval && !isFuture) {
      triggerJobProcessingSoon();
    }

    if (createdJobs.length > 5) {
      const destinations = Array.from(
        new Set(
          createdJobs.map((job) =>
            getDestinationLabel(job.platform, {
              youtubeFormat: job.youtubeFormat,
              facebookFormat: job.facebookFormat,
            }),
          ),
        ),
      );
      void dispatchUserWebhooks(ctx.scopeId, 'queued', {
        title: needsApproval
          ? `${createdJobs.length} posts awaiting approval`
          : `${createdJobs.length} publish jobs queued`,
        destination: destinations.slice(0, 4).join(', ') + (destinations.length > 4 ? ` +${destinations.length - 4}` : ''),
        message: needsApproval
          ? `${creatorName} submitted ${createdJobs.length} platform posts for review.`
          : isFuture
            ? `Scheduled ${createdJobs.length} platform posts for upcoming publishing.`
            : `Queued ${createdJobs.length} platform posts for immediate publishing.`,
        scheduledAt: scheduledIso,
      });
    } else {
      for (const job of createdJobs) {
        void dispatchUserWebhooks(ctx.scopeId, 'queued', {
          title: job.title || job.videoFileName || 'Untitled video',
          destination: getDestinationLabel(job.platform, {
            youtubeFormat: job.youtubeFormat,
            facebookFormat: job.facebookFormat,
          }),
          message: needsApproval
            ? `Submitted by ${creatorName} — awaiting team approval.`
            : isFuture
              ? 'Video scheduled and queued for publishing.'
              : 'Video queued for immediate publishing.',
          scheduledAt: job.scheduledAt,
        });
      }
    }

    res.status(201).json({ jobs: createdJobs });
  } catch (err) {
    const { status, message } = formatServerFirestoreError(err);
    res.status(status).json({ error: message });
  }
});

const bulkJobTargetSchema = z.object({
  videoAssetId: z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/, 'Invalid video asset ID.'),
  platform: z.enum([
    'youtube',
    'instagram',
    'facebook',
    'tiktok',
    'linkedin',
    'x',
    'pinterest',
    'threads',
    'snapchat',
  ]),
  youtubeFormat: z.enum(['shorts', 'video']).optional(),
  facebookFormat: z.enum(['reels', 'video']).optional(),
  title: z.string().max(120).optional(),
  caption: z.string().min(1, 'Caption is required.').max(2200),
  hashtags: z.array(z.string().max(60)).max(15).default([]),
  scheduledAt: z.string().datetime().nullable().optional(),
});

const bulkJobsSchema = z.object({
  jobs: z.array(bulkJobTargetSchema).min(1).max(100),
  submitForApproval: z.boolean().optional(),
});

const SERVER_PLATFORM_CHAR_LIMITS: Record<Platform, number> = {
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

// --- Bulk create publish jobs (used by CSV importer) ---
app.post('/api/jobs/bulk', requireAuth, requireWorkspace('create_jobs'), async (req: AuthedRequest, res) => {
  const parsed = bulkJobsSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid bulk job payload.' });
    return;
  }

  if (!adminDb) {
    res.status(503).json({ error: 'Firestore Admin SDK is not initialized.' });
    return;
  }

  try {
    const ctx = req.workspace!;
    const uniqueAssetIds = Array.from(new Set(parsed.data.jobs.map((j) => j.videoAssetId)));
    const assetRefs = uniqueAssetIds.map((id) => adminDb!.collection('videoAssets').doc(id));
    const assetSnaps = await adminDb.getAll(...assetRefs);
    const assetMap = new Map<
      string,
      {
        userId: string;
        fileName: string;
        sizeBytes: number;
        durationSeconds: number;
      }
    >();

    for (const snap of assetSnaps) {
      if (!snap.exists) {
        res.status(404).json({ error: `Video asset ${snap.id} was not found. Please re-upload.` });
        return;
      }
      const data = snap.data() as {
        userId: string;
        fileName: string;
        sizeBytes: number;
        durationSeconds: number;
      };
      if (data.userId !== ctx.scopeId) {
        res.status(403).json({ error: 'You do not have access to one or more video assets.' });
        return;
      }
      assetMap.set(snap.id, data);
    }

    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const needsApproval =
      (ctx.requireApproval && ctx.role === 'editor') || parsed.data.submitForApproval === true;
    const initialStatus: JobStatus = needsApproval ? 'pending_approval' : 'queued';
    const approvalStatus: ApprovalStatus = needsApproval ? 'pending' : 'not_required';
    const creatorName = req.user!.name || req.user!.email || 'Team member';
    const batch = adminDb.batch();
    const createdJobs: PublishJobRecord[] = [];
    let hasImmediateJob = false;

    for (const item of parsed.data.jobs) {
      const maxChars = SERVER_PLATFORM_CHAR_LIMITS[item.platform];
      const trimmedCaption = item.caption.trim();
      if (trimmedCaption.length > maxChars) {
        res.status(400).json({
          error: `Caption for ${item.platform} exceeds the ${maxChars}-character limit.`,
        });
        return;
      }

      const asset = assetMap.get(item.videoAssetId)!;
      const isFuture =
        Boolean(item.scheduledAt) && new Date(item.scheduledAt!).getTime() > nowMs + 5000;
      const scheduledIso = isFuture ? item.scheduledAt! : nowIso;
      if (!isFuture) hasImmediateJob = true;

      const jobRef = adminDb.collection('publishJobs').doc();
      const history: StatusHistoryEvent[] = [
        {
          status: initialStatus,
          timestamp: nowIso,
          message: needsApproval
            ? `Submitted via bulk CSV by ${creatorName} for team approval.`
            : isFuture
              ? `Scheduled via bulk CSV for ${new Date(scheduledIso).toLocaleString('en-US', {
                  dateStyle: 'medium',
                  timeStyle: 'short',
                })}.`
              : 'Queued via bulk CSV for immediate publishing.',
          attempt: 0,
        },
      ];

      const record: Omit<PublishJobRecord, 'id'> = {
        userId: ctx.scopeId,
        workspaceId: ctx.scopeId,
        createdByUid: req.user!.uid,
        createdByName: creatorName,
        createdByEmail: req.user!.email || '',
        approvalStatus,
        reviewNote: null,
        reviewedByUid: null,
        reviewedByName: null,
        reviewedAt: null,
        videoAssetId: item.videoAssetId,
        videoFileName: asset.fileName,
        videoSizeBytes: asset.sizeBytes,
        videoDurationSeconds: asset.durationSeconds,
        platform: item.platform,
        youtubeFormat: item.platform === 'youtube' ? item.youtubeFormat || 'shorts' : undefined,
        facebookFormat: item.platform === 'facebook' ? item.facebookFormat || 'reels' : undefined,
        title: item.title?.trim() || asset.fileName.replace(/\.[^.]+$/, '').slice(0, 90),
        caption: trimmedCaption,
        hashtags: item.hashtags
          .map((h) => h.trim())
          .filter(Boolean)
          .map((h) => (h.startsWith('#') ? h : `#${h}`)),
        scheduledAt: scheduledIso,
        nextAttemptAt: scheduledIso,
        status: initialStatus,
        platformPostId: null,
        platformPostUrl: null,
        errorMessage: null,
        attemptCount: 0,
        maxAttempts: 3,
        statusHistory: history,
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      const cleanRecord = Object.fromEntries(
        Object.entries(record).filter(([, value]) => value !== undefined),
      );
      batch.set(jobRef, cleanRecord);
      createdJobs.push({ id: jobRef.id, ...record });
    }

    await batch.commit();
    if (!needsApproval && hasImmediateJob) {
      triggerJobProcessingSoon();
    }

    if (createdJobs.length > 5) {
      const destinations = Array.from(
        new Set(
          createdJobs.map((job) =>
            getDestinationLabel(job.platform, {
              youtubeFormat: job.youtubeFormat,
              facebookFormat: job.facebookFormat,
            }),
          ),
        ),
      );
      const earliestScheduled = createdJobs
        .map((j) => j.scheduledAt)
        .sort()[0];
      void dispatchUserWebhooks(ctx.scopeId, 'queued', {
        title: needsApproval
          ? `${createdJobs.length} bulk CSV posts awaiting approval`
          : `${createdJobs.length} videos scheduled via bulk CSV`,
        destination: destinations.slice(0, 4).join(', ') + (destinations.length > 4 ? ` +${destinations.length - 4}` : ''),
        message: needsApproval
          ? `${creatorName} submitted ${createdJobs.length} bulk CSV posts for team approval.`
          : hasImmediateJob
            ? `Bulk import queued ${createdJobs.length} jobs (including immediate publishes).`
            : `Bulk import scheduled ${createdJobs.length} jobs across your connected channels.`,
        scheduledAt: earliestScheduled,
      });
    } else {
      for (const job of createdJobs) {
        void dispatchUserWebhooks(ctx.scopeId, 'queued', {
          title: job.title || job.videoFileName || 'Untitled video',
          destination: getDestinationLabel(job.platform, {
            youtubeFormat: job.youtubeFormat,
            facebookFormat: job.facebookFormat,
          }),
          message: needsApproval
            ? `Submitted via bulk CSV by ${creatorName} — awaiting approval.`
            : 'Video scheduled via bulk CSV upload.',
          scheduledAt: job.scheduledAt,
        });
      }
    }

    res.status(201).json({ jobs: createdJobs });
  } catch (err) {
    const { status, message } = formatServerFirestoreError(err);
    res.status(status).json({ error: message });
  }
});

// --- Performance analytics across connected platforms (last 30 days) ---
app.get('/api/analytics', requireAuth, requireWorkspace(), async (req: AuthedRequest, res) => {
  const daysRaw = Number(req.query['days'] || 30);
  const days = Number.isFinite(daysRaw) ? Math.min(90, Math.max(7, Math.round(daysRaw))) : 30;
  const forceRefresh = req.query['refresh'] === '1' || req.query['refresh'] === 'true';

  try {
    const analytics = await getUserAnalytics(req.workspace!.scopeId, { days, forceRefresh });
    res.json(analytics);
  } catch (err) {
    const { status, message } = formatServerFirestoreError(err);
    res.status(status).json({ error: message });
  }
});

// --- List user's publish jobs ---
app.get('/api/jobs', requireAuth, requireWorkspace(), async (req: AuthedRequest, res) => {
  if (!adminDb) {
    res.status(503).json({ error: 'Firestore Admin SDK is not initialized.' });
    return;
  }

  try {
    const snap = await adminDb
      .collection('publishJobs')
      .where('userId', '==', req.workspace!.scopeId)
      .limit(100)
      .get();

    const jobs: PublishJobRecord[] = snap.docs
      .map((docSnap) => ({
        id: docSnap.id,
        ...(docSnap.data() as Omit<PublishJobRecord, 'id'>),
      }))
      .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));

    res.json({ jobs });
  } catch (err) {
    const { status, message } = formatServerFirestoreError(err);
    res.status(status).json({ error: message });
  }
});

// --- Get single publish job ---
app.get('/api/jobs/:jobId', requireAuth, requireWorkspace(), async (req: AuthedRequest, res) => {
  const jobId = String(req.params['jobId'] || '');
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(jobId)) {
    res.status(400).json({ error: 'Invalid job ID.' });
    return;
  }
  if (!adminDb) {
    res.status(503).json({ error: 'Firestore Admin SDK is not initialized.' });
    return;
  }

  try {
    const snap = await adminDb.collection('publishJobs').doc(jobId).get();
    if (!snap.exists) {
      res.status(404).json({ error: 'Publish job not found.' });
      return;
    }
    const data = snap.data() as Omit<PublishJobRecord, 'id'>;
    if (data.userId !== req.workspace!.scopeId) {
      res.status(403).json({ error: 'You do not have access to this job.' });
      return;
    }
    res.json({ job: { id: snap.id, ...data } });
  } catch (err) {
    const { status, message } = formatServerFirestoreError(err);
    res.status(status).json({ error: message });
  }
});

// --- Retry a failed job ---
app.post('/api/jobs/:jobId/retry', requireAuth, requireWorkspace('retry_jobs'), async (req: AuthedRequest, res) => {
  const jobId = String(req.params['jobId'] || '');
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(jobId)) {
    res.status(400).json({ error: 'Invalid job ID.' });
    return;
  }
  if (!adminDb) {
    res.status(503).json({ error: 'Firestore Admin SDK is not initialized.' });
    return;
  }

  try {
    const ref = adminDb.collection('publishJobs').doc(jobId);
    const snap = await ref.get();
    if (!snap.exists) {
      res.status(404).json({ error: 'Publish job not found.' });
      return;
    }
    const data = snap.data() as Omit<PublishJobRecord, 'id'>;
    if (data.userId !== req.workspace!.scopeId) {
      res.status(403).json({ error: 'You do not have access to this job.' });
      return;
    }
    if (data.status !== 'failed') {
      res.status(400).json({ error: 'Only failed jobs can be retried manually.' });
      return;
    }

    const nowIso = new Date().toISOString();
    const nextAttemptCount = (data.attemptCount || 0) + 1;
    const nextMaxAttempts = Math.max(data.maxAttempts || 3, nextAttemptCount);
    const updatedHistory: StatusHistoryEvent[] = [
      ...(data.statusHistory || []),
      {
        status: 'queued',
        timestamp: nowIso,
        message: `Manual retry requested by creator (queued as attempt ${nextAttemptCount}).`,
        attempt: nextAttemptCount,
      },
    ];

    await ref.update({
      status: 'queued',
      attemptCount: nextAttemptCount,
      maxAttempts: nextMaxAttempts,
      manualRetryQueued: true,
      errorMessage: null,
      nextAttemptAt: nowIso,
      statusHistory: updatedHistory,
      updatedAt: nowIso,
    });

    triggerJobProcessingSoon();
    res.json({
      job: {
        id: snap.id,
        ...data,
        status: 'queued',
        attemptCount: nextAttemptCount,
        maxAttempts: nextMaxAttempts,
        errorMessage: null,
        nextAttemptAt: nowIso,
        statusHistory: updatedHistory,
        updatedAt: nowIso,
      },
    });
  } catch (err) {
    const { status, message } = formatServerFirestoreError(err);
    res.status(status).json({ error: message });
  }
});

const rescheduleSchema = z.object({
  scheduledAt: z.string().datetime({ message: 'Provide a valid ISO date and time.' }),
});

// --- Reschedule a queued or draft job ---
app.patch('/api/jobs/:jobId/reschedule', requireAuth, requireWorkspace('reschedule_jobs'), async (req: AuthedRequest, res) => {
  const jobId = String(req.params['jobId'] || '');
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(jobId)) {
    res.status(400).json({ error: 'Invalid job ID.' });
    return;
  }
  const parsed = rescheduleSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid reschedule request.' });
    return;
  }
  if (!adminDb) {
    res.status(503).json({ error: 'Firestore Admin SDK is not initialized.' });
    return;
  }

  const nextMs = new Date(parsed.data.scheduledAt).getTime();
  if (Number.isNaN(nextMs) || nextMs <= Date.now()) {
    res.status(400).json({ error: 'Choose a future date and time to reschedule this job.' });
    return;
  }

  try {
    const ref = adminDb.collection('publishJobs').doc(jobId);
    const snap = await ref.get();
    if (!snap.exists) {
      res.status(404).json({ error: 'Publish job not found.' });
      return;
    }
    const data = snap.data() as Omit<PublishJobRecord, 'id'>;
    if (data.userId !== req.workspace!.scopeId) {
      res.status(403).json({ error: 'You do not have access to this job.' });
      return;
    }
    if (
      data.status !== 'queued' &&
      data.status !== 'pending_approval' &&
      data.status !== 'changes_requested'
    ) {
      res.status(400).json({ error: 'Only queued or pending review jobs can be rescheduled.' });
      return;
    }

    const nowIso = new Date().toISOString();
    const scheduledIso = new Date(nextMs).toISOString();
    const updatedHistory: StatusHistoryEvent[] = [
      ...(data.statusHistory || []),
      {
        status: 'queued',
        timestamp: nowIso,
        message: `Rescheduled for ${new Date(scheduledIso).toLocaleString('en-US', {
          dateStyle: 'medium',
          timeStyle: 'short',
        })}.`,
        attempt: data.attemptCount || 0,
      },
    ];

    await ref.update({
      scheduledAt: scheduledIso,
      nextAttemptAt: scheduledIso,
      statusHistory: updatedHistory,
      updatedAt: nowIso,
    });

    res.json({
      job: {
        id: snap.id,
        ...data,
        scheduledAt: scheduledIso,
        nextAttemptAt: scheduledIso,
        statusHistory: updatedHistory,
        updatedAt: nowIso,
      },
    });
  } catch (err) {
    const { status, message } = formatServerFirestoreError(err);
    res.status(status).json({ error: message });
  }
});

const presetSchema = z.object({
  name: z.string().min(1, 'Enter a preset name.').max(60),
  description: z.string().max(1500).default(''),
  platforms: z
    .array(
      z.enum([
        'youtube',
        'instagram',
        'facebook',
        'tiktok',
        'linkedin',
        'x',
        'pinterest',
        'threads',
        'snapchat',
      ]),
    )
    .max(9)
    .default([]),
  caption: z.string().max(2200).default(''),
  hashtags: z.string().max(500).default(''),
});

// --- Saved caption & hashtag presets ---
app.get('/api/presets', requireAuth, requireWorkspace(), async (req: AuthedRequest, res) => {
  if (!adminDb) {
    res.status(503).json({ error: 'Firestore Admin SDK is not initialized.' });
    return;
  }
  try {
    const snap = await adminDb
      .collection('captionPresets')
      .where('userId', '==', req.workspace!.scopeId)
      .limit(50)
      .get();
    const presets = snap.docs
      .map((docSnap) => ({ id: docSnap.id, ...(docSnap.data() as Record<string, unknown>) }))
      .sort((a, b) =>
        String((b as { updatedAt?: string }).updatedAt || '').localeCompare(
          String((a as { updatedAt?: string }).updatedAt || ''),
        ),
      );
    res.json({ presets });
  } catch (err) {
    const { status, message } = formatServerFirestoreError(err);
    res.status(status).json({ error: message });
  }
});

app.post('/api/presets', requireAuth, requireWorkspace('manage_presets'), async (req: AuthedRequest, res) => {
  const parsed = presetSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid preset payload.' });
    return;
  }
  if (!adminDb) {
    res.status(503).json({ error: 'Firestore Admin SDK is not initialized.' });
    return;
  }
  try {
    const nowIso = new Date().toISOString();
    const ref = adminDb.collection('captionPresets').doc();
    const record = {
      userId: req.workspace!.scopeId,
      name: parsed.data.name.trim(),
      description: parsed.data.description.trim(),
      platforms: parsed.data.platforms,
      caption: parsed.data.caption.trim(),
      hashtags: parsed.data.hashtags.trim(),
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    await ref.set(record);
    res.status(201).json({ preset: { id: ref.id, ...record } });
  } catch (err) {
    const { status, message } = formatServerFirestoreError(err);
    res.status(status).json({ error: message });
  }
});

app.delete('/api/presets/:presetId', requireAuth, requireWorkspace('manage_presets'), async (req: AuthedRequest, res) => {
  const presetId = String(req.params['presetId'] || '');
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(presetId)) {
    res.status(400).json({ error: 'Invalid preset ID.' });
    return;
  }
  if (!adminDb) {
    res.status(503).json({ error: 'Firestore Admin SDK is not initialized.' });
    return;
  }
  try {
    const ref = adminDb.collection('captionPresets').doc(presetId);
    const snap = await ref.get();
    if (!snap.exists) {
      res.status(404).json({ error: 'Preset not found.' });
      return;
    }
    const data = snap.data() as { userId?: string };
    if (data.userId !== req.workspace!.scopeId) {
      res.status(403).json({ error: 'You do not have access to this preset.' });
      return;
    }
    await ref.delete();
    res.json({ deleted: true });
  } catch (err) {
    const { status, message } = formatServerFirestoreError(err);
    res.status(status).json({ error: message });
  }
});

// --- Discord & Slack webhooks (URLs encrypted at rest, never returned in plaintext) ---
const webhookEventSchema = z.enum(['queued', 'published', 'failed']);

const createWebhookSchema = z.object({
  provider: z.enum(['discord', 'slack']),
  name: z.string().trim().min(1, 'Give this webhook a label.').max(60, 'Label is too long.'),
  url: z.string().trim().min(1, 'Webhook URL is required.').max(512, 'Webhook URL is too long.'),
  events: z
    .array(webhookEventSchema)
    .min(1, 'Select at least one publishing event.')
    .max(3),
});

const updateWebhookSchema = z
  .object({
    name: z.string().trim().min(1).max(60).optional(),
    enabled: z.boolean().optional(),
    events: z.array(webhookEventSchema).min(1, 'Select at least one event.').max(3).optional(),
  })
  .refine(
    (value) =>
      value.name !== undefined || value.enabled !== undefined || value.events !== undefined,
    { message: 'Provide at least one field to update.' },
  );

app.get('/api/webhooks', requireAuth, requireWorkspace(), async (req: AuthedRequest, res) => {
  if (!adminDb) {
    res.status(503).json({ error: 'Firestore Admin SDK is not initialized.' });
    return;
  }
  try {
    const snap = await adminDb
      .collection('webhooks')
      .where('userId', '==', req.workspace!.scopeId)
      .limit(25)
      .get();

    const webhooks = snap.docs
      .map((docSnap) => toWebhookSummary(docSnap.id, docSnap.data() as Record<string, unknown>))
      .sort((a, b) => (b.updatedAt || b.createdAt).localeCompare(a.updatedAt || a.createdAt));

    res.json({ webhooks });
  } catch (err) {
    const { status, message } = formatServerFirestoreError(err);
    res.status(status).json({ error: message });
  }
});

app.post('/api/webhooks', requireAuth, requireWorkspace('manage_webhooks'), async (req: AuthedRequest, res) => {
  const parsed = createWebhookSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid webhook payload.' });
    return;
  }
  if (!adminDb) {
    res.status(503).json({ error: 'Firestore Admin SDK is not initialized.' });
    return;
  }

  let safeUrl: string;
  try {
    safeUrl = validateWebhookUrl(parsed.data.provider, parsed.data.url);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid webhook URL.' });
    return;
  }

  try {
    const existingSnap = await adminDb
      .collection('webhooks')
      .where('userId', '==', req.workspace!.scopeId)
      .limit(20)
      .get();
    if (existingSnap.size >= 20) {
      res.status(400).json({ error: 'You can configure up to 20 webhooks per workspace.' });
      return;
    }

    const nowIso = new Date().toISOString();
    const dedupedEvents = Array.from(new Set(parsed.data.events));
    const docData = {
      userId: req.workspace!.scopeId,
      provider: parsed.data.provider,
      name: parsed.data.name,
      urlEncrypted: encryptToken(safeUrl),
      maskedUrl: maskWebhookUrl(parsed.data.provider, safeUrl),
      events: dedupedEvents,
      enabled: true,
      lastStatus: null,
      lastError: null,
      lastTriggeredAt: null,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    const ref = await adminDb.collection('webhooks').add(docData);
    res.status(201).json({
      webhook: toWebhookSummary(ref.id, docData as unknown as Record<string, unknown>),
    });
  } catch (err) {
    const { status, message } = formatServerFirestoreError(err);
    res.status(status).json({ error: message });
  }
});

app.patch('/api/webhooks/:webhookId', requireAuth, requireWorkspace('manage_webhooks'), async (req: AuthedRequest, res) => {
  const webhookId = String(req.params['webhookId'] || '');
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(webhookId)) {
    res.status(400).json({ error: 'Invalid webhook ID.' });
    return;
  }
  const parsed = updateWebhookSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid update payload.' });
    return;
  }
  if (!adminDb) {
    res.status(503).json({ error: 'Firestore Admin SDK is not initialized.' });
    return;
  }

  try {
    const ref = adminDb.collection('webhooks').doc(webhookId);
    const snap = await ref.get();
    if (!snap.exists) {
      res.status(404).json({ error: 'Webhook not found.' });
      return;
    }
    const existing = snap.data() as Record<string, unknown>;
    if (existing['userId'] !== req.workspace!.scopeId) {
      res.status(403).json({ error: 'You do not have access to this webhook.' });
      return;
    }

    const nowIso = new Date().toISOString();
    const updates: Record<string, unknown> = { updatedAt: nowIso };
    if (parsed.data.name !== undefined) updates['name'] = parsed.data.name;
    if (parsed.data.enabled !== undefined) updates['enabled'] = parsed.data.enabled;
    if (parsed.data.events !== undefined) updates['events'] = Array.from(new Set(parsed.data.events));

    await ref.update(updates);
    res.json({
      webhook: toWebhookSummary(webhookId, { ...existing, ...updates }),
    });
  } catch (err) {
    const { status, message } = formatServerFirestoreError(err);
    res.status(status).json({ error: message });
  }
});

app.post('/api/webhooks/:webhookId/test', requireAuth, requireWorkspace('manage_webhooks'), async (req: AuthedRequest, res) => {
  const webhookId = String(req.params['webhookId'] || '');
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(webhookId)) {
    res.status(400).json({ error: 'Invalid webhook ID.' });
    return;
  }
  if (!adminDb) {
    res.status(503).json({ error: 'Firestore Admin SDK is not initialized.' });
    return;
  }

  try {
    const ref = adminDb.collection('webhooks').doc(webhookId);
    const snap = await ref.get();
    if (!snap.exists) {
      res.status(404).json({ error: 'Webhook not found.' });
      return;
    }
    const existing = snap.data() as Record<string, unknown>;
    if (existing['userId'] !== req.workspace!.scopeId) {
      res.status(403).json({ error: 'You do not have access to this webhook.' });
      return;
    }

    const provider = existing['provider'] === 'slack' ? 'slack' : 'discord';
    const nowIso = new Date().toISOString();
    try {
      const rawUrl = decryptToken(String(existing['urlEncrypted'] || ''));
      await sendWebhookPayload(provider, rawUrl, 'published', {
        title: String(existing['name'] || 'Streamline channel'),
        destination: provider === 'slack' ? 'Slack Incoming Webhook' : 'Discord Channel Webhook',
        message: 'Connection verified. Publishing status updates from Streamline will appear here.',
        isTest: true,
      });

      const updates = {
        lastStatus: 'ok' as const,
        lastError: null,
        lastTriggeredAt: nowIso,
        updatedAt: nowIso,
      };
      await ref.update(updates);
      res.json({ webhook: toWebhookSummary(webhookId, { ...existing, ...updates }) });
    } catch (deliveryErr) {
      const errorMsg =
        deliveryErr instanceof Error ? deliveryErr.message.slice(0, 300) : 'Delivery failed.';
      const updates = {
        lastStatus: 'error' as const,
        lastError: errorMsg,
        lastTriggeredAt: nowIso,
        updatedAt: nowIso,
      };
      await ref.update(updates);
      res.status(502).json({
        error: errorMsg,
        webhook: toWebhookSummary(webhookId, { ...existing, ...updates }),
      });
    }
  } catch (err) {
    const { status, message } = formatServerFirestoreError(err);
    res.status(status).json({ error: message });
  }
});

app.delete('/api/webhooks/:webhookId', requireAuth, requireWorkspace('manage_webhooks'), async (req: AuthedRequest, res) => {
  const webhookId = String(req.params['webhookId'] || '');
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(webhookId)) {
    res.status(400).json({ error: 'Invalid webhook ID.' });
    return;
  }
  if (!adminDb) {
    res.status(503).json({ error: 'Firestore Admin SDK is not initialized.' });
    return;
  }
  try {
    const ref = adminDb.collection('webhooks').doc(webhookId);
    const snap = await ref.get();
    if (!snap.exists) {
      res.status(404).json({ error: 'Webhook not found.' });
      return;
    }
    const data = snap.data() as { userId?: string };
    if (data.userId !== req.workspace!.scopeId) {
      res.status(403).json({ error: 'You do not have access to this webhook.' });
      return;
    }
    await ref.delete();
    res.json({ deleted: true });
  } catch (err) {
    const { status, message } = formatServerFirestoreError(err);
    res.status(status).json({ error: message });
  }
});

// --- Team workspaces, members & invitations ---
const createWorkspaceSchema = z.object({
  name: z.string().trim().min(2, 'Workspace name must be at least 2 characters.').max(80),
  requireApproval: z.boolean().default(true),
});

const updateWorkspaceSchema = z
  .object({
    name: z.string().trim().min(2).max(80).optional(),
    requireApproval: z.boolean().optional(),
  })
  .refine((v) => v.name !== undefined || v.requireApproval !== undefined, {
    message: 'Provide at least one workspace field to update.',
  });

const createInviteSchema = z.object({
  email: z.string().trim().email('Enter a valid teammate email address.').max(254),
  role: z.enum(['owner', 'admin', 'editor', 'reviewer']),
});

const updateMemberRoleSchema = z.object({
  role: z.enum(['owner', 'admin', 'editor', 'reviewer']),
});

app.get('/api/workspaces', requireAuth, async (req: AuthedRequest, res) => {
  try {
    const data = await listUserWorkspaces({
      uid: req.user!.uid,
      email: req.user!.email,
      emailVerified: req.user!.emailVerified,
    });
    res.json(data);
  } catch (err) {
    const { status, message } = formatServerFirestoreError(err);
    res.status(status).json({ error: message });
  }
});

app.post('/api/workspaces', requireAuth, async (req: AuthedRequest, res) => {
  const parsed = createWorkspaceSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid workspace payload.' });
    return;
  }
  if (!adminDb) {
    res.status(503).json({ error: 'Firestore Admin SDK is not initialized.' });
    return;
  }

  try {
    const existingOwnerSnap = await adminDb
      .collection('workspaces')
      .where('ownerUserId', '==', req.user!.uid)
      .limit(15)
      .get();
    if (existingOwnerSnap.size >= 15) {
      res.status(400).json({ error: 'You can create up to 15 team workspaces.' });
      return;
    }

    const wsId = generateWorkspaceId();
    const nowIso = new Date().toISOString();
    const batch = adminDb.batch();

    batch.set(adminDb.collection('workspaces').doc(wsId), {
      name: parsed.data.name,
      ownerUserId: req.user!.uid,
      requireApproval: parsed.data.requireApproval,
      createdAt: nowIso,
      updatedAt: nowIso,
    });

    batch.set(adminDb.collection('workspaceMembers').doc(memberDocId(wsId, req.user!.uid)), {
      workspaceId: wsId,
      userId: req.user!.uid,
      email: req.user!.email || '',
      displayName: req.user!.name || req.user!.email || 'Owner',
      photoURL: req.user!.picture || null,
      role: 'owner',
      joinedAt: nowIso,
      updatedAt: nowIso,
    });

    await batch.commit();
    res.status(201).json({
      workspace: {
        id: wsId,
        name: parsed.data.name,
        isPersonal: false,
        ownerUserId: req.user!.uid,
        role: 'owner',
        requireApproval: parsed.data.requireApproval,
        memberCount: 1,
        pendingApprovalsCount: 0,
        createdAt: nowIso,
        updatedAt: nowIso,
      },
    });
  } catch (err) {
    const { status, message } = formatServerFirestoreError(err);
    res.status(status).json({ error: message });
  }
});

app.patch('/api/workspaces/:workspaceId', requireAuth, async (req: AuthedRequest, res) => {
  const workspaceId = String(req.params['workspaceId'] || '');
  if (!WORKSPACE_ID_REGEX.test(workspaceId)) {
    res.status(400).json({ error: 'Invalid workspace ID.' });
    return;
  }
  const parsed = updateWorkspaceSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid update payload.' });
    return;
  }
  if (!adminDb) {
    res.status(503).json({ error: 'Firestore Admin SDK is not initialized.' });
    return;
  }

  try {
    if (workspaceId === req.user!.uid) {
      await ensurePersonalWorkspaceRecord(req.user!);
    }

    const ctx = await resolveWorkspaceContext(
      Object.assign({}, req, { headers: { ...req.headers, 'x-workspace-id': workspaceId } }) as Request,
      req.user!,
    );
    if (ctx.role !== 'owner' && ctx.role !== 'admin') {
      res.status(403).json({ error: 'Only workspace owners and admins can update workspace settings.' });
      return;
    }
    if (parsed.data.name !== undefined && ctx.role !== 'owner') {
      res.status(403).json({ error: 'Only workspace owners can rename the workspace.' });
      return;
    }

    const nowIso = new Date().toISOString();
    const updates: Record<string, unknown> = { updatedAt: nowIso };
    if (parsed.data.name !== undefined) updates['name'] = parsed.data.name;
    if (parsed.data.requireApproval !== undefined) updates['requireApproval'] = parsed.data.requireApproval;

    await adminDb.collection('workspaces').doc(workspaceId).update(updates);
    res.json({
      workspace: {
        id: ctx.workspaceId,
        name: parsed.data.name ?? ctx.name,
        isPersonal: ctx.isPersonal,
        ownerUserId: ctx.ownerUserId,
        role: ctx.role,
        requireApproval: parsed.data.requireApproval ?? ctx.requireApproval,
        updatedAt: nowIso,
      },
    });
  } catch (err) {
    if (err instanceof WorkspaceHttpError) {
      res.status(err.status).json({ error: err.message });
      return;
    }
    const { status, message } = formatServerFirestoreError(err);
    res.status(status).json({ error: message });
  }
});

app.delete('/api/workspaces/:workspaceId', requireAuth, async (req: AuthedRequest, res) => {
  const workspaceId = String(req.params['workspaceId'] || '');
  if (!WORKSPACE_ID_REGEX.test(workspaceId) || workspaceId === req.user!.uid) {
    res.status(400).json({ error: 'Personal workspaces cannot be deleted.' });
    return;
  }
  if (!adminDb) {
    res.status(503).json({ error: 'Firestore Admin SDK is not initialized.' });
    return;
  }

  try {
    const wsRef = adminDb.collection('workspaces').doc(workspaceId);
    const wsSnap = await wsRef.get();
    if (!wsSnap.exists) {
      res.status(404).json({ error: 'Team workspace not found.' });
      return;
    }
    const wsData = wsSnap.data() as { ownerUserId?: string; isPersonal?: boolean };
    if (wsData.isPersonal) {
      res.status(400).json({ error: 'Personal workspaces cannot be deleted.' });
      return;
    }
    if (wsData.ownerUserId !== req.user!.uid) {
      res.status(403).json({ error: 'Only the primary workspace owner can delete this workspace.' });
      return;
    }

    const activeJobsSnap = await adminDb
      .collection('publishJobs')
      .where('userId', '==', workspaceId)
      .where('status', '==', 'uploading')
      .limit(1)
      .get();
    if (!activeJobsSnap.empty) {
      res.status(400).json({ error: 'Wait for active uploads to finish before deleting this workspace.' });
      return;
    }

    const [membersSnap, invitesSnap] = await Promise.all([
      adminDb.collection('workspaceMembers').where('workspaceId', '==', workspaceId).limit(50).get(),
      adminDb.collection('workspaceInvites').where('workspaceId', '==', workspaceId).limit(50).get(),
    ]);

    const batch = adminDb.batch();
    batch.delete(wsRef);
    for (const d of membersSnap.docs) batch.delete(d.ref);
    for (const d of invitesSnap.docs) batch.delete(d.ref);
    await batch.commit();

    res.json({ deleted: true });
  } catch (err) {
    const { status, message } = formatServerFirestoreError(err);
    res.status(status).json({ error: message });
  }
});

app.get('/api/workspaces/:workspaceId/members', requireAuth, async (req: AuthedRequest, res) => {
  const workspaceId = String(req.params['workspaceId'] || '');
  if (!WORKSPACE_ID_REGEX.test(workspaceId)) {
    res.status(400).json({ error: 'Invalid workspace ID.' });
    return;
  }
  if (!adminDb) {
    res.status(503).json({ error: 'Firestore Admin SDK is not initialized.' });
    return;
  }

  try {
    if (workspaceId === req.user!.uid) {
      await ensurePersonalWorkspaceRecord(req.user!);
    }

    const memberCheck = await adminDb
      .collection('workspaceMembers')
      .doc(memberDocId(workspaceId, req.user!.uid))
      .get();
    if (!memberCheck.exists) {
      res.status(403).json({ error: 'You are not a member of this workspace.' });
      return;
    }

    const [membersSnap, invitesSnap] = await Promise.all([
      adminDb.collection('workspaceMembers').where('workspaceId', '==', workspaceId).limit(50).get(),
      adminDb
        .collection('workspaceInvites')
        .where('workspaceId', '==', workspaceId)
        .where('status', '==', 'pending')
        .limit(50)
        .get(),
    ]);

    const roleRank: Record<string, number> = { owner: 0, admin: 1, editor: 2, reviewer: 3 };
    const members = membersSnap.docs
      .map((d) => toWorkspaceMember(d.data() as Record<string, unknown>))
      .sort((a, b) => (roleRank[a.role] ?? 9) - (roleRank[b.role] ?? 9) || a.displayName.localeCompare(b.displayName));

    const invites = invitesSnap.docs
      .map((d) => toWorkspaceInvite(d.id, d.data() as Record<string, unknown>))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

    res.json({ members, invites });
  } catch (err) {
    const { status, message } = formatServerFirestoreError(err);
    res.status(status).json({ error: message });
  }
});

app.post('/api/workspaces/:workspaceId/invites', requireAuth, async (req: AuthedRequest, res) => {
  const workspaceId = String(req.params['workspaceId'] || '');
  if (!WORKSPACE_ID_REGEX.test(workspaceId)) {
    res.status(400).json({ error: 'Invalid workspace ID.' });
    return;
  }
  const parsed = createInviteSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid invite payload.' });
    return;
  }
  if (!adminDb) {
    res.status(503).json({ error: 'Firestore Admin SDK is not initialized.' });
    return;
  }

  try {
    if (workspaceId === req.user!.uid) {
      await ensurePersonalWorkspaceRecord(req.user!);
    }

    const [wsSnap, callerSnap] = await Promise.all([
      adminDb.collection('workspaces').doc(workspaceId).get(),
      adminDb.collection('workspaceMembers').doc(memberDocId(workspaceId, req.user!.uid)).get(),
    ]);
    if (!wsSnap.exists) {
      res.status(404).json({ error: 'Workspace not found.' });
      return;
    }
    if (!callerSnap.exists) {
      res.status(403).json({ error: 'You are not a member of this workspace.' });
      return;
    }
    const callerRole = (callerSnap.data() as Record<string, unknown>)['role'];
    if (callerRole !== 'owner' && callerRole !== 'admin') {
      res.status(403).json({ error: 'Only workspace owners and admins can invite teammates.' });
      return;
    }
    if ((parsed.data.role === 'admin' || parsed.data.role === 'owner') && callerRole !== 'owner') {
      res.status(403).json({ error: 'Only workspace owners can invite owners or admins.' });
      return;
    }

    const email = parsed.data.email.trim().toLowerCase();
    const [membersSnap, existingInvitesSnap] = await Promise.all([
      adminDb.collection('workspaceMembers').where('workspaceId', '==', workspaceId).limit(30).get(),
      adminDb
        .collection('workspaceInvites')
        .where('workspaceId', '==', workspaceId)
        .where('email', '==', email)
        .where('status', '==', 'pending')
        .limit(5)
        .get(),
    ]);
    if (membersSnap.size >= 25) {
      res.status(400).json({ error: 'This workspace has reached the 25-member limit.' });
      return;
    }
    if (membersSnap.docs.some((d) => String(d.data()['email'] || '').toLowerCase() === email)) {
      res.status(400).json({ error: 'That email is already a member of this workspace.' });
      return;
    }
    if (!existingInvitesSnap.empty) {
      res.status(400).json({ error: 'A pending invite already exists for this email.' });
      return;
    }

    const nowIso = new Date().toISOString();
    const wsData = wsSnap.data() as Record<string, unknown>;
    const inviteData = {
      workspaceId,
      workspaceName: String(wsData['name'] || 'Team workspace'),
      email,
      role: parsed.data.role,
      invitedByUid: req.user!.uid,
      invitedByName: req.user!.name || req.user!.email || 'Workspace admin',
      status: 'pending' as const,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    const ref = await adminDb.collection('workspaceInvites').add(inviteData);
    res.status(201).json({ invite: toWorkspaceInvite(ref.id, inviteData) });
  } catch (err) {
    const { status, message } = formatServerFirestoreError(err);
    res.status(status).json({ error: message });
  }
});

app.delete('/api/workspaces/:workspaceId/invites/:inviteId', requireAuth, async (req: AuthedRequest, res) => {
  const workspaceId = String(req.params['workspaceId'] || '');
  const inviteId = String(req.params['inviteId'] || '');
  if (!WORKSPACE_ID_REGEX.test(workspaceId) || !WORKSPACE_ID_REGEX.test(inviteId)) {
    res.status(400).json({ error: 'Invalid invite ID.' });
    return;
  }
  if (!adminDb) {
    res.status(503).json({ error: 'Firestore Admin SDK is not initialized.' });
    return;
  }

  try {
    if (workspaceId === req.user!.uid) {
      await ensurePersonalWorkspaceRecord(req.user!);
    }
    const callerSnap = await adminDb
      .collection('workspaceMembers')
      .doc(memberDocId(workspaceId, req.user!.uid))
      .get();
    if (!callerSnap.exists) {
      res.status(403).json({ error: 'You are not a member of this workspace.' });
      return;
    }
    const callerRole = (callerSnap.data() as Record<string, unknown>)['role'];
    if (callerRole !== 'owner' && callerRole !== 'admin') {
      res.status(403).json({ error: 'Only workspace owners and admins can revoke invites.' });
      return;
    }

    const inviteRef = adminDb.collection('workspaceInvites').doc(inviteId);
    const inviteSnap = await inviteRef.get();
    if (!inviteSnap.exists || (inviteSnap.data() as { workspaceId?: string }).workspaceId !== workspaceId) {
      res.status(404).json({ error: 'Invite not found.' });
      return;
    }
    await inviteRef.update({ status: 'revoked', updatedAt: new Date().toISOString() });
    res.json({ ok: true });
  } catch (err) {
    const { status, message } = formatServerFirestoreError(err);
    res.status(status).json({ error: message });
  }
});

app.post('/api/workspaces/invites/:inviteId/accept', requireAuth, async (req: AuthedRequest, res) => {
  const inviteId = String(req.params['inviteId'] || '');
  if (!WORKSPACE_ID_REGEX.test(inviteId)) {
    res.status(400).json({ error: 'Invalid invite ID.' });
    return;
  }
  if (!req.user!.email || !req.user!.emailVerified) {
    res.status(403).json({ error: 'A verified email address is required to accept team invites.' });
    return;
  }
  if (!adminDb) {
    res.status(503).json({ error: 'Firestore Admin SDK is not initialized.' });
    return;
  }

  try {
    const inviteRef = adminDb.collection('workspaceInvites').doc(inviteId);
    const inviteSnap = await inviteRef.get();
    if (!inviteSnap.exists) {
      res.status(404).json({ error: 'Invite not found.' });
      return;
    }
    const inviteData = inviteSnap.data() as Record<string, unknown>;
    if (inviteData['status'] !== 'pending') {
      res.status(400).json({ error: 'This invitation is no longer active.' });
      return;
    }
    if (String(inviteData['email'] || '').toLowerCase() !== req.user!.email.toLowerCase()) {
      res.status(403).json({ error: 'This invitation was sent to a different email address.' });
      return;
    }

    const wsId = String(inviteData['workspaceId'] || '');
    const wsSnap = await adminDb.collection('workspaces').doc(wsId).get();
    if (!wsSnap.exists) {
      res.status(404).json({ error: 'That workspace no longer exists.' });
      return;
    }

    const nowIso = new Date().toISOString();
    const role = isValidInvitableRole(inviteData['role']) ? inviteData['role'] : 'editor';
    const batch = adminDb.batch();
    batch.set(adminDb.collection('workspaceMembers').doc(memberDocId(wsId, req.user!.uid)), {
      workspaceId: wsId,
      userId: req.user!.uid,
      email: req.user!.email,
      displayName: req.user!.name || req.user!.email,
      photoURL: req.user!.picture || null,
      role,
      joinedAt: nowIso,
      updatedAt: nowIso,
    });
    batch.update(inviteRef, { status: 'accepted', updatedAt: nowIso });
    await batch.commit();

    res.json({ workspaceId: wsId });
  } catch (err) {
    const { status, message } = formatServerFirestoreError(err);
    res.status(status).json({ error: message });
  }
});

app.post('/api/workspaces/invites/:inviteId/decline', requireAuth, async (req: AuthedRequest, res) => {
  const inviteId = String(req.params['inviteId'] || '');
  if (!WORKSPACE_ID_REGEX.test(inviteId)) {
    res.status(400).json({ error: 'Invalid invite ID.' });
    return;
  }
  if (!req.user!.email || !req.user!.emailVerified) {
    res.status(403).json({ error: 'A verified email address is required to manage invites.' });
    return;
  }
  if (!adminDb) {
    res.status(503).json({ error: 'Firestore Admin SDK is not initialized.' });
    return;
  }

  try {
    const inviteRef = adminDb.collection('workspaceInvites').doc(inviteId);
    const inviteSnap = await inviteRef.get();
    if (!inviteSnap.exists) {
      res.status(404).json({ error: 'Invite not found.' });
      return;
    }
    const inviteData = inviteSnap.data() as Record<string, unknown>;
    if (String(inviteData['email'] || '').toLowerCase() !== req.user!.email.toLowerCase()) {
      res.status(403).json({ error: 'This invitation was sent to a different email address.' });
      return;
    }
    if (inviteData['status'] !== 'pending') {
      res.status(400).json({ error: 'This invitation is no longer active.' });
      return;
    }
    await inviteRef.update({ status: 'declined', updatedAt: new Date().toISOString() });
    res.json({ ok: true });
  } catch (err) {
    const { status, message } = formatServerFirestoreError(err);
    res.status(status).json({ error: message });
  }
});

app.patch('/api/workspaces/:workspaceId/members/:memberUid', requireAuth, async (req: AuthedRequest, res) => {
  const workspaceId = String(req.params['workspaceId'] || '');
  const memberUid = String(req.params['memberUid'] || '');
  if (!WORKSPACE_ID_REGEX.test(workspaceId) || !WORKSPACE_ID_REGEX.test(memberUid)) {
    res.status(400).json({ error: 'Invalid workspace or member ID.' });
    return;
  }
  const parsed = updateMemberRoleSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid role.' });
    return;
  }
  if (!adminDb) {
    res.status(503).json({ error: 'Firestore Admin SDK is not initialized.' });
    return;
  }

  try {
    const [wsSnap, callerSnap, targetSnap] = await Promise.all([
      adminDb.collection('workspaces').doc(workspaceId).get(),
      adminDb.collection('workspaceMembers').doc(memberDocId(workspaceId, req.user!.uid)).get(),
      adminDb.collection('workspaceMembers').doc(memberDocId(workspaceId, memberUid)).get(),
    ]);
    if (!wsSnap.exists) {
      res.status(404).json({ error: 'Workspace not found.' });
      return;
    }
    if (!callerSnap.exists) {
      res.status(403).json({ error: 'You are not a member of this workspace.' });
      return;
    }
    if (!targetSnap.exists) {
      res.status(404).json({ error: 'Member not found.' });
      return;
    }

    const primaryOwnerUid = String((wsSnap.data() as Record<string, unknown>)['ownerUserId'] || '');
    const callerRole = (callerSnap.data() as Record<string, unknown>)['role'];
    const targetData = targetSnap.data() as Record<string, unknown>;
    const targetRole = isValidWorkspaceRole(targetData['role']) ? targetData['role'] : 'reviewer';

    if (memberUid === primaryOwnerUid) {
      res.status(400).json({ error: 'The primary workspace owner role cannot be changed.' });
      return;
    }
    if (callerRole !== 'owner' && callerRole !== 'admin') {
      res.status(403).json({ error: 'Only owners and admins can change member roles.' });
      return;
    }
    if ((targetRole === 'owner' || parsed.data.role === 'owner') && req.user!.uid !== primaryOwnerUid) {
      res.status(403).json({ error: 'Only the primary workspace owner can assign or change co-owners.' });
      return;
    }
    if ((targetRole === 'admin' || parsed.data.role === 'admin') && callerRole !== 'owner') {
      res.status(403).json({ error: 'Only workspace owners can manage admin roles.' });
      return;
    }

    const nowIso = new Date().toISOString();
    await adminDb
      .collection('workspaceMembers')
      .doc(memberDocId(workspaceId, memberUid))
      .update({ role: parsed.data.role, updatedAt: nowIso });

    res.json({
      member: toWorkspaceMember({ ...targetData, role: parsed.data.role, updatedAt: nowIso }),
    });
  } catch (err) {
    const { status, message } = formatServerFirestoreError(err);
    res.status(status).json({ error: message });
  }
});

app.delete('/api/workspaces/:workspaceId/members/:memberUid', requireAuth, async (req: AuthedRequest, res) => {
  const workspaceId = String(req.params['workspaceId'] || '');
  const memberUid = String(req.params['memberUid'] || '');
  if (!WORKSPACE_ID_REGEX.test(workspaceId) || !WORKSPACE_ID_REGEX.test(memberUid)) {
    res.status(400).json({ error: 'Invalid workspace or member ID.' });
    return;
  }
  if (!adminDb) {
    res.status(503).json({ error: 'Firestore Admin SDK is not initialized.' });
    return;
  }

  try {
    const [wsSnap, callerSnap, targetSnap] = await Promise.all([
      adminDb.collection('workspaces').doc(workspaceId).get(),
      adminDb.collection('workspaceMembers').doc(memberDocId(workspaceId, req.user!.uid)).get(),
      adminDb.collection('workspaceMembers').doc(memberDocId(workspaceId, memberUid)).get(),
    ]);
    if (!wsSnap.exists) {
      res.status(404).json({ error: 'Workspace not found.' });
      return;
    }
    if (!callerSnap.exists) {
      res.status(403).json({ error: 'You are not a member of this workspace.' });
      return;
    }
    if (!targetSnap.exists) {
      res.status(404).json({ error: 'Member not found.' });
      return;
    }

    const primaryOwnerUid = String((wsSnap.data() as Record<string, unknown>)['ownerUserId'] || '');
    const callerRole = (callerSnap.data() as Record<string, unknown>)['role'];
    const targetRole = (targetSnap.data() as Record<string, unknown>)['role'];
    if (memberUid === primaryOwnerUid) {
      res.status(400).json({ error: 'The primary workspace owner cannot be removed.' });
      return;
    }

    const isSelf = memberUid === req.user!.uid;
    if (!isSelf) {
      if (callerRole !== 'owner' && callerRole !== 'admin') {
        res.status(403).json({ error: 'Only owners and admins can remove members.' });
        return;
      }
      if (targetRole === 'owner' && req.user!.uid !== primaryOwnerUid) {
        res.status(403).json({ error: 'Only the primary workspace owner can remove co-owners.' });
        return;
      }
      if (targetRole === 'admin' && callerRole !== 'owner') {
        res.status(403).json({ error: 'Only workspace owners can remove admins.' });
        return;
      }
    }

    await adminDb.collection('workspaceMembers').doc(memberDocId(workspaceId, memberUid)).delete();
    res.json({ ok: true });
  } catch (err) {
    const { status, message } = formatServerFirestoreError(err);
    res.status(status).json({ error: message });
  }
});

// --- Approval workflow endpoints ---
const reviewNoteSchema = z.object({
  note: z.string().trim().max(1000, 'Review note is too long.').optional(),
});

const updateJobContentSchema = z.object({
  title: z.string().trim().max(120).optional(),
  caption: z.string().trim().min(1, 'Caption is required.').max(2200),
  hashtags: z.array(z.string().max(60)).max(15).default([]),
  resubmit: z.boolean().optional(),
});

app.post('/api/jobs/:jobId/approve', requireAuth, requireWorkspace('approve_jobs'), async (req: AuthedRequest, res) => {
  const jobId = String(req.params['jobId'] || '');
  if (!WORKSPACE_ID_REGEX.test(jobId)) {
    res.status(400).json({ error: 'Invalid job ID.' });
    return;
  }
  const parsed = reviewNoteSchema.safeParse(req.body || {});
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid review note.' });
    return;
  }
  if (!adminDb) {
    res.status(503).json({ error: 'Firestore Admin SDK is not initialized.' });
    return;
  }

  try {
    const ref = adminDb.collection('publishJobs').doc(jobId);
    const snap = await ref.get();
    if (!snap.exists) {
      res.status(404).json({ error: 'Publish job not found.' });
      return;
    }
    const data = snap.data() as Omit<PublishJobRecord, 'id'>;
    if (data.userId !== req.workspace!.scopeId) {
      res.status(403).json({ error: 'You do not have access to this job.' });
      return;
    }
    if (data.status !== 'pending_approval') {
      res.status(400).json({ error: 'Only jobs pending approval can be approved.' });
      return;
    }

    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const reviewerName = req.user!.name || req.user!.email || 'Reviewer';
    const scheduledMs = new Date(data.scheduledAt).getTime();
    const nextAttemptAt = Number.isFinite(scheduledMs) && scheduledMs > nowMs ? data.scheduledAt : nowIso;
    const isDueNow = nextAttemptAt <= nowIso;
    const note = parsed.data.note?.trim() || null;

    const updatedHistory: StatusHistoryEvent[] = [
      ...(data.statusHistory || []),
      {
        status: 'queued',
        timestamp: nowIso,
        message: note
          ? `Approved by ${reviewerName} (${note}). Queued for publishing.`
          : `Approved by ${reviewerName} and queued for publishing.`,
        attempt: data.attemptCount || 0,
      },
    ];

    const updates = {
      status: 'queued' as const,
      approvalStatus: 'approved' as const,
      reviewNote: note,
      reviewedByUid: req.user!.uid,
      reviewedByName: reviewerName,
      reviewedAt: nowIso,
      nextAttemptAt,
      statusHistory: updatedHistory,
      updatedAt: nowIso,
    };

    await ref.update(updates);
    if (isDueNow) {
      triggerJobProcessingSoon();
    }

    void dispatchUserWebhooks(req.workspace!.scopeId, 'queued', {
      title: data.title || data.videoFileName || 'Untitled video',
      destination: getDestinationLabel(data.platform, {
        youtubeFormat: data.youtubeFormat,
        facebookFormat: data.facebookFormat,
      }),
      message: `Approved by ${reviewerName} and queued for publishing.`,
      scheduledAt: data.scheduledAt,
    });

    res.json({ job: { id: snap.id, ...data, ...updates } });
  } catch (err) {
    const { status, message } = formatServerFirestoreError(err);
    res.status(status).json({ error: message });
  }
});

app.post('/api/jobs/:jobId/request-changes', requireAuth, requireWorkspace('approve_jobs'), async (req: AuthedRequest, res) => {
  const jobId = String(req.params['jobId'] || '');
  if (!WORKSPACE_ID_REGEX.test(jobId)) {
    res.status(400).json({ error: 'Invalid job ID.' });
    return;
  }
  const parsed = reviewNoteSchema.safeParse(req.body || {});
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid feedback note.' });
    return;
  }
  const note = parsed.data.note?.trim() || '';
  if (!note) {
    res.status(400).json({ error: 'Add a brief note explaining what needs to be changed.' });
    return;
  }
  if (!adminDb) {
    res.status(503).json({ error: 'Firestore Admin SDK is not initialized.' });
    return;
  }

  try {
    const ref = adminDb.collection('publishJobs').doc(jobId);
    const snap = await ref.get();
    if (!snap.exists) {
      res.status(404).json({ error: 'Publish job not found.' });
      return;
    }
    const data = snap.data() as Omit<PublishJobRecord, 'id'>;
    if (data.userId !== req.workspace!.scopeId) {
      res.status(403).json({ error: 'You do not have access to this job.' });
      return;
    }
    if (data.status !== 'pending_approval') {
      res.status(400).json({ error: 'Only jobs pending approval can be returned for changes.' });
      return;
    }

    const nowIso = new Date().toISOString();
    const reviewerName = req.user!.name || req.user!.email || 'Reviewer';
    const updatedHistory: StatusHistoryEvent[] = [
      ...(data.statusHistory || []),
      {
        status: 'changes_requested',
        timestamp: nowIso,
        message: `${reviewerName} requested changes: ${note}`,
        attempt: data.attemptCount || 0,
      },
    ];

    const updates = {
      status: 'changes_requested' as const,
      approvalStatus: 'changes_requested' as const,
      reviewNote: note,
      reviewedByUid: req.user!.uid,
      reviewedByName: reviewerName,
      reviewedAt: nowIso,
      statusHistory: updatedHistory,
      updatedAt: nowIso,
    };

    await ref.update(updates);
    res.json({ job: { id: snap.id, ...data, ...updates } });
  } catch (err) {
    const { status, message } = formatServerFirestoreError(err);
    res.status(status).json({ error: message });
  }
});

app.post('/api/jobs/:jobId/submit-approval', requireAuth, requireWorkspace('create_jobs'), async (req: AuthedRequest, res) => {
  const jobId = String(req.params['jobId'] || '');
  if (!WORKSPACE_ID_REGEX.test(jobId)) {
    res.status(400).json({ error: 'Invalid job ID.' });
    return;
  }
  if (!adminDb) {
    res.status(503).json({ error: 'Firestore Admin SDK is not initialized.' });
    return;
  }

  try {
    const ref = adminDb.collection('publishJobs').doc(jobId);
    const snap = await ref.get();
    if (!snap.exists) {
      res.status(404).json({ error: 'Publish job not found.' });
      return;
    }
    const data = snap.data() as Omit<PublishJobRecord, 'id'>;
    if (data.userId !== req.workspace!.scopeId) {
      res.status(403).json({ error: 'You do not have access to this job.' });
      return;
    }
    if (data.status !== 'changes_requested') {
      res.status(400).json({ error: 'Only posts with requested changes can be resubmitted.' });
      return;
    }

    const nowIso = new Date().toISOString();
    const actorName = req.user!.name || req.user!.email || 'Editor';
    const updatedHistory: StatusHistoryEvent[] = [
      ...(data.statusHistory || []),
      {
        status: 'pending_approval',
        timestamp: nowIso,
        message: `${actorName} resubmitted this post for approval.`,
        attempt: data.attemptCount || 0,
      },
    ];

    const updates = {
      status: 'pending_approval' as const,
      approvalStatus: 'pending' as const,
      statusHistory: updatedHistory,
      updatedAt: nowIso,
    };

    await ref.update(updates);
    res.json({ job: { id: snap.id, ...data, ...updates } });
  } catch (err) {
    const { status, message } = formatServerFirestoreError(err);
    res.status(status).json({ error: message });
  }
});

app.patch('/api/jobs/:jobId/content', requireAuth, requireWorkspace('create_jobs'), async (req: AuthedRequest, res) => {
  const jobId = String(req.params['jobId'] || '');
  if (!WORKSPACE_ID_REGEX.test(jobId)) {
    res.status(400).json({ error: 'Invalid job ID.' });
    return;
  }
  const parsed = updateJobContentSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid post content.' });
    return;
  }
  if (!adminDb) {
    res.status(503).json({ error: 'Firestore Admin SDK is not initialized.' });
    return;
  }

  try {
    const ref = adminDb.collection('publishJobs').doc(jobId);
    const snap = await ref.get();
    if (!snap.exists) {
      res.status(404).json({ error: 'Publish job not found.' });
      return;
    }
    const data = snap.data() as Omit<PublishJobRecord, 'id'>;
    if (data.userId !== req.workspace!.scopeId) {
      res.status(403).json({ error: 'You do not have access to this job.' });
      return;
    }
    if (data.status !== 'pending_approval' && data.status !== 'changes_requested') {
      res.status(400).json({ error: 'Only draft posts pending approval or needing changes can be edited.' });
      return;
    }

    const maxChars = SERVER_PLATFORM_CHAR_LIMITS[data.platform];
    if (parsed.data.caption.length > maxChars) {
      res.status(400).json({ error: `Caption for ${data.platform} exceeds the ${maxChars}-character limit.` });
      return;
    }

    const nowIso = new Date().toISOString();
    const actorName = req.user!.name || req.user!.email || 'Editor';
    const nextHashtags = parsed.data.hashtags
      .map((h) => h.trim())
      .filter(Boolean)
      .map((h) => (h.startsWith('#') ? h : `#${h}`));

    const shouldResubmit = Boolean(parsed.data.resubmit && data.status === 'changes_requested');
    const updatedHistory: StatusHistoryEvent[] = [
      ...(data.statusHistory || []),
      {
        status: shouldResubmit ? 'pending_approval' : data.status,
        timestamp: nowIso,
        message: shouldResubmit
          ? `${actorName} updated copy and resubmitted for approval.`
          : `${actorName} edited the draft copy.`,
        attempt: data.attemptCount || 0,
      },
    ];

    const updates: Record<string, unknown> = {
      title: parsed.data.title !== undefined ? parsed.data.title : data.title,
      caption: parsed.data.caption,
      hashtags: nextHashtags,
      statusHistory: updatedHistory,
      updatedAt: nowIso,
    };
    if (shouldResubmit) {
      updates['status'] = 'pending_approval';
      updates['approvalStatus'] = 'pending';
    }

    await ref.update(updates);
    res.json({ job: { id: snap.id, ...data, ...updates } });
  } catch (err) {
    const { status, message } = formatServerFirestoreError(err);
    res.status(status).json({ error: message });
  }
});

// --- Cancel / delete a queued or draft job ---
app.delete('/api/jobs/:jobId', requireAuth, requireWorkspace('delete_jobs'), async (req: AuthedRequest, res) => {
  const jobId = String(req.params['jobId'] || '');
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(jobId)) {
    res.status(400).json({ error: 'Invalid job ID.' });
    return;
  }
  if (!adminDb) {
    res.status(503).json({ error: 'Firestore Admin SDK is not initialized.' });
    return;
  }

  try {
    const ref = adminDb.collection('publishJobs').doc(jobId);
    const snap = await ref.get();
    if (!snap.exists) {
      res.status(404).json({ error: 'Publish job not found.' });
      return;
    }
    const data = snap.data() as Omit<PublishJobRecord, 'id'>;
    if (data.userId !== req.workspace!.scopeId) {
      res.status(403).json({ error: 'You do not have access to this job.' });
      return;
    }
    if (data.status === 'uploading') {
      res.status(400).json({ error: 'Cannot delete a job while uploading is in progress.' });
      return;
    }
    await ref.delete();
    res.json({ ok: true });
  } catch (err) {
    const { status, message } = formatServerFirestoreError(err);
    res.status(status).json({ error: message });
  }
});

// --- Start server + Vite middleware ---
async function startServer(): Promise<void> {
  const port = Number(process.env['PORT'] || 3000);

  if (process.env['NODE_ENV'] !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve('dist');
    app.use(express.static(distPath));
    app.get(/.*/, (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  startScheduler();

  app.listen(port, '0.0.0.0', () => {
    console.log(`Streamline server listening on http://0.0.0.0:${port}`);
  });
}

void startServer();
