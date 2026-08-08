import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type {
  TrackItem,
  RenderProgress,
  GpuInfo,
  ProjectInfo,
} from "../types";

// ==========================================
// Project Commands
// ==========================================

export async function saveProject(name: string, data: unknown): Promise<void> {
  return invoke("save_project", { name, data });
}

export async function loadProject(name: string): Promise<unknown> {
  return invoke("load_project", { name });
}

export async function listProjects(): Promise<ProjectInfo[]> {
  return invoke("list_projects");
}

export async function deleteProject(name: string): Promise<void> {
  return invoke("delete_project", { name });
}

// ==========================================
// Asset Commands
// ==========================================

export async function scanMusicFolder(folderPath: string): Promise<TrackItem[]> {
  return invoke("scan_music_folder", { folderPath });
}

export async function getAudioDuration(filePath: string): Promise<number> {
  return invoke("get_audio_duration", { filePath });
}

export async function importAudioFiles(filePaths: string[]): Promise<TrackItem[]> {
  return invoke("import_audio_files", { filePaths });
}

export async function readImageBase64(path: string): Promise<string> {
  return invoke("read_image_base64", { path });
}

// ==========================================
// Render Commands
// ==========================================

export interface StartRenderParams {
  jobId: string;
  tracks: {
    id: string;
    title: string;
    path: string;
    duration: number;
  }[];
  settings: {
    resolution: string;
    encoder: string;
    output_folder: string;
    output_filename: string;
    background_image: string | null;
    overlay_image: string | null;
    overlay_image_x: number;
    overlay_image_y: number;
    overlay_image_scale: number;
    overlay_image_opacity: number;
    center_logo: string | null;
    overlay_video: string[] | null;
    overlay_effect: string;
    overlay_effect_settings: {
      type: string;
      count: number;
      speed: number;
      size: number;
      opacity: number;
      color: string;
      react_to_beat: boolean;
    };
    eq_bands: Record<string, number>;
    fast_mode: boolean;
    fps: number;
    visualizer: string;
    visualizer_position: string;
    visualizer_custom_x: number;
    visualizer_custom_y: number;
    visualizer_size: number;
    visualizer_color: string;
    ken_burns: boolean;
    progress_bar: boolean;
    beat_effect: {
      enabled: boolean;
      motion_style: string;
      freq_band: string;
      rgb_split: boolean;
      zoom: boolean;
      flash: boolean;
      shake: boolean;
      sensitivity: number;
      intensity: number;
      decay: number;
    } | null;
  };
}

export async function startRender(params: StartRenderParams): Promise<string> {
  return invoke("start_render", {
    jobId: params.jobId,
    tracks: params.tracks,
    settings: params.settings,
  });
}

export async function startCanvasRender(params: StartRenderParams): Promise<string> {
  return invoke("start_canvas_render", {
    jobId: params.jobId,
    tracks: params.tracks,
    settings: params.settings,
  });
}

export async function pushCanvasFrameChunk(jobId: string, frameBytes: Uint8Array): Promise<void> {
  return invoke("push_canvas_frame_chunk", {
    jobId,
    frameBytes: Array.from(frameBytes),
  });
}

export async function finishCanvasRender(jobId: string): Promise<string> {
  return invoke("finish_canvas_render", { jobId });
}

export async function initEncodedVideo(jobId: string): Promise<string> {
  return invoke("init_encoded_video", { jobId });
}

export async function writeEncodedVideoChunk(
  jobId: string,
  position: number,
  bytes: Uint8Array,
): Promise<void> {
  return invoke("write_encoded_video_chunk", {
    jobId,
    position,
    bytes: Array.from(bytes),
  });
}

export async function finishEncodedVideo(jobId: string): Promise<string> {
  return invoke("finish_encoded_video", { jobId });
}

export async function abortEncodedVideo(jobId: string): Promise<void> {
  return invoke("abort_encoded_video", { jobId });
}

export async function prepareRenderAudio(
  jobId: string,
  tracks: StartRenderParams["tracks"],
  eqBands: Record<string, number>,
  duration: number,
): Promise<string> {
  return invoke("prepare_render_audio", { jobId, tracks, eqBands, duration });
}

export async function muxRenderOutput(params: {
  jobId: string;
  audioPath: string;
  outputFolder: string;
  outputFilename: string;
  width: number;
  height: number;
  fps: number;
  duration: number;
}): Promise<string> {
  return invoke("mux_render_output", params);
}

export async function initWebmRecording(jobId: string): Promise<string> {
  return invoke("init_webm_recording", { jobId });
}

export async function appendWebmChunk(jobId: string, chunkBytes: Uint8Array): Promise<void> {
  return invoke("append_webm_chunk", {
    jobId,
    chunkBytes: Array.from(chunkBytes),
  });
}

export async function finishWebmRecording(
  jobId: string,
  tracks: StartRenderParams["tracks"],
  settings: StartRenderParams["settings"]
): Promise<string> {
  return invoke("finish_webm_recording", {
    jobId,
    tracks,
    settings,
  });
}

export async function saveCanvasRecording(
  jobId: string,
  webmBytes: Uint8Array,
  tracks: StartRenderParams["tracks"],
  settings: StartRenderParams["settings"]
): Promise<string> {
  return invoke("save_canvas_recording", {
    jobId,
    webmBytes: Array.from(webmBytes),
    tracks,
    settings,
  });
}

export async function cancelRender(jobId: string): Promise<void> {
  return invoke("cancel_render", { jobId });
}

export async function checkGpuAvailable(): Promise<GpuInfo> {
  return invoke("check_gpu_available");
}

// ==========================================
// Event Listeners
// ==========================================

export function onRenderProgress(
  callback: (progress: RenderProgress) => void
): Promise<UnlistenFn> {
  return listen<RenderProgress>("render-progress", (event) => {
    callback(event.payload);
  });
}
