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
    'Facebook Page video: Friendly, community-first storytelling tone encouraging comments or shares, under 2,200 characters, plus 3 to 8 relevant hashtags.',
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
    '- Keep every caption under 2,200 characters (excluding hashtags).',
    '- Return between 3 and 8 relevant hashtags per platform, each starting with "#" and containing no spaces.',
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
                  enum: ['youtube', 'instagram', 'facebook'],
                },
                title: {
                  type: 'string',
                  description: 'Concise video title under 90 characters (especially for YouTube).',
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

    const cleanedCaption = match.caption.trim().slice(0, 2200);
    const cleanedHashtags = (match.hashtags ?? [])
      .map((tag) => tag.trim())
      .filter(Boolean)
      .map((tag) => (tag.startsWith('#') ? tag : `#${tag}`).replace(/\s+/g, ''))
      .slice(0, 8);

    return {
      platform,
      title: match.title?.trim().slice(0, 100),
      caption: cleanedCaption,
      hashtags: cleanedHashtags,
    };
  });
}
