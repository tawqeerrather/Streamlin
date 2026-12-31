import crypto from 'node:crypto';
import type { Platform } from '../src/types.ts';

const STATE_TTL_MS = 10 * 60 * 1000;
const MAX_PENDING_STATES = 1000;
const MEDIA_URL_TTL_MS = 60 * 60 * 1000; // 1 hour for Instagram Reels async fetch

interface PendingStateEntry {
  nonceHash: string;
  userId: string; // Workspace scopeId where OAuth tokens are stored
  actorUid?: string; // Authenticated user who started the flow
  platform: Platform;
  codeVerifier?: string;
  expiresAt: number;
}

const globalStore = globalThis as typeof globalThis & {
  __streamlineOAuthStates?: Map<string, PendingStateEntry>;
  __streamlineMediaSecret?: string;
};

const pendingStates: Map<string, PendingStateEntry> =
  (globalStore.__streamlineOAuthStates ??= new Map<string, PendingStateEntry>());

export const STATE_COOKIE_NAME = 'streamline_oauth_nonce';

export function getAppUrl(): string {
  const raw = process.env['APP_URL'] || 'http://localhost:3000';
  return raw.replace(/\/+$/, '');
}

export function getExpectedOrigin(): string {
  return new URL(getAppUrl()).origin;
}

export function isAllowedRequestOrigin(originHeader: string | undefined): boolean {
  if (!originHeader) return false;
  try {
    return originHeader === getExpectedOrigin();
  } catch {
    return false;
  }
}

export function getCallbackPath(platform: Platform): string {
  return `/api/auth/${platform}/callback`;
}

export function getRedirectUri(platform: Platform): string {
  return `${getAppUrl()}${getCallbackPath(platform)}`;
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

export function createPkcePair(): { codeVerifier: string; codeChallenge: string } {
  const codeVerifier = crypto.randomBytes(32).toString('base64url');
  const codeChallenge = crypto.createHash('sha256').update(codeVerifier, 'ascii').digest('base64url');
  return { codeVerifier, codeChallenge };
}

export function createOAuthState(
  userId: string,
  platform: Platform,
  codeVerifier?: string,
): { state: string; nonce: string } {
  const now = Date.now();
  for (const [key, entry] of pendingStates.entries()) {
    if (entry.expiresAt <= now) pendingStates.delete(key);
  }
  while (pendingStates.size >= MAX_PENDING_STATES) {
    const oldestKey = pendingStates.keys().next().value;
    if (!oldestKey) break;
    pendingStates.delete(oldestKey);
  }

  const state = crypto.randomBytes(32).toString('hex');
  const nonce = crypto.randomBytes(32).toString('hex');
  pendingStates.set(state, {
    nonceHash: sha256Hex(nonce),
    userId,
    platform,
    codeVerifier,
    expiresAt: now + STATE_TTL_MS,
  });
  return { state, nonce };
}

export function consumeOAuthState(
  incomingState: string | undefined,
  cookieNonce: string | undefined,
  expectedPlatform: Platform,
): { userId: string; platform: Platform; codeVerifier?: string } | null {
  if (!incomingState || !cookieNonce) return null;
  const entry = pendingStates.get(incomingState);
  if (!entry) return null;
  pendingStates.delete(incomingState);

  if (entry.expiresAt <= Date.now()) return null;
  if (entry.platform !== expectedPlatform) return null;

  const expectedBuf = Buffer.from(entry.nonceHash, 'utf8');
  const actualBuf = Buffer.from(sha256Hex(cookieNonce), 'utf8');
  if (expectedBuf.length !== actualBuf.length) return null;
  if (!crypto.timingSafeEqual(expectedBuf, actualBuf)) return null;

  return { userId: entry.userId, platform: entry.platform, codeVerifier: entry.codeVerifier };
}

function getMediaSigningSecret(): string {
  const envSecret = process.env['MEDIA_SIGNING_SECRET']?.trim();
  if (envSecret && envSecret.length >= 16) return envSecret;
  if (!globalStore.__streamlineMediaSecret) {
    globalStore.__streamlineMediaSecret = crypto.randomBytes(32).toString('hex');
  }
  return globalStore.__streamlineMediaSecret;
}

export function createSignedMediaUrl(videoAssetId: string, ttlMs = MEDIA_URL_TTL_MS): string {
  const exp = Math.floor((Date.now() + ttlMs) / 1000);
  const sig = crypto
    .createHmac('sha256', getMediaSigningSecret())
    .update(`${videoAssetId}:${exp}`, 'utf8')
    .digest('hex');
  return `${getAppUrl()}/api/media/stream/${encodeURIComponent(videoAssetId)}?exp=${exp}&sig=${sig}`;
}

export function verifyMediaSignature(
  videoAssetId: string,
  expParam: string | undefined,
  sigParam: string | undefined,
): boolean {
  if (!expParam || !sigParam) return false;
  const exp = Number(expParam);
  if (!Number.isFinite(exp) || Math.floor(Date.now() / 1000) > exp) return false;

  const expectedSig = crypto
    .createHmac('sha256', getMediaSigningSecret())
    .update(`${videoAssetId}:${exp}`, 'utf8')
    .digest('hex');

  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  const actualBuf = Buffer.from(sigParam, 'utf8');
  if (expectedBuf.length !== actualBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, actualBuf);
}

export function renderOAuthCallbackHtml(
  success: boolean,
  platform?: Platform,
  errorMessage?: string,
  customPayload?: Record<string, unknown>,
): string {
  const payload =
    customPayload ??
    (success
      ? { type: 'OAUTH_AUTH_SUCCESS', platform }
      : { type: 'OAUTH_AUTH_ERROR', platform, error: errorMessage || 'Authentication failed' });
  const safeJson = JSON.stringify(payload).replace(/</g, '\\u003c');
  const heading = customPayload
    ? 'Select a Facebook Page'
    : success
      ? 'Account connected'
      : 'Connection failed';
  const statusText = customPayload
    ? 'Return to Streamline to pick which Facebook Page you want to connect.'
    : success
      ? 'You can return to Streamline. This window will close automatically.'
      : errorMessage || 'Authentication failed. You can close this window and try again.';

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${heading} — Streamline</title>
    <style>
      body { font-family: system-ui, -apple-system, sans-serif; background: #F8FAFC; color: #0F172A; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; padding: 24px; }
      .card { background: #FFFFFF; border: 1px solid #E2E8F0; border-radius: 12px; padding: 28px; max-width: 380px; text-align: center; }
      h1 { font-size: 18px; margin: 0 0 8px; }
      p { font-size: 14px; color: #475569; margin: 0; line-height: 1.5; }
    </style>
  </head>
  <body>
    <div class="card">
      <h1>${heading}</h1>
      <p>${statusText.replace(/[<>&"]/g, (ch) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[ch] || ch))}</p>
    </div>
    <script>
      (function () {
        var msg = ${safeJson};
        if (window.opener) {
          window.opener.postMessage(msg, window.location.origin);
          window.close();
        } else {
          window.location.href = '/';
        }
      })();
    </script>
  </body>
</html>`;
}
