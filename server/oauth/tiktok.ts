import axios from 'axios';
import { getRedirectUri } from '../oauthHelpers.ts';

const TIKTOK_AUTH_URL = 'https://www.tiktok.com/v2/auth/authorize/';
const TIKTOK_TOKEN_URL = 'https://open.tiktokapis.com/v2/oauth/token/';
const TIKTOK_REVOKE_URL = 'https://open.tiktokapis.com/v2/oauth/revoke/';
const TIKTOK_USER_INFO_URL = 'https://open.tiktokapis.com/v2/user/info/';

export const TIKTOK_SCOPES = ['user.info.basic', 'video.publish', 'video.list'];

export interface TikTokAccountResult {
  accessToken: string;
  refreshToken: string | null;
  expiresAt: Date | null;
  platformAccountId: string;
  platformAccountName: string;
  scopesGranted: string[];
}

export function isTikTokConfigured(): boolean {
  return Boolean(process.env['TIKTOK_CLIENT_KEY'] && process.env['TIKTOK_CLIENT_SECRET']);
}

export function getTikTokAuthUrl(state: string, codeChallenge: string): string {
  const clientKey = process.env['TIKTOK_CLIENT_KEY'];
  const clientSecret = process.env['TIKTOK_CLIENT_SECRET'];
  if (!clientKey || !clientSecret) {
    throw new Error('Missing TIKTOK_CLIENT_KEY and TIKTOK_CLIENT_SECRET in AI Studio Settings > Secrets.');
  }

  const params = new URLSearchParams({
    client_key: clientKey,
    scope: TIKTOK_SCOPES.join(','),
    response_type: 'code',
    redirect_uri: getRedirectUri('tiktok'),
    state,
    code_challenge: codeChallenge,
    code_challenge_method: 'S256',
  });
  return `${TIKTOK_AUTH_URL}?${params.toString()}`;
}

export async function exchangeTikTokCodeAndFetchAccount(
  code: string,
  codeVerifier: string,
): Promise<TikTokAccountResult> {
  const clientKey = process.env['TIKTOK_CLIENT_KEY'] || '';
  const clientSecret = process.env['TIKTOK_CLIENT_SECRET'] || '';

  const body = new URLSearchParams({
    client_key: clientKey,
    client_secret: clientSecret,
    code,
    grant_type: 'authorization_code',
    redirect_uri: getRedirectUri('tiktok'),
    code_verifier: codeVerifier,
  });

  const tokenRes = await axios.post<{
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    open_id?: string;
    scope?: string;
    error_description?: string;
  }>(TIKTOK_TOKEN_URL, body.toString(), {
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    timeout: 15_000,
  });

  if (!tokenRes.data.access_token || !tokenRes.data.open_id) {
    throw new Error(tokenRes.data.error_description || 'TikTok did not return an access token.');
  }

  let displayName = 'TikTok Creator';
  try {
    const profileRes = await axios.get<{
      data?: { user?: { open_id?: string; display_name?: string; username?: string } };
    }>(TIKTOK_USER_INFO_URL, {
      params: { fields: 'open_id,display_name,username' },
      headers: { Authorization: `Bearer ${tokenRes.data.access_token}` },
      timeout: 15_000,
    });
    const user = profileRes.data.data?.user;
    if (user?.username) displayName = `@${user.username}`;
    else if (user?.display_name) displayName = user.display_name;
  } catch {
    // Fallback to default label if profile enrichment is temporarily unavailable
  }

  const scopesGranted = tokenRes.data.scope
    ? tokenRes.data.scope.split(/[,\s]+/).filter(Boolean)
    : [...TIKTOK_SCOPES];

  return {
    accessToken: tokenRes.data.access_token,
    refreshToken: tokenRes.data.refresh_token || null,
    expiresAt: tokenRes.data.expires_in
      ? new Date(Date.now() + tokenRes.data.expires_in * 1000)
      : null,
    platformAccountId: tokenRes.data.open_id,
    platformAccountName: displayName,
    scopesGranted,
  };
}

export async function refreshTikTokToken(refreshToken: string): Promise<{
  accessToken: string;
  refreshToken: string;
  expiresAt: Date | null;
}> {
  const clientKey = process.env['TIKTOK_CLIENT_KEY'] || '';
  const clientSecret = process.env['TIKTOK_CLIENT_SECRET'] || '';
  const body = new URLSearchParams({
    client_key: clientKey,
    client_secret: clientSecret,
    grant_type: 'refresh_token',
    refresh_token: refreshToken,
  });

  const res = await axios.post<{
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
  }>(TIKTOK_TOKEN_URL, body.toString(), {
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    timeout: 15_000,
  });

  if (!res.data.access_token) {
    throw new Error('Failed to refresh TikTok access token.');
  }

  return {
    accessToken: res.data.access_token,
    refreshToken: res.data.refresh_token || refreshToken,
    expiresAt: res.data.expires_in ? new Date(Date.now() + res.data.expires_in * 1000) : null,
  };
}

export async function revokeTikTokToken(accessToken: string): Promise<void> {
  const clientKey = process.env['TIKTOK_CLIENT_KEY'];
  const clientSecret = process.env['TIKTOK_CLIENT_SECRET'];
  if (!clientKey || !clientSecret || !accessToken) return;
  try {
    const body = new URLSearchParams({
      client_key: clientKey,
      client_secret: clientSecret,
      token: accessToken,
    });
    await axios.post(TIKTOK_REVOKE_URL, body.toString(), {
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      timeout: 10_000,
    });
  } catch {
    // Best-effort remote revocation; Firestore deletion still completes
  }
}
