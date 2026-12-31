import { useRef } from 'react';
import {
  CheckCircle2,
  Eye,
  ImagePlus,
  Loader2,
  Save,
  Stamp,
  Trash2,
  Upload,
} from 'lucide-react';
import type { WatermarkConfig, WatermarkPosition } from '../types';
import { formatBytes } from '../lib/format';

export const ALLOWED_WATERMARK_MIMES = ['image/png', 'image/jpeg', 'image/webp'];
export const MAX_SAVED_LOGO_BYTES = 400 * 1024;
export const MAX_RENDER_LOGO_BYTES = 2 * 1024 * 1024;

const POSITION_OPTIONS: Array<{ id: WatermarkPosition; label: string; short: string }> = [
  { id: 'top-left', label: 'Top left', short: 'TL' },
  { id: 'top-right', label: 'Top right', short: 'TR' },
  { id: 'center', label: 'Center', short: 'C' },
  { id: 'bottom-left', label: 'Bottom left', short: 'BL' },
  { id: 'bottom-right', label: 'Bottom right', short: 'BR' },
];

export function isSafeWatermarkPreviewSrc(src: string | null): boolean {
  if (!src) return false;
  return (
    src.startsWith('blob:') ||
    /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(src)
  );
}

export function getWatermarkOverlayStyle(config: WatermarkConfig): React.CSSProperties {
  const m = `${config.marginPercent}%`;
  const base: React.CSSProperties = {
    width: `${config.scalePercent}%`,
    opacity: config.opacityPercent / 100,
  };
  switch (config.position) {
    case 'top-left':
      return { ...base, top: m, left: m };
    case 'top-right':
      return { ...base, top: m, right: m };
    case 'bottom-left':
      return { ...base, bottom: m, left: m };
    case 'center':
      return { ...base, top: '50%', left: '50%', transform: 'translate(-50%, -50%)' };
    case 'bottom-right':
    default:
      return { ...base, bottom: m, right: m };
  }
}

interface BrandWatermarkPanelProps {
  config: WatermarkConfig;
  onChangeConfig: (patch: Partial<WatermarkConfig>) => void;
  logoPreviewSrc: string | null;
  logoFileName: string | null;
  logoFileSize?: number | null;
  hasSavedLogo: boolean;
  canSaveDefault: boolean;
  savingDefault: boolean;
  defaultSavedNotice: boolean;
  canPreviewStamp: boolean;
  stampingPreview: boolean;
  hasRenderedPreview: boolean;
  showingRenderedPreview: boolean;
  onSelectLogoFile: (file: File) => void;
  onRemoveLogo: () => void;
  onSaveDefault: () => void;
  onPreviewStamp: () => void;
  onTogglePreviewSource: (showRendered: boolean) => void;
}

export function BrandWatermarkPanel({
  config,
  onChangeConfig,
  logoPreviewSrc,
  logoFileName,
  logoFileSize,
  hasSavedLogo,
  canSaveDefault,
  savingDefault,
  defaultSavedNotice,
  canPreviewStamp,
  stampingPreview,
  hasRenderedPreview,
  showingRenderedPreview,
  onSelectLogoFile,
  onRemoveLogo,
  onSaveDefault,
  onPreviewStamp,
  onTogglePreviewSource,
}: BrandWatermarkPanelProps) {
  const logoInputRef = useRef<HTMLInputElement | null>(null);
  const safeSrc = isSafeWatermarkPreviewSrc(logoPreviewSrc) ? logoPreviewSrc : null;
  const exceedsSavedLimit = typeof logoFileSize === 'number' && logoFileSize > MAX_SAVED_LOGO_BYTES;

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) onSelectLogoFile(file);
    if (logoInputRef.current) logoInputRef.current.value = '';
  };

  return (
    <section className="bg-white border border-[#E2E8F0] rounded-xl p-5 space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div className="space-y-0.5 min-w-0">
          <div className="flex items-center gap-2">
            <Stamp className="w-4 h-4 text-[#2563EB] shrink-0" />
            <h2 className="text-sm font-semibold text-[#0F172A]">Brand watermark</h2>
          </div>
          <p className="text-xs text-[#64748B] leading-relaxed">
            Automatically stamp your creator logo onto the exported MP4 before publishing.
          </p>
        </div>

        <button
          type="button"
          role="switch"
          aria-checked={config.enabled}
          aria-label="Enable brand watermark overlay"
          onClick={() => onChangeConfig({ enabled: !config.enabled })}
          className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB] focus-visible:ring-offset-2 ${
            config.enabled ? 'bg-[#2563EB]' : 'bg-[#CBD5E1]'
          }`}
        >
          <span
            className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
              config.enabled ? 'translate-x-[18px]' : 'translate-x-[3px]'
            }`}
          />
        </button>
      </div>

      {!config.enabled ? (
        hasSavedLogo && (
          <p className="text-[11px] text-[#64748B] flex items-center gap-1.5">
            <CheckCircle2 className="w-3.5 h-3.5 text-[#15803D] shrink-0" />
            <span>
              Saved workspace logo ready ({logoFileName || 'brand logo'}). Toggle on to stamp this video.
            </span>
          </p>
        )
      ) : (
        <div className="space-y-4 pt-1 border-t border-[#F1F5F9]">
          {/* Logo upload / preview */}
          <div className="space-y-2 pt-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-[#475569]">Creator logo</span>
              <span className="text-[11px] text-[#64748B]">PNG, JPEG, WebP</span>
            </div>

            {!safeSrc ? (
              <button
                type="button"
                onClick={() => logoInputRef.current?.click()}
                className="w-full flex items-center justify-center gap-2.5 px-4 py-4 border border-dashed border-[#CBD5E1] hover:border-[#94A3B8] bg-[#F8FAFC] rounded-lg text-xs font-medium text-[#334155] transition-colors"
              >
                <ImagePlus className="w-4 h-4 text-[#2563EB]" />
                <span>Upload logo (transparent PNG recommended)</span>
              </button>
            ) : (
              <div className="flex items-center justify-between gap-3 p-2.5 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-11 h-11 rounded-md bg-[#0F172A] border border-[#CBD5E1] flex items-center justify-center p-1.5 shrink-0 overflow-hidden">
                    <img
                      src={safeSrc}
                      alt="Brand watermark logo"
                      className="max-w-full max-h-full object-contain"
                    />
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-[#0F172A] truncate">
                      {logoFileName || 'brand-logo.png'}
                    </p>
                    <p className="text-[11px] text-[#64748B] font-mono tabular-nums">
                      {typeof logoFileSize === 'number'
                        ? formatBytes(logoFileSize)
                        : hasSavedLogo
                          ? 'Saved workspace default'
                          : 'Ready to stamp'}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => logoInputRef.current?.click()}
                    title="Replace logo"
                    className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-[#334155] hover:text-[#0F172A] bg-white border border-[#E2E8F0] rounded-md transition-colors"
                  >
                    <Upload className="w-3 h-3" />
                    Replace
                  </button>
                  <button
                    type="button"
                    onClick={onRemoveLogo}
                    aria-label="Remove logo"
                    className="p-1.5 text-[#64748B] hover:text-[#DC2626] rounded-md transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}

            <input
              ref={logoInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              onChange={handleFileChange}
              className="hidden"
            />
          </div>

          {/* Position picker */}
          <div className="space-y-2">
            <span className="block text-xs font-medium text-[#475569]">Overlay position</span>
            <div className="grid grid-cols-5 gap-1 p-1 bg-[#F1F5F9] rounded-lg">
              {POSITION_OPTIONS.map((opt) => {
                const active = config.position === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => onChangeConfig({ position: opt.id })}
                    title={opt.label}
                    className={`py-1.5 px-1 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-white text-[#0F172A] border border-[#E2E8F0]'
                        : 'text-[#475569] hover:text-[#0F172A]'
                    }`}
                  >
                    <span className="hidden sm:inline">{opt.label}</span>
                    <span className="sm:hidden">{opt.short}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Sliders: Size, Opacity, Edge Margin */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
            <label className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-[#475569]">Size</span>
                <span className="font-mono tabular-nums text-[#0F172A]">{config.scalePercent}%</span>
              </div>
              <input
                type="range"
                min={6}
                max={40}
                step={1}
                value={config.scalePercent}
                onChange={(e) => onChangeConfig({ scalePercent: Number(e.target.value) })}
                className="w-full accent-[#2563EB] cursor-pointer"
              />
            </label>

            <label className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-[#475569]">Opacity</span>
                <span className="font-mono tabular-nums text-[#0F172A]">{config.opacityPercent}%</span>
              </div>
              <input
                type="range"
                min={15}
                max={100}
                step={5}
                value={config.opacityPercent}
                onChange={(e) => onChangeConfig({ opacityPercent: Number(e.target.value) })}
                className="w-full accent-[#2563EB] cursor-pointer"
              />
            </label>

            <label
              className={`space-y-1.5 ${config.position === 'center' ? 'opacity-45' : ''}`}
            >
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-[#475569]">Margin</span>
                <span className="font-mono tabular-nums text-[#0F172A]">{config.marginPercent}%</span>
              </div>
              <input
                type="range"
                min={1}
                max={12}
                step={1}
                disabled={config.position === 'center'}
                value={config.marginPercent}
                onChange={(e) => onChangeConfig({ marginPercent: Number(e.target.value) })}
                className="w-full accent-[#2563EB] cursor-pointer disabled:cursor-not-allowed"
              />
            </label>
          </div>

          {exceedsSavedLimit && (
            <p className="text-[11px] text-[#B45309] leading-relaxed">
              This logo ({formatBytes(logoFileSize!)}) will still stamp on this video, though workspace defaults require 400 KB or smaller.
            </p>
          )}

          {/* Actions: Save default & Render preview */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#F1F5F9]">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={!canPreviewStamp || stampingPreview}
                onClick={onPreviewStamp}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#0F172A] bg-white border border-[#CBD5E1] hover:bg-[#F8FAFC] rounded-lg transition-colors disabled:opacity-50 whitespace-nowrap"
              >
                {stampingPreview ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-[#2563EB]" />
                ) : (
                  <Eye className="w-3.5 h-3.5 text-[#2563EB]" />
                )}
                {stampingPreview ? 'Stamping video…' : 'Preview stamped video'}
              </button>

              {hasRenderedPreview && (
                <button
                  type="button"
                  onClick={() => onTogglePreviewSource(!showingRenderedPreview)}
                  className="text-xs font-medium text-[#2563EB] hover:text-[#1D4ED8] whitespace-nowrap"
                >
                  {showingRenderedPreview ? 'Back to live overlay' : 'Show rendered MP4'}
                </button>
              )}
            </div>

            {canSaveDefault && (
              <button
                type="button"
                disabled={savingDefault || exceedsSavedLimit}
                onClick={onSaveDefault}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-[#475569] hover:text-[#0F172A] disabled:opacity-50 whitespace-nowrap"
              >
                {savingDefault ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : defaultSavedNotice ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-[#15803D]" />
                ) : (
                  <Save className="w-3.5 h-3.5" />
                )}
                {defaultSavedNotice ? 'Saved default' : 'Save as default'}
              </button>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
