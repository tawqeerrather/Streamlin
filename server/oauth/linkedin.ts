import axios from 'axios';
import { getRedirectUri } from '../oauthHelpers.ts';

const LINKEDIN_AUTH_URL = 'https://www.linkedin.com/oauth/v2/authorization';
const LINKEDIN_TOKEN_URL = 'https://www.linkedin.com/oauth/v2/accessToken';
const LINKEDIN_USERINFO_URL = 'https://api.linkedin.com/v2/userinfo';

export const LINKEDIN_SCOPES = ['openid', 'profile', 'w_member_social'];

export interface LinkedInAccountResult {
  accessToken: string;
  refreshToken: string | null;
  expiresAt: Date | null;
  platformAccountId: string;
  platformAccountName: string;
  scopesGranted: string[];
}

export function isLinkedInConfigured(): boolean {
  return Boolean(process.env['LINKEDIN_CLIENT_ID'] && process.env['LINKEDIN_CLIENT_SECRET']);
}

export function getLinkedInAuthUrl(state: string): string {
  const clientId = process.env['LINKEDIN_CLIENT_ID'];
  const clientSecret = process.env['LINKEDIN_CLIENT_SECRET'];
  if (!clientId || !clientSecret) {
    throw new Error('Missing LINKEDIN_CLIENT_ID and LINKEDIN_CLIENT_SECRET in AI Studio Settings > Secrets.');
  }

  const params = new URLSearchParams({
    response_type: 'code',
    client_id: clientId,
    redirect_uri: getRedirectUri('linkedin'),
    state,
    scope: LINKEDIN_SCOPES.join(' '),
  });
  return `${LINKEDIN_AUTH_URL}?${params.toString()}`;
}

export async function exchangeLinkedInCodeAndFetchAccount(
  code: string,
): Promise<LinkedInAccountResult> {
  const clientId = process.env['LINKEDIN_CLIENT_ID'] || '';
  const clientSecret = process.env['LINKEDIN_CLIENT_SECRET'] || '';

  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    code,
    redirect_uri: getRedirectUri('linkedin'),
    client_id: clientId,
    client_secret: clientSecret,
  });

  const tokenRes = await axios.post<{
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    scope?: string;
    error_description?: string;
  }>(LINKEDIN_TOKEN_URL, body.toString(), {
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    timeout: 15_000,
  });

  if (!tokenRes.data.access_token) {
    throw new Error(tokenRes.data.error_description || 'LinkedIn did not return an access token.');
  }

  const profileRes = await axios.get<{
    sub?: string;
    name?: string;
    given_name?: string;
    family_name?: string;
  }>(LINKEDIN_USERINFO_URL, {
    headers: { Authorization: `Bearer ${tokenRes.data.access_token}` },
    timeout: 15_000,
  });

  const memberId = profileRes.data.sub;
  if (!memberId) {
    throw new Error('LinkedIn did not return a member profile ID.');
  }

  const displayName =
    profileRes.data.name ||
    [profileRes.data.given_name, profileRes.data.family_name].filter(Boolean).join(' ') ||
    'LinkedIn Member';

  const scopesGranted = tokenRes.data.scope
    ? tokenRes.data.scope.split(/[,\s]+/).filter(Boolean)
    : [...LINKEDIN_SCOPES];

  return {
    accessToken: tokenRes.data.access_token,
    refreshToken: tokenRes.data.refresh_token || null,
    expiresAt: tokenRes.data.expires_in
      ? new Date(Date.now() + tokenRes.data.expires_in * 1000)
      : null,
    platformAccountId: memberId,
    platformAccountName: displayName,
    scopesGranted,
  };
}
