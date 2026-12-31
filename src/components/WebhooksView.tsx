import { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  Plus,
  RefreshCw,
  Send,
  Trash2,
  Webhook,
} from 'lucide-react';
import type { WebhookEvent, WebhookProvider, WebhookSummary } from '../types';
import {
  apiCreateWebhook,
  apiDeleteWebhook,
  apiFetchWebhooks,
  apiTestWebhook,
  apiUpdateWebhook,
} from '../lib/api';
import { formatTimestamp } from '../lib/format';

interface WebhooksViewProps {
  onToast: (message: string) => void;
}

const EVENT_OPTIONS: Array<{ id: WebhookEvent; label: string; hint: string }> = [
  { id: 'published', label: 'Published live', hint: 'When a video finishes publishing with its link' },
  { id: 'failed', label: 'Failed after retries', hint: 'When all publish attempts fail with the error' },
  { id: 'queued', label: 'Queued / scheduled', hint: 'When a new video job or bulk batch is queued' },
];

function DiscordIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="#5865F2" aria-hidden="true">
      <path d="M20.32 4.37A19.79 19.79 0 0 0 15.42 2.84a.08.08 0 0 0-.08.04c-.21.38-.45.87-.61 1.25a18.27 18.27 0 0 0-5.48 0 12.6 12.6 0 0 0-.62-1.25.08.08 0 0 0-.08-.04A19.74 19.74 0 0 0 3.66 4.37a.07.07 0 0 0-.03.03C.53 9.05-.32 13.58.1 18.06a.08.08 0 0 0 .03.06 19.9 19.9 0 0 0 5.99 3.03.08.08 0 0 0 .09-.03c.46-.63.87-1.3 1.22-2a.08.08 0 0 0-.04-.11 13.1 13.1 0 0 1-1.87-.9.08.08 0 0 1-.01-.13c.13-.09.25-.19.37-.29a.08.08 0 0 1 .08-.01c3.93 1.79 8.18 1.79 12.06 0a.08.08 0 0 1 .08.01c.12.1.25.2.37.29a.08.08 0 0 1-.01.13c-.6.35-1.22.65-1.87.9a.08.08 0 0 0-.04.11c.36.7.77 1.37 1.22 2a.08.08 0 0 0 .09.03 19.83 19.83 0 0 0 6-3.03.08.08 0 0 0 .03-.06c.5-5.17-.84-9.67-3.55-13.66a.06.06 0 0 0-.03-.03ZM8.02 15.33c-1.18 0-2.16-1.08-2.16-2.42 0-1.33.96-2.42 2.16-2.42 1.21 0 2.18 1.1 2.16 2.42 0 1.34-.96 2.42-2.16 2.42Zm7.97 0c-1.18 0-2.16-1.08-2.16-2.42 0-1.33.96-2.42 2.16-2.42 1.21 0 2.18 1.1 2.16 2.42 0 1.34-.95 2.42-2.16 2.42Z" />
    </svg>
  );
}

function SlackIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
      <path fill="#E01E5A" d="M5.04 15.17a2.52 2.52 0 1 1-2.52-2.52h2.52v2.52Zm1.27 0a2.52 2.52 0 1 1 5.04 0v6.31a2.52 2.52 0 1 1-5.04 0v-6.31Z" />
      <path fill="#36C5F0" d="M8.83 5.04a2.52 2.52 0 1 1 2.52-2.52v2.52H8.83Zm0 1.27a2.52 2.52 0 1 1 0 5.04H2.52a2.52 2.52 0 1 1 0-5.04h6.31Z" />
      <path fill="#2EB67D" d="M18.96 8.83a2.52 2.52 0 1 1 2.52 2.52h-2.52V8.83Zm-1.27 0a2.52 2.52 0 1 1-5.04 0V2.52a2.52 2.52 0 1 1 5.04 0v6.31Z" />
      <path fill="#ECB22E" d="M15.17 18.96a2.52 2.52 0 1 1-2.52 2.52v-2.52h2.52Zm0-1.27a2.52 2.52 0 1 1 0-5.04h6.31a2.52 2.52 0 1 1 0 5.04h-6.31Z" />
    </svg>
  );
}

export function WebhooksView({ onToast }: WebhooksViewProps) {
  const [webhooks, setWebhooks] = useState<WebhookSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [provider, setProvider] = useState<WebhookProvider>('discord');
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [events, setEvents] = useState<WebhookEvent[]>(['published', 'failed']);
  const [saving, setSaving] = useState(false);

  const [testingId, setTestingId] = useState<string | null>(null);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const loadWebhooks = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await apiFetchWebhooks();
      setWebhooks(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load webhooks.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadWebhooks();
  }, [loadWebhooks]);

  const toggleEvent = (eventId: WebhookEvent) => {
    setEvents((prev) =>
      prev.includes(eventId) ? prev.filter((e) => e !== eventId) : [...prev, eventId],
    );
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!name.trim()) {
      setError('Enter a short label for this channel webhook.');
      return;
    }
    if (!url.trim()) {
      setError(`Paste your ${provider === 'discord' ? 'Discord' : 'Slack'} webhook URL.`);
      return;
    }
    if (events.length === 0) {
      setError('Select at least one publishing event to trigger alerts.');
      return;
    }

    setSaving(true);
    try {
      const created = await apiCreateWebhook({
        provider,
        name: name.trim(),
        url: url.trim(),
        events,
      });
      setWebhooks((prev) => [created, ...prev]);
      setName('');
      setUrl('');
      onToast(`${provider === 'discord' ? 'Discord' : 'Slack'} webhook added.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save webhook.');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleEnabled = async (hook: WebhookSummary) => {
    setError(null);
    setTogglingId(hook.id);
    try {
      const updated = await apiUpdateWebhook(hook.id, { enabled: !hook.enabled });
      setWebhooks((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update webhook.');
    } finally {
      setTogglingId(null);
    }
  };

  const handleToggleHookEvent = async (hook: WebhookSummary, eventId: WebhookEvent) => {
    const nextEvents = hook.events.includes(eventId)
      ? hook.events.filter((e) => e !== eventId)
      : [...hook.events, eventId];
    if (nextEvents.length === 0) {
      setError('Keep at least one event enabled per webhook.');
      return;
    }
    setError(null);
    setTogglingId(hook.id);
    try {
      const updated = await apiUpdateWebhook(hook.id, { events: nextEvents });
      setWebhooks((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update webhook events.');
    } finally {
      setTogglingId(null);
    }
  };

  const handleTest = async (hook: WebhookSummary) => {
    setError(null);
    setTestingId(hook.id);
    try {
      const updated = await apiTestWebhook(hook.id);
      setWebhooks((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
      onToast(`Test alert sent to ${hook.name}.`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Test webhook failed.';
      setError(msg);
      void loadWebhooks();
    } finally {
      setTestingId(null);
    }
  };

  const handleDelete = async (hook: WebhookSummary) => {
    setError(null);
    setDeletingId(hook.id);
    try {
      await apiDeleteWebhook(hook.id);
      setWebhooks((prev) => prev.filter((item) => item.id !== hook.id));
      onToast(`Removed ${hook.name}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete webhook.');
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header row */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-[#0F172A]">Discord & Slack webhooks</h2>
          <p className="text-xs text-[#64748B] mt-0.5">
            Webhook URLs are encrypted server-side and never returned in full to the browser.
          </p>
        </div>
        <button
          type="button"
          disabled={loading}
          onClick={() => void loadWebhooks()}
          className="inline-flex items-center justify-center gap-2 px-3.5 py-2 text-xs font-medium text-[#0F172A] bg-white border border-[#E2E8F0] hover:bg-[#F8FAFC] rounded-lg transition-colors disabled:opacity-60 whitespace-nowrap shrink-0 self-start sm:self-auto"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {error && (
        <div
          role="alert"
          className="flex items-start gap-2.5 p-4 bg-[#FEF2F2] border border-[#FECACA] rounded-xl text-sm text-[#991B1B]"
        >
          <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
          <p className="leading-relaxed">{error}</p>
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Create form */}
        <form
          onSubmit={(e) => void handleCreate(e)}
          className="xl:col-span-5 bg-white border border-[#E2E8F0] rounded-xl p-5 space-y-4"
        >
          <div className="flex items-center gap-2">
            <Webhook className="w-4 h-4 text-[#2563EB]" />
            <h3 className="text-sm font-semibold text-[#0F172A]">Add webhook destination</h3>
          </div>

          <div className="grid grid-cols-2 gap-1 p-1 bg-[#F1F5F9] rounded-lg">
            {(['discord', 'slack'] as const).map((item) => (
              <button
                key={item}
                type="button"
                onClick={() => setProvider(item)}
                className={`py-2 px-3 text-xs font-medium rounded-md transition-colors inline-flex items-center justify-center gap-2 ${
                  provider === item
                    ? 'bg-white text-[#0F172A] border border-[#E2E8F0]'
                    : 'text-[#475569] hover:text-[#0F172A]'
                }`}
              >
                {item === 'discord' ? (
                  <DiscordIcon className="w-4 h-4 shrink-0" />
                ) : (
                  <SlackIcon className="w-4 h-4 shrink-0" />
                )}
                {item === 'discord' ? 'Discord' : 'Slack'}
              </button>
            ))}
          </div>

          <div className="space-y-1">
            <label htmlFor="webhook-name" className="block text-xs font-medium text-[#475569]">
              Channel label
            </label>
            <input
              id="webhook-name"
              type="text"
              maxLength={60}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={provider === 'discord' ? '#publish-alerts' : '#social-ops'}
              className="w-full px-3 py-2 text-sm bg-white border border-[#E2E8F0] rounded-lg text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#2563EB] focus:outline-none"
            />
          </div>

          <div className="space-y-1">
            <label htmlFor="webhook-url" className="block text-xs font-medium text-[#475569]">
              {provider === 'discord' ? 'Discord webhook URL' : 'Slack incoming webhook URL'}
            </label>
            <input
              id="webhook-url"
              type="password"
              autoComplete="off"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder={
                provider === 'discord'
                  ? 'https://discord.com/api/webhooks/...'
                  : 'https://hooks.slack.com/services/...'
              }
              className="w-full px-3 py-2 text-sm font-mono bg-white border border-[#E2E8F0] rounded-lg text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#2563EB] focus:outline-none"
            />
          </div>

          <div className="space-y-2">
            <p className="text-xs font-medium text-[#475569]">Events to send</p>
            <div className="space-y-2">
              {EVENT_OPTIONS.map((opt) => (
                <label key={opt.id} className="flex items-start gap-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={events.includes(opt.id)}
                    onChange={() => toggleEvent(opt.id)}
                    className="w-4 h-4 mt-0.5 accent-[#2563EB] rounded shrink-0"
                  />
                  <div>
                    <p className="text-xs font-medium text-[#0F172A]">{opt.label}</p>
                    <p className="text-[11px] text-[#64748B]">{opt.hint}</p>
                  </div>
                </label>
              ))}
            </div>
          </div>

          <button
            type="submit"
            disabled={saving}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-lg transition-colors disabled:opacity-50"
          >
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
            {saving ? 'Saving…' : 'Save webhook'}
          </button>

          <div className="pt-3 border-t border-[#E2E8F0] text-[11px] text-[#64748B] leading-relaxed space-y-1">
            {provider === 'discord' ? (
              <p>
                <span className="font-medium text-[#0F172A]">Where to find it:</span> Discord channel{' '}
                → <span className="font-medium">Edit Channel</span> → <span className="font-medium">Integrations</span>{' '}
                → <span className="font-medium">Webhooks</span> → <span className="font-medium">Copy Webhook URL</span>.
              </p>
            ) : (
              <p>
                <span className="font-medium text-[#0F172A]">Where to find it:</span> Slack App settings{' '}
                → <span className="font-medium">Incoming Webhooks</span> → activate and add to a channel to copy the URL.
              </p>
            )}
          </div>
        </form>

        {/* Saved webhooks list */}
        <section className="xl:col-span-7 bg-white border border-[#E2E8F0] rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-[#E2E8F0] flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-[#0F172A]">Configured webhooks</h3>
            <span className="text-xs font-mono text-[#64748B] tabular-nums">
              {webhooks.length} {webhooks.length === 1 ? 'endpoint' : 'endpoints'}
            </span>
          </div>

          {loading ? (
            <div className="p-6 space-y-3 animate-pulse">
              <div className="h-16 bg-[#F1F5F9] rounded-lg" />
              <div className="h-16 bg-[#F1F5F9] rounded-lg" />
            </div>
          ) : webhooks.length === 0 ? (
            <div className="px-6 py-12 text-center space-y-1.5">
              <p className="text-sm font-medium text-[#0F172A]">No webhooks configured</p>
              <p className="text-xs text-[#64748B]">
                Add a Discord or Slack webhook on the left to receive real-time alerts when videos publish or fail.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-[#E2E8F0]">
              {webhooks.map((hook) => {
                const isTesting = testingId === hook.id;
                const isToggling = togglingId === hook.id;
                const isDeleting = deletingId === hook.id;

                return (
                  <div key={hook.id} className="p-5 space-y-3">
                    <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                      <div className="flex items-start gap-3 min-w-0">
                        <div className="w-9 h-9 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] flex items-center justify-center shrink-0">
                          {hook.provider === 'discord' ? (
                            <DiscordIcon className="w-4.5 h-4.5" />
                          ) : (
                            <SlackIcon className="w-4.5 h-4.5" />
                          )}
                        </div>
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="text-sm font-semibold text-[#0F172A] truncate">
                              {hook.name}
                            </p>
                            <span
                              className={`text-[11px] font-medium px-2 py-0.5 rounded border ${
                                hook.enabled
                                  ? 'bg-[#F0FDF4] border-[#BBF7D0] text-[#15803D]'
                                  : 'bg-[#F8FAFC] border-[#E2E8F0] text-[#64748B]'
                              }`}
                            >
                              {hook.enabled ? 'Active' : 'Paused'}
                            </span>
                          </div>
                          <p className="text-xs font-mono text-[#64748B] truncate">
                            {hook.maskedUrl}
                          </p>
                          {hook.lastTriggeredAt && (
                            <div className="flex items-center gap-1.5 text-[11px] pt-0.5">
                              {hook.lastStatus === 'ok' ? (
                                <CheckCircle2 className="w-3.5 h-3.5 text-[#16A34A] shrink-0" />
                              ) : (
                                <AlertCircle className="w-3.5 h-3.5 text-[#DC2626] shrink-0" />
                              )}
                              <span
                                className={
                                  hook.lastStatus === 'ok' ? 'text-[#15803D]' : 'text-[#B91C1C]'
                                }
                              >
                                {hook.lastStatus === 'ok'
                                  ? `Last sent ${formatTimestamp(hook.lastTriggeredAt)}`
                                  : `Last error: ${hook.lastError || 'Delivery failed'}`}
                              </span>
                            </div>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          disabled={isTesting}
                          onClick={() => void handleTest(hook)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#0F172A] bg-white border border-[#E2E8F0] hover:bg-[#F8FAFC] rounded-lg transition-colors disabled:opacity-50 whitespace-nowrap"
                        >
                          {isTesting ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin text-[#2563EB]" />
                          ) : (
                            <Send className="w-3.5 h-3.5 text-[#475569]" />
                          )}
                          Send test
                        </button>
                        <button
                          type="button"
                          disabled={isToggling}
                          onClick={() => void handleToggleEnabled(hook)}
                          className="px-3 py-1.5 text-xs font-medium text-[#475569] hover:text-[#0F172A] bg-white border border-[#E2E8F0] hover:bg-[#F8FAFC] rounded-lg transition-colors disabled:opacity-50 whitespace-nowrap"
                        >
                          {hook.enabled ? 'Pause' : 'Enable'}
                        </button>
                        <button
                          type="button"
                          disabled={isDeleting}
                          aria-label={`Delete webhook ${hook.name}`}
                          onClick={() => void handleDelete(hook)}
                          className="p-1.5 text-[#94A3B8] hover:text-[#DC2626] rounded-lg transition-colors disabled:opacity-50"
                        >
                          {isDeleting ? (
                            <Loader2 className="w-4 h-4 animate-spin" />
                          ) : (
                            <Trash2 className="w-4 h-4" />
                          )}
                        </button>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 pl-12">
                      {EVENT_OPTIONS.map((opt) => {
                        const active = hook.events.includes(opt.id);
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            disabled={isToggling}
                            onClick={() => void handleToggleHookEvent(hook, opt.id)}
                            className={`px-2 py-0.5 text-[11px] font-medium rounded border transition-colors ${
                              active
                                ? 'bg-[#EFF6FF] border-[#93C5FD] text-[#1D4ED8]'
                                : 'bg-white border-[#E2E8F0] text-[#94A3B8] hover:text-[#475569]'
                            }`}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
