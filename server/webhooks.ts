import axios from 'axios';
import { decryptToken } from './crypto.ts';
import { adminDb } from './firebaseAdmin.ts';
import type { WebhookEvent, WebhookProvider, WebhookSummary } from '../src/types.ts';

const DISCORD_ALLOWED_HOSTS = new Set([
  'discord.com',
  'discordapp.com',
  'ptb.discord.com',
  'canary.discord.com',
]);

const SLACK_ALLOWED_HOSTS = new Set(['hooks.slack.com', 'hooks.slack-gov.com']);

export interface WebhookDispatchInfo {
  title: string;
  destination: string;
  message: string;
  scheduledAt?: string;
  postUrl?: string | null;
  errorMessage?: string | null;
  attemptCount?: number;
  isTest?: boolean;
}

export function validateWebhookUrl(provider: WebhookProvider, rawUrl: string): string {
  const trimmed = rawUrl.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('Enter a valid HTTPS webhook URL.');
  }

  if (parsed.protocol !== 'https:') {
    throw new Error('Webhook URL must use HTTPS.');
  }

  const hostname = parsed.hostname.toLowerCase();
  if (provider === 'discord') {
    if (!DISCORD_ALLOWED_HOSTS.has(hostname) || !/^\/api\/webhooks\/\d+\/[a-zA-Z0-9_-]+$/.test(parsed.pathname)) {
      throw new Error(
        'Enter a valid Discord webhook URL (e.g. https://discord.com/api/webhooks/...).',
      );
    }
    return parsed.toString();
  }

  if (!SLACK_ALLOWED_HOSTS.has(hostname) || !/^\/services\/[A-Z0-9]+\/[A-Z0-9]+\/[a-zA-Z0-9]+$/i.test(parsed.pathname)) {
    throw new Error(
      'Enter a valid Slack incoming webhook URL (e.g. https://hooks.slack.com/services/...).',
    );
  }
  return parsed.toString();
}

export function maskWebhookUrl(provider: WebhookProvider, rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    const tail = parsed.pathname.slice(-4);
    const prefix = provider === 'discord' ? '/api/webhooks/' : '/services/';
    return `${parsed.origin}${prefix}••••${tail}`;
  } catch {
    return provider === 'discord'
      ? 'https://discord.com/api/webhooks/••••'
      : 'https://hooks.slack.com/services/••••';
  }
}

export function toWebhookSummary(id: string, raw: Record<string, unknown>): WebhookSummary {
  const provider = (raw['provider'] === 'slack' ? 'slack' : 'discord') as WebhookProvider;
  const events: WebhookEvent[] = Array.isArray(raw['events'])
    ? raw['events'].filter(
        (e): e is WebhookEvent => e === 'queued' || e === 'published' || e === 'failed',
      )
    : ['published', 'failed'];

  return {
    id,
    provider,
    name: String(raw['name'] || (provider === 'discord' ? 'Discord channel' : 'Slack channel')),
    maskedUrl: String(raw['maskedUrl'] || ''),
    events,
    enabled: Boolean(raw['enabled']),
    lastStatus:
      raw['lastStatus'] === 'ok' || raw['lastStatus'] === 'error' ? raw['lastStatus'] : null,
    lastError: typeof raw['lastError'] === 'string' ? raw['lastError'] : null,
    lastTriggeredAt: typeof raw['lastTriggeredAt'] === 'string' ? raw['lastTriggeredAt'] : null,
    createdAt: String(raw['createdAt'] || ''),
    updatedAt: String(raw['updatedAt'] || ''),
  };
}

function getEventMeta(event: WebhookEvent, isTest?: boolean): {
  label: string;
  discordColor: number;
  emoji: string;
} {
  if (isTest) {
    return { label: 'Test Alert', discordColor: 0x2563eb, emoji: '🔔' };
  }
  if (event === 'published') {
    return { label: 'Published Live', discordColor: 0x16a34a, emoji: '✅' };
  }
  if (event === 'failed') {
    return { label: 'Publish Failed', discordColor: 0xdc2626, emoji: '❌' };
  }
  return { label: 'Scheduled / Queued', discordColor: 0x2563eb, emoji: '🕒' };
}

function buildDiscordPayload(event: WebhookEvent, info: WebhookDispatchInfo) {
  const meta = getEventMeta(event, info.isTest);
  const fields: Array<{ name: string; value: string; inline?: boolean }> = [
    { name: 'Destination', value: info.destination.slice(0, 100), inline: true },
  ];
  if (info.scheduledAt) {
    fields.push({
      name: 'Scheduled',
      value: new Date(info.scheduledAt).toLocaleString('en-US', {
        dateStyle: 'medium',
        timeStyle: 'short',
      }),
      inline: true,
    });
  }
  if (info.attemptCount && info.attemptCount > 0) {
    fields.push({ name: 'Attempts', value: String(info.attemptCount), inline: true });
  }
  if (info.errorMessage) {
    fields.push({ name: 'Error', value: info.errorMessage.slice(0, 500), inline: false });
  }
  if (info.postUrl && /^https?:\/\//i.test(info.postUrl)) {
    fields.push({ name: 'Live Post', value: info.postUrl, inline: false });
  }

  return {
    username: 'Streamline',
    embeds: [
      {
        title: `${meta.emoji} ${meta.label}: ${info.title.slice(0, 160)}`,
        description: info.message.slice(0, 500),
        color: meta.discordColor,
        fields,
        timestamp: new Date().toISOString(),
        footer: { text: 'Streamline Publishing Alerts' },
      },
    ],
  };
}

function buildSlackPayload(event: WebhookEvent, info: WebhookDispatchInfo) {
  const meta = getEventMeta(event, info.isTest);
  const fields: Array<{ type: 'mrkdwn'; text: string }> = [
    { type: 'mrkdwn', text: `*Destination:*\n${info.destination.slice(0, 100)}` },
  ];
  if (info.scheduledAt) {
    fields.push({
      type: 'mrkdwn',
      text: `*Scheduled:*\n${new Date(info.scheduledAt).toLocaleString('en-US', {
        dateStyle: 'medium',
        timeStyle: 'short',
      })}`,
    });
  }
  if (info.attemptCount && info.attemptCount > 0) {
    fields.push({ type: 'mrkdwn', text: `*Attempts:*\n${info.attemptCount}` });
  }

  const blocks: Array<Record<string, unknown>> = [
    {
      type: 'header',
      text: {
        type: 'plain_text',
        text: `${meta.emoji} ${meta.label}`.slice(0, 140),
        emoji: true,
      },
    },
    {
      type: 'section',
      text: {
        type: 'mrkdwn',
        text: `*${info.title.slice(0, 160)}*\n${info.message.slice(0, 500)}`,
      },
    },
    {
      type: 'section',
      fields,
    },
  ];

  if (info.errorMessage) {
    blocks.push({
      type: 'section',
      text: {
        type: 'mrkdwn',
        text: `*Error:* ${info.errorMessage.slice(0, 500)}`,
      },
    });
  }

  if (info.postUrl && /^https?:\/\//i.test(info.postUrl)) {
    blocks.push({
      type: 'section',
      text: {
        type: 'mrkdwn',
        text: `<${info.postUrl}|View published post>`,
      },
    });
  }

  return {
    text: `${meta.emoji} ${meta.label} — ${info.title} (${info.destination}): ${info.message}`,
    blocks,
  };
}

export async function sendWebhookPayload(
  provider: WebhookProvider,
  rawUrl: string,
  event: WebhookEvent,
  info: WebhookDispatchInfo,
): Promise<void> {
  // Re-validate stored URL right before outbound call to prevent SSRF
  const safeUrl = validateWebhookUrl(provider, rawUrl);
  const body =
    provider === 'discord'
      ? buildDiscordPayload(event, info)
      : buildSlackPayload(event, info);

  const res = await axios.post(safeUrl, body, {
    headers: { 'Content-Type': 'application/json' },
    timeout: 8_000,
    maxRedirects: 0,
    validateStatus: () => true,
  });

  if (res.status < 200 || res.status >= 300) {
    const detail =
      typeof res.data === 'string' && res.data.trim()
        ? res.data.trim().slice(0, 180)
        : `HTTP ${res.status}`;
    throw new Error(`Webhook endpoint rejected payload (${detail}).`);
  }
}

export async function dispatchUserWebhooks(
  userId: string,
  event: WebhookEvent,
  info: WebhookDispatchInfo,
): Promise<void> {
  if (!adminDb) return;
  try {
    const snap = await adminDb
      .collection('webhooks')
      .where('userId', '==', userId)
      .limit(20)
      .get();

    const targets = snap.docs
      .map((docSnap) => ({ id: docSnap.id, data: docSnap.data() as Record<string, unknown> }))
      .filter(({ data }) => {
        if (!data['enabled']) return false;
        const events = Array.isArray(data['events']) ? data['events'] : [];
        return events.includes(event);
      });

    if (targets.length === 0) return;

    await Promise.allSettled(
      targets.map(async ({ id, data }) => {
        const nowIso = new Date().toISOString();
        const provider = (data['provider'] === 'slack' ? 'slack' : 'discord') as WebhookProvider;
        try {
          const rawUrl = decryptToken(String(data['urlEncrypted'] || ''));
          await sendWebhookPayload(provider, rawUrl, event, info);
          await adminDb!.collection('webhooks').doc(id).update({
            lastStatus: 'ok',
            lastError: null,
            lastTriggeredAt: nowIso,
            updatedAt: nowIso,
          });
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Delivery failed.';
          await adminDb!.collection('webhooks').doc(id).update({
            lastStatus: 'error',
            lastError: msg.slice(0, 300),
            lastTriggeredAt: nowIso,
            updatedAt: nowIso,
          });
        }
      }),
    );
  } catch {
    // Webhooks are best-effort and must never break publishing workflows
  }
}
