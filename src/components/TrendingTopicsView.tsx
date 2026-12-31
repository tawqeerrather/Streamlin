import { useCallback, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Check,
  Copy,
  ExternalLink,
  RefreshCw,
  Search,
  TrendingUp,
} from 'lucide-react';
import {
  ALL_PLATFORMS,
  PLATFORM_LABELS,
  type Platform,
} from '../types';
import {
  apiFetchTrendingTopics,
  type TrendingTopicItem,
  type TrendingTopicsResponse,
} from '../lib/api';
import { ALL_COUNTRIES } from '../lib/countries';
import { PlatformIcon } from './PlatformIcons';

interface TrendingTopicsViewProps {
  canCreateJobs: boolean;
  onUseTopic: (topic: TrendingTopicItem) => void;
  onToast: (message: string) => void;
}

const QUICK_NICHES = [
  { id: '', label: 'All niches' },
  { id: 'Tech and AI', label: 'Tech & AI' },
  { id: 'Fitness and wellness', label: 'Fitness' },
  { id: 'Food and recipes', label: 'Food' },
  { id: 'Personal finance', label: 'Finance' },
  { id: 'Travel', label: 'Travel' },
  { id: 'Content creation tips', label: 'Creator tips' },
  { id: 'Gaming', label: 'Gaming' },
  { id: 'Fashion and style', label: 'Fashion' },
];

const POPULAR_REGIONS = [
  'Global',
  'United States',
  'India',
  'United Kingdom',
  'Canada',
  'Australia',
];
const OTHER_COUNTRIES = ALL_COUNTRIES.filter((c) => !POPULAR_REGIONS.includes(c));

function isSafeSourceUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function getMomentumClass(momentum: TrendingTopicItem['momentum']): string {
  switch (momentum) {
    case 'Surging':
      return 'text-[#B45309] font-medium';
    case 'Rising':
      return 'text-[#15803D] font-medium';
    case 'Steady':
    default:
      return 'text-[#475569] font-medium';
  }
}

function formatUpdatedTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'Just now';
  return date.toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
  });
}

const TREND_STORAGE_PREFIX = 'streamline_trends_v1:';
const TREND_STORAGE_TTL_MS = 60 * 60 * 1000;

function makeTrendCacheKey(niche: string, platform: Platform | 'all', region: string): string {
  return `${TREND_STORAGE_PREFIX}${niche.trim().toLowerCase() || 'general'}|${platform}|${region.trim().toLowerCase() || 'global'}`;
}

function readCachedTrends(
  niche: string,
  platform: Platform | 'all',
  region: string,
): TrendingTopicsResponse | null {
  try {
    const raw = window.sessionStorage.getItem(makeTrendCacheKey(niche, platform, region));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { expiresAt?: number; payload?: TrendingTopicsResponse };
    if (!parsed.payload || !parsed.expiresAt || parsed.expiresAt <= Date.now()) {
      window.sessionStorage.removeItem(makeTrendCacheKey(niche, platform, region));
      return null;
    }
    return parsed.payload;
  } catch {
    return null;
  }
}

function writeCachedTrends(
  niche: string,
  platform: Platform | 'all',
  region: string,
  payload: TrendingTopicsResponse,
): void {
  try {
    window.sessionStorage.setItem(
      makeTrendCacheKey(niche, platform, region),
      JSON.stringify({ expiresAt: Date.now() + TREND_STORAGE_TTL_MS, payload }),
    );
  } catch {
    // Ignore sessionStorage quota errors
  }
}

export function TrendingTopicsView({
  canCreateJobs,
  onUseTopic,
  onToast,
}: TrendingTopicsViewProps) {
  const [nicheInput, setNicheInput] = useState('');
  const [activeNiche, setActiveNiche] = useState('');
  const [platform, setPlatform] = useState<Platform | 'all'>('all');
  const [region, setRegion] = useState('Global');

  const [data, setData] = useState<TrendingTopicsResponse | null>(() =>
    readCachedTrends('', 'all', 'Global'),
  );
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const loadTrends = useCallback(
    async (opts: {
      niche: string;
      platform: Platform | 'all';
      region: string;
      forceRefresh?: boolean;
    }) => {
      if (!opts.forceRefresh) {
        const cached = readCachedTrends(opts.niche, opts.platform, opts.region);
        if (cached) {
          setData(cached);
          setError(null);
          return;
        }
      }
      setLoading(true);
      setError(null);
      try {
        const result = await apiFetchTrendingTopics({
          niche: opts.niche.trim() || undefined,
          platform: opts.platform,
          region: opts.region,
          forceRefresh: opts.forceRefresh,
        });
        setData(result);
        writeCachedTrends(opts.niche, opts.platform, opts.region, result);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to load trending topics.');
      } finally {
        setLoading(false);
      }
    },
    [],
  );

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const nextNiche = nicheInput.trim();
    setActiveNiche(nextNiche);
    void loadTrends({ niche: nextNiche, platform, region, forceRefresh: false });
  };

  const handleQuickNiche = (nicheValue: string) => {
    setNicheInput(nicheValue);
    setActiveNiche(nicheValue);
    const cached = readCachedTrends(nicheValue, platform, region);
    setData(cached);
    setError(null);
  };

  const handlePlatformChange = (nextPlatform: Platform | 'all') => {
    setPlatform(nextPlatform);
    const cached = readCachedTrends(activeNiche, nextPlatform, region);
    setData(cached);
    setError(null);
  };

  const handleRegionChange = (nextRegion: string) => {
    setRegion(nextRegion);
    const cached = readCachedTrends(activeNiche, platform, nextRegion);
    setData(cached);
    setError(null);
  };

  const handleCopyHook = async (topic: TrendingTopicItem) => {
    try {
      await navigator.clipboard.writeText(topic.hook);
      setCopiedId(topic.id);
      onToast('Opening hook copied to clipboard.');
      window.setTimeout(() => {
        setCopiedId((curr) => (curr === topic.id ? null : curr));
      }, 2000);
    } catch {
      onToast('Unable to copy hook automatically.');
    }
  };

  const safeSources = (data?.sources || []).filter((s) => isSafeSourceUrl(s.url));

  return (
    <div className="space-y-6">
      {/* Filter & Search Bar */}
      <section className="bg-white border border-[#E2E8F0] rounded-xl p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="space-y-0.5">
            <h2 className="text-base font-semibold text-[#0F172A]">Trending topics</h2>
            <p className="text-xs text-[#64748B] leading-relaxed">
              Live web-grounded short-form video ideas with opening hooks and starter hashtags. Send any topic straight into Upload Studio.
            </p>
          </div>
          <button
            type="button"
            disabled={loading}
            onClick={() =>
              void loadTrends({ niche: activeNiche, platform, region, forceRefresh: true })
            }
            className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#0F172A] bg-white border border-[#CBD5E1] hover:bg-[#F8FAFC] rounded-lg transition-colors disabled:opacity-50 whitespace-nowrap shrink-0 self-start lg:self-auto"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-[#2563EB] ${loading ? 'animate-spin' : ''}`} />
            {loading ? 'Searching…' : 'Refresh live trends'}
          </button>
        </div>

        <form onSubmit={handleSearchSubmit} className="grid grid-cols-1 md:grid-cols-12 gap-3">
          <div className="md:col-span-5 relative">
            <Search className="w-4 h-4 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              maxLength={80}
              value={nicheInput}
              onChange={(e) => setNicheInput(e.target.value)}
              placeholder="Filter by niche or keyword (e.g. skincare, coding, cars)"
              className="w-full pl-9 pr-3 py-2 text-sm bg-white border border-[#E2E8F0] rounded-lg text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#2563EB] focus:outline-none"
            />
          </div>

          <div className="md:col-span-3">
            <label htmlFor="trends-platform" className="sr-only">
              Target platform
            </label>
            <select
              id="trends-platform"
              value={platform}
              onChange={(e) => handlePlatformChange(e.target.value as Platform | 'all')}
              className="w-full px-3 py-2 text-sm bg-white border border-[#E2E8F0] rounded-lg text-[#0F172A] focus:border-[#2563EB] focus:outline-none"
            >
              <option value="all">All platforms</option>
              {ALL_PLATFORMS.map((p) => (
                <option key={p} value={p}>
                  {PLATFORM_LABELS[p]}
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-2">
            <label htmlFor="trends-region" className="sr-only">
              Region
            </label>
            <select
              id="trends-region"
              value={region}
              onChange={(e) => handleRegionChange(e.target.value)}
              className="w-full px-3 py-2 text-sm bg-white border border-[#E2E8F0] rounded-lg text-[#0F172A] focus:border-[#2563EB] focus:outline-none"
            >
              <optgroup label="Popular">
                {POPULAR_REGIONS.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </optgroup>
              <optgroup label="All countries (A–Z)">
                {OTHER_COUNTRIES.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </optgroup>
            </select>
          </div>

          <div className="md:col-span-2">
            <button
              type="submit"
              disabled={loading}
              className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-lg transition-colors disabled:opacity-50 whitespace-nowrap"
            >
              Discover
            </button>
          </div>
        </form>

        {/* Quick niche selectors */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
          {QUICK_NICHES.map((item) => {
            const active = activeNiche.toLowerCase() === item.id.toLowerCase();
            return (
              <button
                key={item.label}
                type="button"
                disabled={loading}
                onClick={() => handleQuickNiche(item.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 disabled:opacity-60 ${
                  active
                    ? 'bg-[#EFF6FF] border-[#93C5FD] text-[#1D4ED8]'
                    : 'bg-[#F8FAFC] border-[#E2E8F0] text-[#475569] hover:text-[#0F172A] hover:border-[#CBD5E1]'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </div>
      </section>

      {/* Quiet status line */}
      {!loading && data && !error && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#64748B] px-1">
          <p>
            <span>Live web search</span>
            <span className="mx-1.5" aria-hidden="true">·</span>
            <span>{data.region}</span>
            <span className="mx-1.5" aria-hidden="true">·</span>
            <span className="tabular-nums">{data.topics.length} topics</span>
            <span className="mx-1.5" aria-hidden="true">·</span>
            <span className="tabular-nums">Updated {formatUpdatedTime(data.fetchedAt)}</span>
          </p>
          {safeSources.length > 0 && (
            <span className="tabular-nums">
              {safeSources.length} web {safeSources.length === 1 ? 'source' : 'sources'}
            </span>
          )}
        </div>
      )}

      {/* Error State */}
      {error && (
        <div
          role="alert"
          className="bg-[#FEF2F2] border border-[#FECACA] rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
        >
          <div className="flex items-start gap-2.5 text-sm text-[#991B1B]">
            <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
            <p className="leading-relaxed">{error}</p>
          </div>
          <button
            type="button"
            onClick={() =>
              void loadTrends({ niche: activeNiche, platform, region, forceRefresh: true })
            }
            className="inline-flex items-center justify-center px-3.5 py-2 text-xs font-medium text-[#991B1B] bg-white border border-[#FCA5A5] hover:bg-[#FEF2F2] rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            Try again
          </button>
        </div>
      )}

      {/* Loading Skeleton Grid */}
      {loading && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5" aria-label="Loading trending topics">
          {Array.from({ length: 6 }).map((_, idx) => (
            <div
              key={idx}
              className="bg-white border border-[#E2E8F0] rounded-xl p-5 space-y-4 animate-pulse"
            >
              <div className="space-y-2">
                <div className="h-4 w-2/3 bg-[#E2E8F0] rounded" />
                <div className="h-3 w-1/3 bg-[#F1F5F9] rounded" />
              </div>
              <div className="space-y-1.5">
                <div className="h-3 w-full bg-[#F1F5F9] rounded" />
                <div className="h-3 w-5/6 bg-[#F1F5F9] rounded" />
              </div>
              <div className="h-14 w-full bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg" />
              <div className="flex items-center justify-between pt-2">
                <div className="h-3 w-1/2 bg-[#F1F5F9] rounded" />
                <div className="h-8 w-36 bg-[#E2E8F0] rounded-lg" />
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Ready / Empty State (no cached result for current filters yet) */}
      {!loading && !error && (!data || data.topics.length === 0) && (
        <div className="bg-white border border-[#E2E8F0] rounded-xl p-10 text-center space-y-3">
          <div className="w-10 h-10 rounded-lg bg-[#EFF6FF] text-[#2563EB] flex items-center justify-center mx-auto">
            <TrendingUp className="w-5 h-5" />
          </div>
          <h3 className="text-sm font-semibold text-[#0F172A]">Ready to discover live trends</h3>
          <p className="text-xs text-[#64748B] max-w-md mx-auto leading-relaxed">
            Selected filters: <span className="font-medium text-[#0F172A]">{activeNiche || 'All niches'}</span>
            <span className="mx-1.5" aria-hidden="true">·</span>
            <span className="font-medium text-[#0F172A]">{platform === 'all' ? 'All platforms' : PLATFORM_LABELS[platform]}</span>
            <span className="mx-1.5" aria-hidden="true">·</span>
            <span className="font-medium text-[#0F172A]">{region}</span>. Click below to run one live web search and save it for this session.
          </p>
          <button
            type="button"
            onClick={() =>
              void loadTrends({ niche: activeNiche, platform, region, forceRefresh: false })
            }
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-lg transition-colors"
          >
            <Search className="w-3.5 h-3.5" />
            Discover trends
          </button>
        </div>
      )}

      {/* Populated Topics Grid */}
      {!loading && !error && data && data.topics.length > 0 && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-stretch">
          {data.topics.map((topic, index) => (
            <article
              key={topic.id}
              className="bg-white border border-[#E2E8F0] rounded-xl p-5 flex flex-col justify-between gap-4"
            >
              <div className="space-y-3.5">
                <div className="space-y-1.5">
                  <div className="flex items-start justify-between gap-3">
                    <h3 className="text-[15px] font-semibold text-[#0F172A] leading-snug">
                      <span className="font-mono tabular-nums text-[#64748B] mr-1.5 text-xs font-normal">
                        {String(index + 1).padStart(2, '0')}.
                      </span>
                      {topic.title}
                    </h3>
                  </div>

                  <p className="text-xs text-[#64748B] flex flex-wrap items-center gap-x-1.5 gap-y-1">
                    <span className={getMomentumClass(topic.momentum)}>{topic.momentum}</span>
                    <span aria-hidden="true">·</span>
                    <span>{topic.format}</span>
                  </p>
                </div>

                <p className="text-sm text-[#475569] leading-relaxed">{topic.summary}</p>

                <div className="bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg p-3 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-medium text-[#64748B]">
                      Suggested 3-second hook
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleCopyHook(topic)}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-[#2563EB] hover:text-[#1D4ED8] whitespace-nowrap"
                    >
                      {copiedId === topic.id ? (
                        <>
                          <Check className="w-3 h-3" />
                          Copied
                        </>
                      ) : (
                        <>
                          <Copy className="w-3 h-3" />
                          Copy hook
                        </>
                      )}
                    </button>
                  </div>
                  <p className="text-xs text-[#0F172A] leading-relaxed">&ldquo;{topic.hook}&rdquo;</p>
                </div>

                {topic.hashtags.length > 0 && (
                  <p className="text-xs font-mono text-[#475569] leading-relaxed break-words">
                    {topic.hashtags.join(' ')}
                  </p>
                )}
              </div>

              <div className="pt-3 border-t border-[#F1F5F9] flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2 min-w-0">
                  {topic.recommendedPlatforms.map((p) => (
                    <span
                      key={p}
                      title={PLATFORM_LABELS[p]}
                      className="inline-flex items-center gap-1 text-[11px] text-[#475569]"
                    >
                      <PlatformIcon platform={p} className="w-4 h-4 shrink-0" />
                    </span>
                  ))}
                </div>

                {canCreateJobs && (
                  <button
                    type="button"
                    onClick={() => onUseTopic(topic)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-lg transition-colors whitespace-nowrap shrink-0"
                  >
                    Use in Upload Studio
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </article>
          ))}
        </div>
      )}

      {/* Grounded Web Sources */}
      {!loading && !error && safeSources.length > 0 && (
        <section className="bg-white border border-[#E2E8F0] rounded-xl p-5 space-y-3">
          <div className="space-y-0.5">
            <h3 className="text-xs font-semibold text-[#0F172A]">Web sources</h3>
            <p className="text-[11px] text-[#64748B]">
              Topics above are grounded in live search results from these pages.
            </p>
          </div>
          <div className="flex flex-wrap gap-x-5 gap-y-2">
            {safeSources.map((src) => (
              <a
                key={src.url}
                href={src.url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-xs text-[#2563EB] hover:text-[#1D4ED8] hover:underline max-w-full"
              >
                <span className="truncate max-w-[260px]">{src.title}</span>
                <ExternalLink className="w-3 h-3 shrink-0" />
              </a>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
