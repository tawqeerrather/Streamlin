import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Bookmark,
  CalendarClock,
  CheckCircle2,
  FileSpreadsheet,
  Film,
  Hash,
  Loader2,
  Smartphone,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  ALL_PLATFORMS,
  PLATFORM_CHAR_LIMITS,
  PLATFORM_LABELS,
  getDestinationLabel,
  type CaptionPresetRecord,
  type ConnectionSummary,
  type Platform,
  type PlatformDraftState,
  type PlanTier,
  type PublishJobRecord,
  type SubtitleStyleConfig,
  type VideoAssetRecord,
  type WatermarkConfig,
} from '../types';
import {
  apiApplyWatermarkToVideo,
  apiCreatePreset,
  apiCreatePublishJobs,
  apiDeletePreset,
  apiFetchBrandWatermark,
  apiFetchPresets,
  apiGenerateCaptions,
  apiGenerateHashtags,
  apiSaveBrandWatermark,
  apiUploadVideo,
  type HashtagSuggestion,
  type UploadProgressInfo,
} from '../lib/api';
import { formatBytes, formatDuration, parseHashtagInput } from '../lib/format';
import { PLAN_DEFINITIONS, formatMaxUploadMb } from '../lib/plans';
import { PlatformIcon } from './PlatformIcons';
import { BulkCsvUploadPanel } from './BulkCsvUploadPanel';
import {
  ALLOWED_WATERMARK_MIMES,
  BrandWatermarkPanel,
  MAX_RENDER_LOGO_BYTES,
  getWatermarkOverlayStyle,
  isSafeWatermarkPreviewSrc,
} from './BrandWatermarkPanel';
import {
  MobileFeedPreview,
  type MobilePreviewPlatform,
} from './MobileFeedPreview';
import { SubtitleStylePanel } from './SubtitleStylePanel';
import {
  getPreviewSubtitleWords,
  getSubtitleContainerStyle,
  getSubtitleStyleStorageKey,
  getSubtitleTextStyle,
  loadSavedSubtitleStyle,
  saveSubtitleStyle,
} from '../lib/subtitleStyle';

export interface UploadStudioSeed {
  key: number;
  title: string;
  description: string;
  platforms: Platform[];
  hashtags: string[];
}

interface UploadStudioViewProps {
  connections: ConnectionSummary[];
  onGoToConnections: () => void;
  onJobsCreated: (jobs: PublishJobRecord[]) => void;
  workspaceRole?: import('../types').WorkspaceRole;
  isTeamWorkspace?: boolean;
  requireApproval?: boolean;
  initialDraftSeed?: UploadStudioSeed | null;
  onClearDraftSeed?: () => void;
  planTier?: PlanTier;
}

const ACCEPTED_MIME_TYPES = ['video/mp4', 'video/quicktime', 'video/webm'];

function initialDrafts(): Record<Platform, PlatformDraftState> {
  return {
    youtube: {
      enabled: true,
      youtubeFormat: 'shorts',
      facebookFormat: 'reels',
      title: '',
      caption: '',
      hashtags: '',
      aiGenerated: false,
    },
    instagram: {
      enabled: true,
      youtubeFormat: 'shorts',
      facebookFormat: 'reels',
      title: '',
      caption: '',
      hashtags: '',
      aiGenerated: false,
    },
    facebook: {
      enabled: false,
      youtubeFormat: 'video',
      facebookFormat: 'reels',
      title: '',
      caption: '',
      hashtags: '',
      aiGenerated: false,
    },
    tiktok: {
      enabled: false,
      youtubeFormat: 'shorts',
      facebookFormat: 'reels',
      title: '',
      caption: '',
      hashtags: '',
      aiGenerated: false,
    },
    linkedin: {
      enabled: false,
      youtubeFormat: 'video',
      facebookFormat: 'reels',
      title: '',
      caption: '',
      hashtags: '',
      aiGenerated: false,
    },
    x: {
      enabled: false,
      youtubeFormat: 'video',
      facebookFormat: 'reels',
      title: '',
      caption: '',
      hashtags: '',
      aiGenerated: false,
    },
    pinterest: {
      enabled: false,
      youtubeFormat: 'shorts',
      facebookFormat: 'reels',
      title: '',
      caption: '',
      hashtags: '',
      aiGenerated: false,
    },
    threads: {
      enabled: false,
      youtubeFormat: 'video',
      facebookFormat: 'reels',
      title: '',
      caption: '',
      hashtags: '',
      aiGenerated: false,
    },
    snapchat: {
      enabled: false,
      youtubeFormat: 'shorts',
      facebookFormat: 'reels',
      title: '',
      caption: '',
      hashtags: '',
      aiGenerated: false,
    },
  };
}

function getDefaultScheduleValue(): string {
  const date = new Date(Date.now() + 60 * 60 * 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function UploadStudioView({
  connections,
  onGoToConnections,
  onJobsCreated,
  workspaceRole = 'owner',
  isTeamWorkspace = false,
  requireApproval = false,
  initialDraftSeed = null,
  onClearDraftSeed,
  planTier = 'free',
}: UploadStudioViewProps) {
  const maxUploadMb = PLAN_DEFINITIONS[planTier].limits.maxUploadMb;
  const maxUploadBytes = maxUploadMb * 1024 * 1024;
  const maxUploadLabel = formatMaxUploadMb(maxUploadMb);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const sourceSectionRef = useRef<HTMLElement | null>(null);
  const [studioMode, setStudioMode] = useState<'single' | 'bulk'>('single');
  const [previewMode, setPreviewMode] = useState<'standard' | 'mobile'>('standard');
  const [mobilePlatform, setMobilePlatform] = useState<MobilePreviewPlatform>('tiktok');
  const [subtitleStyle, setSubtitleStyle] = useState<SubtitleStyleConfig>(() =>
    loadSavedSubtitleStyle(getSubtitleStyleStorageKey('default')),
  );
  const [submitForApproval, setSubmitForApproval] = useState(false);
  const [dragging, setDragging] = useState(false);
  const mustWaitForApproval = isTeamWorkspace && requireApproval && workspaceRole === 'editor';
  const isReviewer = workspaceRole === 'reviewer';

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [videoMeta, setVideoMeta] = useState({ durationSeconds: 0, width: 0, height: 0 });
  const [uploadedAsset, setUploadedAsset] = useState<VideoAssetRecord | null>(null);
  const [uploadingFile, setUploadingFile] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<UploadProgressInfo>({
    percent: 0,
    uploadedBytes: 0,
    totalBytes: 0,
    mode: 'standard',
  });

  const [description, setDescription] = useState('');
  const [drafts, setDrafts] = useState<Record<Platform, PlatformDraftState>>(initialDrafts);
  const [generatingAi, setGeneratingAi] = useState(false);
  const [generatingTagsFor, setGeneratingTagsFor] = useState<Platform | null>(null);
  const [tagSuggestions, setTagSuggestions] = useState<Partial<Record<Platform, HashtagSuggestion[]>>>({});

  const [presets, setPresets] = useState<CaptionPresetRecord[]>([]);
  const [presetName, setPresetName] = useState('');
  const [savingPreset, setSavingPreset] = useState(false);
  const [showPresetForm, setShowPresetForm] = useState(false);

  const [scheduleMode, setScheduleMode] = useState<'now' | 'later'>('now');
  const [scheduledLocal, setScheduledLocal] = useState(getDefaultScheduleValue);

  const [submitting, setSubmitting] = useState(false);
  const [stampingStatus, setStampingStatus] = useState<'idle' | 'preview' | 'publish'>('idle');
  const [error, setError] = useState<string | null>(null);

  const [watermarkConfig, setWatermarkConfig] = useState<WatermarkConfig>({
    enabled: false,
    position: 'bottom-right',
    scalePercent: 18,
    opacityPercent: 85,
    marginPercent: 4,
  });
  const [watermarkLogoFile, setWatermarkLogoFile] = useState<File | null>(null);
  const [watermarkLocalUrl, setWatermarkLocalUrl] = useState<string | null>(null);
  const [savedLogoDataUrl, setSavedLogoDataUrl] = useState<string | null>(null);
  const [savedLogoFileName, setSavedLogoFileName] = useState<string | null>(null);
  const [ignoreSavedLogo, setIgnoreSavedLogo] = useState(false);
  const [savingWatermarkDefault, setSavingWatermarkDefault] = useState(false);
  const [watermarkSavedNotice, setWatermarkSavedNotice] = useState(false);
  const [stampedResult, setStampedResult] = useState<{
    signature: string;
    asset: VideoAssetRecord;
    previewUrl: string | null;
  } | null>(null);
  const [showingRenderedPreview, setShowingRenderedPreview] = useState(false);
  const [loadedTrendTitle, setLoadedTrendTitle] = useState<string | null>(null);
  const appliedSeedKeyRef = useRef<number | null>(null);

  useEffect(() => {
    if (!initialDraftSeed || appliedSeedKeyRef.current === initialDraftSeed.key) return;
    appliedSeedKeyRef.current = initialDraftSeed.key;
    setDescription(initialDraftSeed.description);
    setLoadedTrendTitle(initialDraftSeed.title);
    const seedTags = initialDraftSeed.hashtags.join(' ');
    const targetSet = new Set(initialDraftSeed.platforms);
    setDrafts((prev) => {
      const next = { ...prev };
      for (const platform of ALL_PLATFORMS) {
        const shouldEnable = targetSet.size > 0 ? targetSet.has(platform) : next[platform].enabled;
        next[platform] = {
          ...next[platform],
          enabled: shouldEnable,
          title: shouldEnable && !next[platform].title ? initialDraftSeed.title.slice(0, 90) : next[platform].title,
          hashtags: shouldEnable && seedTags ? seedTags : next[platform].hashtags,
        };
      }
      return next;
    });
    onClearDraftSeed?.();
  }, [initialDraftSeed, onClearDraftSeed]);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  useEffect(() => {
    return () => {
      if (watermarkLocalUrl) URL.revokeObjectURL(watermarkLocalUrl);
    };
  }, [watermarkLocalUrl]);

  useEffect(() => {
    let active = true;
    apiFetchPresets()
      .then((list) => {
        if (active) setPresets(list);
      })
      .catch(() => {
        // Non-blocking: presets remain empty if offline or DB unavailable
      });
    apiFetchBrandWatermark()
      .then((saved) => {
        if (!active || !saved) return;
        setWatermarkConfig({
          enabled: saved.enabled,
          position: saved.position,
          scalePercent: saved.scalePercent,
          opacityPercent: saved.opacityPercent,
          marginPercent: saved.marginPercent,
        });
        if (saved.hasLogo && saved.logoDataUrl) {
          setSavedLogoDataUrl(saved.logoDataUrl);
          setSavedLogoFileName(saved.logoFileName || 'brand-logo.png');
        }
      })
      .catch(() => {
        // Non-blocking: watermark remains unconfigured if DB unavailable
      });
    return () => {
      active = false;
    };
  }, []);

  const activeLogoPreviewSrc = watermarkLocalUrl
    ? watermarkLocalUrl
    : !ignoreSavedLogo
      ? savedLogoDataUrl
      : null;
  const activeLogoFileName = watermarkLogoFile
    ? watermarkLogoFile.name
    : !ignoreSavedLogo
      ? savedLogoFileName
      : null;
  const hasSavedLogo = Boolean(savedLogoDataUrl);
  const watermarkSignature = uploadedAsset
    ? JSON.stringify({
        assetId: uploadedAsset.id,
        position: watermarkConfig.position,
        scalePercent: watermarkConfig.scalePercent,
        opacityPercent: watermarkConfig.opacityPercent,
        marginPercent: watermarkConfig.marginPercent,
        logoKey: watermarkLogoFile
          ? `local:${watermarkLogoFile.name}:${watermarkLogoFile.size}:${watermarkLogoFile.lastModified}`
          : !ignoreSavedLogo && savedLogoDataUrl
            ? `saved:${savedLogoFileName || ''}:${savedLogoDataUrl.length}`
            : 'none',
      })
    : '';
  const hasCurrentRenderedPreview = Boolean(
    stampedResult && watermarkSignature && stampedResult.signature === watermarkSignature,
  );

  const connectionMap = new Map(connections.map((c) => [c.platform, c]));
  const selectedPlatforms = ALL_PLATFORMS.filter((p) => drafts[p].enabled);

  const handleSavePreset = async () => {
    const name = presetName.trim();
    if (!name) {
      setError('Enter a name for your preset.');
      return;
    }
    const primary = selectedPlatforms[0] ? drafts[selectedPlatforms[0]] : null;
    setSavingPreset(true);
    setError(null);
    try {
      const created = await apiCreatePreset({
        name,
        description: description.trim(),
        platforms: selectedPlatforms,
        caption: primary?.caption.trim() || '',
        hashtags: primary?.hashtags.trim() || '',
      });
      setPresets((prev) => [created, ...prev]);
      setPresetName('');
      setShowPresetForm(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save preset.');
    } finally {
      setSavingPreset(false);
    }
  };

  const handleApplyPreset = (preset: CaptionPresetRecord) => {
    setError(null);
    if (preset.description) setDescription(preset.description);
    setDrafts((prev) => {
      const next = { ...prev };
      const targetSet = new Set(preset.platforms);
      for (const platform of ALL_PLATFORMS) {
        const shouldEnable = targetSet.size > 0 ? targetSet.has(platform) : next[platform].enabled;
        next[platform] = {
          ...next[platform],
          enabled: shouldEnable,
          caption:
            shouldEnable && preset.caption ? preset.caption : next[platform].caption,
          hashtags:
            shouldEnable && preset.hashtags ? preset.hashtags : next[platform].hashtags,
        };
      }
      return next;
    });
  };

  const handleDeletePreset = async (presetId: string) => {
    setError(null);
    try {
      await apiDeletePreset(presetId);
      setPresets((prev) => prev.filter((item) => item.id !== presetId));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete preset.');
    }
  };

  const inspectAndUploadFile = async (file: File) => {
    setError(null);
    if (!ACCEPTED_MIME_TYPES.includes(file.type)) {
      setError('Unsupported file format. Please select an MP4, MOV, or WebM video.');
      return;
    }
    if (file.size > maxUploadBytes) {
      const upgradeHint =
        planTier === 'free' ? ' Upgrade to Pro for uploads up to 2 GB.' : '';
      setError(
        `This video (${formatBytes(file.size)}) exceeds your ${PLAN_DEFINITIONS[planTier].name} plan limit of ${maxUploadLabel}.${upgradeHint}`,
      );
      return;
    }

    if (previewUrl) URL.revokeObjectURL(previewUrl);
    const localUrl = URL.createObjectURL(file);
    setSelectedFile(file);
    setPreviewUrl(localUrl);
    setUploadedAsset(null);
    setStampedResult(null);
    setShowingRenderedPreview(false);
    setUploadProgress({
      percent: 0,
      uploadedBytes: 0,
      totalBytes: file.size,
      mode: file.size > 20 * 1024 * 1024 ? 'resumable' : 'standard',
    });

    // Pre-fill title hint from filename if blank
    const baseName = file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').slice(0, 90);
    setDrafts((prev) => ({
      ...prev,
      youtube: { ...prev.youtube, title: prev.youtube.title || baseName },
      facebook: { ...prev.facebook, title: prev.facebook.title || baseName },
      linkedin: { ...prev.linkedin, title: prev.linkedin.title || baseName },
      pinterest: { ...prev.pinterest, title: prev.pinterest.title || baseName },
    }));

    // Read video duration and resolution via hidden HTML5 video element
    const meta = await new Promise<{ durationSeconds: number; width: number; height: number }>(
      (resolve) => {
        const video = document.createElement('video');
        video.preload = 'metadata';
        video.muted = true;
        video.src = localUrl;
        video.onloadedmetadata = () => {
          resolve({
            durationSeconds: Number.isFinite(video.duration) ? video.duration : 0,
            width: video.videoWidth || 0,
            height: video.videoHeight || 0,
          });
        };
        video.onerror = () => resolve({ durationSeconds: 0, width: 0, height: 0 });
      },
    );

    setVideoMeta(meta);
    setUploadingFile(true);
    try {
      const asset = await apiUploadVideo(file, meta, setUploadProgress);
      setUploadedAsset(asset);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to upload video file.');
    } finally {
      setUploadingFile(false);
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) void inspectAndUploadFile(file);
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) void inspectAndUploadFile(file);
  };

  const handleRemoveFile = () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setSelectedFile(null);
    setPreviewUrl(null);
    setUploadedAsset(null);
    setStampedResult(null);
    setShowingRenderedPreview(false);
    setUploadProgress({ percent: 0, uploadedBytes: 0, totalBytes: 0, mode: 'standard' });
    setVideoMeta({ durationSeconds: 0, width: 0, height: 0 });
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleWatermarkConfigChange = (patch: Partial<WatermarkConfig>) => {
    setWatermarkConfig((prev) => ({ ...prev, ...patch }));
    setWatermarkSavedNotice(false);
    if (showingRenderedPreview) setShowingRenderedPreview(false);
  };

  const handleSelectWatermarkLogo = (file: File) => {
    setError(null);
    if (!ALLOWED_WATERMARK_MIMES.includes(file.type)) {
      setError('Unsupported logo format. Upload a PNG, JPEG, or WebP image.');
      return;
    }
    if (file.size > MAX_RENDER_LOGO_BYTES) {
      setError('Logo image must be 2 MB or smaller.');
      return;
    }
    if (watermarkLocalUrl) URL.revokeObjectURL(watermarkLocalUrl);
    const localUrl = URL.createObjectURL(file);
    setWatermarkLogoFile(file);
    setWatermarkLocalUrl(localUrl);
    setIgnoreSavedLogo(false);
    setWatermarkSavedNotice(false);
    setShowingRenderedPreview(false);
  };

  const handleRemoveWatermarkLogo = () => {
    if (watermarkLocalUrl) URL.revokeObjectURL(watermarkLocalUrl);
    setWatermarkLogoFile(null);
    setWatermarkLocalUrl(null);
    setIgnoreSavedLogo(true);
    setWatermarkSavedNotice(false);
    setShowingRenderedPreview(false);
  };

  const handleSaveWatermarkDefault = async () => {
    setError(null);
    setSavingWatermarkDefault(true);
    setWatermarkSavedNotice(false);
    try {
      const saved = await apiSaveBrandWatermark({
        ...watermarkConfig,
        logoFile: watermarkLogoFile,
        removeLogo: ignoreSavedLogo && !watermarkLogoFile,
      });
      setWatermarkConfig({
        enabled: saved.enabled,
        position: saved.position,
        scalePercent: saved.scalePercent,
        opacityPercent: saved.opacityPercent,
        marginPercent: saved.marginPercent,
      });
      if (saved.hasLogo && saved.logoDataUrl) {
        setSavedLogoDataUrl(saved.logoDataUrl);
        setSavedLogoFileName(saved.logoFileName || 'brand-logo.png');
        if (watermarkLocalUrl) URL.revokeObjectURL(watermarkLocalUrl);
        setWatermarkLocalUrl(null);
        setWatermarkLogoFile(null);
        setIgnoreSavedLogo(false);
      } else {
        setSavedLogoDataUrl(null);
        setSavedLogoFileName(null);
      }
      setWatermarkSavedNotice(true);
      setTimeout(() => setWatermarkSavedNotice(false), 3000);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save brand watermark default.');
    } finally {
      setSavingWatermarkDefault(false);
    }
  };

  const handlePreviewWatermarkStamp = async () => {
    setError(null);
    if (!uploadedAsset) {
      setError('Upload a video before previewing the stamped output.');
      return;
    }
    if (!activeLogoPreviewSrc) {
      setError('Upload a creator logo image before applying a brand watermark.');
      return;
    }
    setStampingStatus('preview');
    try {
      const result = await apiApplyWatermarkToVideo(uploadedAsset.id, {
        ...watermarkConfig,
        logoFile: watermarkLogoFile,
      });
      setStampedResult({
        signature: watermarkSignature,
        asset: result.asset,
        previewUrl: result.previewUrl,
      });
      if (result.previewUrl) {
        setShowingRenderedPreview(true);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to stamp brand watermark.');
    } finally {
      setStampingStatus('idle');
    }
  };

  const togglePlatform = (platform: Platform) => {
    setDrafts((prev) => ({
      ...prev,
      [platform]: { ...prev[platform], enabled: !prev[platform].enabled },
    }));
  };

  const updateDraft = (platform: Platform, patch: Partial<PlatformDraftState>) => {
    setDrafts((prev) => ({
      ...prev,
      [platform]: { ...prev[platform], ...patch },
    }));
  };

  const handleGenerateCaptions = async () => {
    setError(null);
    if (selectedPlatforms.length === 0) {
      setError('Select at least one target platform before generating captions.');
      return;
    }
    if (description.trim().length < 5) {
      setError('Enter a short description of your video (at least 5 characters) so Gemini can tailor captions.');
      return;
    }

    setGeneratingAi(true);
    try {
      const generated = await apiGenerateCaptions({
        description: description.trim(),
        platforms: selectedPlatforms,
        videoAssetId: uploadedAsset?.id,
      });

      setDrafts((prev) => {
        const next = { ...prev };
        for (const item of generated) {
          const p = item.platform;
          next[p] = {
            ...next[p],
            title: item.title || next[p].title,
            caption: item.caption,
            hashtags: item.hashtags.join(' '),
            aiGenerated: true,
          };
        }
        return next;
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not generate captions.');
    } finally {
      setGeneratingAi(false);
    }
  };

  const handleSuggestHashtags = async (platform: Platform) => {
    setError(null);
    const draft = drafts[platform];
    const topicText = [description.trim(), draft.title.trim()].filter(Boolean).join(' — ');
    if (topicText.length < 5 && draft.caption.trim().length < 5) {
      setError(
        'Enter a short video description or draft caption so Gemini can suggest relevant hashtags.',
      );
      return;
    }

    setGeneratingTagsFor(platform);
    try {
      const existing = parseHashtagInput(draft.hashtags);
      const suggestions = await apiGenerateHashtags({
        platform,
        topic: topicText || undefined,
        caption: draft.caption.trim() || undefined,
        existingHashtags: existing,
        formatLabel: getDestinationLabel(platform, {
          youtubeFormat: draft.youtubeFormat,
          facebookFormat: draft.facebookFormat,
        }),
      });
      setTagSuggestions((prev) => ({ ...prev, [platform]: suggestions }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not suggest hashtags.');
    } finally {
      setGeneratingTagsFor(null);
    }
  };

  const toggleSuggestedTag = (platform: Platform, tag: string) => {
    const normalized = tag.startsWith('#') ? tag : `#${tag}`;
    setDrafts((prev) => {
      const current = parseHashtagInput(prev[platform].hashtags);
      const key = normalized.toLowerCase();
      const exists = current.some((t) => t.toLowerCase() === key);
      const updated = exists
        ? current.filter((t) => t.toLowerCase() !== key)
        : [...current, normalized];
      return {
        ...prev,
        [platform]: {
          ...prev[platform],
          hashtags: updated.join(' '),
        },
      };
    });
  };

  const addAllSuggestedTags = (platform: Platform) => {
    const suggestions = tagSuggestions[platform] || [];
    if (suggestions.length === 0) return;
    setDrafts((prev) => {
      const current = parseHashtagInput(prev[platform].hashtags);
      const seen = new Set(current.map((t) => t.toLowerCase()));
      const merged = [...current];
      for (const item of suggestions) {
        const key = item.tag.toLowerCase();
        if (!seen.has(key)) {
          seen.add(key);
          merged.push(item.tag);
        }
      }
      return {
        ...prev,
        [platform]: {
          ...prev[platform],
          hashtags: merged.join(' '),
        },
      };
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!uploadedAsset) {
      setError(
        uploadingFile
          ? 'Please wait for the video upload to finish.'
          : 'Upload an MP4, MOV, or WebM video before scheduling.',
      );
      return;
    }
    if (selectedPlatforms.length === 0) {
      setError('Select at least one target platform.');
      return;
    }

    for (const platform of selectedPlatforms) {
      if (!drafts[platform].caption.trim()) {
        setError(`Enter or generate a caption for ${PLATFORM_LABELS[platform]}.`);
        return;
      }
      if (drafts[platform].caption.length > PLATFORM_CHAR_LIMITS[platform]) {
        setError(`${PLATFORM_LABELS[platform]} caption exceeds ${PLATFORM_CHAR_LIMITS[platform]} characters.`);
        return;
      }
    }

    let scheduledIso: string | null = null;
    if (scheduleMode === 'later') {
      const parsedDate = new Date(scheduledLocal);
      if (Number.isNaN(parsedDate.getTime()) || parsedDate.getTime() <= Date.now()) {
        setError('Choose a future date and time for scheduled publishing.');
        return;
      }
      scheduledIso = parsedDate.toISOString();
    }

    if (watermarkConfig.enabled && !activeLogoPreviewSrc) {
      setError('Upload a creator logo image or turn off Brand watermark before publishing.');
      return;
    }

    setSubmitting(true);
    try {
      let targetAssetId = uploadedAsset.id;

      if (watermarkConfig.enabled && activeLogoPreviewSrc) {
        if (hasCurrentRenderedPreview && stampedResult) {
          targetAssetId = stampedResult.asset.id;
        } else {
          setStampingStatus('publish');
          const stamped = await apiApplyWatermarkToVideo(uploadedAsset.id, {
            ...watermarkConfig,
            logoFile: watermarkLogoFile,
          });
          setStampedResult({
            signature: watermarkSignature,
            asset: stamped.asset,
            previewUrl: stamped.previewUrl,
          });
          targetAssetId = stamped.asset.id;
          setStampingStatus('idle');
        }
      }

      const created = await apiCreatePublishJobs({
        videoAssetId: targetAssetId,
        scheduledAt: scheduledIso,
        submitForApproval: isTeamWorkspace ? mustWaitForApproval || submitForApproval : false,
        targets: selectedPlatforms.map((platform) => ({
          platform,
          youtubeFormat: platform === 'youtube' ? drafts.youtube.youtubeFormat : undefined,
          facebookFormat: platform === 'facebook' ? drafts.facebook.facebookFormat : undefined,
          title: drafts[platform].title.trim() || undefined,
          caption: drafts[platform].caption.trim(),
          hashtags: parseHashtagInput(drafts[platform].hashtags),
        })),
      });
      onJobsCreated(created);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create publish jobs.');
    } finally {
      setStampingStatus('idle');
      setSubmitting(false);
    }
  };

  const disconnectedSelected = selectedPlatforms.filter((p) => !connectionMap.get(p)?.connected);

  const modeSwitcher = (
    <div className="inline-flex items-center p-1 bg-[#F1F5F9] rounded-lg">
      <button
        type="button"
        onClick={() => setStudioMode('single')}
        className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
          studioMode === 'single'
            ? 'bg-white text-[#0F172A] border border-[#E2E8F0]'
            : 'text-[#475569] hover:text-[#0F172A]'
        }`}
      >
        <Film className="w-3.5 h-3.5" />
        Single video
      </button>
      <button
        type="button"
        onClick={() => setStudioMode('bulk')}
        className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
          studioMode === 'bulk'
            ? 'bg-white text-[#0F172A] border border-[#E2E8F0]'
            : 'text-[#475569] hover:text-[#0F172A]'
        }`}
      >
        <FileSpreadsheet className="w-3.5 h-3.5" />
        Bulk CSV upload
      </button>
    </div>
  );

  if (studioMode === 'bulk') {
    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {modeSwitcher}
          <p className="text-xs text-[#64748B]">
            Upload multiple short-form videos and schedule dozens of posts from one CSV sheet.
          </p>
        </div>
        <BulkCsvUploadPanel
          connections={connections}
          onGoToConnections={onGoToConnections}
          onJobsCreated={onJobsCreated}
          planTier={planTier}
        />
      </div>
    );
  }

  if (isReviewer) {
    return (
      <div className="bg-white border border-[#E2E8F0] rounded-xl p-8 text-center space-y-2 max-w-lg mx-auto">
        <h2 className="text-base font-semibold text-[#0F172A]">Reviewer access</h2>
        <p className="text-sm text-[#475569] leading-relaxed">
          Your role in this team workspace is <span className="font-medium text-[#0F172A]">Reviewer</span>. You can inspect upcoming posts and approve or request changes from <span className="font-medium text-[#0F172A]">Team & Approvals</span>, but cannot upload new videos.
        </p>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        {modeSwitcher}
      </div>
      {loadedTrendTitle && (
        <div className="flex items-center justify-between gap-3 px-4 py-2.5 bg-[#EFF6FF] border border-[#BFDBFE] rounded-xl text-xs text-[#1E40AF]">
          <p className="min-w-0 truncate">
            Loaded trending topic: <span className="font-semibold">{loadedTrendTitle}</span>
            <span className="mx-1.5" aria-hidden="true">·</span>
            <span>Starter hashtags and platforms pre-selected</span>
          </p>
          <button
            type="button"
            onClick={() => setLoadedTrendTitle(null)}
            className="text-xs font-medium text-[#1D4ED8] hover:underline whitespace-nowrap shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}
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
        {/* Left column: Video dropzone + target platforms + schedule */}
        <div className="xl:col-span-5 space-y-6">
          {/* 1. Video Upload Card */}
          <section
            ref={sourceSectionRef}
            className="bg-white border border-[#E2E8F0] rounded-xl p-5 space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <h2 className="text-sm font-semibold text-[#0F172A] whitespace-nowrap">
                  1. Source video
                </h2>
                <span className="text-xs text-[#64748B] whitespace-nowrap">MP4, MOV, WebM</span>
              </div>

              <div className="inline-flex items-center p-0.5 bg-[#F1F5F9] rounded-lg shrink-0">
                <button
                  type="button"
                  onClick={() => setPreviewMode('standard')}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    previewMode === 'standard'
                      ? 'bg-white text-[#0F172A] border border-[#E2E8F0]'
                      : 'text-[#475569] hover:text-[#0F172A]'
                  }`}
                >
                  <Film className="w-3 h-3" />
                  Standard
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewMode('mobile')}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    previewMode === 'mobile'
                      ? 'bg-white text-[#0F172A] border border-[#E2E8F0]'
                      : 'text-[#475569] hover:text-[#0F172A]'
                  }`}
                >
                  <Smartphone className="w-3 h-3" />
                  Mobile frame
                </button>
              </div>
            </div>

            {previewMode === 'mobile' && (
              <div className="space-y-3">
                <MobileFeedPreview
                  platform={mobilePlatform}
                  onSelectPlatform={setMobilePlatform}
                  videoSrc={
                    showingRenderedPreview && stampedResult?.previewUrl
                      ? stampedResult.previewUrl
                      : previewUrl
                  }
                  videoMeta={videoMeta}
                  accountHandle={connectionMap.get(mobilePlatform)?.platformAccountName || ''}
                  caption={drafts[mobilePlatform].caption}
                  hashtags={drafts[mobilePlatform].hashtags}
                  watermarkConfig={watermarkConfig}
                  watermarkLogoSrc={activeLogoPreviewSrc}
                  showingRenderedPreview={Boolean(
                    showingRenderedPreview && stampedResult?.previewUrl,
                  )}
                  subtitleStyle={subtitleStyle}
                />

                {!selectedFile && (
                  <div className="flex justify-center pt-1">
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-[#0F172A] bg-white border border-[#CBD5E1] hover:bg-[#F8FAFC] rounded-lg transition-colors whitespace-nowrap"
                    >
                      <Upload className="w-3.5 h-3.5 text-[#2563EB]" />
                      Choose video
                    </button>
                  </div>
                )}
              </div>
            )}

            {!selectedFile && previewMode === 'standard' ? (
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragging(true);
                }}
                onDragLeave={() => setDragging(false)}
                onDrop={handleDrop}
                onClick={() => fileInputRef.current?.click()}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    fileInputRef.current?.click();
                  }
                }}
                className={`border border-dashed rounded-xl px-6 py-12 text-center transition-colors cursor-pointer ${
                  dragging
                    ? 'border-[#2563EB] bg-[#EFF6FF]'
                    : 'border-[#CBD5E1] bg-[#F8FAFC] hover:border-[#94A3B8]'
                }`}
              >
                <div className="w-10 h-10 rounded-lg bg-white border border-[#E2E8F0] flex items-center justify-center mx-auto text-[#475569]">
                  <Upload className="w-5 h-5" />
                </div>
                <p className="mt-3 text-sm font-medium text-[#0F172A]">
                  Drop your video here, or browse
                </p>
                <p className="mt-1 text-xs text-[#64748B]">
                  Short-form vertical (9:16) or landscape up to {maxUploadLabel}
                </p>
              </div>
            ) : selectedFile ? (
              <div className="space-y-3">
                {previewMode === 'standard' && previewUrl && (
                  <div className="bg-[#0F172A] rounded-lg overflow-hidden flex items-center justify-center p-1 relative">
                    <div
                      className="relative inline-flex items-center justify-center max-w-full max-h-64 overflow-hidden"
                      style={
                        videoMeta.width > 0 && videoMeta.height > 0
                          ? { aspectRatio: `${videoMeta.width} / ${videoMeta.height}` }
                          : undefined
                      }
                    >
                      <video
                        key={showingRenderedPreview && stampedResult?.previewUrl ? stampedResult.previewUrl : previewUrl}
                        src={
                          showingRenderedPreview && stampedResult?.previewUrl
                            ? stampedResult.previewUrl
                            : previewUrl
                        }
                        controls
                        className="max-h-64 w-full h-full object-contain block"
                      />
                      {watermarkConfig.enabled &&
                        !(showingRenderedPreview && stampedResult?.previewUrl) &&
                        isSafeWatermarkPreviewSrc(activeLogoPreviewSrc) && (
                          <div
                            className="pointer-events-none absolute"
                            style={getWatermarkOverlayStyle(watermarkConfig)}
                          >
                            <img
                              src={activeLogoPreviewSrc!}
                              alt=""
                              aria-hidden="true"
                              className="w-full h-auto object-contain block drop-shadow"
                            />
                          </div>
                        )}
                      {subtitleStyle.enabled && (() => {
                        const activeCap =
                          drafts[mobilePlatform].caption ||
                          drafts[ALL_PLATFORMS.find((p) => drafts[p].enabled) ?? 'tiktok'].caption;
                        const { words } = getPreviewSubtitleWords(
                          activeCap,
                          subtitleStyle.maxWordsPerLine,
                        );
                        const activeIdx = Math.min(words.length - 1, Math.floor(words.length / 2));
                        return (
                          <div
                            className="pointer-events-none absolute z-10"
                            style={getSubtitleContainerStyle(subtitleStyle, false)}
                          >
                            <span style={getSubtitleTextStyle(subtitleStyle, 0.72)}>
                              {words.map((word, idx) => (
                                <span
                                  key={`${word}-${idx}`}
                                  style={
                                    idx === activeIdx
                                      ? { color: subtitleStyle.highlightColor }
                                      : undefined
                                  }
                                >
                                  {word}
                                  {idx < words.length - 1 ? ' ' : ''}
                                </span>
                              ))}
                            </span>
                          </div>
                        );
                      })()}
                    </div>
                    {watermarkConfig.enabled && isSafeWatermarkPreviewSrc(activeLogoPreviewSrc) && (
                      <span className="pointer-events-none absolute top-2 left-2 px-2 py-0.5 text-[10px] font-medium rounded bg-[#0F172A]/80 text-white border border-white/15">
                        {showingRenderedPreview && stampedResult?.previewUrl
                          ? 'Rendered MP4'
                          : 'Live watermark preview'}
                      </span>
                    )}
                  </div>
                )}

                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-[#0F172A] truncate flex items-center gap-1.5">
                      <Film className="w-4 h-4 text-[#64748B] shrink-0" />
                      <span className="truncate">{selectedFile.name}</span>
                    </p>
                    <p className="text-xs text-[#64748B] mt-1 font-mono tabular-nums">
                      {formatBytes(selectedFile.size)}
                      <span className="mx-1.5" aria-hidden="true">·</span>
                      {formatDuration(videoMeta.durationSeconds)}
                      {videoMeta.width > 0 && videoMeta.height > 0 && (
                        <>
                          <span className="mx-1.5" aria-hidden="true">·</span>
                          {videoMeta.width}×{videoMeta.height}
                        </>
                      )}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleRemoveFile}
                    disabled={uploadingFile}
                    aria-label="Remove video"
                    className="p-1.5 text-[#64748B] hover:text-[#DC2626] rounded-md transition-colors shrink-0 disabled:opacity-50"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>

                {uploadingFile && (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2 text-xs text-[#475569]">
                      <span className="inline-flex items-center gap-1.5 min-w-0">
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-[#2563EB] shrink-0" />
                        <span className="truncate">
                          {uploadProgress.mode === 'resumable' && uploadProgress.totalChunks
                            ? `Resumable upload · Chunk ${uploadProgress.chunkIndex ?? 1} of ${uploadProgress.totalChunks}`
                            : 'Uploading to server storage'}
                        </span>
                      </span>
                      <span className="font-mono tabular-nums shrink-0">
                        {uploadProgress.percent}%
                      </span>
                    </div>
                    <div className="h-1.5 bg-[#E2E8F0] rounded-full overflow-hidden">
                      <div
                        className="h-full bg-[#2563EB] transition-all duration-150"
                        style={{ width: `${uploadProgress.percent}%` }}
                      />
                    </div>
                    {uploadProgress.totalBytes > 0 && (
                      <p className="text-[11px] font-mono tabular-nums text-[#64748B]">
                        {formatBytes(uploadProgress.uploadedBytes)} of {formatBytes(uploadProgress.totalBytes)}
                      </p>
                    )}
                  </div>
                )}

                {!uploadingFile && uploadedAsset && (
                  <div className="space-y-1">
                    <p className="inline-flex items-center gap-1.5 text-xs font-medium text-[#15803D]">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Ready to schedule
                      {selectedFile.size > 20 * 1024 * 1024 && (
                        <span className="text-[#64748B] font-normal">
                          · uploaded in resumable chunks
                        </span>
                      )}
                    </p>
                    {selectedFile.size > 100 * 1024 * 1024 && (
                      <p className="text-[11px] text-[#64748B] leading-relaxed">
                        Large file ({formatBytes(selectedFile.size)}): YouTube and Facebook uploads run via resumable server-side streams.
                      </p>
                    )}
                  </div>
                )}
              </div>
            ) : null}

            <input
              ref={fileInputRef}
              type="file"
              accept="video/mp4,video/quicktime,video/webm"
              onChange={handleFileChange}
              className="hidden"
            />
          </section>

          <BrandWatermarkPanel
            config={watermarkConfig}
            onChangeConfig={handleWatermarkConfigChange}
            logoPreviewSrc={activeLogoPreviewSrc}
            logoFileName={activeLogoFileName}
            logoFileSize={watermarkLogoFile?.size ?? null}
            hasSavedLogo={hasSavedLogo && !ignoreSavedLogo}
            canSaveDefault
            savingDefault={savingWatermarkDefault}
            defaultSavedNotice={watermarkSavedNotice}
            canPreviewStamp={Boolean(uploadedAsset && !uploadingFile && activeLogoPreviewSrc)}
            stampingPreview={stampingStatus === 'preview'}
            hasRenderedPreview={hasCurrentRenderedPreview && Boolean(stampedResult?.previewUrl)}
            showingRenderedPreview={showingRenderedPreview && hasCurrentRenderedPreview}
            onSelectLogoFile={handleSelectWatermarkLogo}
            onRemoveLogo={handleRemoveWatermarkLogo}
            onSaveDefault={() => void handleSaveWatermarkDefault()}
            onPreviewStamp={() => void handlePreviewWatermarkStamp()}
            onTogglePreviewSource={(show) => setShowingRenderedPreview(show)}
          />

          {/* 2. Target Platforms */}
          <section className="bg-white border border-[#E2E8F0] rounded-xl p-5 space-y-4">
            <h2 className="text-sm font-semibold text-[#0F172A]">2. Target platforms</h2>
            <div className="divide-y divide-[#E2E8F0] -mx-5">
              {ALL_PLATFORMS.map((platform) => {
                const draft = drafts[platform];
                const conn = connectionMap.get(platform);
                return (
                  <div key={platform} className="px-5 py-3.5 space-y-2.5">
                    <label className="flex items-center justify-between gap-3 cursor-pointer">
                      <div className="flex items-center gap-3 min-w-0">
                        <input
                          type="checkbox"
                          checked={draft.enabled}
                          onChange={() => togglePlatform(platform)}
                          className="w-4 h-4 accent-[#2563EB] rounded shrink-0"
                        />
                        <PlatformIcon platform={platform} className="w-5 h-5 shrink-0" />
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-[#0F172A]">
                            {PLATFORM_LABELS[platform]}
                          </p>
                          <p className="text-xs text-[#64748B] truncate">
                            {conn?.connected
                              ? conn.platformAccountName || 'Connected'
                              : 'Not connected yet'}
                          </p>
                        </div>
                      </div>
                    </label>

                    {platform === 'youtube' && draft.enabled && (
                      <div className="pl-7 flex items-center gap-1 p-1 bg-[#F1F5F9] rounded-lg w-fit">
                        {(['shorts', 'video'] as const).map((fmt) => (
                          <button
                            key={fmt}
                            type="button"
                            onClick={() => updateDraft('youtube', { youtubeFormat: fmt })}
                            className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                              draft.youtubeFormat === fmt
                                ? 'bg-white text-[#0F172A] border border-[#E2E8F0]'
                                : 'text-[#475569] hover:text-[#0F172A]'
                            }`}
                          >
                            {fmt === 'shorts' ? 'Shorts (9:16)' : 'Regular video'}
                          </button>
                        ))}
                      </div>
                    )}

                    {platform === 'facebook' && draft.enabled && (
                      <div className="pl-7 space-y-1.5">
                        <div className="flex items-center gap-1 p-1 bg-[#F1F5F9] rounded-lg w-fit">
                          {(['reels', 'video'] as const).map((fmt) => (
                            <button
                              key={fmt}
                              type="button"
                              onClick={() => updateDraft('facebook', { facebookFormat: fmt })}
                              className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                                draft.facebookFormat === fmt
                                  ? 'bg-white text-[#0F172A] border border-[#E2E8F0]'
                                  : 'text-[#475569] hover:text-[#0F172A]'
                              }`}
                            >
                              {fmt === 'reels' ? 'Reels (9:16)' : 'Page video'}
                            </button>
                          ))}
                        </div>
                        {draft.facebookFormat === 'reels' && uploadedAsset && uploadedAsset.durationSeconds > 90 && (
                          <p className="text-xs text-[#B45309]">
                            Meta recommends 3–90s vertical (9:16) clips for Facebook Reels.
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {disconnectedSelected.length > 0 && (
              <div className="pt-2 text-xs text-[#B45309] leading-relaxed">
                Note:{' '}
                {disconnectedSelected.map((p) => PLATFORM_LABELS[p]).join(', ')}{' '}
                {disconnectedSelected.length === 1 ? 'is' : 'are'} not connected. Jobs queued for disconnected accounts will fail on publish until linked on{' '}
                <button
                  type="button"
                  onClick={onGoToConnections}
                  className="underline font-medium hover:text-[#92400E]"
                >
                  Connections
                </button>
                .
              </div>
            )}
          </section>

          {/* 3. Schedule */}
          <section className="bg-white border border-[#E2E8F0] rounded-xl p-5 space-y-4">
            <h2 className="text-sm font-semibold text-[#0F172A]">3. Publishing schedule</h2>
            <div className="grid grid-cols-2 gap-1 p-1 bg-[#F1F5F9] rounded-lg">
              <button
                type="button"
                onClick={() => setScheduleMode('now')}
                className={`py-2 px-3 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  scheduleMode === 'now'
                    ? 'bg-white text-[#0F172A] border border-[#E2E8F0]'
                    : 'text-[#475569] hover:text-[#0F172A]'
                }`}
              >
                Publish now
              </button>
              <button
                type="button"
                onClick={() => setScheduleMode('later')}
                className={`py-2 px-3 text-xs font-medium rounded-md transition-colors whitespace-nowrap inline-flex items-center justify-center gap-1.5 ${
                  scheduleMode === 'later'
                    ? 'bg-white text-[#0F172A] border border-[#E2E8F0]'
                    : 'text-[#475569] hover:text-[#0F172A]'
                }`}
              >
                <CalendarClock className="w-3.5 h-3.5" />
                Schedule for later
              </button>
            </div>

            {scheduleMode === 'later' && (
              <div className="space-y-1.5">
                <label htmlFor="schedule-time" className="block text-xs font-medium text-[#475569]">
                  Publish date & time (local timezone)
                </label>
                <input
                  id="schedule-time"
                  type="datetime-local"
                  value={scheduledLocal}
                  onChange={(e) => setScheduledLocal(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono bg-white border border-[#E2E8F0] rounded-lg text-[#0F172A] focus:border-[#2563EB] focus:outline-none"
                />
              </div>
            )}
          </section>
        </div>

        {/* Right column: Saved presets + AI description + per-platform caption editors + submit */}
        <div className="xl:col-span-7 space-y-6">
          <section className="bg-white border border-[#E2E8F0] rounded-xl p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Bookmark className="w-4 h-4 text-[#2563EB]" />
                <h2 className="text-sm font-semibold text-[#0F172A]">Saved presets</h2>
                <span className="text-xs font-mono text-[#64748B] tabular-nums">{presets.length}</span>
              </div>
              <button
                type="button"
                onClick={() => setShowPresetForm((prev) => !prev)}
                className="text-xs font-medium text-[#2563EB] hover:text-[#1D4ED8]"
              >
                {showPresetForm ? 'Cancel' : '+ Save current setup'}
              </button>
            </div>

            {showPresetForm && (
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="text"
                  maxLength={60}
                  value={presetName}
                  onChange={(e) => setPresetName(e.target.value)}
                  placeholder="Preset name (e.g. Daily Shorts + Reels)"
                  className="flex-1 px-3 py-1.5 text-xs bg-white border border-[#E2E8F0] rounded-lg text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#2563EB] focus:outline-none"
                />
                <button
                  type="button"
                  disabled={savingPreset}
                  onClick={() => void handleSavePreset()}
                  className="inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-lg transition-colors disabled:opacity-50 whitespace-nowrap"
                >
                  {savingPreset && <Loader2 className="w-3 h-3 animate-spin" />}
                  Save preset
                </button>
              </div>
            )}

            {presets.length === 0 ? (
              <p className="text-xs text-[#64748B]">
                Save reusable platform bundles, descriptions, and default hashtags for faster repeat uploads.
              </p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {presets.map((preset) => (
                  <div
                    key={preset.id}
                    className="inline-flex items-center bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg overflow-hidden"
                  >
                    <button
                      type="button"
                      onClick={() => handleApplyPreset(preset)}
                      className="px-2.5 py-1.5 text-xs font-medium text-[#0F172A] hover:bg-[#EFF6FF] hover:text-[#1D4ED8] transition-colors"
                      title={`Apply preset (${preset.platforms.length} platforms)`}
                    >
                      {preset.name}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDeletePreset(preset.id)}
                      aria-label={`Delete preset ${preset.name}`}
                      className="px-1.5 py-1.5 text-[#94A3B8] hover:text-[#DC2626] border-l border-[#E2E8F0] transition-colors"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="bg-white border border-[#E2E8F0] rounded-xl p-5 space-y-4">
            <div className="space-y-1">
              <h2 className="text-sm font-semibold text-[#0F172A]">4. Generate captions with Gemini</h2>
              <p className="text-xs text-[#64748B]">
                Describe what happens in the video and the takeaway. Gemini writes tailored captions and hashtags per selected platform (including concise 280-char copy for X).
              </p>
            </div>

            <textarea
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Example: 45-second breakdown showing how I light talking-head videos in a tiny bedroom using one LED panel and a bedsheet diffuser."
              className="w-full px-3.5 py-2.5 text-sm bg-white border border-[#E2E8F0] rounded-lg text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#2563EB] focus:outline-none resize-y"
            />

            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className="text-xs text-[#64748B]">
                {selectedPlatforms.length === 0
                  ? 'Select at least one platform on the left'
                  : `Targeting ${selectedPlatforms
                      .map((p) =>
                        getDestinationLabel(p, {
                          youtubeFormat: drafts[p].youtubeFormat,
                          facebookFormat: drafts[p].facebookFormat,
                        }),
                      )
                      .join(', ')}`}
              </span>
              <button
                type="button"
                onClick={handleGenerateCaptions}
                disabled={generatingAi || selectedPlatforms.length === 0}
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-[#0F172A] bg-white border border-[#CBD5E1] hover:bg-[#F8FAFC] rounded-lg transition-colors disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                {generatingAi ? (
                  <Loader2 className="w-4 h-4 animate-spin text-[#2563EB]" />
                ) : (
                  <Sparkles className="w-4 h-4 text-[#2563EB]" />
                )}
                {generatingAi ? 'Generating captions…' : 'Generate captions'}
              </button>
            </div>
          </section>

          {/* Subtitle style & font customization */}
          <SubtitleStylePanel
            config={subtitleStyle}
            caption={
              drafts[selectedPlatforms.includes(mobilePlatform) ? mobilePlatform : (selectedPlatforms[0] ?? mobilePlatform)].caption
            }
            durationSeconds={videoMeta.durationSeconds}
            fileName={selectedFile?.name || 'streamline-subtitles'}
            platformLabel={
              PLATFORM_LABELS[
                selectedPlatforms.includes(mobilePlatform)
                  ? mobilePlatform
                  : (selectedPlatforms[0] ?? mobilePlatform)
              ]
            }
            onChange={(next) => {
              setSubtitleStyle(next);
              saveSubtitleStyle(getSubtitleStyleStorageKey('default'), next);
            }}
          />

          {/* Editable captions per selected platform */}
          {selectedPlatforms.length > 0 ? (
            <section className="space-y-4">
              {selectedPlatforms.map((platform) => {
                const draft = drafts[platform];
                const charLimit = PLATFORM_CHAR_LIMITS[platform];
                const overLimit = draft.caption.length > charLimit;
                return (
                  <div
                    key={platform}
                    className="bg-white border border-[#E2E8F0] rounded-xl p-5 space-y-4"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5">
                        <PlatformIcon platform={platform} className="w-4 h-4 shrink-0" />
                        <h3 className="text-sm font-semibold text-[#0F172A]">
                          {getDestinationLabel(platform, {
                            youtubeFormat: draft.youtubeFormat,
                            facebookFormat: draft.facebookFormat,
                          })}
                        </h3>
                        {draft.aiGenerated && (
                          <span className="text-xs text-[#64748B]">· AI draft</span>
                        )}
                      </div>
                      <div className="flex items-center gap-3 shrink-0">
                        {(platform === 'tiktok' || platform === 'instagram') && (
                          <button
                            type="button"
                            onClick={() => {
                              setPreviewMode('mobile');
                              setMobilePlatform(platform);
                              sourceSectionRef.current?.scrollIntoView({
                                behavior: 'smooth',
                                block: 'nearest',
                              });
                            }}
                            className="inline-flex items-center gap-1 text-xs font-medium text-[#2563EB] hover:text-[#1D4ED8] whitespace-nowrap"
                          >
                            <Smartphone className="w-3.5 h-3.5" />
                            Preview frame
                          </button>
                        )}
                        <span
                          className={`text-xs font-mono tabular-nums ${
                            overLimit ? 'text-[#B91C1C]' : 'text-[#64748B]'
                          }`}
                        >
                          {draft.caption.length} / {charLimit}
                        </span>
                      </div>
                    </div>

                    {(platform === 'youtube' ||
                      (platform === 'facebook' && draft.facebookFormat === 'video') ||
                      platform === 'linkedin' ||
                      platform === 'pinterest') && (
                      <div className="space-y-1">
                        <label
                          htmlFor={`title-${platform}`}
                          className="block text-xs font-medium text-[#475569]"
                        >
                          Video title
                        </label>
                        <input
                          id={`title-${platform}`}
                          type="text"
                          maxLength={100}
                          value={draft.title}
                          onChange={(e) => updateDraft(platform, { title: e.target.value })}
                          placeholder="Concise title for search and feeds"
                          className="w-full px-3 py-2 text-sm bg-white border border-[#E2E8F0] rounded-lg text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#2563EB] focus:outline-none"
                        />
                      </div>
                    )}

                    <div className="space-y-1">
                      <label
                        htmlFor={`caption-${platform}`}
                        className="block text-xs font-medium text-[#475569]"
                      >
                        Caption
                      </label>
                      <textarea
                        id={`caption-${platform}`}
                        rows={4}
                        value={draft.caption}
                        onChange={(e) => updateDraft(platform, { caption: e.target.value })}
                        placeholder={`Write your ${getDestinationLabel(platform, {
                          youtubeFormat: draft.youtubeFormat,
                          facebookFormat: draft.facebookFormat,
                        })} caption…`}
                        className="w-full px-3 py-2 text-sm bg-white border border-[#E2E8F0] rounded-lg text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#2563EB] focus:outline-none resize-y"
                      />
                    </div>

                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <label
                          htmlFor={`hashtags-${platform}`}
                          className="block text-xs font-medium text-[#475569]"
                        >
                          Hashtags
                        </label>
                        <button
                          type="button"
                          disabled={generatingTagsFor !== null}
                          onClick={() => void handleSuggestHashtags(platform)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-[#2563EB] hover:bg-[#EFF6FF] border border-[#BFDBFE] rounded-md transition-colors disabled:opacity-50 whitespace-nowrap"
                        >
                          {generatingTagsFor === platform ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <Hash className="w-3 h-3" />
                          )}
                          {generatingTagsFor === platform ? 'Suggesting…' : 'Suggest tags'}
                        </button>
                      </div>
                      <input
                        id={`hashtags-${platform}`}
                        type="text"
                        value={draft.hashtags}
                        onChange={(e) => updateDraft(platform, { hashtags: e.target.value })}
                        placeholder="#shortform #creator #lightingtips"
                        className="w-full px-3 py-2 text-sm font-mono bg-white border border-[#E2E8F0] rounded-lg text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#2563EB] focus:outline-none"
                      />

                      {tagSuggestions[platform] && tagSuggestions[platform]!.length > 0 && (
                        <div className="p-3 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg space-y-2">
                          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#64748B]">
                            <span>Click tags to add or remove</span>
                            <div className="flex items-center gap-3">
                              <button
                                type="button"
                                onClick={() => addAllSuggestedTags(platform)}
                                className="font-medium text-[#2563EB] hover:text-[#1D4ED8]"
                              >
                                Add all
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  setTagSuggestions((prev) => ({ ...prev, [platform]: [] }))
                                }
                                className="hover:text-[#0F172A]"
                              >
                                Dismiss
                              </button>
                            </div>
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {tagSuggestions[platform]!.map((suggestion) => {
                              const currentTags = parseHashtagInput(draft.hashtags).map((t) =>
                                t.toLowerCase(),
                              );
                              const active = currentTags.includes(suggestion.tag.toLowerCase());
                              return (
                                <button
                                  key={suggestion.tag}
                                  type="button"
                                  onClick={() => toggleSuggestedTag(platform, suggestion.tag)}
                                  title={`${suggestion.category} tag`}
                                  className={`inline-flex items-center gap-1 px-2 py-1 text-xs font-mono rounded-md border transition-colors ${
                                    active
                                      ? 'bg-[#EFF6FF] border-[#93C5FD] text-[#1D4ED8]'
                                      : 'bg-white border-[#E2E8F0] text-[#334155] hover:border-[#93C5FD]'
                                  }`}
                                >
                                  <span>{suggestion.tag}</span>
                                  <span className="text-[10px] font-sans opacity-65">
                                    {suggestion.category}
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </section>
          ) : (
            <div className="bg-white border border-[#E2E8F0] rounded-xl p-8 text-center text-sm text-[#64748B]">
              Select at least one platform on the left to compose captions and hashtags.
            </div>
          )}

          {/* Submit bar */}
          <div className="flex flex-col gap-3 pt-2 border-t border-[#E2E8F0]">
            {isTeamWorkspace && !mustWaitForApproval && (
              <label className="flex items-center gap-2 text-xs text-[#334155] cursor-pointer">
                <input
                  type="checkbox"
                  checked={submitForApproval}
                  onChange={(e) => setSubmitForApproval(e.target.checked)}
                  className="rounded border-[#CBD5E1] text-[#2563EB]"
                />
                <span>Send to Team & Approvals queue instead of publishing directly</span>
              </label>
            )}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <p className="text-xs text-[#64748B]">
                {mustWaitForApproval
                  ? `Submits ${selectedPlatforms.length} ${selectedPlatforms.length === 1 ? 'draft' : 'drafts'} to Approvals — nothing publishes until reviewed.`
                  : submitForApproval && isTeamWorkspace
                    ? `Saves ${selectedPlatforms.length} ${selectedPlatforms.length === 1 ? 'draft' : 'drafts'} for team review before publishing.`
                    : `Creates ${selectedPlatforms.length} ${selectedPlatforms.length === 1 ? 'publish job' : 'publish jobs'} with automatic retry (up to 3 attempts).`}
              </p>
              <button
                type="submit"
                disabled={
                  submitting ||
                  uploadingFile ||
                  stampingStatus === 'preview' ||
                  !uploadedAsset ||
                  selectedPlatforms.length === 0
                }
                className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-medium text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-lg transition-colors disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
                {stampingStatus === 'publish'
                  ? 'Stamping watermark…'
                  : mustWaitForApproval || (submitForApproval && isTeamWorkspace)
                    ? submitting
                      ? 'Submitting…'
                      : 'Submit for approval'
                    : scheduleMode === 'now'
                      ? submitting
                        ? 'Queueing…'
                        : 'Publish now'
                      : submitting
                        ? 'Scheduling…'
                        : 'Schedule publish jobs'}
              </button>
            </div>
          </div>
        </div>
      </div>
    </form>
  );
}
