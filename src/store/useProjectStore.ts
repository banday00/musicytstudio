import { create } from "zustand";
import type {
  TrackItem,
  RenderSettings,
  RenderJob,
  RenderProgress,
  EqPresetName,
  BeatEffectSettings,
  BeatEffectPreset,
  OverlayEffectSettings,
} from "../types";
import {
  normalizeRenderResolution,
  normalizeVisualSeed,
} from "../lib/render/timeline";
import {
  normalizeWebmFilename,
  normalizeWebmFps,
} from "../lib/render/mediaRecorderWebm";
import {
  EQ_PRESETS,
  BEAT_EFFECT_PRESETS,
  DEFAULT_BEAT_EFFECT,
  DEFAULT_OVERLAY_EFFECT_SETTINGS,
} from "../types";

export function mergeRenderJobProgress(
  job: RenderJob,
  progress: RenderProgress,
): RenderJob {
  return {
    ...job,
    progress: progress.progress,
    status: progress.status as RenderJob["status"],
    etaSeconds: progress.eta_seconds,
    currentTimeMs: progress.current_time_ms,
    totalDurationMs: progress.total_duration_ms,
    message: progress.message,
    stage: progress.stage ?? (job.stage || 1),
    diagnostics: progress.diagnostics ?? job.diagnostics,
  };
}

interface ProjectStore {
  // ==========================================
  // Project State
  // ==========================================
  projectName: string;
  visualSeed: string;
  isDirty: boolean;
  setProjectName: (name: string) => void;
  markDirty: () => void;
  markClean: () => void;

  // ==========================================
  // Playlist
  // ==========================================
  tracks: TrackItem[];
  addTracks: (tracks: TrackItem[]) => void;
  removeTrack: (id: string) => void;
  reorderTracks: (oldIndex: number, newIndex: number) => void;
  updateTrackDuration: (id: string, duration: number) => void;
  clearTracks: () => void;

  // ==========================================
  // Render Settings
  // ==========================================
  renderSettings: RenderSettings;
  updateRenderSettings: (settings: Partial<RenderSettings>) => void;
  updateOverlayEffectSettings: (settings: Partial<OverlayEffectSettings>) => void;

  // ==========================================
  // EQ
  // ==========================================
  eqBands: Record<string, number>;
  updateEqBand: (freq: string, db: number) => void;
  applyEqPreset: (preset: EqPresetName) => void;

  // ==========================================
  // Assets
  // ==========================================
  backgroundImage: string | null;
  setBackgroundImage: (path: string | null) => void;
  centerLogo: string | null;
  setCenterLogo: (path: string | null) => void;
  overlayVideos: string[];
  addOverlayVideos: (paths: string[]) => void;
  removeOverlayVideo: (path: string) => void;
  clearOverlayVideos: () => void;

  // ==========================================
  // Render Queue & Realtime Recording
  // ==========================================
  renderJobs: RenderJob[];
  addRenderJob: (job: RenderJob) => void;
  updateJobProgress: (jobId: string, progress: RenderProgress) => void;
  removeJob: (jobId: string) => void;
  clearCompletedJobs: () => void;
  isRecordingRender: boolean;
  activeRenderJobId: string | null;
  cancelRecordingSignal: number;
  startRealtimeRecording: (jobId: string) => void;
  stopRealtimeRecording: () => void;
  triggerCancelRecording: () => void;

  // ==========================================
  // Beat Effect
  // ==========================================
  beatEffectPreset: BeatEffectPreset;
  applyBeatPreset: (preset: BeatEffectPreset) => void;
  updateBeatEffect: (settings: Partial<BeatEffectSettings>) => void;

  // ==========================================
  // Sidebar
  // ==========================================
  activeTab: string;
  setActiveTab: (tab: string) => void;

  // ==========================================
  // Hydrate / Reset
  // ==========================================
  hydrateFromProject: (data: {
    tracks: TrackItem[];
    renderSettings: Partial<RenderSettings>;
    eqBands: Record<string, number>;
    backgroundImage: string | null;
    centerLogo?: string | null;
    overlayVideos?: string[];
    overlayVideo?: string | null; // backward compat
    visualSeed?: string;
  }) => void;
  resetProject: () => void;
}

const DEFAULT_EQ: Record<string, number> = {
  "60": 0, "170": 0, "310": 0, "600": 0,
  "1000": 0, "3000": 0, "6000": 0, "14000": 0,
};

const DEFAULT_RENDER_SETTINGS: RenderSettings = {
  resolution: "1080p",
  encoder: "mediarecorder",
  outputFolder: "",
  outputFilename: "output.webm",
  backgroundImage: null,
  overlayImage: null,
  overlayImageX: 50,
  overlayImageY: 50,
  overlayImageScale: 100,
  overlayImageOpacity: 100,
  centerLogo: null,
  overlayVideos: [],
  overlayEffect: "none",
  overlayEffectSettings: { ...DEFAULT_OVERLAY_EFFECT_SETTINGS },
  eqBands: { ...DEFAULT_EQ },
  fastMode: false,
  kenBurns: false,
  progressBar: false,
  fps: 30,
  beatEffect: { ...DEFAULT_BEAT_EFFECT },
  visualizer: "none",
  visualizerPosition: "bottom",
  visualizerCustomX: 50,
  visualizerCustomY: 85,
  visualizerSize: 100,
  visualizerColor: "white",
};

export const useProjectStore = create<ProjectStore>((set) => ({
  // ==========================================
  // Project State
  // ==========================================
  projectName: "Untitled Project",
  visualSeed: normalizeVisualSeed(undefined, "Untitled Project"),
  isDirty: false,
  setProjectName: (name) => set({ projectName: name }),
  markDirty: () => set({ isDirty: true }),
  markClean: () => set({ isDirty: false }),

  // ==========================================
  // Playlist
  // ==========================================
  tracks: [],
  addTracks: (newTracks) =>
    set((state) => ({
      tracks: [...state.tracks, ...newTracks],
      isDirty: true,
    })),
  removeTrack: (id) =>
    set((state) => ({
      tracks: state.tracks.filter((t) => t.id !== id),
      isDirty: true,
    })),
  reorderTracks: (oldIndex, newIndex) =>
    set((state) => {
      const newTracks = [...state.tracks];
      const [removed] = newTracks.splice(oldIndex, 1);
      newTracks.splice(newIndex, 0, removed);
      return { tracks: newTracks, isDirty: true };
    }),
  updateTrackDuration: (id, duration) =>
    set((state) => ({
      tracks: state.tracks.map((t) => (t.id === id ? { ...t, duration } : t)),
    })),
  clearTracks: () => set({ tracks: [], isDirty: true }),

  // ==========================================
  // Render Settings
  // ==========================================
  renderSettings: { ...DEFAULT_RENDER_SETTINGS },
  updateRenderSettings: (newSettings) =>
    set((state) => {
      const updatedOverlayFx = newSettings.overlayEffect !== undefined ? newSettings.overlayEffect : state.renderSettings.overlayEffect;
      const updatedFxSettings = {
        ...state.renderSettings.overlayEffectSettings,
        ...(newSettings.overlayEffectSettings || {}),
        type: updatedOverlayFx,
      };
      return {
        renderSettings: {
          ...state.renderSettings,
          ...newSettings,
          overlayEffect: updatedOverlayFx,
          overlayEffectSettings: updatedFxSettings,
        },
        isDirty: true,
      };
    }),
  updateOverlayEffectSettings: (fxSettings) =>
    set((state) => ({
      renderSettings: {
        ...state.renderSettings,
        overlayEffectSettings: {
          ...state.renderSettings.overlayEffectSettings,
          ...fxSettings,
        },
      },
      isDirty: true,
    })),

  // ==========================================
  // EQ
  // ==========================================
  eqBands: { ...DEFAULT_EQ },
  updateEqBand: (freq, db) =>
    set((state) => ({
      eqBands: { ...state.eqBands, [freq]: db },
      isDirty: true,
    })),
  applyEqPreset: (preset) =>
    set({
      eqBands: { ...EQ_PRESETS[preset] },
      isDirty: true,
    }),

  // ==========================================
  // Beat Effect
  // ==========================================
  beatEffectPreset: "off" as BeatEffectPreset,
  applyBeatPreset: (preset) =>
    set((state) => {
      if (preset === "custom") {
        return {
          beatEffectPreset: "custom",
          renderSettings: {
            ...state.renderSettings,
            beatEffect: {
              ...state.renderSettings.beatEffect,
              enabled: true,
            },
          },
          isDirty: true,
        };
      }
      const presetSettings = BEAT_EFFECT_PRESETS[preset];
      return {
        beatEffectPreset: preset,
        renderSettings: {
          ...state.renderSettings,
          beatEffect: { ...presetSettings },
        },
        isDirty: true,
      };
    }),
  updateBeatEffect: (settings) =>
    set((state) => ({
      renderSettings: {
        ...state.renderSettings,
        beatEffect: {
          ...state.renderSettings.beatEffect,
          ...settings,
          enabled: true,
        },
      },
      beatEffectPreset: "custom" as BeatEffectPreset,
      isDirty: true,
    })),

  // ==========================================
  // Assets
  // ==========================================
  backgroundImage: null,
  setBackgroundImage: (path) => set((state) => ({
    backgroundImage: path,
    renderSettings: { ...state.renderSettings, backgroundImage: path },
    isDirty: true,
  })),
  centerLogo: null,
  setCenterLogo: (path) => set((state) => ({
    centerLogo: path,
    renderSettings: { ...state.renderSettings, centerLogo: path },
    isDirty: true,
  })),
  overlayVideos: [],
  addOverlayVideos: (paths) =>
    set((state) => ({
      overlayVideos: [...state.overlayVideos, ...paths.filter((p) => !state.overlayVideos.includes(p))],
      isDirty: true,
    })),
  removeOverlayVideo: (path) =>
    set((state) => ({
      overlayVideos: state.overlayVideos.filter((v) => v !== path),
      isDirty: true,
    })),
  clearOverlayVideos: () => set({ overlayVideos: [], isDirty: true }),

  // ==========================================
  // Render Queue
  // ==========================================
  renderJobs: [],
  addRenderJob: (job) =>
    set((state) => ({
      renderJobs: [...state.renderJobs, job],
    })),
  updateJobProgress: (jobId, progress) =>
    set((state) => ({
      renderJobs: state.renderJobs.map((job) =>
        job.id === jobId
          ? mergeRenderJobProgress(job, progress)
          : job
      ),
    })),
  removeJob: (jobId) =>
    set((state) => ({
      renderJobs: state.renderJobs.filter((j) => j.id !== jobId),
    })),
  clearCompletedJobs: () =>
    set((state) => ({
      renderJobs: state.renderJobs.filter(
        (j) => j.status !== "done" && j.status !== "error" && j.status !== "cancelled"
      ),
    })),
  isRecordingRender: false,
  activeRenderJobId: null,
  cancelRecordingSignal: 0,
  startRealtimeRecording: (jobId) =>
    set({ isRecordingRender: true, activeRenderJobId: jobId }),
  stopRealtimeRecording: () =>
    set({ isRecordingRender: false, activeRenderJobId: null }),
  triggerCancelRecording: () =>
    set((state) => ({ cancelRecordingSignal: state.cancelRecordingSignal + 1 })),

  // ==========================================
  // Sidebar
  // ==========================================
  activeTab: "image",
  setActiveTab: (tab) => set({ activeTab: tab }),

  // ==========================================
  // Hydrate / Reset
  // ==========================================
  hydrateFromProject: (data) => {
    // Backward compat: old projects have overlayVideo as string
    let videos: string[] = [];
    if (data.overlayVideos && Array.isArray(data.overlayVideos)) {
      videos = data.overlayVideos;
    } else if (data.overlayVideo && typeof data.overlayVideo === 'string') {
      videos = [data.overlayVideo];
    }
    // Backward compat: old projects don't have beatEffect or missing beatEffect properties
    const mergedSettings = { ...DEFAULT_RENDER_SETTINGS, ...data.renderSettings };
    mergedSettings.resolution = normalizeRenderResolution(data.renderSettings.resolution);
    mergedSettings.encoder = "mediarecorder";
    mergedSettings.outputFilename = normalizeWebmFilename(mergedSettings.outputFilename);
    mergedSettings.fps = normalizeWebmFps(mergedSettings.fps);
    mergedSettings.beatEffect = {
      ...DEFAULT_BEAT_EFFECT,
      ...(mergedSettings.beatEffect || {}),
    };
    // Merge nested settings as well so projects saved before the particle
    // direction option was introduced receive the new default safely.
    mergedSettings.overlayEffectSettings = {
      ...DEFAULT_OVERLAY_EFFECT_SETTINGS,
      ...(mergedSettings.overlayEffectSettings || {}),
      type: mergedSettings.overlayEffect || "none",
    };
    set({
      visualSeed: normalizeVisualSeed(
        data.visualSeed,
        data.tracks.map((track) => track.path).join("|") || "Untitled Project",
      ),
      tracks: data.tracks,
      renderSettings: mergedSettings,
      eqBands: { ...DEFAULT_EQ, ...data.eqBands },
      backgroundImage: data.backgroundImage,
      centerLogo: data.centerLogo || null,
      overlayVideos: videos,
      beatEffectPreset: mergedSettings.beatEffect.enabled ? "custom" : "off",
      isDirty: false,
    });
  },
  resetProject: () =>
    set({
      projectName: "Untitled Project",
      visualSeed: normalizeVisualSeed(undefined, "Untitled Project"),
      isDirty: false,
      tracks: [],
      renderSettings: { ...DEFAULT_RENDER_SETTINGS },
      eqBands: { ...DEFAULT_EQ },
      backgroundImage: null,
      centerLogo: null,
      overlayVideos: [],
      renderJobs: [],
      beatEffectPreset: "off" as BeatEffectPreset,
      activeTab: "image",
    }),
}));
