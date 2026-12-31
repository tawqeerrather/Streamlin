import axios from 'axios';
import { getRedirectUri } from '../oauthHelpers.ts';

const THREADS_AUTH_URL = 'https://threads.net/oauth/authorize';
const THREADS_API_BASE = 'https://graph.threads.net';

export const THREADS_SCOPES = ['threads_basic', 'threads_content_publish', 'threads_manage_insights'];

export interface ThreadsAccountResult {
  accessToken: string;
  expiresAt: Date | null;
  platformAccountId: string;
  platformAccountName: string;
  scopesGranted: string[];
}

export function isThreadsConfigured(): boolean {
  return Boolean(process.env['THREADS_APP_ID'] && process.env['THREADS_APP_SECRET']);
}

export function getThreadsAuthUrl(state: string): string {
  const appId = process.env['THREADS_APP_ID'];
  const appSecret = process.env['THREADS_APP_SECRET'];
  if (!appId || !appSecret) {
    throw new Error('Missing THREADS_APP_ID and THREADS_APP_SECRET in AI Studio Settings > Secrets.');
  }

  const params = new URLSearchParams({
    client_id: appId,
    redirect_uri: getRedirectUri('threads'),
    scope: THREADS_SCOPES.join(','),
    response_type: 'code',
    state,
  });
  return `${THREADS_AUTH_URL}?${params.toString()}`;
}

export async function exchangeThreadsCodeAndFetchAccount(
  code: string,
): Promise<ThreadsAccountResult> {
  const appId = process.env['THREADS_APP_ID'] || '';
  const appSecret = process.env['THREADS_APP_SECRET'] || '';

  const form = new URLSearchParams({
    client_id: appId,
    client_secret: appSecret,
    grant_type: 'authorization_code',
    redirect_uri: getRedirectUri('threads'),
    code,
  });

  const shortRes = await axios.post<{ access_token?: string; user_id?: string | number }>(
    `${THREADS_API_BASE}/oauth/access_token`,
    form.toString(),
    {
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      timeout: 15_000,
    },
  );
  if (!shortRes.data.access_token) {
    throw new Error('Threads did not return an access token.');
  }

  let accessToken = shortRes.data.access_token;
  let expiresAt: Date | null = null;
  try {
    const longRes = await axios.get<{ access_token?: string; expires_in?: number }>(
      `${THREADS_API_BASE}/access_token`,
      {
        params: {
          grant_type: 'th_exchange_token',
          client_secret: appSecret,
          access_token: shortRes.data.access_token,
        },
        timeout: 15_000,
      },
    );
    if (longRes.data.access_token) {
      accessToken = longRes.data.access_token;
    }
    if (longRes.data.expires_in) {
      expiresAt = new Date(Date.now() + longRes.data.expires_in * 1000);
    }
  } catch {
    // Keep short-lived token if long-lived exchange isn't enabled on the app yet
  }

  const meRes = await axios.get<{ id?: string; username?: string; name?: string }>(
    `${THREADS_API_BASE}/v1.0/me`,
    {
      params: { fields: 'id,username,name', access_token: accessToken },
      timeout: 15_000,
    },
  );

  const userId = meRes.data.id || (shortRes.data.user_id ? String(shortRes.data.user_id) : '');
  if (!userId) {
    throw new Error('Threads did not return a user profile ID.');
  }

  const displayName = meRes.data.username
    ? `@${meRes.data.username}`
    : meRes.data.name || 'Threads Account';

  return {
    accessToken,
    expiresAt,
    platformAccountId: userId,
    platformAccountName: displayName,
    scopesGranted: [...THREADS_SCOPES],
  };
}
