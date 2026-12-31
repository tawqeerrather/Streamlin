import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CalendarClock,
  CheckCircle2,
  Film,
  Loader2,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  ALL_PLATFORMS,
  PLATFORM_CHAR_LIMITS,
  PLATFORM_LABELS,
  getDestinationLabel,
  type ConnectionSummary,
  type Platform,
  type PlatformDraftState,
  type PublishJobRecord,
  type VideoAssetRecord,
} from '../types';
import {
  apiCreatePublishJobs,
  apiGenerateCaptions,
  apiUploadVideo,
  type UploadProgressInfo,
} from '../lib/api';
import { formatBytes, formatDuration, parseHashtagInput } from '../lib/format';
import { PlatformIcon } from './PlatformIcons';

interface UploadStudioViewProps {
  connections: ConnectionSummary[];
  onGoToConnections: () => void;
  onJobsCreated: (jobs: PublishJobRecord[]) => void;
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
}: UploadStudioViewProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [dragging, setDragging] = useState(false);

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

  const [scheduleMode, setScheduleMode] = useState<'now' | 'later'>('now');
  const [scheduledLocal, setScheduledLocal] = useState(getDefaultScheduleValue);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  const connectionMap = new Map(connections.map((c) => [c.platform, c]));
  const selectedPlatforms = ALL_PLATFORMS.filter((p) => drafts[p].enabled);

  const inspectAndUploadFile = async (file: File) => {
    setError(null);
    if (!ACCEPTED_MIME_TYPES.includes(file.type)) {
      setError('Unsupported file format. Please select an MP4, MOV, or WebM video.');
      return;
    }

    if (previewUrl) URL.revokeObjectURL(previewUrl);
    const localUrl = URL.createObjectURL(file);
    setSelectedFile(file);
    setPreviewUrl(localUrl);
    setUploadedAsset(null);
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
    setUploadProgress({ percent: 0, uploadedBytes: 0, totalBytes: 0, mode: 'standard' });
    setVideoMeta({ durationSeconds: 0, width: 0, height: 0 });
    if (fileInputRef.current) fileInputRef.current.value = '';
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

    setSubmitting(true);
    try {
      const created = await apiCreatePublishJobs({
        videoAssetId: uploadedAsset.id,
        scheduledAt: scheduledIso,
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
      setSubmitting(false);
    }
  };

  const disconnectedSelected = selectedPlatforms.filter((p) => !connectionMap.get(p)?.connected);

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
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
          <section className="bg-white border border-[#E2E8F0] rounded-xl p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-[#0F172A]">1. Source video</h2>
              <span className="text-xs text-[#64748B]">MP4, MOV, WebM</span>
            </div>

            {!selectedFile ? (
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
                  Short-form vertical (9:16) or landscape up to 500 MB
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {previewUrl && (
                  <div className="bg-[#0F172A] rounded-lg overflow-hidden aspect-video flex items-center justify-center">
                    <video
                      src={previewUrl}
                      controls
                      className="max-h-56 w-full object-contain"
                    />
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
            )}

            <input
              ref={fileInputRef}
              type="file"
              accept="video/mp4,video/quicktime,video/webm"
              onChange={handleFileChange}
              className="hidden"
            />
          </section>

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

        {/* Right column: AI description + per-platform caption editors + submit */}
        <div className="xl:col-span-7 space-y-6">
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
                      <span
                        className={`text-xs font-mono tabular-nums ${
                          overLimit ? 'text-[#B91C1C]' : 'text-[#64748B]'
                        }`}
                      >
                        {draft.caption.length} / {charLimit}
                      </span>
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

                    <div className="space-y-1">
                      <label
                        htmlFor={`hashtags-${platform}`}
                        className="block text-xs font-medium text-[#475569]"
                      >
                        Hashtags
                      </label>
                      <input
                        id={`hashtags-${platform}`}
                        type="text"
                        value={draft.hashtags}
                        onChange={(e) => updateDraft(platform, { hashtags: e.target.value })}
                        placeholder="#shortform #creator #lightingtips"
                        className="w-full px-3 py-2 text-sm font-mono bg-white border border-[#E2E8F0] rounded-lg text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#2563EB] focus:outline-none"
                      />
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
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-[#E2E8F0]">
            <p className="text-xs text-[#64748B]">
              Creates {selectedPlatforms.length}{' '}
              {selectedPlatforms.length === 1 ? 'publish job' : 'publish jobs'} with automatic retry (up to 3 attempts).
            </p>
            <button
              type="submit"
              disabled={submitting || uploadingFile || !uploadedAsset || selectedPlatforms.length === 0}
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-medium text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-lg transition-colors disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
              {scheduleMode === 'now'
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
    </form>
  );
}
