import { GoogleGenAI } from '@google/genai';
import type { GeneratedCaptionDraft, Platform } from '../src/types.ts';

export class GeminiApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'GeminiApiError';
    this.status = status;
  }
}

export function normalizeGeminiError(err: unknown, fallbackMessage: string): GeminiApiError {
  if (err instanceof GeminiApiError) return err;
  const record = (err && typeof err === 'object' ? err : {}) as {
    status?: number;
    code?: number | string;
    message?: string;
  };
  const rawMessage =
    typeof record.message === 'string' && record.message.trim()
      ? record.message.trim()
      : fallbackMessage;
  const statusNum =
    typeof record.status === 'number'
      ? record.status
      : typeof record.code === 'number'
        ? record.code
        : 0;

  if (
    statusNum === 429 ||
    rawMessage.includes('429') ||
    rawMessage.includes('RESOURCE_EXHAUSTED') ||
    rawMessage.toLowerCase().includes('exceeded your current quota')
  ) {
    return new GeminiApiError(
      'Gemini API quota limit reached (429). Wait a moment and retry, or select a billing-enabled API key in Settings > Secrets.',
      429,
    );
  }
  if (
    statusNum === 403 ||
    rawMessage.includes('PERMISSION_DENIED') ||
    rawMessage.includes('API_KEY_INVALID')
  ) {
    return new GeminiApiError(
      'Gemini API key was rejected. Check your key in Settings > Secrets and try again.',
      403,
    );
  }
  if (statusNum >= 400 && statusNum < 600) {
    return new GeminiApiError(rawMessage, statusNum);
  }
  return new GeminiApiError(rawMessage, 500);
}

function getAiClient(): GoogleGenAI {
  const apiKey = process.env['GEMINI_API_KEY'];
  if (!apiKey) {
    throw new GeminiApiError('GEMINI_API_KEY is not configured in Settings > Secrets.', 503);
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

const PLATFORM_GUIDANCE: Record<Platform, string> = {
  youtube:
    'YouTube (Shorts or video): Clear hook in the first line, concise searchable description under 2,200 characters, and 3 to 8 high-intent hashtags without #spam. Also provide a punchy video title under 90 characters.',
  instagram:
    'Instagram Reels: Conversational, thumb-stopping opening line, clean skimmable body copy with a subtle engagement prompt, under 2,200 characters, plus 3 to 8 relevant hashtags.',
  facebook:
    'Facebook (Reels or Page video): Friendly, community-first storytelling tone encouraging comments or shares, under 2,200 characters, plus 3 to 8 relevant hashtags.',
  tiktok:
    'TikTok: Punchy, high-energy hook in the first line written like a creator speaking directly to camera, concise copy under 2,200 characters, and 3 to 6 niche discovery hashtags.',
  linkedin:
    'LinkedIn: Crisp, insightful professional framing with a strong opening hook, short readable paragraphs, a thoughtful takeaway or question, under 2,200 characters, plus 3 to 5 relevant industry hashtags.',
  x:
    'X (Twitter): Very concise, sharp single-post copy strictly under 240 characters (leaving room for hashtags within the 280-character limit) and 1 to 3 relevant hashtags.',
  pinterest:
    'Pinterest Video Pin: Search-friendly, inspiring description strictly under 460 characters with actionable keywords and 3 to 5 relevant hashtags. Also provide a clear Pin title under 90 characters.',
  threads:
    'Threads: Conversational, authentic community voice inviting replies, strictly under 460 characters, plus 1 to 4 light relevant hashtags.',
  snapchat:
    'Snapchat: Ultra-short, energetic vertical-video caption strictly under 220 characters with 1 to 3 crisp hashtags.',
};

interface RawCaptionPayload {
  title?: string;
  caption?: string;
  hashtags?: string[];
}

export async function generatePlatformCaptions(
  description: string,
  platforms: Platform[],
): Promise<GeneratedCaptionDraft[]> {
  const ai = getAiClient();

  const platformInstructions = platforms.map((p) => `- ${p}: ${PLATFORM_GUIDANCE[p]}`).join('\n');

  const prompt = [
    'Generate platform-specific social video captions and hashtags based on the creator description below.',
    '',
    `Video description: ${description.trim()}`,
    '',
    'Target platforms:',
    platformInstructions,
    '',
    'Strict rules:',
    '- Return a valid JSON object matching the schema with an entry for each requested platform.',
    '- Respect character caps: X under 240 chars, Snapchat under 220 chars, Pinterest and Threads under 460 chars, others under 2,200 chars.',
    '- Return between 3 and 8 relevant hashtags per platform (1 to 3 for X/Snapchat, 1 to 4 for Threads), each starting with "#" and containing no spaces.',
    '- Do not use emojis excessively or include clickbait falsehoods.',
  ].join('\n');

  let interaction;
  try {
    interaction = await ai.interactions.create({
      model: 'gemini-helium',
      input: prompt,
      system_instruction:
        'You are an experienced social media strategist for short-form video creators. Produce concise, natural, high-performing platform captions and relevant hashtags.',
      generation_config: {
        thinking_level: 'minimal',
      },
      store: false,
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: {
          results: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                platform: {
                  type: 'string',
                  enum: ['youtube', 'instagram', 'facebook', 'tiktok', 'linkedin', 'x', 'pinterest', 'threads', 'snapchat'],
                },
                title: {
                  type: 'string',
                  description: 'Concise video title under 90 characters (used for YouTube, Facebook Page videos, LinkedIn, and Pinterest).',
                },
                caption: {
                  type: 'string',
                  description: 'Platform-tailored caption text strictly under 2,200 characters.',
                },
                hashtags: {
                  type: 'array',
                  items: { type: 'string' },
                  description: '3 to 8 relevant hashtags starting with #.',
                },
              },
              required: ['platform', 'caption', 'hashtags'],
            },
          },
        },
        required: ['results'],
      },
    },
    });
  } catch (err) {
    throw normalizeGeminiError(err, 'Caption generation failed.');
  }

  const text = interaction.output_text?.trim();
  if (!text) {
    throw new Error('Gemini returned an empty response while generating captions.');
  }

  let parsed: { results?: Array<RawCaptionPayload & { platform?: string }> };
  try {
    parsed = JSON.parse(text) as { results?: Array<RawCaptionPayload & { platform?: string }> };
  } catch {
    throw new Error('Gemini returned malformed JSON for caption generation.');
  }

  const results = parsed.results ?? [];
  return platforms.map((platform) => {
    const match = results.find((item) => item.platform === platform);
    if (!match || !match.caption) {
      throw new Error(`Caption generation did not return content for ${platform}.`);
    }

    const maxChars =
      platform === 'x'
        ? 280
        : platform === 'snapchat'
          ? 250
          : platform === 'pinterest' || platform === 'threads'
            ? 500
            : 2200;
    const maxTags = platform === 'x' || platform === 'snapchat' ? 3 : platform === 'threads' ? 4 : 8;
    const cleanedCaption = match.caption.trim().slice(0, maxChars);
    const cleanedHashtags = (match.hashtags ?? [])
      .map((tag) => tag.trim())
      .filter(Boolean)
      .map((tag) => (tag.startsWith('#') ? tag : `#${tag}`).replace(/\s+/g, ''))
      .slice(0, maxTags);

    return {
      platform,
      title: match.title?.trim().slice(0, 100),
      caption: cleanedCaption,
      hashtags: cleanedHashtags,
    };
  });
}

export type HashtagCategory = 'trending' | 'niche' | 'broad';

export interface HashtagSuggestion {
  tag: string;
  category: HashtagCategory;
}

const HASHTAG_COUNT_BY_PLATFORM: Record<Platform, number> = {
  youtube: 10,
  instagram: 12,
  facebook: 10,
  tiktok: 10,
  linkedin: 6,
  x: 5,
  pinterest: 10,
  threads: 6,
  snapchat: 5,
};

const HASHTAG_FORMAT_NOTES: Record<Platform, string> = {
  youtube: 'Focus on searchable YouTube discovery tags and Shorts momentum tags without stuffing generic words.',
  instagram: 'Mix high-discovery Reels style tags with tightly focused community niche tags.',
  facebook: 'Focus on shareable, interest-based tags that fit Reels and community feeds.',
  tiktok: 'Focus on punchy For You discovery tags, creator subculture niches, and viral-format style tags.',
  linkedin: 'Keep tags clean, authoritative, and industry-relevant (no slang or spammy broad tags).',
  x: 'Ultra-concise, topical, readable tags suitable for 280-character posts.',
  pinterest: 'SEO-friendly, descriptive keyword-style hashtags matching what users search on Pinterest.',
  threads: 'Natural, conversational topic tags without clutter.',
  snapchat: 'Short, punchy, high-energy vertical-video tags.',
};

export async function generatePlatformHashtags(input: {
  platform: Platform;
  topic?: string;
  caption?: string;
  existingHashtags?: string[];
  formatLabel?: string;
}): Promise<HashtagSuggestion[]> {
  const ai = getAiClient();
  const targetCount = HASHTAG_COUNT_BY_PLATFORM[input.platform];
  const destination = input.formatLabel || input.platform;

  const contextLines = [
    input.topic?.trim() ? `Video topic: ${input.topic.trim()}` : '',
    input.caption?.trim() ? `Draft caption: ${input.caption.trim()}` : '',
    input.existingHashtags && input.existingHashtags.length > 0
      ? `Already added (do NOT repeat these): ${input.existingHashtags.join(' ')}`
      : '',
  ]
    .filter(Boolean)
    .join('\n');

  const prompt = [
    `Suggest ${targetCount} high-performing hashtags specifically tailored for ${destination}.`,
    HASHTAG_FORMAT_NOTES[input.platform],
    '',
    contextLines,
    '',
    'Rules:',
    `- Return exactly ${targetCount} distinct hashtags inside "tags".`,
    '- Every tag must start with "#" and contain only letters, numbers, or underscores (no spaces or punctuation).',
    '- Tag each item with a category: "trending" (high-momentum short-form style/format tags), "niche" (hyper-specific community/topic tags), or "broad" (evergreen discovery tags).',
    '- Do NOT repeat any tag already added.',
    '- Avoid generic spam like #fyp #viral #love #follow unless genuinely fitting TikTok context.',
  ].join('\n');

  let interaction;
  try {
    interaction = await ai.interactions.create({
      model: 'gemini-helium',
      input: prompt,
      system_instruction:
        'You are a short-form social video SEO strategist. Suggest concise, relevant, high-discoverability hashtags grouped as trending, niche, or broad.',
      generation_config: {
        thinking_level: 'minimal',
      },
      store: false,
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: {
          tags: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                tag: { type: 'string', description: 'Hashtag starting with # with no spaces.' },
                category: {
                  type: 'string',
                  enum: ['trending', 'niche', 'broad'],
                },
              },
              required: ['tag', 'category'],
            },
          },
        },
        required: ['tags'],
      },
    },
    });
  } catch (err) {
    throw normalizeGeminiError(err, 'Hashtag generation failed.');
  }

  const text = interaction.output_text?.trim();
  if (!text) {
    throw new Error('Gemini returned an empty response while generating hashtags.');
  }

  let parsed: { tags?: Array<{ tag?: string; category?: string }> };
  try {
    parsed = JSON.parse(text) as { tags?: Array<{ tag?: string; category?: string }> };
  } catch {
    throw new Error('Gemini returned malformed JSON for hashtag suggestions.');
  }

  const existingSet = new Set(
    (input.existingHashtags || []).map((t) => t.trim().toLowerCase().replace(/^#?/, '#')),
  );
  const seen = new Set<string>();
  const cleaned: HashtagSuggestion[] = [];

  for (const item of parsed.tags || []) {
    if (!item.tag) continue;
    const stripped = item.tag.replace(/[^a-zA-Z0-9_#]/g, '').replace(/^#+/, '');
    if (!stripped) continue;
    const normalized = `#${stripped}`;
    const key = normalized.toLowerCase();
    if (existingSet.has(key) || seen.has(key)) continue;
    seen.add(key);

    const cat: HashtagCategory =
      item.category === 'trending' || item.category === 'broad' ? item.category : 'niche';
    cleaned.push({ tag: normalized, category: cat });
    if (cleaned.length >= targetCount) break;
  }

  if (cleaned.length === 0) {
    throw new Error('No new hashtag suggestions were returned. Try adding more video context.');
  }

  return cleaned;
}

export type TrendMomentum = 'Surging' | 'Rising' | 'Steady';

export interface TrendingTopicItem {
  id: string;
  title: string;
  summary: string;
  hook: string;
  format: string;
  momentum: TrendMomentum;
  recommendedPlatforms: Platform[];
  hashtags: string[];
}

export interface TrendingTopicSource {
  url: string;
  title: string;
}

export interface TrendingTopicsResponse {
  topics: TrendingTopicItem[];
  sources: TrendingTopicSource[];
  niche: string;
  region: string;
  platform: Platform | 'all';
  fetchedAt: string;
}

const VALID_PLATFORM_SET = new Set<Platform>([
  'youtube',
  'instagram',
  'facebook',
  'tiktok',
  'linkedin',
  'x',
  'pinterest',
  'threads',
  'snapchat',
]);

function isSafeHttpUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function extractJsonObject(text: string): string {
  const trimmed = text.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced && fenced[1]) return fenced[1].trim();
  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    return trimmed.slice(firstBrace, lastBrace + 1);
  }
  return trimmed;
}

export async function generateTrendingTopics(input: {
  niche?: string;
  platform?: Platform | 'all';
  region?: string;
}): Promise<TrendingTopicsResponse> {
  const ai = getAiClient();
  const niche = input.niche?.trim() || 'General short-form video';
  const platform: Platform | 'all' =
    input.platform && input.platform !== 'all' && VALID_PLATFORM_SET.has(input.platform)
      ? input.platform
      : 'all';
  const region = input.region?.trim() || 'Global';
  const todayLabel = new Date().toISOString().slice(0, 10);

  const platformLine =
    platform === 'all'
      ? 'all major short-form video platforms (TikTok, Instagram Reels, YouTube Shorts, LinkedIn, X)'
      : platform;

  const prompt = [
    `Date: ${todayLabel}.`,
    `Search the web for 6 real, current trending topics, news hooks, or viral content angles that short-form video creators can film right now.`,
    `Niche / focus: ${niche}`,
    `Region: ${region}`,
    `Target platform(s): ${platformLine}`,
    '',
    'Respond with ONLY a valid JSON object using this exact shape (no prose before or after, no markdown commentary):',
    '{',
    '  "topics": [',
    '    {',
    '      "title": "Short punchy topic headline (max 70 chars)",',
    '      "summary": "Why people are talking about this right now in 1-2 crisp sentences.",',
    '      "hook": "A spoken 3-second opening hook line a creator can say to camera.",',
    '      "format": "Brief filming format (e.g. 30s explainer, POV reaction, quick tutorial)",',
    '      "momentum": "Surging" | "Rising" | "Steady",',
    '      "recommendedPlatforms": ["tiktok", "instagram", "youtube"],',
    '      "hashtags": ["#TagOne", "#TagTwo", "#TagThree", "#TagFour"]',
    '    }',
    '  ]',
    '}',
    '',
    'Strict rules:',
    '- Base every topic on real current events, launches, cultural conversations, or creator formats found via Google Search.',
    '- Return 6 distinct topics.',
    '- recommendedPlatforms values must only come from: youtube, instagram, facebook, tiktok, linkedin, x, pinterest, threads, snapchat.',
    '- Provide 3 to 5 clean hashtags per topic starting with "#" with no spaces.',
    '- Keep summaries concrete and accurate without clickbait fabrications.',
  ].join('\n');

  let interaction;
  try {
    interaction = await ai.interactions.create({
      model: 'gemini-helium',
      input: prompt,
      system_instruction:
        'You are a real-time trends researcher for short-form video creators. Always use Google Search to surface fresh, accurate trending topics and return strictly formatted JSON.',
      tools: [{ type: 'google_search' }],
      generation_config: {
        thinking_level: 'low',
      },
      store: false,
    });
  } catch (err) {
    throw normalizeGeminiError(err, 'Unable to search trending topics.');
  }

  const rawText = interaction.output_text?.trim();
  if (!rawText) {
    throw new Error('Gemini returned an empty response while searching trending topics.');
  }

  let parsed: {
    topics?: Array<{
      title?: string;
      summary?: string;
      hook?: string;
      format?: string;
      momentum?: string;
      recommendedPlatforms?: string[];
      hashtags?: string[];
    }>;
  };

  try {
    parsed = JSON.parse(extractJsonObject(rawText)) as typeof parsed;
  } catch {
    throw new Error('Could not parse trending topics from Gemini search output. Please try again.');
  }

  const topics: TrendingTopicItem[] = [];
  for (const [idx, item] of (parsed.topics || []).entries()) {
    const title = item.title?.trim();
    const summary = item.summary?.trim();
    if (!title || !summary) continue;

    const rawPlatforms = Array.isArray(item.recommendedPlatforms)
      ? item.recommendedPlatforms
          .map((p) => String(p).toLowerCase().trim() as Platform)
          .filter((p) => VALID_PLATFORM_SET.has(p))
      : [];
    const dedupedPlatforms = Array.from(new Set(rawPlatforms)).slice(0, 4);
    const recommendedPlatforms: Platform[] =
      dedupedPlatforms.length > 0
        ? dedupedPlatforms
        : platform !== 'all'
          ? [platform]
          : ['tiktok', 'instagram', 'youtube'];

    const hashtags = Array.from(
      new Set(
        (item.hashtags || [])
          .map((t) => String(t).replace(/[^a-zA-Z0-9_#]/g, '').replace(/^#+/, ''))
          .filter(Boolean)
          .map((t) => `#${t}`),
      ),
    ).slice(0, 5);

    const momentum: TrendMomentum =
      item.momentum === 'Surging' || item.momentum === 'Steady' ? item.momentum : 'Rising';

    topics.push({
      id: `trend-${idx + 1}`,
      title: title.slice(0, 90),
      summary: summary.slice(0, 320),
      hook: (item.hook?.trim() || `Here is what you need to know about ${title}.`).slice(0, 220),
      format: (item.format?.trim() || '30s explainer').slice(0, 60),
      momentum,
      recommendedPlatforms,
      hashtags,
    });
    if (topics.length >= 6) break;
  }

  if (topics.length === 0) {
    throw new Error('No trending topics matched your filters. Try a broader niche or region.');
  }

  const sourcesByUrl = new Map<string, TrendingTopicSource>();
  for (const step of interaction.steps ?? []) {
    if (step.type === 'model_output') {
      for (const block of step.content ?? []) {
        if (block.type === 'text') {
          for (const ann of block.annotations ?? []) {
            if (
              ann.type === 'url_citation' &&
              typeof ann.url === 'string' &&
              isSafeHttpUrl(ann.url) &&
              !sourcesByUrl.has(ann.url)
            ) {
              let fallbackTitle = ann.url;
              try {
                fallbackTitle = new URL(ann.url).hostname.replace(/^www\./, '');
              } catch {
                // keep raw url
              }
              sourcesByUrl.set(ann.url, {
                url: ann.url,
                title: (typeof ann.title === 'string' && ann.title.trim()) || fallbackTitle,
              });
            }
          }
        }
      }
    }
  }

  return {
    topics,
    sources: Array.from(sourcesByUrl.values()).slice(0, 8),
    niche,
    region,
    platform,
    fetchedAt: new Date().toISOString(),
  };
}

