import { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  ExternalLink,
  Eye,
  Heart,
  Link2,
  Percent,
  RefreshCw,
  Send,
  Upload,
} from 'lucide-react';
import {
  Area,
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  PLATFORM_LABELS,
  getDestinationLabel,
  type AnalyticsMetricStatus,
  type AnalyticsResponse,
} from '../types';
import { apiFetchAnalytics } from '../lib/api';
import { formatTimestamp, isSafeHttpUrl } from '../lib/format';
import { PlatformIcon } from './PlatformIcons';

interface AnalyticsViewProps {
  onOpenConnections: () => void;
  onOpenUpload: () => void;
  onOpenJob: (jobId: string) => void;
}

const STATUS_BADGE_MAP: Record<
  AnalyticsMetricStatus,
  { label: string; className: string }
> = {
  live: { label: 'Live metrics', className: 'bg-[#F0FDF4] text-[#15803D] border-[#BBF7D0]' },
  no_posts: { label: 'No posts yet', className: 'bg-[#F8FAFC] text-[#64748B] border-[#E2E8F0]' },
  scope_required: {
    label: 'Scope required',
    className: 'bg-[#FFFBEB] text-[#92400E] border-[#FDE68A]',
  },
  unsupported: {
    label: 'API limited',
    className: 'bg-[#F8FAFC] text-[#64748B] border-[#E2E8F0]',
  },
  error: { label: 'Unavailable', className: 'bg-[#FEF2F2] text-[#991B1B] border-[#FECACA]' },
};

function formatCompactNumber(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}K`;
  return value.toLocaleString('en-US');
}

export function AnalyticsView({
  onOpenConnections,
  onOpenUpload,
  onOpenJob,
}: AnalyticsViewProps) {
  const [data, setData] = useState<AnalyticsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadAnalytics = useCallback(async (forceRefresh = false) => {
    setError(null);
    if (forceRefresh) setRefreshing(true);
    else setLoading(true);
    try {
      const payload = await apiFetchAnalytics({ days: 30, refresh: forceRefresh });
      setData(payload);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load performance analytics.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadAnalytics(false);
  }, [loadAnalytics]);

  if (loading && !data) {
    return (
      <div className="space-y-6 animate-pulse">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {[0, 1, 2, 3].map((idx) => (
            <div key={idx} className="bg-white border border-[#E2E8F0] rounded-xl p-5 h-28" />
          ))}
        </div>
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
          <div className="xl:col-span-8 bg-white border border-[#E2E8F0] rounded-xl h-80" />
          <div className="xl:col-span-4 bg-white border border-[#E2E8F0] rounded-xl h-80" />
        </div>
      </div>
    );
  }

  const totals = data?.totals || {
    views: 0,
    likes: 0,
    comments: 0,
    shares: 0,
    engagementRate: 0,
    publishedPosts: 0,
    connectedPlatforms: 0,
    metricsPlatforms: 0,
  };

  const dailySeries = data?.dailySeries || [];
  const platforms = data?.platforms || [];
  const posts = data?.posts || [];

  const barChartData = platforms.map((p) => ({
    name: PLATFORM_LABELS[p.platform].replace(' (Twitter)', '').replace(' Page', ''),
    platform: p.platform,
    engagementRate: p.engagementRate,
    views: p.views,
    likes: p.likes,
    postsCount: p.postsCount,
  }));

  const hasAnyLiveMetrics = totals.metricsPlatforms > 0 && totals.publishedPosts > 0;

  return (
    <div className="space-y-6">
      {/* Toolbar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-[#0F172A]">Last 30 days</h2>
          <p className="text-xs text-[#64748B] mt-0.5">
            Live post metrics pulled from connected social accounts
            {data?.generatedAt ? ` · Updated ${formatTimestamp(data.generatedAt)}` : ''}
          </p>
        </div>
        <button
          type="button"
          disabled={refreshing}
          onClick={() => void loadAnalytics(true)}
          className="inline-flex items-center justify-center gap-2 px-3.5 py-2 text-xs font-medium text-[#0F172A] bg-white border border-[#E2E8F0] hover:bg-[#F8FAFC] rounded-lg transition-colors disabled:opacity-60 whitespace-nowrap shrink-0 self-start sm:self-auto"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
          {refreshing ? 'Refreshing…' : 'Refresh metrics'}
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

      {/* KPI cards */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-[#E2E8F0] rounded-xl p-5 space-y-2">
          <div className="flex items-center justify-between text-xs font-medium text-[#64748B]">
            <span>Aggregate views</span>
            <Eye className="w-4 h-4 text-[#2563EB]" />
          </div>
          <p className="text-2xl font-bold text-[#0F172A] font-mono tabular-nums">
            {totals.views > 0 ? totals.views.toLocaleString('en-US') : '0'}
          </p>
          <p className="text-xs text-[#64748B]">
            Across {totals.metricsPlatforms} reporting {totals.metricsPlatforms === 1 ? 'platform' : 'platforms'}
          </p>
        </div>

        <div className="bg-white border border-[#E2E8F0] rounded-xl p-5 space-y-2">
          <div className="flex items-center justify-between text-xs font-medium text-[#64748B]">
            <span>Aggregate likes</span>
            <Heart className="w-4 h-4 text-[#16A34A]" />
          </div>
          <p className="text-2xl font-bold text-[#0F172A] font-mono tabular-nums">
            {totals.likes.toLocaleString('en-US')}
          </p>
          <p className="text-xs text-[#64748B] font-mono tabular-nums">
            {totals.comments.toLocaleString('en-US')} comments · {totals.shares.toLocaleString('en-US')} shares
          </p>
        </div>

        <div className="bg-white border border-[#E2E8F0] rounded-xl p-5 space-y-2">
          <div className="flex items-center justify-between text-xs font-medium text-[#64748B]">
            <span>Engagement rate</span>
            <Percent className="w-4 h-4 text-[#0284C7]" />
          </div>
          <p className="text-2xl font-bold text-[#0F172A] font-mono tabular-nums">
            {totals.views > 0 ? `${totals.engagementRate.toFixed(2)}%` : '—'}
          </p>
          <p className="text-xs text-[#64748B]">(likes + comments + shares) / views</p>
        </div>

        <div className="bg-white border border-[#E2E8F0] rounded-xl p-5 space-y-2">
          <div className="flex items-center justify-between text-xs font-medium text-[#64748B]">
            <span>Published posts (30d)</span>
            <Send className="w-4 h-4 text-[#475569]" />
          </div>
          <p className="text-2xl font-bold text-[#0F172A] font-mono tabular-nums">
            {totals.publishedPosts}
          </p>
          <p className="text-xs text-[#64748B]">
            {totals.connectedPlatforms} connected {totals.connectedPlatforms === 1 ? 'account' : 'accounts'}
          </p>
        </div>
      </section>

      {!hasAnyLiveMetrics && (
        <div className="bg-white border border-[#E2E8F0] rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <p className="text-sm font-semibold text-[#0F172A]">
              {totals.connectedPlatforms === 0
                ? 'Connect accounts to pull live analytics'
                : 'No live post metrics recorded yet'}
            </p>
            <p className="text-xs text-[#64748B] leading-relaxed">
              {totals.connectedPlatforms === 0
                ? 'Streamline fetches real views, likes, comments, and engagement rates directly from YouTube, Instagram, Facebook, X, and Pinterest once your accounts are linked.'
                : 'Metrics populate automatically as soon as videos published through Streamline receive views and likes.'}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onOpenConnections}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#0F172A] bg-white border border-[#E2E8F0] hover:bg-[#F8FAFC] rounded-lg transition-colors whitespace-nowrap"
            >
              <Link2 className="w-3.5 h-3.5" />
              Connections
            </button>
            <button
              type="button"
              onClick={onOpenUpload}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-lg transition-colors whitespace-nowrap"
            >
              <Upload className="w-3.5 h-3.5" />
              New upload
            </button>
          </div>
        </div>
      )}

      {/* Charts */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-stretch">
        <section className="xl:col-span-8 bg-white border border-[#E2E8F0] rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-[#0F172A]">Views & likes trend (30 days)</h3>
              <p className="text-xs text-[#64748B]">Grouped by each post&apos;s publish date</p>
            </div>
            <div className="flex items-center gap-4 text-xs text-[#475569]">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-[#2563EB]" />
                Views
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-[#16A34A]" />
                Likes
              </span>
            </div>
          </div>

          <div className="h-[290px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={dailySeries} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
                <defs>
                  <linearGradient id="streamlineViewsFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#2563EB" stopOpacity={0.18} />
                    <stop offset="95%" stopColor="#2563EB" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                <XAxis
                  dataKey="label"
                  tick={{ fontSize: 11, fill: '#64748B' }}
                  tickLine={false}
                  axisLine={{ stroke: '#E2E8F0' }}
                  minTickGap={22}
                />
                <YAxis
                  yAxisId="left"
                  tick={{ fontSize: 11, fill: '#64748B' }}
                  tickLine={false}
                  axisLine={false}
                  tickFormatter={formatCompactNumber}
                  allowDecimals={false}
                />
                <YAxis
                  yAxisId="right"
                  orientation="right"
                  tick={{ fontSize: 11, fill: '#64748B' }}
                  tickLine={false}
                  axisLine={false}
                  tickFormatter={formatCompactNumber}
                  allowDecimals={false}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#FFFFFF',
                    borderColor: '#E2E8F0',
                    borderRadius: '10px',
                    fontSize: '12px',
                    boxShadow: '0 4px 12px rgba(15, 23, 42, 0.08)',
                  }}
                  formatter={(value, name) => {
                    const num = Number(value || 0);
                    if (name === 'views') return [num.toLocaleString('en-US'), 'Views'];
                    if (name === 'likes') return [num.toLocaleString('en-US'), 'Likes'];
                    return [num.toLocaleString('en-US'), String(name)];
                  }}
                />
                <Area
                  yAxisId="left"
                  type="monotone"
                  dataKey="views"
                  stroke="#2563EB"
                  strokeWidth={2}
                  fill="url(#streamlineViewsFill)"
                  dot={false}
                  activeDot={{ r: 4, fill: '#2563EB' }}
                />
                <Line
                  yAxisId="right"
                  type="monotone"
                  dataKey="likes"
                  stroke="#16A34A"
                  strokeWidth={2}
                  dot={false}
                  activeDot={{ r: 4, fill: '#16A34A' }}
                />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </section>

        <section className="xl:col-span-4 bg-white border border-[#E2E8F0] rounded-xl p-5 space-y-4 flex flex-col">
          <div>
            <h3 className="text-sm font-semibold text-[#0F172A]">Engagement rate by platform</h3>
            <p className="text-xs text-[#64748B]">Percentage of viewers who liked, commented, or shared</p>
          </div>

          {barChartData.length === 0 ? (
            <div className="flex-1 flex items-center justify-center text-center text-xs text-[#64748B] px-4">
              No connected platforms yet. Link accounts in Connections to compare engagement.
            </div>
          ) : (
            <div className="h-[290px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={barChartData}
                  layout="vertical"
                  margin={{ top: 4, right: 18, left: 8, bottom: 0 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" horizontal={false} />
                  <XAxis
                    type="number"
                    tick={{ fontSize: 11, fill: '#64748B' }}
                    tickLine={false}
                    axisLine={{ stroke: '#E2E8F0' }}
                    tickFormatter={(v) => `${v}%`}
                  />
                  <YAxis
                    type="category"
                    dataKey="name"
                    width={78}
                    tick={{ fontSize: 11, fill: '#0F172A' }}
                    tickLine={false}
                    axisLine={false}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#FFFFFF',
                      borderColor: '#E2E8F0',
                      borderRadius: '10px',
                      fontSize: '12px',
                      boxShadow: '0 4px 12px rgba(15, 23, 42, 0.08)',
                    }}
                    formatter={(value) => [`${Number(value || 0).toFixed(2)}%`, 'Engagement rate']}
                  />
                  <Bar dataKey="engagementRate" fill="#2563EB" radius={[0, 4, 4, 0]} maxBarSize={24} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </section>
      </div>

      {/* Platform breakdown table */}
      <section className="bg-white border border-[#E2E8F0] rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E2E8F0] flex items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-[#0F172A]">Platform breakdown</h3>
          <span className="text-xs font-mono text-[#64748B] tabular-nums">
            {platforms.length} {platforms.length === 1 ? 'platform' : 'platforms'}
          </span>
        </div>

        {platforms.length === 0 ? (
          <div className="px-5 py-10 text-center text-xs text-[#64748B]">
            Connect a social account to see per-platform metrics here.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-xs font-medium text-[#64748B]">
                  <th className="py-3 px-5">Platform</th>
                  <th className="py-3 px-4 whitespace-nowrap">Metrics status</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">Posts</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">Views</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">Likes</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">Comments</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">Shares</th>
                  <th className="py-3 px-5 text-right whitespace-nowrap">Engagement</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0] text-sm">
                {platforms.map((p) => {
                  const badge = STATUS_BADGE_MAP[p.status];
                  return (
                    <tr key={p.platform} className="align-top">
                      <td className="py-3.5 px-5">
                        <div className="flex items-center gap-2.5">
                          <PlatformIcon platform={p.platform} className="w-4 h-4 shrink-0" />
                          <div className="min-w-0">
                            <p className="font-medium text-[#0F172A] text-xs">
                              {PLATFORM_LABELS[p.platform]}
                            </p>
                            {p.accountName && (
                              <p className="text-[11px] text-[#64748B] truncate max-w-[180px]">
                                {p.accountName}
                              </p>
                            )}
                          </div>
                        </div>
                        {p.note && (
                          <p className="text-[11px] text-[#64748B] mt-1 pl-6.5 max-w-[280px] leading-snug">
                            {p.note}
                          </p>
                        )}
                      </td>
                      <td className="py-3.5 px-4 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center px-2 py-0.5 text-[11px] font-medium border rounded-md ${badge.className}`}
                        >
                          {badge.label}
                        </span>
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono tabular-nums text-xs text-[#475569]">
                        {p.postsCount}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono tabular-nums text-xs text-[#0F172A] font-medium">
                        {p.views.toLocaleString('en-US')}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono tabular-nums text-xs text-[#475569]">
                        {p.likes.toLocaleString('en-US')}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono tabular-nums text-xs text-[#475569]">
                        {p.comments.toLocaleString('en-US')}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono tabular-nums text-xs text-[#475569]">
                        {p.shares.toLocaleString('en-US')}
                      </td>
                      <td className="py-3.5 px-5 text-right font-mono tabular-nums text-xs text-[#0F172A] font-medium">
                        {p.views > 0 ? `${p.engagementRate.toFixed(2)}%` : '—'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Top published posts */}
      {posts.length > 0 && (
        <section className="bg-white border border-[#E2E8F0] rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-[#E2E8F0]">
            <h3 className="text-sm font-semibold text-[#0F172A]">Published posts (last 30 days)</h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-xs font-medium text-[#64748B]">
                  <th className="py-3 px-5">Video</th>
                  <th className="py-3 px-4 whitespace-nowrap">Destination</th>
                  <th className="py-3 px-4 whitespace-nowrap">Published</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">Views</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">Likes</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">Engagement</th>
                  <th className="py-3 px-5 text-right whitespace-nowrap">Link</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0] text-xs">
                {posts.map((post) => {
                  const safeUrl =
                    post.platformPostUrl && isSafeHttpUrl(post.platformPostUrl)
                      ? post.platformPostUrl
                      : null;
                  return (
                    <tr key={post.jobId} className="hover:bg-[#F8FAFC]/60">
                      <td className="py-3 px-5">
                        <button
                          type="button"
                          onClick={() => onOpenJob(post.jobId)}
                          className="font-medium text-[#0F172A] hover:text-[#2563EB] text-left truncate max-w-[260px] block"
                        >
                          {post.title}
                        </button>
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <span className="inline-flex items-center gap-1.5 text-[#0F172A]">
                          <PlatformIcon platform={post.platform} className="w-3.5 h-3.5 shrink-0" />
                          {getDestinationLabel(post.platform, {
                            youtubeFormat: post.youtubeFormat,
                            facebookFormat: post.facebookFormat,
                          })}
                        </span>
                      </td>
                      <td className="py-3 px-4 font-mono tabular-nums text-[#64748B] whitespace-nowrap">
                        {formatTimestamp(post.publishedAt)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-[#0F172A]">
                        {post.metricsAvailable ? post.views.toLocaleString('en-US') : '—'}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-[#475569]">
                        {post.metricsAvailable ? post.likes.toLocaleString('en-US') : '—'}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-[#0F172A]">
                        {post.metricsAvailable && post.views > 0
                          ? `${post.engagementRate.toFixed(2)}%`
                          : '—'}
                      </td>
                      <td className="py-3 px-5 text-right whitespace-nowrap">
                        {safeUrl ? (
                          <a
                            href={safeUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 text-[#2563EB] hover:text-[#1D4ED8] font-medium"
                          >
                            View
                            <ExternalLink className="w-3 h-3" />
                          </a>
                        ) : (
                          <span className="text-[#94A3B8]">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
