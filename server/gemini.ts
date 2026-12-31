import { GoogleGenAI } from '@google/genai';
import type { GeneratedCaptionDraft, Platform } from '../src/types.ts';

function getAiClient(): GoogleGenAI {
  const apiKey = process.env['GEMINI_API_KEY'];
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured in Settings > Secrets.');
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

  const interaction = await ai.interactions.create({
    model: 'gemini-helium',
    input: prompt,
    system_instruction:
      'You are an experienced social media strategist for short-form video creators. Produce concise, natural, high-performing platform captions and relevant hashtags.',
    generation_config: {
      thinking_level: 'low',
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
