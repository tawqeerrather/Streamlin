import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import axios from 'axios';
import cookieParser from 'cookie-parser';
import express, { type NextFunction, type Request, type Response } from 'express';
import { Timestamp } from 'firebase-admin/firestore';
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
import { generatePlatformCaptions } from './server/gemini.ts';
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
  getRedirectUri,
  renderOAuthCallbackHtml,
  verifyMediaSignature,
} from './server/oauthHelpers.ts';
import { startScheduler, triggerJobProcessingSoon } from './server/scheduler.ts';
import {
  ALL_PLATFORMS,
  type ConnectionSummary,
  type Platform,
  type PublishJobRecord,
  type StatusHistoryEvent,
} from './src/types.ts';

const UPLOAD_ROOT = path.resolve('tmp_uploads');
const MAX_VIDEO_BYTES = 500 * 1024 * 1024; // 500 MB safety ceiling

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

interface AuthedRequest extends Request {
  user?: {
    uid: string;
    email?: string;
    name?: string;
  };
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
      name: decoded.name,
    };
    next();
  } catch {
    res.status(401).json({ error: 'Invalid or expired sign-in session. Please sign in again.' });
  }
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

// --- Connections summary (sanitized: never returns tokens) ---
app.get('/api/connections', requireAuth, async (req: AuthedRequest, res) => {
  const userId = req.user!.uid;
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
app.delete('/api/connections/:platform', requireAuth, async (req: AuthedRequest, res) => {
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
    const ref = adminDb.collection('socialConnections').doc(`${req.user!.uid}_${platform}`);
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
app.get('/api/oauth/:platform/url', requireAuth, (req: AuthedRequest, res) => {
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
  const { state, nonce } = createOAuthState(req.user!.uid, platform, pkce?.codeVerifier);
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

app.post('/api/oauth/facebook/select-page', requireAuth, async (req: AuthedRequest, res) => {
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
    req.user!.uid,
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
      .doc(`${req.user!.uid}_facebook`)
      .set({
        userId: req.user!.uid,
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

// --- Multipart video upload ---
app.post('/api/videos/upload', requireAuth, (req: AuthedRequest, res) => {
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

    const rawDuration = Number(req.body?.['durationSeconds'] ?? 0);
    const rawWidth = Number(req.body?.['width'] ?? 0);
    const rawHeight = Number(req.body?.['height'] ?? 0);
    const safeFileName = path.basename(file.originalname).slice(0, 255) || 'video.mp4';
    const assetId = crypto.randomUUID();
    const nowIso = new Date().toISOString();

    try {
      await adminDb.collection('videoAssets').doc(assetId).set({
        userId: req.user!.uid,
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
          userId: req.user!.uid,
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

// --- Chunked resumable video upload (for large files > 20 MB up to 500 MB) ---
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

app.post('/api/videos/upload/init', requireAuth, (req: AuthedRequest, res) => {
  cleanupExpiredResumableUploads();
  const parsed = initResumableSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid upload initialization.' });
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
    userId: req.user!.uid,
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
    if (session.userId !== req.user!.uid) {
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

app.post('/api/videos/upload/complete/:uploadId', requireAuth, async (req: AuthedRequest, res) => {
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
  if (session.userId !== req.user!.uid) {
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
      userId: req.user!.uid,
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
        userId: req.user!.uid,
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

app.post('/api/ai/captions', requireAuth, async (req: AuthedRequest, res) => {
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
      if (assetSnap.exists && (assetSnap.data() as { userId?: string }).userId === req.user!.uid) {
        const nowIso = new Date().toISOString();
        const batch = adminDb.batch();
        for (const draft of drafts) {
          const capRef = adminDb.collection('aiCaptions').doc();
          batch.set(capRef, {
            userId: req.user!.uid,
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
    const msg = err instanceof Error ? err.message : 'Caption generation failed.';
    res.status(500).json({ error: msg });
  }
});

// --- Create PublishJobs (one per target platform) ---
const createJobsSchema = z.object({
  videoAssetId: z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/),
  scheduledAt: z.string().datetime().nullable().optional(),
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

app.post('/api/jobs', requireAuth, async (req: AuthedRequest, res) => {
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
    if (asset.userId !== req.user!.uid) {
      res.status(403).json({ error: 'You do not have access to this video asset.' });
      return;
    }

    const nowIso = new Date().toISOString();
    const isFuture =
      Boolean(parsed.data.scheduledAt) && new Date(parsed.data.scheduledAt!).getTime() > Date.now() + 5000;
    const scheduledIso = isFuture ? parsed.data.scheduledAt! : nowIso;

    const batch = adminDb.batch();
    const createdJobs: PublishJobRecord[] = [];

    for (const target of parsed.data.targets) {
      const jobRef = adminDb.collection('publishJobs').doc();
      const history: StatusHistoryEvent[] = [
        {
          status: 'queued',
          timestamp: nowIso,
          message: isFuture
            ? `Scheduled for ${new Date(scheduledIso).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })}.`
            : 'Queued for immediate publishing.',
          attempt: 0,
        },
      ];

      const record: Omit<PublishJobRecord, 'id'> = {
        userId: req.user!.uid,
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
        status: 'queued',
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
    if (!isFuture) {
      triggerJobProcessingSoon();
    }

    res.status(201).json({ jobs: createdJobs });
  } catch (err) {
    const { status, message } = formatServerFirestoreError(err);
    res.status(status).json({ error: message });
  }
});

// --- List user's publish jobs ---
app.get('/api/jobs', requireAuth, async (req: AuthedRequest, res) => {
  if (!adminDb) {
    res.status(503).json({ error: 'Firestore Admin SDK is not initialized.' });
    return;
  }

  try {
    const snap = await adminDb
      .collection('publishJobs')
      .where('userId', '==', req.user!.uid)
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
app.get('/api/jobs/:jobId', requireAuth, async (req: AuthedRequest, res) => {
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
    if (data.userId !== req.user!.uid) {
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
app.post('/api/jobs/:jobId/retry', requireAuth, async (req: AuthedRequest, res) => {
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
    if (data.userId !== req.user!.uid) {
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

// --- Cancel / delete a queued job ---
app.delete('/api/jobs/:jobId', requireAuth, async (req: AuthedRequest, res) => {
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
    if (data.userId !== req.user!.uid) {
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
