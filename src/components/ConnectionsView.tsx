import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  ExternalLink,
  Loader2,
  RefreshCw,
  Unlink,
  X,
} from 'lucide-react';
import {
  PLATFORM_LABELS,
  type ConnectionSummary,
  type FacebookPageOption,
  type Platform,
} from '../types';
import { apiDisconnectPlatform, apiGetOAuthUrl, apiSelectFacebookPage } from '../lib/api';
import { formatTimestamp } from '../lib/format';
import { PlatformIcon } from './PlatformIcons';

interface ConnectionsViewProps {
  connections: ConnectionSummary[];
  loading: boolean;
  error: string | null;
  onRefresh: () => Promise<void>;
  onToast: (message: string) => void;
}

const PROVIDER_CONSOLE_URLS: Record<Platform, { label: string; url: string }> = {
  youtube: {
    label: 'Google Cloud Credentials',
    url: 'https://console.cloud.google.com/apis/credentials',
  },
  instagram: {
    label: 'Meta for Developers',
    url: 'https://developers.facebook.com/apps/',
  },
  facebook: {
    label: 'Meta for Developers',
    url: 'https://developers.facebook.com/apps/',
  },
  tiktok: {
    label: 'TikTok for Developers',
    url: 'https://developers.tiktok.com/apps/',
  },
  linkedin: {
    label: 'LinkedIn Developers',
    url: 'https://www.linkedin.com/developers/apps',
  },
  x: {
    label: 'X Developer Portal',
    url: 'https://developer.x.com/en/portal/dashboard',
  },
  pinterest: {
    label: 'Pinterest Developers',
    url: 'https://developers.pinterest.com/apps/',
  },
  threads: {
    label: 'Meta for Developers (Threads)',
    url: 'https://developers.facebook.com/apps/',
  },
  snapchat: {
    label: 'Snap Kit Developer Portal',
    url: 'https://kit.snapchat.com/manage/',
  },
};

const CONNECT_SHORT_LABELS: Record<Platform, string> = {
  youtube: 'YouTube',
  instagram: 'Instagram',
  facebook: 'Facebook',
  tiktok: 'TikTok',
  linkedin: 'LinkedIn',
  x: 'X',
  pinterest: 'Pinterest',
  threads: 'Threads',
  snapchat: 'Snapchat',
};

export function ConnectionsView({
  connections,
  loading,
  error,
  onRefresh,
  onToast,
}: ConnectionsViewProps) {
  const [connectingPlatform, setConnectingPlatform] = useState<Platform | null>(null);
  const [disconnectingPlatform, setDisconnectingPlatform] = useState<Platform | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [expandedGuides, setExpandedGuides] = useState<Record<string, boolean>>({});
  const [copiedUrl, setCopiedUrl] = useState<string | null>(null);
  const [pendingFbPages, setPendingFbPages] = useState<{
    selectionToken: string;
    pages: FacebookPageOption[];
  } | null>(null);
  const [selectingPageId, setSelectingPageId] = useState<string | null>(null);

  const popupRef = useRef<Window | null>(null);
  const pollRef = useRef<number | null>(null);

  const stopPolling = () => {
    if (pollRef.current !== null) {
      window.clearInterval(pollRef.current);
      pollRef.current = null;
    }
  };

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (!popupRef.current || event.source !== popupRef.current) return;

      const data = event.data as
        | {
            type?: string;
            platform?: Platform;
            error?: string;
            selectionToken?: string;
            pages?: FacebookPageOption[];
          }
        | undefined;
      if (data?.type === 'OAUTH_AUTH_SUCCESS') {
        stopPolling();
        popupRef.current = null;
        setConnectingPlatform(null);
        setPendingFbPages(null);
        setActionError(null);
        onToast(`${data.platform ? PLATFORM_LABELS[data.platform] : 'Account'} connected.`);
        void onRefresh();
      } else if (
        data?.type === 'OAUTH_PAGE_SELECTION_REQUIRED' &&
        data.selectionToken &&
        Array.isArray(data.pages) &&
        data.pages.length > 0
      ) {
        stopPolling();
        popupRef.current = null;
        setConnectingPlatform(null);
        setActionError(null);
        setPendingFbPages({
          selectionToken: data.selectionToken,
          pages: data.pages,
        });
      } else if (data?.type === 'OAUTH_AUTH_ERROR') {
        stopPolling();
        popupRef.current = null;
        setConnectingPlatform(null);
        setActionError(data.error || 'OAuth authorization failed.');
      }
    };

    window.addEventListener('message', handleMessage);
    return () => {
      window.removeEventListener('message', handleMessage);
      stopPolling();
    };
  }, [onRefresh, onToast]);

  const handleConnect = async (platform: Platform) => {
    setActionError(null);
    if (platform === 'facebook') {
      setPendingFbPages(null);
    }
    setConnectingPlatform(platform);

    try {
      const authUrl = await apiGetOAuthUrl(platform);
      const popup = window.open(authUrl, `streamline_oauth_${platform}`, 'width=600,height=720');
      if (!popup) {
        setConnectingPlatform(null);
        setActionError('Popup was blocked. Please allow popups for this site and click Connect again.');
        return;
      }
      popupRef.current = popup;
      stopPolling();
      pollRef.current = window.setInterval(() => {
        if (!popup.closed) return;
        stopPolling();
        popupRef.current = null;
        setConnectingPlatform(null);
        void onRefresh();
      }, 600);
    } catch (err) {
      setConnectingPlatform(null);
      setActionError(err instanceof Error ? err.message : 'Unable to start OAuth flow.');
      setExpandedGuides((prev) => ({ ...prev, [platform]: true }));
    }
  };

  const handleDisconnect = async (platform: Platform) => {
    setActionError(null);
    setDisconnectingPlatform(platform);
    try {
      await apiDisconnectPlatform(platform);
      onToast(`Disconnected ${PLATFORM_LABELS[platform]}.`);
      await onRefresh();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to disconnect account.');
    } finally {
      setDisconnectingPlatform(null);
    }
  };

  const handleSelectFacebookPage = async (pageId: string) => {
    if (!pendingFbPages) return;
    setActionError(null);
    setSelectingPageId(pageId);
    try {
      const selected = await apiSelectFacebookPage(pendingFbPages.selectionToken, pageId);
      setPendingFbPages(null);
      onToast(`Connected Facebook Page: ${selected.platformAccountName}.`);
      await onRefresh();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to save selected Facebook Page.');
    } finally {
      setSelectingPageId(null);
    }
  };

  const handleCopy = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopiedUrl(url);
      window.setTimeout(() => setCopiedUrl((curr) => (curr === url ? null : curr)), 1800);
    } catch {
      setActionError('Could not copy callback URL automatically.');
    }
  };

  const displayError = actionError || error;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <p className="text-sm text-[#475569] max-w-2xl leading-relaxed">
          Link your publishing destinations once. OAuth access and refresh tokens are encrypted at rest inside Firestore and accessed strictly by the Streamline server—never sent to your browser.
        </p>
        <button
          type="button"
          disabled={loading}
          onClick={() => void onRefresh()}
          className="inline-flex items-center justify-center gap-2 px-3.5 py-2 text-xs font-medium text-[#0F172A] bg-white border border-[#E2E8F0] hover:bg-[#F8FAFC] rounded-lg transition-colors disabled:opacity-60 whitespace-nowrap shrink-0 self-start sm:self-auto"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh status
        </button>
      </div>

      {displayError && (
        <div
          role="alert"
          className="flex items-start gap-2.5 p-4 bg-[#FEF2F2] border border-[#FECACA] rounded-xl text-sm text-[#991B1B]"
        >
          <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
          <p className="leading-relaxed">{displayError}</p>
        </div>
      )}

      {pendingFbPages && (
        <section
          aria-label="Choose a Facebook Page"
          className="bg-white border border-[#BFDBFE] rounded-xl p-6 space-y-4"
        >
          <div className="flex items-start justify-between gap-4">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-9 h-9 rounded-lg bg-[#EFF6FF] border border-[#BFDBFE] flex items-center justify-center shrink-0">
                <PlatformIcon platform="facebook" className="w-4.5 h-4.5" />
              </div>
              <div className="min-w-0">
                <h2 className="text-sm font-semibold text-[#0F172A]">
                  Select a Facebook Page to connect
                </h2>
                <p className="text-xs text-[#475569] mt-0.5">
                  Your Meta account manages multiple Pages. Choose the Page Streamline should link.
                </p>
              </div>
            </div>
            <button
              type="button"
              disabled={selectingPageId !== null}
              onClick={() => setPendingFbPages(null)}
              aria-label="Cancel Facebook Page selection"
              className="p-1.5 text-[#64748B] hover:text-[#0F172A] hover:bg-[#F8FAFC] rounded-md transition-colors disabled:opacity-50"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {pendingFbPages.pages.map((page) => {
              const isSelecting = selectingPageId === page.id;
              return (
                <button
                  key={page.id}
                  type="button"
                  disabled={selectingPageId !== null}
                  onClick={() => handleSelectFacebookPage(page.id)}
                  className="text-left p-4 bg-[#F8FAFC] hover:bg-[#EFF6FF] border border-[#E2E8F0] hover:border-[#93C5FD] rounded-lg transition-colors flex items-center justify-between gap-3 disabled:opacity-60"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-[#0F172A] truncate">{page.name}</p>
                    <p className="text-xs text-[#64748B] truncate mt-0.5">
                      {page.category ? page.category : `ID: ${page.id}`}
                    </p>
                  </div>
                  {isSelecting ? (
                    <Loader2 className="w-4 h-4 animate-spin text-[#2563EB] shrink-0" />
                  ) : (
                    <span className="text-xs font-medium text-[#2563EB] shrink-0">Select</span>
                  )}
                </button>
              );
            })}
          </div>
        </section>
      )}

      {loading && connections.length === 0 ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {[0, 1, 2, 3, 4, 5, 6, 7, 8].map((i) => (
            <div key={i} className="bg-white border border-[#E2E8F0] rounded-xl p-6 space-y-4 animate-pulse">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 bg-[#E2E8F0] rounded-lg" />
                <div className="space-y-1.5 flex-1">
                  <div className="h-4 w-28 bg-[#E2E8F0] rounded" />
                  <div className="h-3 w-20 bg-[#F1F5F9] rounded" />
                </div>
              </div>
              <div className="h-9 w-full bg-[#F1F5F9] rounded-lg" />
            </div>
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5 items-start">
          {connections.map((conn) => {
            const guideOpen =
              expandedGuides[conn.platform] !== undefined
                ? expandedGuides[conn.platform]
                : !conn.configured;
            const consoleInfo = PROVIDER_CONSOLE_URLS[conn.platform];
            const runtimeCallback = `${window.location.origin}/api/auth/${conn.platform}/callback`;

            return (
              <div
                key={conn.platform}
                className="bg-white border border-[#E2E8F0] rounded-xl p-6 flex flex-col gap-5"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-10 h-10 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] flex items-center justify-center shrink-0">
                      <PlatformIcon platform={conn.platform} className="w-5 h-5" />
                    </div>
                    <div className="min-w-0">
                      <h2 className="text-sm font-semibold text-[#0F172A]">
                        {PLATFORM_LABELS[conn.platform]}
                      </h2>
                      <p className="text-xs mt-0.5 truncate">
                        {conn.connected ? (
                          <span className="inline-flex items-center gap-1 text-[#15803D] font-medium">
                            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                            Connected
                          </span>
                        ) : (
                          <span className="text-[#64748B]">
                            {conn.configured ? 'Ready to connect' : 'OAuth keys needed'}
                          </span>
                        )}
                      </p>
                    </div>
                  </div>
                </div>

                {conn.connected ? (
                  <div className="text-xs text-[#475569] space-y-1.5 border-t border-[#E2E8F0] pt-4">
                    <p className="text-sm font-medium text-[#0F172A] truncate">
                      {conn.platformAccountName || 'Connected account'}
                    </p>
                    {conn.platformAccountId && (
                      <p className="font-mono text-[#64748B] truncate">
                        ID: {conn.platformAccountId}
                      </p>
                    )}
                    {conn.connectedAt && (
                      <p className="text-[#64748B]">
                        Connected{' '}
                        <span className="font-mono tabular-nums">
                          {formatTimestamp(conn.connectedAt)}
                        </span>
                      </p>
                    )}
                    {conn.expiresAt && (
                      <p className="text-[#64748B]">
                        Token expires{' '}
                        <span className="font-mono tabular-nums">
                          {formatTimestamp(conn.expiresAt)}
                        </span>
                      </p>
                    )}
                    {conn.scopesGranted && conn.scopesGranted.length > 0 && (
                      <p className="text-[11px] text-[#64748B] pt-1">
                        {conn.scopesGranted.length} permission{conn.scopesGranted.length === 1 ? '' : 's'} granted
                      </p>
                    )}
                  </div>
                ) : (
                  <p className="text-xs text-[#64748B] leading-relaxed border-t border-[#E2E8F0] pt-4">
                    {conn.setupNote ||
                      (conn.platform === 'instagram'
                        ? 'Your Instagram account must be a Business or Creator account linked to a Facebook Page.'
                        : '')}
                  </p>
                )}

                <div className="flex items-center gap-2">
                  {conn.connected ? (
                    <button
                      type="button"
                      disabled={disconnectingPlatform === conn.platform}
                      onClick={() => handleDisconnect(conn.platform)}
                      className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-medium text-[#0F172A] bg-white border border-[#E2E8F0] hover:bg-[#FEF2F2] hover:border-[#FECACA] hover:text-[#991B1B] rounded-lg transition-colors disabled:opacity-50 whitespace-nowrap"
                    >
                      {disconnectingPlatform === conn.platform ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <Unlink className="w-4 h-4" />
                      )}
                      Disconnect
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={connectingPlatform === conn.platform}
                      onClick={() => handleConnect(conn.platform)}
                      className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-medium text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-lg transition-colors disabled:opacity-50 whitespace-nowrap"
                    >
                      {connectingPlatform === conn.platform && (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      )}
                      {connectingPlatform === conn.platform
                        ? 'Waiting for sign-in…'
                        : `Connect ${CONNECT_SHORT_LABELS[conn.platform]}`}
                    </button>
                  )}
                </div>

                {/* Expandable setup reference (no key inputs) */}
                <div className="border-t border-[#E2E8F0] pt-3">
                  <button
                    type="button"
                    onClick={() =>
                      setExpandedGuides((prev) => ({
                        ...prev,
                        [conn.platform]: !guideOpen,
                      }))
                    }
                    className="w-full flex items-center justify-between text-xs font-medium text-[#475569] hover:text-[#0F172A] transition-colors"
                  >
                    <span>OAuth setup & callback URL</span>
                    {guideOpen ? (
                      <ChevronUp className="w-4 h-4 shrink-0" />
                    ) : (
                      <ChevronDown className="w-4 h-4 shrink-0" />
                    )}
                  </button>

                  {guideOpen && (
                    <div className="mt-3 space-y-3 text-xs text-[#475569]">
                      <div className="space-y-1">
                        <p className="font-medium text-[#0F172A]">Callback URL</p>
                        <div className="flex items-center gap-1.5">
                          <code className="flex-1 bg-[#F8FAFC] border border-[#E2E8F0] rounded-md px-2.5 py-1.5 font-mono text-[11px] text-[#0F172A] truncate">
                            {runtimeCallback}
                          </code>
                          <button
                            type="button"
                            onClick={() => handleCopy(runtimeCallback)}
                            aria-label="Copy callback URL"
                            className="p-1.5 bg-white border border-[#E2E8F0] hover:bg-[#F8FAFC] rounded-md text-[#475569] shrink-0"
                          >
                            {copiedUrl === runtimeCallback ? (
                              <Check className="w-3.5 h-3.5 text-[#15803D]" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                          </button>
                        </div>
                      </div>

                      <div className="space-y-1">
                        <p className="font-medium text-[#0F172A]">
                          Required Secrets (Settings &gt; Secrets)
                        </p>
                        <p className="font-mono text-[11px] text-[#475569]">
                          {conn.requiredEnvVars.join(' · ')}
                        </p>
                      </div>

                      <div className="space-y-1">
                        <p className="font-medium text-[#0F172A]">Scopes</p>
                        <p className="font-mono text-[11px] text-[#64748B] break-words leading-relaxed">
                          {conn.scopes.join(', ')}
                        </p>
                      </div>

                      <a
                        href={consoleInfo.url}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 font-medium text-[#2563EB] hover:text-[#1D4ED8]"
                      >
                        Open {consoleInfo.label}
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Explicit OAuth Callback URL & Environment Reference */}
      <section className="bg-white border border-[#E2E8F0] rounded-xl p-6 space-y-4">
        <div className="space-y-1">
          <h2 className="text-sm font-semibold text-[#0F172A]">
            OAuth callback URLs &amp; environment setup
          </h2>
          <p className="text-xs text-[#475569] leading-relaxed">
            Register the exact redirect URL below in each developer console, then add the matching secret keys in AI Studio under{' '}
            <span className="font-medium text-[#0F172A]">Settings &gt; Secrets</span> (optional:{' '}
            <code className="font-mono text-[11px] text-[#0F172A]">TOKEN_ENCRYPTION_KEY</code> to persist AES-256-GCM token encryption across server restarts; review integrations under{' '}
            <span className="font-medium text-[#0F172A]">Settings &gt; Integrations</span>).
          </p>
        </div>

        <div className="overflow-x-auto -mx-6 px-6">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-[#E2E8F0] text-[#64748B] font-medium">
                <th className="py-2.5 pr-4 whitespace-nowrap">Platform</th>
                <th className="py-2.5 px-4 whitespace-nowrap">Callback URL (current origin)</th>
                <th className="py-2.5 px-4 whitespace-nowrap">Secrets</th>
                <th className="py-2.5 pl-4 whitespace-nowrap">Required account note</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0]">
              {(
                [
                  {
                    platform: 'youtube' as Platform,
                    path: '/api/auth/youtube/callback',
                    secrets: 'YOUTUBE_CLIENT_ID, YOUTUBE_CLIENT_SECRET',
                    note: 'Enable YouTube Data API v3 in Google Cloud Console.',
                  },
                  {
                    platform: 'instagram' as Platform,
                    path: '/api/auth/instagram/callback',
                    secrets: 'META_APP_ID, META_APP_SECRET',
                    note: 'Requires an Instagram Business or Creator account connected to a Facebook Page.',
                  },
                  {
                    platform: 'facebook' as Platform,
                    path: '/api/auth/facebook/callback',
                    secrets: 'META_APP_ID, META_APP_SECRET',
                    note: 'Choose a Facebook Page managed by your Meta account (auto-selects if you have one). Covers both Page videos and Facebook Reels.',
                  },
                  {
                    platform: 'tiktok' as Platform,
                    path: '/api/auth/tiktok/callback',
                    secrets: 'TIKTOK_CLIENT_KEY, TIKTOK_CLIENT_SECRET',
                    note: 'Enable Content Posting API and Login Kit in TikTok for Developers.',
                  },
                  {
                    platform: 'linkedin' as Platform,
                    path: '/api/auth/linkedin/callback',
                    secrets: 'LINKEDIN_CLIENT_ID, LINKEDIN_CLIENT_SECRET',
                    note: 'Enable Share on LinkedIn and OpenID Connect products on your app.',
                  },
                  {
                    platform: 'x' as Platform,
                    path: '/api/auth/x/callback',
                    secrets: 'X_CLIENT_ID, X_CLIENT_SECRET',
                    note: 'Enable OAuth 2.0 User authentication with read, write, and media.write scopes.',
                  },
                  {
                    platform: 'pinterest' as Platform,
                    path: '/api/auth/pinterest/callback',
                    secrets: 'PINTEREST_APP_ID, PINTEREST_APP_SECRET',
                    note: 'Create at least one board on your Pinterest account for Video Pins.',
                  },
                  {
                    platform: 'threads' as Platform,
                    path: '/api/auth/threads/callback',
                    secrets: 'THREADS_APP_ID, THREADS_APP_SECRET',
                    note: 'Enable the Threads API product in Meta for Developers.',
                  },
                  {
                    platform: 'snapchat' as Platform,
                    path: '/api/auth/snapchat/callback',
                    secrets: 'SNAPCHAT_CLIENT_ID, SNAPCHAT_CLIENT_SECRET',
                    note: 'Requires a Snapchat Business / Public Profile account in Snap Kit.',
                  },
                ]
              ).map((row) => {
                const url = `${window.location.origin}${row.path}`;
                return (
                  <tr key={row.platform}>
                    <td className="py-3 pr-4 whitespace-nowrap">
                      <span className="inline-flex items-center gap-2 font-medium text-[#0F172A]">
                        <PlatformIcon platform={row.platform} className="w-4 h-4 shrink-0" />
                        {PLATFORM_LABELS[row.platform]}
                      </span>
                    </td>
                    <td className="py-3 px-4">
                      <div className="flex items-center gap-1.5">
                        <code className="bg-[#F8FAFC] border border-[#E2E8F0] rounded px-2 py-1 font-mono text-[11px] text-[#0F172A] break-all">
                          {url}
                        </code>
                        <button
                          type="button"
                          onClick={() => handleCopy(url)}
                          aria-label={`Copy ${PLATFORM_LABELS[row.platform]} callback URL`}
                          className="p-1.5 bg-white border border-[#E2E8F0] hover:bg-[#F8FAFC] rounded text-[#475569] shrink-0"
                        >
                          {copiedUrl === url ? (
                            <Check className="w-3.5 h-3.5 text-[#15803D]" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                        </button>
                      </div>
                    </td>
                    <td className="py-3 px-4 font-mono text-[11px] text-[#475569] whitespace-nowrap">
                      {row.secrets}
                    </td>
                    <td className="py-3 pl-4 text-[#64748B] max-w-xs leading-snug">
                      {row.note}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
