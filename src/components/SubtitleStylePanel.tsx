import { useState } from 'react';
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Captions,
  Download,
  Palette,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Type,
} from 'lucide-react';
import type {
  SubtitleAlignment,
  SubtitlePosition,
  SubtitleStyleConfig,
} from '../types';
import {
  BG_COLOR_SWATCHES,
  DEFAULT_SUBTITLE_STYLE,
  HIGHLIGHT_COLOR_SWATCHES,
  SUBTITLE_FONTS,
  SUBTITLE_PRESETS,
  TEXT_COLOR_SWATCHES,
  downloadSubtitleSrt,
  getPreviewSubtitleWords,
  getSubtitleContainerStyle,
  getSubtitleTextStyle,
} from '../lib/subtitleStyle';

type StyleTab = 'presets' | 'typography' | 'colors' | 'position';

interface SubtitleStylePanelProps {
  config: SubtitleStyleConfig;
  caption: string;
  durationSeconds: number;
  fileName?: string;
  platformLabel: string;
  onChange: (next: SubtitleStyleConfig) => void;
}

const POSITION_OPTIONS: Array<{ id: SubtitlePosition; label: string }> = [
  { id: 'top', label: 'Top' },
  { id: 'middle', label: 'Middle' },
  { id: 'lower-third', label: 'Lower third' },
  { id: 'bottom', label: 'Bottom' },
];

const ALIGNMENT_OPTIONS: Array<{
  id: SubtitleAlignment;
  label: string;
  Icon: typeof AlignCenter;
}> = [
  { id: 'left', label: 'Left', Icon: AlignLeft },
  { id: 'center', label: 'Center', Icon: AlignCenter },
  { id: 'right', label: 'Right', Icon: AlignRight },
];

const WEIGHT_OPTIONS: Array<{ value: 500 | 600 | 700 | 800; label: string }> = [
  { value: 500, label: 'Medium' },
  { value: 600, label: 'Semibold' },
  { value: 700, label: 'Bold' },
  { value: 800, label: 'Extra bold' },
];

export function SubtitleStylePanel({
  config,
  caption,
  durationSeconds,
  fileName = 'streamline-subtitles',
  platformLabel,
  onChange,
}: SubtitleStylePanelProps) {
  const [activeTab, setActiveTab] = useState<StyleTab>('presets');
  const [exportNotice, setExportNotice] = useState<string | null>(null);

  const patch = (partial: Partial<SubtitleStyleConfig>) => {
    onChange({ ...config, ...partial });
  };

  const applyPreset = (presetId: SubtitleStyleConfig['presetId']) => {
    const found = SUBTITLE_PRESETS.find((p) => p.id === presetId);
    if (!found) return;
    onChange({
      ...config,
      enabled: true,
      presetId: found.id,
      ...found.config,
    });
  };

  const handleReset = () => {
    onChange({ ...DEFAULT_SUBTITLE_STYLE });
  };

  const handleExportSrt = () => {
    const ok = downloadSubtitleSrt(caption, durationSeconds, config, fileName);
    if (!ok) return;
    setExportNotice('SRT downloaded');
    window.setTimeout(() => setExportNotice(null), 2500);
  };

  const { words, isSample } = getPreviewSubtitleWords(caption, config.maxWordsPerLine);
  const hasRealCaption = !isSample;
  const activeWordIndex = Math.min(words.length - 1, Math.floor(words.length / 2));

  const tabs: Array<{ id: StyleTab; label: string; Icon: typeof Sparkles }> = [
    { id: 'presets', label: 'Presets', Icon: Sparkles },
    { id: 'typography', label: 'Font', Icon: Type },
    { id: 'colors', label: 'Colors & box', Icon: Palette },
    { id: 'position', label: 'Position', Icon: SlidersHorizontal },
  ];

  return (
    <section className="bg-white border border-[#E2E8F0] rounded-xl p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-0.5 min-w-0">
          <div className="flex items-center gap-2">
            <Captions className="w-4 h-4 text-[#2563EB] shrink-0" />
            <h2 className="text-sm font-semibold text-[#0F172A]">Subtitle style & font</h2>
          </div>
          <p className="text-xs text-[#64748B] leading-relaxed">
            Customize live caption styling for <span className="font-medium text-[#334155]">{platformLabel}</span> and export timed SRT cues. Saved automatically in this browser.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <label className="inline-flex items-center gap-1.5 text-xs font-medium text-[#334155] cursor-pointer select-none">
            <input
              type="checkbox"
              checked={config.enabled}
              onChange={(e) => patch({ enabled: e.target.checked })}
              className="w-3.5 h-3.5 accent-[#2563EB] rounded"
            />
            Show overlay
          </label>
          <button
            type="button"
            onClick={handleReset}
            title="Reset subtitle style to default"
            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-[#475569] bg-white border border-[#E2E8F0] hover:bg-[#F8FAFC] rounded-md transition-colors whitespace-nowrap"
          >
            <RotateCcw className="w-3 h-3" />
            Reset
          </button>
          <button
            type="button"
            onClick={handleExportSrt}
            disabled={!hasRealCaption}
            title={
              hasRealCaption
                ? 'Download timed SRT subtitle file'
                : 'Generate or enter a caption first to export SRT'
            }
            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-[#0F172A] bg-white border border-[#CBD5E1] hover:bg-[#F8FAFC] rounded-md transition-colors disabled:opacity-45 disabled:cursor-not-allowed whitespace-nowrap"
          >
            <Download className="w-3 h-3 text-[#2563EB]" />
            {exportNotice ?? 'Export .SRT'}
          </button>
        </div>
      </div>

      {/* Live preview strip */}
      <div className="relative h-28 rounded-lg overflow-hidden bg-gradient-to-br from-[#1E293B] via-[#0F172A] to-[#020617] border border-[#CBD5E1]">
        <div
          className="absolute inset-0 opacity-20 pointer-events-none"
          style={{
            backgroundImage:
              'radial-gradient(circle at 22% 28%, rgba(59,130,246,0.55), transparent 52%), radial-gradient(circle at 80% 72%, rgba(250,204,21,0.3), transparent 48%)',
          }}
        />
        <div
          className="pointer-events-none absolute px-3"
          style={getSubtitleContainerStyle(
            {
              ...config,
              position: 'middle',
            },
            false,
          )}
        >
          <span style={getSubtitleTextStyle(config, 0.95)}>
            {words.map((word, idx) => (
              <span
                key={`${word}-${idx}`}
                style={
                  idx === activeWordIndex
                    ? { color: config.highlightColor }
                    : undefined
                }
              >
                {word}
                {idx < words.length - 1 ? ' ' : ''}
              </span>
            ))}
          </span>
        </div>
        <span className="pointer-events-none absolute bottom-2 left-2.5 text-[10px] font-medium text-white/60">
          {isSample ? 'Sample preview · generate a caption above' : `Live preview · ${platformLabel}`}
        </span>
        {!config.enabled && (
          <span className="pointer-events-none absolute top-2 right-2.5 text-[10px] font-medium text-[#FCD34D]">
            Overlay hidden on video
          </span>
        )}
      </div>

      {/* Tab strip */}
      <div className="flex flex-wrap items-center gap-1 p-1 bg-[#F1F5F9] rounded-lg">
        {tabs.map(({ id, label, Icon }) => (
          <button
            key={id}
            type="button"
            onClick={() => setActiveTab(id)}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              activeTab === id
                ? 'bg-white text-[#0F172A] border border-[#E2E8F0]'
                : 'text-[#475569] hover:text-[#0F172A]'
            }`}
          >
            <Icon className="w-3.5 h-3.5" />
            {label}
          </button>
        ))}
      </div>

      {/* Tab content */}
      {activeTab === 'presets' && (
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
          {SUBTITLE_PRESETS.map((preset) => {
            const isSelected = config.presetId === preset.id;
            const previewConfig: SubtitleStyleConfig = {
              enabled: true,
              presetId: preset.id,
              ...preset.config,
            };
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => applyPreset(preset.id)}
                className={`text-left rounded-lg border overflow-hidden transition-colors ${
                  isSelected
                    ? 'border-[#2563EB] ring-1 ring-[#2563EB]'
                    : 'border-[#E2E8F0] hover:border-[#94A3B8]'
                }`}
              >
                <div className="h-14 bg-[#0F172A] flex items-center justify-center px-2 overflow-hidden">
                  <span
                    className="truncate text-center"
                    style={getSubtitleTextStyle(previewConfig, 0.72)}
                  >
                    Watch{' '}
                    <span style={{ color: preset.config.highlightColor }}>this</span>
                  </span>
                </div>
                <div className="px-2.5 py-2 bg-white">
                  <p className="text-xs font-semibold text-[#0F172A] truncate">
                    {preset.label}
                  </p>
                  <p className="text-[10.5px] text-[#64748B] truncate">
                    {preset.description}
                  </p>
                </div>
              </button>
            );
          })}
        </div>
      )}

      {activeTab === 'typography' && (
        <div className="space-y-4">
          <div className="space-y-2">
            <label className="text-xs font-medium text-[#334155]">Font family</label>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2">
              {SUBTITLE_FONTS.map((font) => {
                const selected = config.fontFamily === font.id;
                return (
                  <button
                    key={font.id}
                    type="button"
                    onClick={() => patch({ fontFamily: font.id, fontWeight: font.defaultWeight })}
                    className={`px-3 py-2 text-left rounded-lg border transition-colors ${
                      selected
                        ? 'bg-[#EFF6FF] border-[#2563EB] text-[#1D4ED8]'
                        : 'bg-white border-[#E2E8F0] text-[#0F172A] hover:border-[#94A3B8]'
                    }`}
                  >
                    <p
                      className="text-sm font-bold truncate leading-tight"
                      style={{ fontFamily: font.cssFamily }}
                    >
                      {font.label}
                    </p>
                    <p className="text-[10px] text-[#64748B] mt-0.5 truncate">
                      {font.category}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <label htmlFor="subtitle-size" className="font-medium text-[#334155]">
                  Font size
                </label>
                <span className="font-mono tabular-nums text-[#64748B]">
                  {config.fontSizePx}px
                </span>
              </div>
              <input
                id="subtitle-size"
                type="range"
                min={12}
                max={28}
                step={1}
                value={config.fontSizePx}
                onChange={(e) => patch({ fontSizePx: Number(e.target.value) })}
                className="w-full accent-[#2563EB]"
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <label htmlFor="subtitle-words" className="font-medium text-[#334155]">
                  Max words per line
                </label>
                <span className="font-mono tabular-nums text-[#64748B]">
                  {config.maxWordsPerLine} words
                </span>
              </div>
              <input
                id="subtitle-words"
                type="range"
                min={3}
                max={10}
                step={1}
                value={config.maxWordsPerLine}
                onChange={(e) => patch({ maxWordsPerLine: Number(e.target.value) })}
                className="w-full accent-[#2563EB]"
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <label htmlFor="subtitle-spacing" className="font-medium text-[#334155]">
                  Letter spacing
                </label>
                <span className="font-mono tabular-nums text-[#64748B]">
                  {config.letterSpacing.toFixed(2)}em
                </span>
              </div>
              <input
                id="subtitle-spacing"
                type="range"
                min={-0.02}
                max={0.16}
                step={0.01}
                value={config.letterSpacing}
                onChange={(e) => patch({ letterSpacing: Number(e.target.value) })}
                className="w-full accent-[#2563EB]"
              />
            </div>

            <div className="space-y-1.5">
              <span className="text-xs font-medium text-[#334155] block">Case</span>
              <div className="inline-flex items-center p-0.5 bg-[#F1F5F9] rounded-lg">
                <button
                  type="button"
                  onClick={() => patch({ textTransform: 'none' })}
                  className={`px-3 py-1 text-xs font-medium rounded-md transition-colors ${
                    config.textTransform === 'none'
                      ? 'bg-white text-[#0F172A] border border-[#E2E8F0]'
                      : 'text-[#475569] hover:text-[#0F172A]'
                  }`}
                >
                  Sentence (Aa)
                </button>
                <button
                  type="button"
                  onClick={() => patch({ textTransform: 'uppercase' })}
                  className={`px-3 py-1 text-xs font-medium rounded-md transition-colors ${
                    config.textTransform === 'uppercase'
                      ? 'bg-white text-[#0F172A] border border-[#E2E8F0]'
                      : 'text-[#475569] hover:text-[#0F172A]'
                  }`}
                >
                  Uppercase (AA)
                </button>
              </div>
            </div>
          </div>

          <div className="space-y-1.5">
            <span className="text-xs font-medium text-[#334155] block">Weight</span>
            <div className="flex flex-wrap gap-1.5">
              {WEIGHT_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => patch({ fontWeight: opt.value })}
                  className={`px-3 py-1.5 text-xs rounded-md border transition-colors ${
                    config.fontWeight === opt.value
                      ? 'bg-[#EFF6FF] border-[#2563EB] text-[#1D4ED8] font-semibold'
                      : 'bg-white border-[#E2E8F0] text-[#475569] hover:border-[#94A3B8]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {activeTab === 'colors' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label htmlFor="subtitle-text-color" className="text-xs font-medium text-[#334155]">
                  Text color
                </label>
                <span className="text-[11px] font-mono text-[#64748B] uppercase">
                  {config.textColor}
                </span>
              </div>
              <div className="flex items-center gap-1.5 flex-wrap">
                {TEXT_COLOR_SWATCHES.map((swatch) => (
                  <button
                    key={swatch}
                    type="button"
                    aria-label={`Text color ${swatch}`}
                    onClick={() => patch({ textColor: swatch })}
                    className={`w-6 h-6 rounded-md border transition-transform ${
                      config.textColor.toLowerCase() === swatch.toLowerCase()
                        ? 'border-[#2563EB] ring-2 ring-[#2563EB]/30 scale-105'
                        : 'border-[#CBD5E1]'
                    }`}
                    style={{ backgroundColor: swatch }}
                  />
                ))}
                <input
                  id="subtitle-text-color"
                  type="color"
                  value={config.textColor}
                  onChange={(e) => patch({ textColor: e.target.value })}
                  className="w-7 h-6 p-0.5 rounded border border-[#CBD5E1] bg-white cursor-pointer"
                />
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label htmlFor="subtitle-highlight-color" className="text-xs font-medium text-[#334155]">
                  Highlight word color
                </label>
                <span className="text-[11px] font-mono text-[#64748B] uppercase">
                  {config.highlightColor}
                </span>
              </div>
              <div className="flex items-center gap-1.5 flex-wrap">
                {HIGHLIGHT_COLOR_SWATCHES.map((swatch) => (
                  <button
                    key={swatch}
                    type="button"
                    aria-label={`Highlight color ${swatch}`}
                    onClick={() => patch({ highlightColor: swatch })}
                    className={`w-6 h-6 rounded-md border transition-transform ${
                      config.highlightColor.toLowerCase() === swatch.toLowerCase()
                        ? 'border-[#2563EB] ring-2 ring-[#2563EB]/30 scale-105'
                        : 'border-[#CBD5E1]'
                    }`}
                    style={{ backgroundColor: swatch }}
                  />
                ))}
                <input
                  id="subtitle-highlight-color"
                  type="color"
                  value={config.highlightColor}
                  onChange={(e) => patch({ highlightColor: e.target.value })}
                  className="w-7 h-6 p-0.5 rounded border border-[#CBD5E1] bg-white cursor-pointer"
                />
              </div>
            </div>
          </div>

          <div className="pt-3 border-t border-[#F1F5F9] space-y-3">
            <label className="inline-flex items-center gap-2 text-xs font-medium text-[#0F172A] cursor-pointer">
              <input
                type="checkbox"
                checked={config.backgroundEnabled}
                onChange={(e) => patch({ backgroundEnabled: e.target.checked })}
                className="w-3.5 h-3.5 accent-[#2563EB] rounded"
              />
              Background caption box
            </label>

            {config.backgroundEnabled && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pl-5">
                <div className="flex items-center gap-1.5 flex-wrap">
                  {BG_COLOR_SWATCHES.map((swatch) => (
                    <button
                      key={swatch}
                      type="button"
                      aria-label={`Background color ${swatch}`}
                      onClick={() => patch({ backgroundColor: swatch })}
                      className={`w-6 h-6 rounded-md border transition-transform ${
                        config.backgroundColor.toLowerCase() === swatch.toLowerCase()
                          ? 'border-[#2563EB] ring-2 ring-[#2563EB]/30 scale-105'
                          : 'border-[#CBD5E1]'
                      }`}
                      style={{ backgroundColor: swatch }}
                    />
                  ))}
                  <input
                    type="color"
                    aria-label="Custom background color"
                    value={config.backgroundColor}
                    onChange={(e) => patch({ backgroundColor: e.target.value })}
                    className="w-7 h-6 p-0.5 rounded border border-[#CBD5E1] bg-white cursor-pointer"
                  />
                </div>
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-[#475569]">Box opacity</span>
                    <span className="font-mono tabular-nums text-[#64748B]">
                      {config.backgroundOpacity}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={15}
                    max={100}
                    step={1}
                    value={config.backgroundOpacity}
                    onChange={(e) => patch({ backgroundOpacity: Number(e.target.value) })}
                    className="w-full accent-[#2563EB]"
                  />
                </div>
              </div>
            )}
          </div>

          <div className="pt-3 border-t border-[#F1F5F9] grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-2.5">
              <label className="inline-flex items-center gap-2 text-xs font-medium text-[#0F172A] cursor-pointer">
                <input
                  type="checkbox"
                  checked={config.outlineEnabled}
                  onChange={(e) => patch({ outlineEnabled: e.target.checked })}
                  className="w-3.5 h-3.5 accent-[#2563EB] rounded"
                />
                Text outline / stroke
              </label>

              {config.outlineEnabled && (
                <div className="flex items-center gap-3 pl-5">
                  <input
                    type="color"
                    aria-label="Outline color"
                    value={config.outlineColor}
                    onChange={(e) => patch({ outlineColor: e.target.value })}
                    className="w-7 h-6 p-0.5 rounded border border-[#CBD5E1] bg-white cursor-pointer shrink-0"
                  />
                  <div className="flex-1 space-y-1">
                    <div className="flex items-center justify-between text-[11px] text-[#64748B]">
                      <span>Thickness</span>
                      <span className="font-mono tabular-nums">{config.outlineWidth}px</span>
                    </div>
                    <input
                      type="range"
                      min={1}
                      max={4}
                      step={0.5}
                      value={config.outlineWidth}
                      onChange={(e) => patch({ outlineWidth: Number(e.target.value) })}
                      className="w-full accent-[#2563EB]"
                    />
                  </div>
                </div>
              )}
            </div>

            <div className="space-y-2">
              <label className="inline-flex items-center gap-2 text-xs font-medium text-[#0F172A] cursor-pointer">
                <input
                  type="checkbox"
                  checked={config.shadowEnabled}
                  onChange={(e) => patch({ shadowEnabled: e.target.checked })}
                  className="w-3.5 h-3.5 accent-[#2563EB] rounded"
                />
                Drop shadow for legibility
              </label>
            </div>
          </div>
        </div>
      )}

      {activeTab === 'position' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <span className="text-xs font-medium text-[#334155] block">Vertical placement</span>
              <div className="grid grid-cols-2 gap-1.5">
                {POSITION_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => patch({ position: opt.id })}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md border transition-colors ${
                      config.position === opt.id
                        ? 'bg-[#EFF6FF] border-[#2563EB] text-[#1D4ED8]'
                        : 'bg-white border-[#E2E8F0] text-[#475569] hover:border-[#94A3B8]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1.5">
              <span className="text-xs font-medium text-[#334155] block">Text alignment</span>
              <div className="grid grid-cols-3 gap-1.5">
                {ALIGNMENT_OPTIONS.map(({ id, label, Icon }) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => patch({ alignment: id })}
                    className={`inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border transition-colors ${
                      config.alignment === id
                        ? 'bg-[#EFF6FF] border-[#2563EB] text-[#1D4ED8]'
                        : 'bg-white border-[#E2E8F0] text-[#475569] hover:border-[#94A3B8]'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {(config.position === 'top' || config.position === 'bottom') && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <label htmlFor="subtitle-offset" className="font-medium text-[#334155]">
                  {config.position === 'top' ? 'Top offset margin' : 'Bottom offset margin'}
                </label>
                <span className="font-mono tabular-nums text-[#64748B]">
                  {config.offsetPercent}%
                </span>
              </div>
              <input
                id="subtitle-offset"
                type="range"
                min={6}
                max={42}
                step={1}
                value={config.offsetPercent}
                onChange={(e) => patch({ offsetPercent: Number(e.target.value) })}
                className="w-full accent-[#2563EB]"
              />
            </div>
          )}
        </div>
      )}
    </section>
  );
}
