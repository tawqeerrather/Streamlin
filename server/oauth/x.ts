import axios from 'axios';
import { getRedirectUri } from '../oauthHelpers.ts';

const X_AUTH_URL = 'https://x.com/i/oauth2/authorize';
const X_TOKEN_URL = 'https://api.x.com/2/oauth2/token';
const X_REVOKE_URL = 'https://api.x.com/2/oauth2/revoke';
const X_ME_URL = 'https://api.x.com/2/users/me';

export const X_SCOPES = ['tweet.read', 'tweet.write', 'users.read', 'media.write', 'offline.access'];

export interface XAccountResult {
  accessToken: string;
  refreshToken: string | null;
  expiresAt: Date | null;
  platformAccountId: string;
  platformAccountName: string;
  scopesGranted: string[];
}

export function isXConfigured(): boolean {
  return Boolean(process.env['X_CLIENT_ID'] && process.env['X_CLIENT_SECRET']);
}

function getBasicAuthHeader(): string {
  const clientId = process.env['X_CLIENT_ID'] || '';
  const clientSecret = process.env['X_CLIENT_SECRET'] || '';
  return `Basic ${Buffer.from(`${clientId}:${clientSecret}`, 'utf8').toString('base64')}`;
}

export function getXAuthUrl(state: string, codeChallenge: string): string {
  const clientId = process.env['X_CLIENT_ID'];
  const clientSecret = process.env['X_CLIENT_SECRET'];
  if (!clientId || !clientSecret) {
    throw new Error('Missing X_CLIENT_ID and X_CLIENT_SECRET in AI Studio Settings > Secrets.');
  }

  const params = new URLSearchParams({
    response_type: 'code',
    client_id: clientId,
    redirect_uri: getRedirectUri('x'),
    scope: X_SCOPES.join(' '),
    state,
    code_challenge: codeChallenge,
    code_challenge_method: 'S256',
  });
  return `${X_AUTH_URL}?${params.toString()}`;
}

export async function exchangeXCodeAndFetchAccount(
  code: string,
  codeVerifier: string,
): Promise<XAccountResult> {
  const body = new URLSearchParams({
    code,
    grant_type: 'authorization_code',
    redirect_uri: getRedirectUri('x'),
    code_verifier: codeVerifier,
  });

  const tokenRes = await axios.post<{
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    scope?: string;
    error_description?: string;
  }>(X_TOKEN_URL, body.toString(), {
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Authorization: getBasicAuthHeader(),
    },
    timeout: 15_000,
  });

  if (!tokenRes.data.access_token) {
    throw new Error(tokenRes.data.error_description || 'X did not return an access token.');
  }

  const meRes = await axios.get<{
    data?: { id?: string; username?: string; name?: string };
  }>(X_ME_URL, {
    headers: { Authorization: `Bearer ${tokenRes.data.access_token}` },
    timeout: 15_000,
  });

  const user = meRes.data.data;
  if (!user?.id) {
    throw new Error('X did not return a user profile.');
  }

  const scopesGranted = tokenRes.data.scope
    ? tokenRes.data.scope.split(/\s+/).filter(Boolean)
    : [...X_SCOPES];

  return {
    accessToken: tokenRes.data.access_token,
    refreshToken: tokenRes.data.refresh_token || null,
    expiresAt: tokenRes.data.expires_in
      ? new Date(Date.now() + tokenRes.data.expires_in * 1000)
      : null,
    platformAccountId: user.id,
    platformAccountName: user.username ? `@${user.username}` : user.name || 'X Account',
    scopesGranted,
  };
}

export async function refreshXToken(refreshToken: string): Promise<{
  accessToken: string;
  refreshToken: string;
  expiresAt: Date | null;
}> {
  const body = new URLSearchParams({
    refresh_token: refreshToken,
    grant_type: 'refresh_token',
  });

  const res = await axios.post<{
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
  }>(X_TOKEN_URL, body.toString(), {
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Authorization: getBasicAuthHeader(),
    },
    timeout: 15_000,
  });

  if (!res.data.access_token) {
    throw new Error('Failed to refresh X access token.');
  }

  return {
    accessToken: res.data.access_token,
    refreshToken: res.data.refresh_token || refreshToken,
    expiresAt: res.data.expires_in ? new Date(Date.now() + res.data.expires_in * 1000) : null,
  };
}

export async function revokeXToken(accessToken: string): Promise<void> {
  const clientId = process.env['X_CLIENT_ID'];
  const clientSecret = process.env['X_CLIENT_SECRET'];
  if (!clientId || !clientSecret || !accessToken) return;
  try {
    const body = new URLSearchParams({
      token: accessToken,
      token_type_hint: 'access_token',
    });
    await axios.post(X_REVOKE_URL, body.toString(), {
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Authorization: getBasicAuthHeader(),
      },
      timeout: 10_000,
    });
  } catch {
    // Best-effort remote revocation; Firestore deletion still completes
  }
}
