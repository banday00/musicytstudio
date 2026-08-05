import { useCallback, useEffect, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import {
  Settings,
  FolderOpen,
  Monitor,
  Cpu,
  Zap,
  HardDrive,
  Rocket,
  Activity,
  ZoomIn,
  MoveRight,
  Headphones,
  Sliders,
  Palette,
  Image as ImageIcon,
  X,
} from "lucide-react";
import { useProjectStore } from "../../store/useProjectStore";
import { checkGpuAvailable, startRender } from "../../lib/tauri";
import type { GpuInfo, RenderJob, BeatEffectPreset, BeatMotionStyle, BeatFreqBand, VisualizerShape, VisualizerPosition, VisualizerColor } from "../../types";

export function RenderSettings() {
  const {
    renderSettings,
    updateRenderSettings,
    tracks,
    eqBands,
    backgroundImage,
    overlayVideos,
    addRenderJob,
    projectName,
    beatEffectPreset,
    applyBeatPreset,
    updateBeatEffect,
    centerLogo,
    setCenterLogo,
  } = useProjectStore();

  const [gpuInfo, setGpuInfo] = useState<GpuInfo | null>(null);
  const [isStarting, setIsStarting] = useState(false);

  // Detect GPU on mount
  useEffect(() => {
    checkGpuAvailable()
      .then((info) => {
        setGpuInfo(info);
        updateRenderSettings({ encoder: info.recommended });
      })
      .catch(() => {
        setGpuInfo({ nvenc: false, qsv: false, recommended: "libx264" });
      });
  }, []);

  // Auto-generate unix timestamp filename on mount
  useEffect(() => {
    const unixTs = Math.floor(Date.now() / 1000); // e.g., 1746204594
    const safeProjectName = projectName.replace(/[^a-zA-Z0-9]/g, "_");
    const newFilename = `${safeProjectName}_${unixTs}.mp4`;
    updateRenderSettings({ outputFilename: newFilename });
  }, [projectName, updateRenderSettings]);

  const handleSelectOutputFolder = useCallback(async () => {
    try {
      const selected = await open({
        directory: true,
        title: "Select Output Folder",
      });
      if (selected && typeof selected === "string") {
        updateRenderSettings({ outputFolder: selected });
      }
    } catch (err) {
      console.error("Folder picker error:", err);
    }
  }, [updateRenderSettings]);

  const handleAddToQueue = useCallback(async () => {
    if (tracks.length === 0) return;
    if (!renderSettings.outputFolder) return;

    setIsStarting(true);
    try {
      const jobId = `job-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const filename =
        renderSettings.outputFilename ||
        `${projectName.replace(/[^a-zA-Z0-9]/g, "_")}.mp4`;

      const totalDuration = tracks.reduce((acc, t) => acc + t.duration, 0);

      // Create job entry in store
      const job: RenderJob = {
        id: jobId,
        name: filename,
        status: "waiting",
        progress: 0,
        etaSeconds: 0,
        currentTimeMs: 0,
        totalDurationMs: totalDuration * 1000,
        message: "Queued...",
        createdAt: Date.now(),
        outputFolder: renderSettings.outputFolder,
      };
      addRenderJob(job);

      // Start render
      await startRender({
        jobId,
        tracks: tracks.map((t) => ({
          id: t.id,
          title: t.title,
          path: t.path,
          duration: t.duration,
        })),
        settings: {
          resolution: renderSettings.resolution,
          encoder: renderSettings.encoder,
          output_folder: renderSettings.outputFolder,
          output_filename: filename,
          background_image: backgroundImage,
          center_logo: centerLogo,
          overlay_video: overlayVideos.length > 0 ? overlayVideos : null,
          overlay_effect: renderSettings.overlayEffect,
          overlay_effect_settings: {
            type: renderSettings.overlayEffectSettings.type,
            count: renderSettings.overlayEffectSettings.count,
            speed: renderSettings.overlayEffectSettings.speed,
            size: renderSettings.overlayEffectSettings.size,
            opacity: renderSettings.overlayEffectSettings.opacity,
            color: renderSettings.overlayEffectSettings.color,
            react_to_beat: renderSettings.overlayEffectSettings.reactToBeat,
          },
          eq_bands: eqBands,
          fast_mode: renderSettings.fastMode && renderSettings.visualizer === "none",
          fps: renderSettings.fps,
          visualizer: renderSettings.visualizer,
          visualizer_position: renderSettings.visualizerPosition,
          visualizer_custom_x: renderSettings.visualizerCustomX,
          visualizer_custom_y: renderSettings.visualizerCustomY,
          visualizer_size: renderSettings.visualizerSize,
          visualizer_color: renderSettings.visualizerColor,
          ken_burns: renderSettings.kenBurns,
          progress_bar: renderSettings.progressBar,
          beat_effect: renderSettings.beatEffect.enabled ? {
            enabled: true,
            motion_style: renderSettings.beatEffect.motionStyle,
            freq_band: renderSettings.beatEffect.freqBand,
            rgb_split: renderSettings.beatEffect.rgbSplit,
            zoom: renderSettings.beatEffect.zoom,
            flash: renderSettings.beatEffect.flash,
            shake: renderSettings.beatEffect.shake,
            sensitivity: renderSettings.beatEffect.sensitivity,
            intensity: renderSettings.beatEffect.intensity,
            decay: renderSettings.beatEffect.decay,
          } : null,
        },
      });
    } catch (err) {
      console.error("Failed to start render:", err);
    } finally {
      setIsStarting(false);
    }
  }, [tracks, renderSettings, eqBands, backgroundImage, overlayVideos, projectName, addRenderJob]);

  const resolutions = [
    { value: "720p", label: "720p HD", detail: "1280×720" },
    { value: "1080p", label: "1080p Full HD", detail: "1920×1080" },
    { value: "4k", label: "4K Ultra HD", detail: "3840×2160" },
  ];

  const encoderLabel = (enc: string) => {
    switch (enc) {
      case "h264_nvenc": return "NVIDIA NVENC";
      case "h264_qsv": return "Intel QuickSync";
      case "libx264": return "CPU (libx264)";
      default: return enc;
    }
  };

  return (
    <div className="p-4 flex flex-col gap-5">
      {/* Header */}
      <div className="flex items-center gap-2">
        <Settings size={14} className="text-[var(--color-accent)]" />
        <span className="text-xs font-semibold uppercase tracking-wider text-[var(--color-text-secondary)]">
          Render Settings
        </span>
      </div>

      {/* Resolution */}
      <div>
        <label className="text-[11px] font-medium text-[var(--color-text-muted)] uppercase tracking-wide mb-2 flex items-center gap-1.5">
          <Monitor size={12} /> Resolution
        </label>
        <div className="grid grid-cols-3 gap-2 mt-2">
          {resolutions.map((res) => (
            <button
              key={res.value}
              className={`flex flex-col items-center p-2.5 rounded-lg border transition-all ${
                renderSettings.resolution === res.value
                  ? "border-[var(--color-accent)] bg-[var(--color-accent-dim)] text-[var(--color-accent-light)]"
                  : "border-[var(--color-border)] bg-[var(--color-surface-0)] text-[var(--color-text-secondary)] hover:border-[var(--color-border-hover)]"
              }`}
              onClick={() => updateRenderSettings({ resolution: res.value as "720p" | "1080p" | "4k" })}
            >
              <span className="text-xs font-semibold">{res.label}</span>
              <span className="text-[9px] opacity-60">{res.detail}</span>
            </button>
          ))}
        </div>
      </div>

      {/* GPU / Encoder */}
      <div>
        <label className="text-[11px] font-medium text-[var(--color-text-muted)] uppercase tracking-wide mb-2 flex items-center gap-1.5">
          <Cpu size={12} /> Encoder
        </label>
        {gpuInfo && (
          <div className="flex items-center gap-2 mt-1 mb-2">
            {gpuInfo.nvenc && (
              <span className="status-badge status-done flex items-center gap-1">
                <Zap size={9} /> NVIDIA
              </span>
            )}
            {gpuInfo.qsv && (
              <span className="status-badge status-done flex items-center gap-1">
                <Zap size={9} /> Intel
              </span>
            )}
            {!gpuInfo.nvenc && !gpuInfo.qsv && (
              <span className="status-badge status-waiting flex items-center gap-1">
                <HardDrive size={9} /> CPU Only
              </span>
            )}
          </div>
        )}
        <select
          className="select mt-1"
          value={renderSettings.encoder}
          onChange={(e) => updateRenderSettings({ encoder: e.target.value })}
        >
          <option value="libx264">CPU — libx264 (Universal)</option>
          {gpuInfo?.nvenc && (
            <option value="h264_nvenc">NVIDIA — h264_nvenc (Fast)</option>
          )}
          {gpuInfo?.qsv && (
            <option value="h264_qsv">Intel — h264_qsv (Fast)</option>
          )}
        </select>
      </div>

      {/* Performance Mode */}
      <div>
        <label className="text-[11px] font-medium text-[var(--color-text-muted)] uppercase tracking-wide mb-2 flex items-center gap-1.5">
          <Rocket size={12} /> Performance Mode
        </label>
        <div className="flex gap-2 mt-2">
          <button
            className={`flex-1 flex flex-col items-center p-2.5 rounded-lg border transition-all ${
              !renderSettings.fastMode
                ? "border-[var(--color-accent)] bg-[var(--color-accent-dim)] text-[var(--color-accent-light)]"
                : "border-[var(--color-border)] bg-[var(--color-surface-0)] text-[var(--color-text-secondary)] hover:border-[var(--color-border-hover)]"
            }`}
            onClick={() => updateRenderSettings({ fastMode: false })}
          >
            <span className="text-xs font-semibold">High Quality</span>
            <span className="text-[9px] opacity-60">Full {renderSettings.fps}fps + FX</span>
          </button>
          <button
            className={`flex-1 flex flex-col items-center p-2.5 rounded-lg border transition-all ${
              renderSettings.fastMode
                ? "border-[var(--color-success)] bg-[rgba(34,197,94,0.15)] text-[var(--color-success)]"
                : "border-[var(--color-border)] bg-[var(--color-surface-0)] text-[var(--color-text-secondary)] hover:border-[var(--color-border-hover)]"
            }`}
            onClick={() => updateRenderSettings({ fastMode: true })}
          >
            <span className="text-xs font-semibold">Ultra-Fast</span>
            <span className="text-[9px] opacity-60">2fps • No FX • Faster</span>
          </button>
        </div>
        {renderSettings.fastMode && renderSettings.visualizer !== "none" && (
          <p className="text-[10px] text-[var(--color-warning)] mt-2 leading-tight">
            ⚠️ Ultra-Fast mode is ignored because a visualizer is active. Visualizers require {renderSettings.fps} FPS.
          </p>
        )}
      </div>

      {/* FPS */}
      <div>
        <label className="text-[11px] font-medium text-[var(--color-text-muted)] uppercase tracking-wide mb-2 flex items-center gap-1.5">
          <Monitor size={12} /> Frame Rate (FPS)
        </label>
        <div className="grid grid-cols-4 gap-2 mt-2">
          {[
            { value: 24, label: "24", detail: "Cinema" },
            { value: 25, label: "25", detail: "PAL" },
            { value: 30, label: "30", detail: "Standard" },
            { value: 60, label: "60", detail: "Smooth" },
          ].map((opt) => (
            <button
              key={opt.value}
              className={`flex flex-col items-center p-2 rounded-lg border transition-all ${
                renderSettings.fps === opt.value
                  ? "border-[var(--color-accent)] bg-[var(--color-accent-dim)] text-[var(--color-accent-light)]"
                  : "border-[var(--color-border)] bg-[var(--color-surface-0)] text-[var(--color-text-secondary)] hover:border-[var(--color-border-hover)]"
              }`}
              onClick={() => updateRenderSettings({ fps: opt.value })}
            >
              <span className="text-xs font-semibold">{opt.label}</span>
              <span className="text-[9px] opacity-60">{opt.detail}</span>
            </button>
          ))}
        </div>
      </div>

      {/* Visualizer Shapes & Manual Custom Positioning */}
      <div>
        <label className="text-[11px] font-medium text-[var(--color-text-muted)] uppercase tracking-wide mb-2 flex items-center justify-between">
          <span className="flex items-center gap-1.5"><Activity size={12} /> Visualizer Style & Position</span>
        </label>
        
        {/* Shapes Selection Grid */}
        <div className="grid grid-cols-3 gap-1.5 mt-2">
          {([
            { id: "none", label: "None", icon: "🚫" },
            { id: "waveform", label: "Waveform", icon: "〰️" },
            { id: "eq_bars", label: "Spectrum Bars", icon: "📊" },
            { id: "circular", label: "Circular Spectrum", icon: "⭕" },
            { id: "glowing_orb", label: "Glowing Orb", icon: "🔮" },
          ] as { id: VisualizerShape; label: string; icon: string }[]).map((viz) => (
            <button
              key={viz.id}
              className={`flex flex-col items-center p-2 rounded-lg border transition-all ${
                renderSettings.visualizer === viz.id
                  ? "border-[var(--color-accent)] bg-[var(--color-accent-dim)] text-[var(--color-accent-light)] shadow-sm"
                  : "border-[var(--color-border)] bg-[var(--color-surface-0)] text-[var(--color-text-secondary)] hover:border-[var(--color-border-hover)]"
              }`}
              onClick={() => updateRenderSettings({ visualizer: viz.id })}
            >
              <span className="text-sm">{viz.icon}</span>
              <span className="text-[10px] font-medium mt-0.5 text-center leading-tight">{viz.label}</span>
            </button>
          ))}
        </div>

        {/* Visualizer Position & Color Customization Panel */}
        {renderSettings.visualizer !== "none" && (
          <div className="mt-3 p-3 rounded-lg border border-[var(--color-border)] bg-[var(--color-surface-0)] space-y-3">
            {/* Position Preset Grid */}
            <div>
              <span className="text-[10px] font-medium text-[var(--color-text-muted)] uppercase tracking-wide flex items-center gap-1">
                <Sliders size={10} /> Position Alignment
              </span>
              <div className="grid grid-cols-4 gap-1.5 mt-1.5">
                {([
                  { id: "bottom", label: "Bottom", defaultX: 50, defaultY: 85 },
                  { id: "center", label: "Center", defaultX: 50, defaultY: 50 },
                  { id: "top", label: "Top", defaultX: 50, defaultY: 15 },
                  { id: "custom", label: "Custom", defaultX: renderSettings.visualizerCustomX, defaultY: renderSettings.visualizerCustomY },
                ] as { id: VisualizerPosition; label: string; defaultX: number; defaultY: number }[]).map((pos) => (
                  <button
                    key={pos.id}
                    className={`p-1.5 rounded border text-[10px] font-medium transition-all ${
                      renderSettings.visualizerPosition === pos.id
                        ? "border-[var(--color-accent)] bg-[var(--color-accent-dim)] text-[var(--color-accent-light)]"
                        : "border-[var(--color-border)] bg-[var(--color-bg)] text-[var(--color-text-muted)] hover:border-[var(--color-border-hover)]"
                    }`}
                    onClick={() => {
                      updateRenderSettings({
                        visualizerPosition: pos.id,
                        visualizerCustomX: pos.defaultX,
                        visualizerCustomY: pos.defaultY,
                      });
                    }}
                  >
                    {pos.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Custom X & Y Position Sliders */}
            <div className="space-y-2 pt-1 border-t border-[var(--color-border)]/50">
              <div>
                <div className="flex justify-between text-[10px] mb-1">
                  <span className="text-[var(--color-text-muted)]">Position X (Horizontal)</span>
                  <span className="font-mono text-[var(--color-text-secondary)]">{renderSettings.visualizerCustomX}%</span>
                </div>
                <input
                  type="range"
                  min="5"
                  max="95"
                  value={renderSettings.visualizerCustomX}
                  onChange={(e) => updateRenderSettings({
                    visualizerCustomX: parseInt(e.target.value),
                    visualizerPosition: "custom",
                  })}
                  className="w-full h-1.5 bg-[var(--color-surface-2)] accent-[var(--color-accent)] rounded"
                />
              </div>

              <div>
                <div className="flex justify-between text-[10px] mb-1">
                  <span className="text-[var(--color-text-muted)]">Position Y (Vertical)</span>
                  <span className="font-mono text-[var(--color-text-secondary)]">{renderSettings.visualizerCustomY}%</span>
                </div>
                <input
                  type="range"
                  min="5"
                  max="95"
                  value={renderSettings.visualizerCustomY}
                  onChange={(e) => updateRenderSettings({
                    visualizerCustomY: parseInt(e.target.value),
                    visualizerPosition: "custom",
                  })}
                  className="w-full h-1.5 bg-[var(--color-surface-2)] accent-[var(--color-accent)] rounded"
                />
              </div>
            </div>

            {/* Size / Scale Slider */}
            <div className="pt-1 border-t border-[var(--color-border)]/50">
              <div className="flex justify-between text-[10px] mb-1">
                <span className="text-[var(--color-text-muted)]">Size Scale</span>
                <span className="font-mono text-[var(--color-text-secondary)]">{renderSettings.visualizerSize}%</span>
              </div>
              <input
                type="range"
                min="50"
                max="200"
                step="5"
                value={renderSettings.visualizerSize}
                onChange={(e) => updateRenderSettings({ visualizerSize: parseInt(e.target.value) })}
                className="w-full h-1.5 bg-[var(--color-surface-2)] accent-[var(--color-accent)] rounded"
              />
            </div>

            {/* Color Palette Picker */}
            <div className="pt-1 border-t border-[var(--color-border)]/50">
              <span className="text-[10px] font-medium text-[var(--color-text-muted)] uppercase tracking-wide flex items-center gap-1 mb-1.5">
                <Palette size={10} /> Color Theme
              </span>
              <div className="grid grid-cols-6 gap-1">
                {([
                  { id: "white", color: "#ffffff", label: "White" },
                  { id: "cyan", color: "#06b6d4", label: "Cyan" },
                  { id: "pink", color: "#ec4899", label: "Pink" },
                  { id: "gold", color: "#eab308", label: "Gold" },
                  { id: "purple", color: "#a855f7", label: "Purple" },
                  { id: "rainbow", color: "linear-gradient(90deg, #red, #yellow, #green, #cyan, #blue, #magenta)", label: "Rainbow" },
                ] as { id: VisualizerColor; color: string; label: string }[]).map((c) => (
                  <button
                    key={c.id}
                    title={c.label}
                    className={`h-6 rounded border transition-all ${
                      renderSettings.visualizerColor === c.id
                        ? "ring-2 ring-[var(--color-accent)] border-white scale-105"
                        : "border-transparent opacity-80 hover:opacity-100"
                    }`}
                    style={{ background: c.id === "rainbow" ? "linear-gradient(135deg, #f43f5e, #eab308, #06b6d4, #a855f7)" : c.color }}
                    onClick={() => updateRenderSettings({ visualizerColor: c.id })}
                  />
                ))}
              </div>
            </div>

            {/* Center Logo Picker (For Circular & Glowing Orb visualizers) */}
            {(renderSettings.visualizer === "circular" || renderSettings.visualizer === "glowing_orb") && (
              <div className="pt-1 border-t border-[var(--color-border)]/50">
                <span className="text-[10px] font-medium text-[var(--color-text-muted)] uppercase tracking-wide flex items-center gap-1 mb-1.5">
                  <ImageIcon size={10} /> Center Spectrum Logo
                </span>
                {centerLogo ? (
                  <div className="flex items-center gap-2 p-2 rounded border border-[var(--color-border)] bg-[var(--color-bg)]">
                    <div className="w-8 h-8 rounded-full overflow-hidden border border-[var(--color-accent)] bg-black flex-shrink-0">
                      <img
                        src={`http://asset.localhost/${centerLogo.replace(/\\/g, "/")}`}
                        alt="Logo"
                        className="w-full h-full object-cover"
                      />
                    </div>
                    <span className="text-[10px] text-[var(--color-text-secondary)] truncate flex-1 font-medium">
                      {centerLogo.split(/[/\\]/).pop()}
                    </span>
                    <button
                      className="p-1 rounded text-[var(--color-text-muted)] hover:text-[var(--color-error)] transition-colors"
                      onClick={() => setCenterLogo(null)}
                      title="Remove center logo"
                    >
                      <X size={12} />
                    </button>
                  </div>
                ) : (
                  <button
                    className="w-full flex items-center justify-center gap-1.5 py-2 rounded border border-dashed border-[var(--color-border)] hover:border-[var(--color-accent)] text-[10px] text-[var(--color-text-secondary)] font-medium bg-[var(--color-bg)] transition-colors cursor-pointer"
                    onClick={async () => {
                      try {
                        const selected = await open({
                          multiple: false,
                          title: "Select Center Logo Image",
                          filters: [{ name: "Images", extensions: ["png", "jpg", "jpeg", "webp", "svg"] }],
                        });
                        if (selected && typeof selected === "string") {
                          setCenterLogo(selected);
                        }
                      } catch (err) {
                        console.error("Pick logo error:", err);
                      }
                    }}
                  >
                    <ImageIcon size={12} className="text-[var(--color-accent)]" />
                    <span>Upload Center Logo (PNG/JPG)</span>
                  </button>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Beat Effect (Jedag-Jedug) */}
      <div>
        <label className="text-[11px] font-medium text-[var(--color-text-muted)] uppercase tracking-wide mb-2 flex items-center gap-1.5">
          <Headphones size={12} /> Beat Effect (Jedag-Jedug)
        </label>
        <div className="grid grid-cols-5 gap-1.5 mt-2">
          {([
            { id: "off", label: "Off" },
            { id: "soft", label: "Soft" },
            { id: "hard", label: "Hard" },
            { id: "extreme", label: "Extreme" },
            { id: "custom", label: "Custom" },
          ] as { id: BeatEffectPreset; label: string }[]).map((preset) => (
            <button
              key={preset.id}
              className={`flex flex-col items-center p-2 rounded-lg border transition-all ${
                beatEffectPreset === preset.id
                  ? preset.id === "extreme"
                    ? "border-[var(--color-error)] bg-[rgba(239,68,68,0.15)] text-[var(--color-error)]"
                    : "border-[var(--color-accent)] bg-[var(--color-accent-dim)] text-[var(--color-accent-light)]"
                  : "border-[var(--color-border)] bg-[var(--color-surface-0)] text-[var(--color-text-secondary)] hover:border-[var(--color-border-hover)]"
              }`}
              onClick={() => applyBeatPreset(preset.id)}
            >
              <span className="text-[10px] font-semibold">{preset.label}</span>
            </button>
          ))}
        </div>

        {/* Beat Effect Warnings */}
        {renderSettings.beatEffect.enabled && renderSettings.fastMode && (
          <p className="text-[10px] text-[var(--color-warning)] mt-2 leading-tight">
            ⚠️ Beat Effect is ignored in Ultra-Fast mode (2fps not enough for visual effects).
          </p>
        )}

        {/* Custom Settings Panel */}
        {beatEffectPreset === "custom" && (
          <div className="mt-3 p-3 rounded-xl border border-[var(--color-accent)]/30 bg-[var(--color-surface-0)] space-y-3 shadow-inner">
            {/* Motion Style Selection */}
            <div>
              <span className="text-[10px] font-medium text-[var(--color-text-muted)] uppercase tracking-wide block mb-1.5">
                Jedag-Jedug Motion Style
              </span>
              <div className="grid grid-cols-2 gap-1.5">
                {([
                  { id: "bounce", label: "CapCut Bounce", desc: "Zoom + 3D Tilt", icon: "⚡" },
                  { id: "punch", label: "Heavy Bass Drop", desc: "Heavy Zoom Hit", icon: "💥" },
                  { id: "strobe", label: "Strobe Party", desc: "Flash + RGB Split", icon: "💡" },
                  { id: "smooth", label: "Smooth Rhythm", desc: "Gentle Flow", icon: "🌊" },
                ] as { id: BeatMotionStyle; label: string; desc: string; icon: string }[]).map((style) => (
                  <button
                    key={style.id}
                    className={`flex items-center gap-2 p-2 rounded-lg border text-left transition-all cursor-pointer ${
                      renderSettings.beatEffect.motionStyle === style.id
                        ? "border-[var(--color-accent)] bg-[var(--color-accent-dim)] text-[var(--color-accent-light)] font-semibold shadow-sm"
                        : "border-[var(--color-border)] bg-[var(--color-bg)] text-[var(--color-text-secondary)] hover:border-[var(--color-border-hover)]"
                    }`}
                    onClick={() => updateBeatEffect({ motionStyle: style.id, enabled: true })}
                  >
                    <span className="text-base flex-shrink-0">{style.icon}</span>
                    <div className="min-w-0">
                      <div className="text-[10px] font-semibold truncate">{style.label}</div>
                      <div className="text-[8px] text-[var(--color-text-muted)] truncate">{style.desc}</div>
                    </div>
                  </button>
                ))}
              </div>
            </div>

            {/* Target Frequency Trigger */}
            <div>
              <span className="text-[10px] font-medium text-[var(--color-text-muted)] uppercase tracking-wide block mb-1.5">
                Music Beat Trigger (Target Frequency)
              </span>
              <div className="grid grid-cols-3 gap-1.5">
                {([
                  { id: "all", label: "All Notes", desc: "Kick, Snare & Melody", icon: "🎵" },
                  { id: "bass", label: "Bass Only", desc: "Kick & Sub-Bass", icon: "🔊" },
                  { id: "high", label: "High / Snare", desc: "Snare & Hi-Hat", icon: "🎺" },
                ] as { id: BeatFreqBand; label: string; desc: string; icon: string }[]).map((band) => (
                  <button
                    key={band.id}
                    className={`flex flex-col items-center p-2 rounded-lg border transition-all cursor-pointer ${
                      renderSettings.beatEffect.freqBand === band.id
                        ? "border-[var(--color-accent)] bg-[var(--color-accent-dim)] text-[var(--color-accent-light)] font-semibold"
                        : "border-[var(--color-border)] bg-[var(--color-bg)] text-[var(--color-text-muted)] hover:border-[var(--color-border-hover)]"
                    }`}
                    onClick={() => updateBeatEffect({ freqBand: band.id, enabled: true })}
                  >
                    <span className="text-xs">{band.icon}</span>
                    <span className="text-[9px] font-medium mt-0.5">{band.label}</span>
                  </button>
                ))}
              </div>
            </div>

            {/* Effect Toggles */}
            <div>
              <span className="text-[10px] font-medium text-[var(--color-text-muted)] uppercase tracking-wide block mb-1.5">
                Visual Layers
              </span>
              <div className="grid grid-cols-4 gap-1.5">
                {([
                  { key: "zoom", label: "Zoom Punch", icon: "🔍" },
                  { key: "flash", label: "Vignette Flash", icon: "💡" },
                  { key: "shake", label: "3D Tilt Shake", icon: "📳" },
                  { key: "rgbSplit", label: "RGB Glitch", icon: "🎨" },
                ] as const).map((fx) => (
                  <button
                    key={fx.key}
                    className={`flex flex-col items-center p-2 rounded-lg border transition-all cursor-pointer ${
                      renderSettings.beatEffect[fx.key]
                        ? "border-[var(--color-accent)] bg-[var(--color-accent-dim)] text-[var(--color-accent-light)] font-semibold"
                        : "border-[var(--color-border)] bg-[var(--color-bg)] text-[var(--color-text-muted)] hover:border-[var(--color-border-hover)]"
                    }`}
                    onClick={() => {
                      const newVal = !renderSettings.beatEffect[fx.key];
                      updateBeatEffect({ [fx.key]: newVal, enabled: true });
                    }}
                  >
                    <span className="text-xs">{fx.icon}</span>
                    <span className="text-[9px] font-medium mt-0.5 text-center leading-tight">{fx.label}</span>
                  </button>
                ))}
              </div>
            </div>

            {/* Sensitivity Slider */}
            <div>
              <div className="flex justify-between items-center mb-1">
                <span className="text-[10px] text-[var(--color-text-muted)]">Sensitivity</span>
                <span className="text-[10px] text-[var(--color-text-secondary)] font-mono">{renderSettings.beatEffect.sensitivity.toFixed(1)}</span>
              </div>
              <input
                type="range"
                min="0.1"
                max="1.0"
                step="0.05"
                value={renderSettings.beatEffect.sensitivity}
                onChange={(e) => updateBeatEffect({ sensitivity: parseFloat(e.target.value), enabled: true })}
                className="w-full accent-[var(--color-accent)] h-1.5"
              />
              <div className="flex justify-between text-[8px] text-[var(--color-text-muted)] mt-0.5">
                <span>More Beats</span>
                <span>Fewer Beats</span>
              </div>
            </div>

            {/* Intensity Slider */}
            <div>
              <div className="flex justify-between items-center mb-1">
                <span className="text-[10px] text-[var(--color-text-muted)]">Intensity</span>
                <span className="text-[10px] text-[var(--color-text-secondary)] font-mono">{renderSettings.beatEffect.intensity.toFixed(1)}</span>
              </div>
              <input
                type="range"
                min="0.1"
                max="1.0"
                step="0.05"
                value={renderSettings.beatEffect.intensity}
                onChange={(e) => updateBeatEffect({ intensity: parseFloat(e.target.value), enabled: true })}
                className="w-full accent-[var(--color-accent)] h-1.5"
              />
              <div className="flex justify-between text-[8px] text-[var(--color-text-muted)] mt-0.5">
                <span>Subtle</span>
                <span>Strong</span>
              </div>
            </div>

            {/* Decay Speed Slider */}
            <div>
              <div className="flex justify-between items-center mb-1">
                <span className="text-[10px] text-[var(--color-text-muted)]">Decay Speed</span>
                <span className="text-[10px] text-[var(--color-text-secondary)] font-mono">{renderSettings.beatEffect.decay.toFixed(0)}</span>
              </div>
              <input
                type="range"
                min="5"
                max="20"
                step="1"
                value={renderSettings.beatEffect.decay}
                onChange={(e) => updateBeatEffect({ decay: parseFloat(e.target.value), enabled: true })}
                className="w-full accent-[var(--color-accent)] h-1.5"
              />
              <div className="flex justify-between text-[8px] text-[var(--color-text-muted)] mt-0.5">
                <span>Slow Fade</span>
                <span>Quick Snap</span>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Dynamic Effects */}
      <div>
        <label className="text-[11px] font-medium text-[var(--color-text-muted)] uppercase tracking-wide mb-2 flex items-center gap-1.5">
          Dynamic Effects (Anti-Reused Content)
        </label>
        <div className="flex flex-col gap-2 mt-2">
          <label className="flex items-center justify-between p-3 rounded-lg border border-[var(--color-border)] bg-[var(--color-surface-0)] cursor-pointer hover:border-[var(--color-border-hover)] transition-all">
            <div className="flex items-center gap-3">
              <div className="p-1.5 rounded-md bg-[var(--color-bg)]">
                <ZoomIn size={14} className="text-[var(--color-accent)]" />
              </div>
              <div>
                <div className="text-sm font-medium">Ken Burns Background</div>
                <div className="text-[10px] text-[var(--color-text-muted)] mt-0.5">Slow zoom-in on the background image</div>
              </div>
            </div>
            <input
              type="checkbox"
              className="toggle toggle-accent"
              checked={renderSettings.kenBurns}
              onChange={(e) => updateRenderSettings({ kenBurns: e.target.checked })}
            />
          </label>
          <label className="flex items-center justify-between p-3 rounded-lg border border-[var(--color-border)] bg-[var(--color-surface-0)] cursor-pointer hover:border-[var(--color-border-hover)] transition-all">
            <div className="flex items-center gap-3">
              <div className="p-1.5 rounded-md bg-[var(--color-bg)]">
                <MoveRight size={14} className="text-[var(--color-success)]" />
              </div>
              <div>
                <div className="text-sm font-medium">Track Progress Bar</div>
                <div className="text-[10px] text-[var(--color-text-muted)] mt-0.5">Animated white line at the bottom of the video</div>
              </div>
            </div>
            <input
              type="checkbox"
              className="toggle toggle-accent"
              checked={renderSettings.progressBar}
              onChange={(e) => updateRenderSettings({ progressBar: e.target.checked })}
            />
          </label>
        </div>
      </div>

      {/* Output Folder */}
      <div>
        <label className="text-[11px] font-medium text-[var(--color-text-muted)] uppercase tracking-wide mb-2 flex items-center gap-1.5">
          <FolderOpen size={12} /> Output Folder
        </label>
        <div className="flex gap-2 mt-1">
          <input
            className="input flex-1"
            value={renderSettings.outputFolder}
            readOnly
            placeholder="Select output folder..."
          />
          <button className="btn btn-ghost btn-sm" onClick={handleSelectOutputFolder}>
            Browse
          </button>
        </div>
      </div>

      {/* Output Filename */}
      <div>
        <label className="text-[11px] font-medium text-[var(--color-text-muted)] uppercase tracking-wide mb-2 block">
          Output Filename
        </label>
        <input
          className="input mt-1"
          value={renderSettings.outputFilename}
          onChange={(e) => updateRenderSettings({ outputFilename: e.target.value })}
          placeholder={`${projectName.replace(/[^a-zA-Z0-9]/g, "_")}.mp4`}
        />
      </div>

      {/* Add to Queue Button */}
      <button
        className="btn btn-accent w-full py-3 text-sm font-semibold mt-2"
        onClick={handleAddToQueue}
        disabled={tracks.length === 0 || !renderSettings.outputFolder || isStarting}
      >
        {isStarting ? (
          <>
            <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
            Starting...
          </>
        ) : (
          <>
            <Zap size={16} />
            Add to Render Queue
          </>
        )}
      </button>

      {/* Summary */}
      {tracks.length > 0 && (
        <div className="bg-[var(--color-surface-0)] rounded-lg p-3 border border-[var(--color-border)] text-[11px] text-[var(--color-text-muted)] space-y-1">
          <div className="flex justify-between">
            <span>Tracks</span>
            <span className="text-[var(--color-text-secondary)]">{tracks.length}</span>
          </div>
          <div className="flex justify-between">
            <span>Resolution</span>
            <span className="text-[var(--color-text-secondary)]">{renderSettings.resolution}</span>
          </div>
          <div className="flex justify-between">
            <span>Encoder</span>
            <span className="text-[var(--color-text-secondary)]">{encoderLabel(renderSettings.encoder)}</span>
          </div>
          <div className="flex justify-between">
            <span>Background</span>
            <span className="text-[var(--color-text-secondary)]">
              {backgroundImage ? "✓ Set" : "Black"}
            </span>
          </div>
          <div className="flex justify-between">
            <span>Video Footage</span>
            <span className="text-[var(--color-text-secondary)] truncate max-w-[200px]">
              {overlayVideos.length > 0 ? `${overlayVideos.length} video${overlayVideos.length !== 1 ? 's' : ''}` : "None"}
            </span>
          </div>
          <div className="flex justify-between">
            <span>Visualizer</span>
            <span className="text-[var(--color-text-secondary)] capitalize">
              {renderSettings.visualizer.replace("_", " ")}
            </span>
          </div>
          <div className="flex justify-between">
            <span>Beat Effect</span>
            <span className="text-[var(--color-text-secondary)] capitalize">
              {renderSettings.beatEffect.enabled
                ? `${beatEffectPreset !== "custom" ? beatEffectPreset : "Custom"} (${[
                    renderSettings.beatEffect.zoom && "Z",
                    renderSettings.beatEffect.flash && "F",
                    renderSettings.beatEffect.shake && "S",
                  ].filter(Boolean).join("+")})`
                : "Off"}
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
