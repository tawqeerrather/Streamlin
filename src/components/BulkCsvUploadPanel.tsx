import { useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Film,
  Loader2,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  PLATFORM_CHAR_LIMITS,
  getDestinationLabel,
  type ConnectionSummary,
  type PublishJobRecord,
  type VideoAssetRecord,
} from '../types';
import {
  apiBulkCreatePublishJobs,
  apiUploadVideo,
  type BulkPublishJobInput,
} from '../lib/api';
import { formatBytes } from '../lib/format';
import {
  downloadSampleCsvTemplate,
  parseBulkScheduleCsv,
  type BulkCsvRow,
} from '../lib/csvSchedule';
import { PLAN_DEFINITIONS, formatMaxUploadMb } from '../lib/plans';
import type { PlanTier } from '../types';
import { PlatformIcon } from './PlatformIcons';

interface BulkCsvUploadPanelProps {
  connections: ConnectionSummary[];
  onGoToConnections: () => void;
  onJobsCreated: (jobs: PublishJobRecord[]) => void;
  planTier?: PlanTier;
}

const ACCEPTED_MIME_TYPES = ['video/mp4', 'video/quicktime', 'video/webm'];
const MAX_CSV_BYTES = 5 * 1024 * 1024;
const MAX_JOBS_PER_REQUEST = 100;

function readVideoMetadata(
  file: File,
): Promise<{ durationSeconds: number; width: number; height: number }> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement('video');
    video.preload = 'metadata';
    const done = (result: { durationSeconds: number; width: number; height: number }) => {
      URL.revokeObjectURL(url);
      resolve(result);
    };
    video.onloadedmetadata = () => {
      done({
        durationSeconds: Number.isFinite(video.duration) ? Math.round(video.duration) : 0,
        width: video.videoWidth || 0,
        height: video.videoHeight || 0,
      });
    };
    video.onerror = () => done({ durationSeconds: 0, width: 0, height: 0 });
    video.src = url;
  });
}

function normalizeFileName(name: string): string {
  return name.trim().toLowerCase();
}

export function BulkCsvUploadPanel({
  connections,
  onGoToConnections,
  onJobsCreated,
  planTier = 'free',
}: BulkCsvUploadPanelProps) {
  const maxUploadMb = PLAN_DEFINITIONS[planTier].limits.maxUploadMb;
  const maxVideoBytes = maxUploadMb * 1024 * 1024;
  const maxVideoLabel = formatMaxUploadMb(maxUploadMb);
  const videoInputRef = useRef<HTMLInputElement | null>(null);
  const csvInputRef = useRef<HTMLInputElement | null>(null);

  const [videoFiles, setVideoFiles] = useState<File[]>([]);
  const [csvFileName, setCsvFileName] = useState<string | null>(null);
  const [rows, setRows] = useState<BulkCsvRow[]>([]);
  const [draggingVideos, setDraggingVideos] = useState(false);
  const [draggingCsv, setDraggingCsv] = useState(false);

  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [progressLabel, setProgressLabel] = useState<string | null>(null);
  const [progressPercent, setProgressPercent] = useState(0);

  const connectionMap = useMemo(() => {
    const map = new Map<string, ConnectionSummary>();
    for (const c of connections) map.set(c.platform, c);
    return map;
  }, [connections]);

  const videoFileMap = useMemo(() => {
    const map = new Map<string, File>();
    for (const file of videoFiles) {
      map.set(normalizeFileName(file.name), file);
    }
    return map;
  }, [videoFiles]);

  const evaluatedRows = useMemo(() => {
    return rows.map((row) => {
      const matchedFile = videoFileMap.get(normalizeFileName(row.videoFileName)) || null;
      const errors = [...row.parseErrors];
      if (row.videoFileName && !matchedFile) {
        errors.push(`Video file "${row.videoFileName}" not added yet.`);
      }
      // Re-validate caption dynamically after inline edits
      const captionErrorsRemoved = errors.filter(
        (msg) => msg !== 'Caption cannot be empty.' && !msg.includes('caption exceeds'),
      );
      if (!row.caption.trim()) {
        captionErrorsRemoved.push('Caption cannot be empty.');
      } else {
        for (const target of row.targets) {
          const limit = PLATFORM_CHAR_LIMITS[target.platform];
          if (row.caption.trim().length > limit) {
            captionErrorsRemoved.push(
              `${getDestinationLabel(target.platform, target)} caption exceeds ${limit} chars (${row.caption.trim().length}).`,
            );
          }
        }
      }
      const disconnected = row.targets.filter((t) => !connectionMap.get(t.platform)?.connected);
      return {
        ...row,
        matchedFile,
        errors: captionErrorsRemoved,
        disconnected,
      };
    });
  }, [rows, videoFileMap, connectionMap]);

  const summary = useMemo(() => {
    const totalJobs = evaluatedRows.reduce((sum, r) => sum + r.targets.length, 0);
    const errorRowCount = evaluatedRows.filter((r) => r.errors.length > 0).length;
    const readyRowCount = evaluatedRows.length - errorRowCount;
    const hasDisconnected = evaluatedRows.some((r) => r.disconnected.length > 0);
    const uniqueMatchedFiles = new Set(
      evaluatedRows.filter((r) => r.matchedFile).map((r) => normalizeFileName(r.matchedFile!.name)),
    );
    return {
      totalRows: evaluatedRows.length,
      totalJobs,
      errorRowCount,
      readyRowCount,
      hasDisconnected,
      uniqueVideoCount: uniqueMatchedFiles.size,
    };
  }, [evaluatedRows]);

  const addVideoFiles = (incoming: FileList | File[]) => {
    setError(null);
    const list = Array.from(incoming);
    if (list.length === 0) return;

    const rejected: string[] = [];
    const nextMap = new Map<string, File>();
    for (const existing of videoFiles) {
      nextMap.set(normalizeFileName(existing.name), existing);
    }

    for (const file of list) {
      if (!ACCEPTED_MIME_TYPES.includes(file.type)) {
        rejected.push(`${file.name} (unsupported format)`);
        continue;
      }
      if (file.size > maxVideoBytes) {
        rejected.push(`${file.name} (over ${maxVideoLabel})`);
        continue;
      }
      nextMap.set(normalizeFileName(file.name), file);
    }

    setVideoFiles(Array.from(nextMap.values()));
    if (rejected.length > 0) {
      const upgradeHint = planTier === 'free' ? ' Upgrade to Pro for uploads up to 2 GB.' : '';
      setError(`Skipped files: ${rejected.join(', ')}. Use MP4, MOV, or WebM under ${maxVideoLabel}.${upgradeHint}`);
    }
  };

  const removeVideoFile = (name: string) => {
    setVideoFiles((prev) => prev.filter((f) => normalizeFileName(f.name) !== normalizeFileName(name)));
  };

  const handleCsvFile = async (file: File) => {
    setError(null);
    if (!file.name.toLowerCase().endsWith('.csv') && file.type !== 'text/csv') {
      setError('Upload a .csv file matching the Streamline bulk template.');
      return;
    }
    if (file.size > MAX_CSV_BYTES) {
      setError('CSV file must be smaller than 5 MB.');
      return;
    }
    try {
      const text = await file.text();
      const parsed = parseBulkScheduleCsv(text);
      if (parsed.fatalError) {
        setError(parsed.fatalError);
        return;
      }
      setCsvFileName(file.name);
      setRows(parsed.rows);
    } catch {
      setError('Could not read the selected CSV file.');
    }
  };

  const updateRowField = (rowId: string, patch: Partial<Pick<BulkCsvRow, 'title' | 'caption'>>) => {
    setRows((prev) => prev.map((row) => (row.id === rowId ? { ...row, ...patch } : row)));
  };

  const removeRow = (rowId: string) => {
    setRows((prev) => prev.filter((row) => row.id !== rowId));
  };

  const handleScheduleAll = async () => {
    if (evaluatedRows.length === 0) {
      setError('Import a CSV schedule with at least one row.');
      return;
    }
    if (summary.errorRowCount > 0) {
      setError('Fix or remove rows with issues before scheduling.');
      return;
    }

    setError(null);
    setSubmitting(true);
    setProgressPercent(0);

    try {
      // Deduplicate video uploads across rows referencing the same file
      const filesToUpload: File[] = [];
      const seenKeys = new Set<string>();
      for (const row of evaluatedRows) {
        if (!row.matchedFile) continue;
        const key = normalizeFileName(row.matchedFile.name);
        if (!seenKeys.has(key)) {
          seenKeys.add(key);
          filesToUpload.push(row.matchedFile);
        }
      }

      const uploadedAssetMap = new Map<string, VideoAssetRecord>();
      for (let i = 0; i < filesToUpload.length; i++) {
        const file = filesToUpload[i];
        setProgressLabel(`Uploading video ${i + 1} of ${filesToUpload.length}: ${file.name}`);
        const metadata = await readVideoMetadata(file);
        const asset = await apiUploadVideo(file, metadata, (info) => {
          const slice = 85 / Math.max(1, filesToUpload.length);
          setProgressPercent(Math.min(85, Math.round(i * slice + (info.percent / 100) * slice)));
        });
        uploadedAssetMap.set(normalizeFileName(file.name), asset);
      }

      // Build flattened job payload across all rows & targets
      const allJobInputs: BulkPublishJobInput[] = [];
      for (const row of evaluatedRows) {
        const asset = uploadedAssetMap.get(normalizeFileName(row.videoFileName));
        if (!asset) {
          throw new Error(`Missing uploaded asset for "${row.videoFileName}".`);
        }
        for (const target of row.targets) {
          allJobInputs.push({
            videoAssetId: asset.id,
            platform: target.platform,
            youtubeFormat: target.youtubeFormat,
            facebookFormat: target.facebookFormat,
            title: row.title.trim() || undefined,
            caption: row.caption.trim(),
            hashtags: row.hashtags,
            scheduledAt: row.scheduledAt,
          });
        }
      }

      setProgressLabel(`Scheduling ${allJobInputs.length} publish jobs…`);
      setProgressPercent(92);

      const createdJobs: PublishJobRecord[] = [];
      for (let offset = 0; offset < allJobInputs.length; offset += MAX_JOBS_PER_REQUEST) {
        const chunk = allJobInputs.slice(offset, offset + MAX_JOBS_PER_REQUEST);
        const batchCreated = await apiBulkCreatePublishJobs(chunk);
        createdJobs.push(...batchCreated);
      }

      setProgressPercent(100);
      onJobsCreated(createdJobs);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Bulk scheduling failed.');
    } finally {
      setSubmitting(false);
      setProgressLabel(null);
    }
  };

  return (
    <div className="space-y-6">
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
        {/* Step 1: Multi-video picker */}
        <section className="xl:col-span-6 bg-white border border-[#E2E8F0] rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-[#0F172A]">1. Add video files</h2>
              <p className="text-xs text-[#64748B] mt-0.5">
                Drop all clips referenced in your CSV (filenames match automatically).
              </p>
            </div>
            <span className="text-xs font-mono text-[#64748B] tabular-nums shrink-0">
              {videoFiles.length} {videoFiles.length === 1 ? 'file' : 'files'}
            </span>
          </div>

          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDraggingVideos(true);
            }}
            onDragLeave={() => setDraggingVideos(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDraggingVideos(false);
              if (e.dataTransfer.files.length > 0) addVideoFiles(e.dataTransfer.files);
            }}
            onClick={() => videoInputRef.current?.click()}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') videoInputRef.current?.click();
            }}
            className={`border-2 border-dashed rounded-xl p-6 text-center cursor-pointer transition-colors ${
              draggingVideos
                ? 'border-[#2563EB] bg-[#EFF6FF]/60'
                : 'border-[#CBD5E1] hover:border-[#2563EB] bg-[#F8FAFC]/60'
            }`}
          >
            <input
              ref={videoInputRef}
              type="file"
              multiple
              accept="video/mp4,video/quicktime,video/webm"
              className="hidden"
              onChange={(e) => {
                if (e.target.files) addVideoFiles(e.target.files);
                e.target.value = '';
              }}
            />
            <div className="w-10 h-10 rounded-xl bg-white border border-[#E2E8F0] flex items-center justify-center mx-auto text-[#475569] mb-2.5">
              <Film className="w-5 h-5" />
            </div>
            <p className="text-sm font-medium text-[#0F172A]">Drop multiple videos or click to browse</p>
            <p className="text-xs text-[#64748B] mt-1">MP4, MOV, WebM · up to {maxVideoLabel} each</p>
          </div>

          {videoFiles.length > 0 && (
            <div className="max-h-48 overflow-y-auto divide-y divide-[#E2E8F0] border border-[#E2E8F0] rounded-lg">
              {videoFiles.map((file) => {
                const isReferenced = evaluatedRows.some(
                  (r) => normalizeFileName(r.videoFileName) === normalizeFileName(file.name),
                );
                return (
                  <div
                    key={file.name}
                    className="px-3 py-2 flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <Film className="w-3.5 h-3.5 text-[#64748B] shrink-0" />
                      <span className="font-medium text-[#0F172A] truncate">{file.name}</span>
                      <span className="text-[#94A3B8] font-mono tabular-nums shrink-0">
                        {formatBytes(file.size)}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {rows.length > 0 && (
                        <span
                          className={`text-[11px] font-medium ${
                            isReferenced ? 'text-[#15803D]' : 'text-[#94A3B8]'
                          }`}
                        >
                          {isReferenced ? 'Matched' : 'Unused'}
                        </span>
                      )}
                      <button
                        type="button"
                        disabled={submitting}
                        aria-label={`Remove ${file.name}`}
                        onClick={() => removeVideoFile(file.name)}
                        className="p-1 text-[#94A3B8] hover:text-[#DC2626] transition-colors disabled:opacity-40"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Step 2: CSV schedule upload */}
        <section className="xl:col-span-6 bg-white border border-[#E2E8F0] rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-[#0F172A]">2. Import CSV schedule</h2>
              <p className="text-xs text-[#64748B] mt-0.5">
                Columns: <span className="font-mono">video_file, platforms, title, caption, hashtags, scheduled_at</span>
              </p>
            </div>
            <button
              type="button"
              onClick={downloadSampleCsvTemplate}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#0F172A] bg-white border border-[#E2E8F0] hover:bg-[#F8FAFC] rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5 text-[#475569]" />
              Sample CSV
            </button>
          </div>

          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDraggingCsv(true);
            }}
            onDragLeave={() => setDraggingCsv(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDraggingCsv(false);
              const file = e.dataTransfer.files[0];
              if (file) void handleCsvFile(file);
            }}
            onClick={() => csvInputRef.current?.click()}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') csvInputRef.current?.click();
            }}
            className={`border-2 border-dashed rounded-xl p-6 text-center cursor-pointer transition-colors ${
              draggingCsv
                ? 'border-[#2563EB] bg-[#EFF6FF]/60'
                : 'border-[#CBD5E1] hover:border-[#2563EB] bg-[#F8FAFC]/60'
            }`}
          >
            <input
              ref={csvInputRef}
              type="file"
              accept=".csv,text/csv"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void handleCsvFile(file);
                e.target.value = '';
              }}
            />
            <div className="w-10 h-10 rounded-xl bg-white border border-[#E2E8F0] flex items-center justify-center mx-auto text-[#475569] mb-2.5">
              <FileSpreadsheet className="w-5 h-5" />
            </div>
            <p className="text-sm font-medium text-[#0F172A]">
              {csvFileName ? csvFileName : 'Drop your CSV file or click to browse'}
            </p>
            <p className="text-xs text-[#64748B] mt-1">
              Separate multiple platforms with <span className="font-mono">|</span> (e.g.{' '}
              <span className="font-mono">youtube_shorts|instagram|facebook_reels</span>)
            </p>
          </div>

          <div className="text-xs text-[#64748B] leading-relaxed space-y-1 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg p-3">
            <p>
              <span className="font-medium text-[#0F172A]">Platform aliases:</span>{' '}
              <span className="font-mono">
                youtube_shorts, youtube_video, instagram, facebook_reels, facebook_video, tiktok, linkedin, x, pinterest, threads, snapchat
              </span>
            </p>
            <p>
              <span className="font-medium text-[#0F172A]">Date format:</span> Leave{' '}
              <span className="font-mono">scheduled_at</span> blank to publish immediately, or use{' '}
              <span className="font-mono">YYYY-MM-DD HH:mm</span> in your local timezone.
            </p>
          </div>
        </section>
      </div>

      {/* Step 3: Preview & validate rows */}
      {rows.length > 0 && (
        <section className="bg-white border border-[#E2E8F0] rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-[#E2E8F0] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-0.5">
              <h2 className="text-sm font-semibold text-[#0F172A]">3. Review batch schedule</h2>
              <p className="text-xs font-mono text-[#64748B] tabular-nums">
                {summary.totalRows} rows · {summary.uniqueVideoCount} videos · {summary.totalJobs} jobs ·{' '}
                <span className="text-[#15803D]">{summary.readyRowCount} ready</span>
                {summary.errorRowCount > 0 && (
                  <>
                    {' '}· <span className="text-[#B91C1C]">{summary.errorRowCount} need fixes</span>
                  </>
                )}
              </p>
            </div>

            <button
              type="button"
              disabled={submitting}
              onClick={() => {
                setRows([]);
                setCsvFileName(null);
              }}
              className="text-xs font-medium text-[#64748B] hover:text-[#0F172A] self-start sm:self-auto"
            >
              Clear CSV
            </button>
          </div>

          {summary.hasDisconnected && (
            <div className="px-5 py-3 bg-[#FFFBEB] border-b border-[#FDE68A] text-xs text-[#92400E]">
              Some rows target accounts that are not connected yet. Connect them on{' '}
              <button
                type="button"
                onClick={onGoToConnections}
                className="underline font-medium hover:text-[#78350F]"
              >
                Connections
              </button>{' '}
              before those jobs attempt to publish.
            </div>
          )}

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-xs font-medium text-[#64748B]">
                  <th className="py-3 px-4 whitespace-nowrap">Row</th>
                  <th className="py-3 px-4 whitespace-nowrap">Video file</th>
                  <th className="py-3 px-4 whitespace-nowrap">Platforms</th>
                  <th className="py-3 px-4 min-w-[260px]">Caption & title</th>
                  <th className="py-3 px-4 whitespace-nowrap">Scheduled</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0] text-xs align-top">
                {evaluatedRows.map((row) => {
                  const hasError = row.errors.length > 0;
                  return (
                    <tr key={row.id} className={hasError ? 'bg-[#FEF2F2]/40' : ''}>
                      <td className="py-3.5 px-4 font-mono text-[#64748B] tabular-nums whitespace-nowrap">
                        #{row.lineNumber}
                      </td>
                      <td className="py-3.5 px-4 whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          {row.matchedFile ? (
                            <CheckCircle2 className="w-3.5 h-3.5 text-[#16A34A] shrink-0" />
                          ) : (
                            <AlertCircle className="w-3.5 h-3.5 text-[#DC2626] shrink-0" />
                          )}
                          <span className="font-medium text-[#0F172A] max-w-[160px] truncate">
                            {row.videoFileName || 'Missing'}
                          </span>
                        </div>
                        {row.matchedFile && (
                          <p className="text-[11px] font-mono text-[#94A3B8] mt-0.5 pl-5 tabular-nums">
                            {formatBytes(row.matchedFile.size)}
                          </p>
                        )}
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="flex flex-wrap gap-1.5 max-w-[220px]">
                          {row.targets.map((target) => {
                            const isDisconnected = !connectionMap.get(target.platform)?.connected;
                            return (
                              <span
                                key={target.platform}
                                title={
                                  isDisconnected
                                    ? `${getDestinationLabel(target.platform, target)} (not connected)`
                                    : getDestinationLabel(target.platform, target)
                                }
                                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[11px] font-medium whitespace-nowrap ${
                                  isDisconnected
                                    ? 'bg-[#FFFBEB] border-[#FDE68A] text-[#92400E]'
                                    : 'bg-[#F8FAFC] border-[#E2E8F0] text-[#0F172A]'
                                }`}
                              >
                                <PlatformIcon platform={target.platform} className="w-3 h-3 shrink-0" />
                                {getDestinationLabel(target.platform, target)}
                              </span>
                            );
                          })}
                        </div>
                      </td>
                      <td className="py-3.5 px-4 space-y-1.5">
                        <input
                          type="text"
                          disabled={submitting}
                          value={row.title}
                          onChange={(e) => updateRowField(row.id, { title: e.target.value })}
                          placeholder="Optional video title"
                          className="w-full px-2.5 py-1 text-xs font-medium bg-white border border-[#E2E8F0] rounded-md text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#2563EB] focus:outline-none"
                        />
                        <textarea
                          rows={2}
                          disabled={submitting}
                          value={row.caption}
                          onChange={(e) => updateRowField(row.id, { caption: e.target.value })}
                          className="w-full px-2.5 py-1 text-xs bg-white border border-[#E2E8F0] rounded-md text-[#0F172A] focus:border-[#2563EB] focus:outline-none resize-y"
                        />
                        {row.hashtags.length > 0 && (
                          <p className="text-[11px] text-[#64748B] truncate">
                            {row.hashtags.join(' ')}
                          </p>
                        )}
                        {hasError && (
                          <ul className="space-y-0.5 text-[11px] text-[#B91C1C]">
                            {row.errors.map((errMsg, idx) => (
                              <li key={idx}>• {errMsg}</li>
                            ))}
                          </ul>
                        )}
                      </td>
                      <td className="py-3.5 px-4 font-mono tabular-nums whitespace-nowrap text-[#475569]">
                        {row.scheduledAt
                          ? new Date(row.scheduledAt).toLocaleString('en-US', {
                              dateStyle: 'medium',
                              timeStyle: 'short',
                            })
                          : 'Publish now'}
                      </td>
                      <td className="py-3.5 px-4 text-right whitespace-nowrap">
                        <button
                          type="button"
                          disabled={submitting}
                          onClick={() => removeRow(row.id)}
                          aria-label={`Remove row ${row.lineNumber}`}
                          className="p-1.5 text-[#94A3B8] hover:text-[#DC2626] transition-colors disabled:opacity-40"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="px-5 py-4 border-t border-[#E2E8F0] bg-[#F8FAFC] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex-1 min-w-0">
              {submitting && progressLabel ? (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2 text-xs text-[#0F172A]">
                    <span className="truncate font-medium">{progressLabel}</span>
                    <span className="font-mono tabular-nums shrink-0">{progressPercent}%</span>
                  </div>
                  <div className="h-1.5 bg-[#E2E8F0] rounded-full overflow-hidden">
                    <div
                      className="h-full bg-[#2563EB] transition-all duration-200"
                      style={{ width: `${progressPercent}%` }}
                    />
                  </div>
                </div>
              ) : (
                <p className="text-xs text-[#64748B]">
                  {summary.errorRowCount > 0
                    ? `Resolve ${summary.errorRowCount} flagged ${summary.errorRowCount === 1 ? 'row' : 'rows'} before scheduling.`
                    : `Ready to upload ${summary.uniqueVideoCount} unique ${summary.uniqueVideoCount === 1 ? 'video' : 'videos'} and create ${summary.totalJobs} publish ${summary.totalJobs === 1 ? 'job' : 'jobs'}.`}
                </p>
              )}
            </div>

            <button
              type="button"
              disabled={submitting || summary.errorRowCount > 0 || summary.totalJobs === 0}
              onClick={() => void handleScheduleAll()}
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-medium text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-lg transition-colors disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              {submitting ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Upload className="w-4 h-4" />
              )}
              <span>
                {submitting
                  ? 'Scheduling batch…'
                  : `Upload & schedule ${summary.totalJobs} ${summary.totalJobs === 1 ? 'job' : 'jobs'}`}
              </span>
            </button>
          </div>
        </section>
      )}
    </div>
  );
}
