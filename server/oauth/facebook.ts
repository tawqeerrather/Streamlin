import crypto from 'node:crypto';
import axios from 'axios';
import { getRedirectUri } from '../oauthHelpers.ts';

const GRAPH_VERSION = 'v23.0';
const GRAPH_BASE = `https://graph.facebook.com/${GRAPH_VERSION}`;
const PENDING_PAGE_TTL_MS = 10 * 60 * 1000;
const MAX_PENDING_SELECTIONS = 500;

export const FACEBOOK_SCOPES = [
  'pages_show_list',
  'pages_manage_posts',
  'pages_read_engagement',
  'publish_video',
];

export interface FacebookPageRecord {
  id: string;
  name: string;
  category?: string;
  accessToken: string;
}

export interface FacebookOAuthResult {
  pages: FacebookPageRecord[];
  expiresAt: Date | null;
  scopesGranted: string[];
}

interface PendingPageSelection {
  userId: string;
  pages: FacebookPageRecord[];
  expiresAt: Date | null;
  scopesGranted: string[];
  selectionExpiresAt: number;
}

const globalStore = globalThis as typeof globalThis & {
  __streamlinePendingFbPages?: Map<string, PendingPageSelection>;
};

const pendingSelections: Map<string, PendingPageSelection> =
  (globalStore.__streamlinePendingFbPages ??= new Map<string, PendingPageSelection>());

export function getFacebookAuthUrl(state: string): string {
  const appId = process.env['META_APP_ID'];
  const appSecret = process.env['META_APP_SECRET'];
  if (!appId || !appSecret) {
    throw new Error('Missing META_APP_ID and META_APP_SECRET in AI Studio Settings > Secrets.');
  }

  const params = new URLSearchParams({
    client_id: appId,
    redirect_uri: getRedirectUri('facebook'),
    state,
    scope: FACEBOOK_SCOPES.join(','),
    response_type: 'code',
  });
  return `https://www.facebook.com/${GRAPH_VERSION}/dialog/oauth?${params.toString()}`;
}

export async function exchangeFacebookCodeAndListPages(code: string): Promise<FacebookOAuthResult> {
  const appId = process.env['META_APP_ID'] || '';
  const appSecret = process.env['META_APP_SECRET'] || '';
  const redirectUri = getRedirectUri('facebook');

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

  const pagesRes = await axios.get<{
    data?: Array<{
      id: string;
      name: string;
      category?: string;
      access_token: string;
    }>;
  }>(`${GRAPH_BASE}/me/accounts`, {
    params: {
      fields: 'id,name,category,access_token',
      access_token: userAccessToken,
    },
    timeout: 15_000,
  });

  const pages: FacebookPageRecord[] = (pagesRes.data.data || [])
    .filter((p) => Boolean(p.id && p.access_token))
    .map((p) => ({
      id: p.id,
      name: p.name || 'Facebook Page',
      category: p.category,
      accessToken: p.access_token,
    }));

  if (pages.length === 0) {
    throw new Error('No managed Facebook Pages were found on this Meta account.');
  }

  return {
    pages,
    expiresAt,
    scopesGranted: [...FACEBOOK_SCOPES],
  };
}

export function savePendingPageSelection(
  userId: string,
  result: FacebookOAuthResult,
): string {
  const now = Date.now();
  for (const [key, entry] of pendingSelections.entries()) {
    if (entry.selectionExpiresAt <= now) pendingSelections.delete(key);
  }
  while (pendingSelections.size >= MAX_PENDING_SELECTIONS) {
    const oldest = pendingSelections.keys().next().value;
    if (!oldest) break;
    pendingSelections.delete(oldest);
  }

  const selectionToken = crypto.randomBytes(24).toString('hex');
  pendingSelections.set(selectionToken, {
    userId,
    pages: result.pages,
    expiresAt: result.expiresAt,
    scopesGranted: result.scopesGranted,
    selectionExpiresAt: now + PENDING_PAGE_TTL_MS,
  });
  return selectionToken;
}

export function consumePendingPageSelection(
  selectionToken: string,
  userId: string,
  pageId: string,
): { page: FacebookPageRecord; expiresAt: Date | null; scopesGranted: string[] } | null {
  const entry = pendingSelections.get(selectionToken);
  if (!entry) return null;
  if (entry.selectionExpiresAt <= Date.now()) {
    pendingSelections.delete(selectionToken);
    return null;
  }
  if (entry.userId !== userId) return null;

  const page = entry.pages.find((p) => p.id === pageId);
  if (!page) return null;

  pendingSelections.delete(selectionToken);
  return {
    page,
    expiresAt: entry.expiresAt,
    scopesGranted: entry.scopesGranted,
  };
}
