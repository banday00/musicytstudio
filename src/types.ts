// ==========================================
// Core Data Types
// ==========================================

export interface TrackItem {
  id: string;
  title: string;
  path: string;
  duration: number; // seconds
  format: string;   // MP3, WAV, FLAC, etc.
}

export interface FootageItem {
  id: string;
  path: string;
  filename: string;
}

export type VisualizerShape = "none" | "waveform" | "eq_bars" | "circular" | "radial_spectrum" | "glowing_orb";
export type VisualizerPosition = "bottom" | "center" | "top" | "custom";
export type VisualizerColor = "white" | "cyan" | "pink" | "gold" | "purple" | "rainbow";
export type OverlayParticleDirection = "up" | "down";
export type OverlayEffectType =
  | "none"
  | "dust"
  | "snow"
  | "rain"
  | "light_leak"
  | "sparkles"
  | "embers"
  | "bubbles"
  | "cosmic"
  | "cyber_rain"
  | "hearts"
  | "triangle_trails";

export type OverlayEffectColor = "default" | "gold" | "cyan" | "pink" | "red" | "green" | "purple" | "white";

export interface OverlayEffectSettings {
  type: OverlayEffectType;
  count: number;        // 10 to 200 (default: 60)
  speed: number;        // 0.2 to 3.0 (default: 1.0)
  size: number;         // 0.5 to 3.0 (default: 1.0)
  opacity: number;      // 0.1 to 1.0 (default: 0.7)
  color: OverlayEffectColor;
  reactToBeat: boolean; // pulse size/speed on bass drop
  direction: OverlayParticleDirection;
}

export const DEFAULT_OVERLAY_EFFECT_SETTINGS: OverlayEffectSettings = {
  type: "none",
  count: 60,
  speed: 1.0,
  size: 1.0,
  opacity: 0.7,
  color: "default",
  reactToBeat: true,
  direction: "up",
};

export type RenderResolution = "720p" | "1080p";

export interface RenderSettings {
  resolution: RenderResolution;
  encoder: string;          // Active export path: "mediarecorder"
  outputFolder: string;
  outputFilename: string;
  backgroundImage: string | null;
  overlayImage: string | null;   // PNG title text / watermark graphic overlay
  overlayImageX: number;       // 0 to 100 (% of width)
  overlayImageY: number;       // 0 to 100 (% of height)
  overlayImageScale: number;   // 10 to 200 (% scale)
  overlayImageOpacity: number; // 10 to 100 (% opacity)
  centerLogo: string | null;
  overlayVideos: string[];   // multiple footage videos
  overlayEffect: OverlayEffectType;
  overlayEffectSettings: OverlayEffectSettings;
  eqBands: Record<string, number>;
  kenBurns: boolean;
  progressBar: boolean;
  fastMode: boolean;
  fps: number;              // output framerate (24, 25, 30, 60)
  visualizer: VisualizerShape;
  visualizerPosition: VisualizerPosition;
  visualizerCustomX: number; // 0 to 100 (% of width)
  visualizerCustomY: number; // 0 to 100 (% of height)
  visualizerSize: number;    // 50 to 200 (% size)
  visualizerColor: VisualizerColor;
  beatEffect: BeatEffectSettings;
}

export type FlarePreset = "none" | "soft" | "hard" | "cinematic";

export type BeatMotionStyle = "bounce" | "punch" | "strobe" | "smooth";
export type BeatFreqBand = "all" | "bass" | "high";

export interface BeatEffectSettings {
  enabled: boolean;
  motionStyle: BeatMotionStyle;
  freqBand: BeatFreqBand;
  rgbSplit: boolean;   // RGB Chromatic Glitch Split on beat hit
  zoom: boolean;       // zoom pulse effect
  flash: boolean;      // brightness flash effect
  shake: boolean;      // camera shake effect
  sensitivity: number; // 0.1–1.0 (lower = more beats detected)
  intensity: number;   // 0.1–1.0 (effect strength)
  decay: number;       // 5–20 (how fast effect fades, higher = shorter pulse)
}

export type BeatEffectPreset = "off" | "soft" | "hard" | "extreme" | "custom";

export const BEAT_EFFECT_PRESETS: Record<Exclude<BeatEffectPreset, "custom">, BeatEffectSettings> = {
  off:      { enabled: false, motionStyle: "bounce", freqBand: "all",  rgbSplit: false, zoom: false, flash: false, shake: false, sensitivity: 0.5, intensity: 0.5, decay: 10 },
  soft:     { enabled: true,  motionStyle: "smooth", freqBand: "all",  rgbSplit: false, zoom: true,  flash: true,  shake: false, sensitivity: 0.7, intensity: 0.35, decay: 8 },
  hard:     { enabled: true,  motionStyle: "bounce", freqBand: "all",  rgbSplit: true,  zoom: true,  flash: true,  shake: true,  sensitivity: 0.5, intensity: 0.65, decay: 12 },
  extreme:  { enabled: true,  motionStyle: "punch",  freqBand: "bass", rgbSplit: true,  zoom: true,  flash: true,  shake: true,  sensitivity: 0.3, intensity: 0.95, decay: 15 },
};

export const DEFAULT_BEAT_EFFECT: BeatEffectSettings = { ...BEAT_EFFECT_PRESETS.off };

export type RenderBottleneck = "overlay" | "draw" | "encode" | "write" | "unknown";

export interface RenderDiagnostics {
  completedFrames: number;
  totalFrames: number;
  elapsedMs: number;
  effectiveFps: number;
  cumulativeMs: {
    overlayDecode: number;
    canvasDraw: number;
    encodeWait: number;
    writerWait: number;
  };
  perFrameMs: {
    overlay: number;
    draw: number;
    encode: number;
    write: number;
  };
  phaseSharePercent: {
    overlay: number;
    draw: number;
    encode: number;
    write: number;
  };
  hardwareAccelerationPreference: "prefer-hardware" | "no-preference";
  bottleneck: RenderBottleneck;
}

export interface RenderJob {
  id: string;
  name: string;
  status: RenderJobStatus;
  progress: number;        // 0 to 100
  etaSeconds: number;
  currentTimeMs: number;
  totalDurationMs: number;
  message: string;
  createdAt: number;       // timestamp
  outputFolder?: string;
  stage?: number;          // 1 (Screen Recording) or 2 (Audio & Video Muxing)
  diagnostics?: RenderDiagnostics;
}

export type RenderJobStatus = "waiting" | "rendering" | "done" | "error" | "cancelled";

export interface RenderProgress {
  job_id: string;
  progress: number;
  status: string;
  eta_seconds: number;
  current_time_ms: number;
  total_duration_ms: number;
  message: string;
  stage?: number;
  diagnostics?: RenderDiagnostics;
}

// ==========================================
// EQ Types
// ==========================================

export const EQ_FREQUENCIES = [
  { key: "60", label: "60Hz" },
  { key: "170", label: "170Hz" },
  { key: "310", label: "310Hz" },
  { key: "600", label: "600Hz" },
  { key: "1000", label: "1kHz" },
  { key: "3000", label: "3kHz" },
  { key: "6000", label: "6kHz" },
  { key: "14000", label: "14kHz" },
] as const;

export type EqPresetName = "flat" | "bass_boost" | "treble_boost" | "lofi" | "warm" | "vocal";

export const EQ_PRESETS: Record<EqPresetName, Record<string, number>> = {
  flat:         { "60": 0, "170": 0, "310": 0, "600": 0, "1000": 0, "3000": 0, "6000": 0, "14000": 0 },
  bass_boost:   { "60": 8, "170": 6, "310": 3, "600": 0, "1000": 0, "3000": 0, "6000": 0, "14000": 0 },
  treble_boost: { "60": 0, "170": 0, "310": 0, "600": 0, "1000": 2, "3000": 5, "6000": 7, "14000": 9 },
  lofi:         { "60": -2, "170": 0, "310": 0, "600": -3, "1000": -1, "3000": -4, "6000": -6, "14000": -8 },
  warm:         { "60": 4, "170": 3, "310": 1, "600": 0, "1000": -1, "3000": -2, "6000": -3, "14000": -4 },
  vocal:        { "60": -3, "170": -1, "310": 0, "600": 2, "1000": 5, "3000": 4, "6000": 2, "14000": 0 },
};

// ==========================================
// GPU Detection
// ==========================================

export interface GpuInfo {
  nvenc: boolean;
  qsv: boolean;
  recommended: string;
}

// ==========================================
// Project Types
// ==========================================

export interface ProjectInfo {
  name: string;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectData {
  visualSeed?: string;
  tracks: TrackItem[];
  renderSettings: Partial<RenderSettings>;
  eqBands: Record<string, number>;
  backgroundImage: string | null;
  overlayImage?: string | null;
  overlayImageX?: number;
  overlayImageY?: number;
  overlayImageScale?: number;
  overlayImageOpacity?: number;
  centerLogo?: string | null;
  overlayVideos: string[];
}

// ==========================================
// Utility
// ==========================================

export function formatDuration(seconds: number): string {
  const hrs = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  const secs = Math.floor(seconds % 60);

  if (hrs > 0) {
    return `${hrs}:${mins.toString().padStart(2, "0")}:${secs.toString().padStart(2, "0")}`;
  }
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}

export function formatEta(seconds: number): string {
  if (seconds <= 0) return "--:--";
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}
