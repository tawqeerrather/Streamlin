import axios from 'axios';
import { getRedirectUri } from '../oauthHelpers.ts';

const GRAPH_VERSION = 'v23.0';
const GRAPH_BASE = `https://graph.facebook.com/${GRAPH_VERSION}`;

export const INSTAGRAM_SCOPES = [
  'pages_show_list',
  'pages_read_engagement',
  'instagram_basic',
  'instagram_content_publish',
];

export interface InstagramAccountResult {
  accessToken: string;
  expiresAt: Date | null;
  platformAccountId: string;
  platformAccountName: string;
  linkedPageId: string;
  scopesGranted: string[];
}

export function isMetaConfigured(): boolean {
  return Boolean(process.env['META_APP_ID'] && process.env['META_APP_SECRET']);
}

export function getInstagramAuthUrl(state: string): string {
  const appId = process.env['META_APP_ID'];
  const appSecret = process.env['META_APP_SECRET'];
  if (!appId || !appSecret) {
    throw new Error('Missing META_APP_ID and META_APP_SECRET in AI Studio Settings > Secrets.');
  }

  const params = new URLSearchParams({
    client_id: appId,
    redirect_uri: getRedirectUri('instagram'),
    state,
    scope: INSTAGRAM_SCOPES.join(','),
    response_type: 'code',
  });
  return `https://www.facebook.com/${GRAPH_VERSION}/dialog/oauth?${params.toString()}`;
}

async function exchangeMetaCodeForLongLivedToken(
  code: string,
  redirectUri: string,
): Promise<{ userAccessToken: string; expiresAt: Date | null }> {
  const appId = process.env['META_APP_ID'] || '';
  const appSecret = process.env['META_APP_SECRET'] || '';

  const shortRes = await axios.get<{ access_token?: string; expires_in?: number }>(
    `${GRAPH_BASE}/oauth/access_token`,
    {
      params: { client_id: appId, client_secret: appSecret, redirect_uri: redirectUri, code },
      timeout: 15_000,
    },
  );
  if (!shortRes.data.access_token) {
    throw new Error('Meta did not return an access token.');
  }

  const longRes = await axios.get<{ access_token?: string; expires_in?: number }>(
    `${GRAPH_BASE}/oauth/access_token`,
    {
      params: {
        grant_type: 'fb_exchange_token',
        client_id: appId,
        client_secret: appSecret,
        fb_exchange_token: shortRes.data.access_token,
      },
      timeout: 15_000,
    },
  );

  const userAccessToken = longRes.data.access_token || shortRes.data.access_token;
  const expiresAt = longRes.data.expires_in
    ? new Date(Date.now() + longRes.data.expires_in * 1000)
    : shortRes.data.expires_in
      ? new Date(Date.now() + shortRes.data.expires_in * 1000)
      : null;

  return { userAccessToken, expiresAt };
}

export async function exchangeInstagramCodeAndFetchAccount(
  code: string,
): Promise<InstagramAccountResult> {
  const { userAccessToken, expiresAt } = await exchangeMetaCodeForLongLivedToken(
    code,
    getRedirectUri('instagram'),
  );

  const pagesRes = await axios.get<{
    data?: Array<{
      id: string;
      name: string;
      access_token: string;
      instagram_business_account?: { id: string; username?: string };
    }>;
  }>(`${GRAPH_BASE}/me/accounts`, {
    params: {
      fields: 'id,name,access_token,instagram_business_account{id,username}',
      access_token: userAccessToken,
    },
    timeout: 15_000,
  });

  const pages = pagesRes.data.data || [];
  const pageWithIg = pages.find((page) => Boolean(page.instagram_business_account?.id));
  if (!pageWithIg || !pageWithIg.instagram_business_account) {
    throw new Error(
      'Your Instagram account must be a Business or Creator account connected to a Facebook Page.',
    );
  }

  const ig = pageWithIg.instagram_business_account;
  return {
    accessToken: pageWithIg.access_token,
    expiresAt,
    platformAccountId: ig.id,
    platformAccountName: ig.username ? `@${ig.username}` : pageWithIg.name,
    linkedPageId: pageWithIg.id,
    scopesGranted: [...INSTAGRAM_SCOPES],
  };
}

export async function revokeMetaPermissions(accessToken: string): Promise<void> {
  if (!accessToken) return;
  try {
    await axios.delete(`${GRAPH_BASE}/me/permissions`, {
      params: { access_token: accessToken },
      timeout: 10_000,
    });
  } catch {
    // Best-effort remote revocation; Firestore deletion still completes
  }
}
