import axios from 'axios';
import { getRedirectUri } from '../oauthHelpers.ts';

const SNAPCHAT_AUTH_URL = 'https://accounts.snapchat.com/accounts/oauth2/auth';
const SNAPCHAT_TOKEN_URL = 'https://accounts.snapchat.com/accounts/oauth2/token';
const SNAPCHAT_ME_URL = 'https://adsapi.snapchat.com/v1/me';

export const SNAPCHAT_SCOPES = ['snapchat-marketing-api'];

export interface SnapchatAccountResult {
  accessToken: string;
  refreshToken: string | null;
  expiresAt: Date | null;
  platformAccountId: string;
  platformAccountName: string;
  scopesGranted: string[];
}

export function isSnapchatConfigured(): boolean {
  return Boolean(process.env['SNAPCHAT_CLIENT_ID'] && process.env['SNAPCHAT_CLIENT_SECRET']);
}

export function getSnapchatAuthUrl(state: string): string {
  const clientId = process.env['SNAPCHAT_CLIENT_ID'];
  const clientSecret = process.env['SNAPCHAT_CLIENT_SECRET'];
  if (!clientId || !clientSecret) {
    throw new Error('Missing SNAPCHAT_CLIENT_ID and SNAPCHAT_CLIENT_SECRET in AI Studio Settings > Secrets.');
  }

  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: getRedirectUri('snapchat'),
    response_type: 'code',
    scope: SNAPCHAT_SCOPES.join(' '),
    state,
  });
  return `${SNAPCHAT_AUTH_URL}?${params.toString()}`;
}

export async function exchangeSnapchatCodeAndFetchAccount(
  code: string,
): Promise<SnapchatAccountResult> {
  const clientId = process.env['SNAPCHAT_CLIENT_ID'] || '';
  const clientSecret = process.env['SNAPCHAT_CLIENT_SECRET'] || '';

  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    code,
    redirect_uri: getRedirectUri('snapchat'),
    client_id: clientId,
    client_secret: clientSecret,
  });

  const tokenRes = await axios.post<{
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    scope?: string;
    error_description?: string;
  }>(SNAPCHAT_TOKEN_URL, body.toString(), {
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    timeout: 15_000,
  });

  if (!tokenRes.data.access_token) {
    throw new Error(tokenRes.data.error_description || 'Snapchat did not return an access token.');
  }

  let accountId = 'snapchat_account';
  let accountName = 'Snapchat Account';
  try {
    const meRes = await axios.get<{
      me?: { id?: string; display_name?: string; email?: string };
    }>(SNAPCHAT_ME_URL, {
      headers: { Authorization: `Bearer ${tokenRes.data.access_token}` },
      timeout: 15_000,
    });
    if (meRes.data.me?.id) accountId = meRes.data.me.id;
    if (meRes.data.me?.display_name) accountName = meRes.data.me.display_name;
    else if (meRes.data.me?.email) accountName = meRes.data.me.email;
  } catch {
    // Fallback label if profile lookup isn't enabled on this app tier
  }

  const scopesGranted = tokenRes.data.scope
    ? tokenRes.data.scope.split(/\s+/).filter(Boolean)
    : [...SNAPCHAT_SCOPES];

  return {
    accessToken: tokenRes.data.access_token,
    refreshToken: tokenRes.data.refresh_token || null,
    expiresAt: tokenRes.data.expires_in
      ? new Date(Date.now() + tokenRes.data.expires_in * 1000)
      : null,
    platformAccountId: accountId,
    platformAccountName: accountName,
    scopesGranted,
  };
}
