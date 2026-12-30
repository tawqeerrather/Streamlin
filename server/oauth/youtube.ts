import { google } from 'googleapis';
import { getRedirectUri } from '../oauthHelpers.ts';

export const YOUTUBE_SCOPES = [
  'https://www.googleapis.com/auth/youtube.upload',
  'https://www.googleapis.com/auth/youtube.readonly',
];

export interface YouTubeAccountResult {
  accessToken: string;
  refreshToken: string | null;
  expiresAt: Date | null;
  platformAccountId: string;
  platformAccountName: string;
  scopesGranted: string[];
}

export function isYouTubeConfigured(): boolean {
  return Boolean(process.env['YOUTUBE_CLIENT_ID'] && process.env['YOUTUBE_CLIENT_SECRET']);
}

function createOAuth2Client() {
  const clientId = process.env['YOUTUBE_CLIENT_ID'];
  const clientSecret = process.env['YOUTUBE_CLIENT_SECRET'];
  if (!clientId || !clientSecret) {
    throw new Error('Missing YOUTUBE_CLIENT_ID and YOUTUBE_CLIENT_SECRET in AI Studio Settings > Secrets.');
  }
  return new google.auth.OAuth2(clientId, clientSecret, getRedirectUri('youtube'));
}

export function getYouTubeAuthUrl(state: string): string {
  const oauth2 = createOAuth2Client();
  return oauth2.generateAuthUrl({
    access_type: 'offline',
    prompt: 'consent',
    scope: YOUTUBE_SCOPES,
    state,
  });
}

export async function exchangeYouTubeCodeAndFetchChannel(code: string): Promise<YouTubeAccountResult> {
  const oauth2 = createOAuth2Client();
  const { tokens } = await oauth2.getToken(code);

  if (!tokens.access_token) {
    throw new Error('Google did not return a YouTube access token.');
  }

  oauth2.setCredentials(tokens);
  const youtube = google.youtube({ version: 'v3', auth: oauth2 });
  const channelRes = await youtube.channels.list({
    part: ['snippet'],
    mine: true,
  });

  const channel = channelRes.data.items?.[0];
  if (!channel?.id) {
    throw new Error('No YouTube channel was found on this Google account.');
  }

  const scopesGranted = tokens.scope
    ? tokens.scope.split(/\s+/).filter(Boolean)
    : [...YOUTUBE_SCOPES];

  return {
    accessToken: tokens.access_token,
    refreshToken: tokens.refresh_token || null,
    expiresAt: tokens.expiry_date ? new Date(tokens.expiry_date) : null,
    platformAccountId: channel.id,
    platformAccountName: channel.snippet?.title || 'YouTube Channel',
    scopesGranted,
  };
}

export async function revokeYouTubeToken(accessToken: string, refreshToken?: string | null): Promise<void> {
  const oauth2 = createOAuth2Client();
  const tokenToRevoke = refreshToken || accessToken;
  if (!tokenToRevoke) return;
  try {
    await oauth2.revokeToken(tokenToRevoke);
  } catch {
    // Best-effort remote revocation; Firestore deletion still completes
  }
}
