import axios from 'axios';
import { getRedirectUri } from '../oauthHelpers.ts';

const PINTEREST_AUTH_URL = 'https://www.pinterest.com/oauth/';
const PINTEREST_API_BASE = 'https://api.pinterest.com/v5';

export const PINTEREST_SCOPES = ['user_accounts:read', 'boards:read', 'pins:read', 'pins:write'];

export interface PinterestAccountResult {
  accessToken: string;
  refreshToken: string | null;
  expiresAt: Date | null;
  platformAccountId: string;
  platformAccountName: string;
  scopesGranted: string[];
}

export function isPinterestConfigured(): boolean {
  return Boolean(process.env['PINTEREST_APP_ID'] && process.env['PINTEREST_APP_SECRET']);
}

function getBasicAuthHeader(): string {
  const appId = process.env['PINTEREST_APP_ID'] || '';
  const appSecret = process.env['PINTEREST_APP_SECRET'] || '';
  return `Basic ${Buffer.from(`${appId}:${appSecret}`, 'utf8').toString('base64')}`;
}

export function getPinterestAuthUrl(state: string): string {
  const appId = process.env['PINTEREST_APP_ID'];
  const appSecret = process.env['PINTEREST_APP_SECRET'];
  if (!appId || !appSecret) {
    throw new Error('Missing PINTEREST_APP_ID and PINTEREST_APP_SECRET in AI Studio Settings > Secrets.');
  }

  const params = new URLSearchParams({
    client_id: appId,
    redirect_uri: getRedirectUri('pinterest'),
    response_type: 'code',
    scope: PINTEREST_SCOPES.join(','),
    state,
  });
  return `${PINTEREST_AUTH_URL}?${params.toString()}`;
}

export async function exchangePinterestCodeAndFetchAccount(
  code: string,
): Promise<PinterestAccountResult> {
  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    code,
    redirect_uri: getRedirectUri('pinterest'),
  });

  const tokenRes = await axios.post<{
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    scope?: string;
    message?: string;
  }>(`${PINTEREST_API_BASE}/oauth/token`, body.toString(), {
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Authorization: getBasicAuthHeader(),
    },
    timeout: 15_000,
  });

  if (!tokenRes.data.access_token) {
    throw new Error(tokenRes.data.message || 'Pinterest did not return an access token.');
  }

  const profileRes = await axios.get<{
    username?: string;
    business_name?: string;
    account_type?: string;
  }>(`${PINTEREST_API_BASE}/user_account`, {
    headers: { Authorization: `Bearer ${tokenRes.data.access_token}` },
    timeout: 15_000,
  });

  const username = profileRes.data.username;
  const accountName = username
    ? `@${username}`
    : profileRes.data.business_name || 'Pinterest Account';

  const scopesGranted = tokenRes.data.scope
    ? tokenRes.data.scope.split(/[,\s]+/).filter(Boolean)
    : [...PINTEREST_SCOPES];

  return {
    accessToken: tokenRes.data.access_token,
    refreshToken: tokenRes.data.refresh_token || null,
    expiresAt: tokenRes.data.expires_in
      ? new Date(Date.now() + tokenRes.data.expires_in * 1000)
      : null,
    platformAccountId: username || accountName,
    platformAccountName: accountName,
    scopesGranted,
  };
}

export async function refreshPinterestToken(refreshToken: string): Promise<{
  accessToken: string;
  refreshToken: string;
  expiresAt: Date | null;
}> {
  const body = new URLSearchParams({
    grant_type: 'refresh_token',
    refresh_token: refreshToken,
  });

  const res = await axios.post<{
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
  }>(`${PINTEREST_API_BASE}/oauth/token`, body.toString(), {
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Authorization: getBasicAuthHeader(),
    },
    timeout: 15_000,
  });

  if (!res.data.access_token) {
    throw new Error('Failed to refresh Pinterest access token.');
  }

  return {
    accessToken: res.data.access_token,
    refreshToken: res.data.refresh_token || refreshToken,
    expiresAt: res.data.expires_in ? new Date(Date.now() + res.data.expires_in * 1000) : null,
  };
}
