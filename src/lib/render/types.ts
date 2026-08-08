import type { RenderSettings, TrackItem } from "../../types";

export interface AudioFrameFeatures {
  spectrum: Uint8Array;
  waveform: Uint8Array;
  bass: number;
  mid: number;
  high: number;
  beatEnvelope: number;
}

export interface OverlaySegment {
  path: string;
  start: number;
  end: number;
  sourceDuration: number;
}

export interface RenderSnapshot {
  jobId: string;
  visualSeed: string;
  width: number;
  height: number;
  fps: number;
  duration: number;
  tracks: TrackItem[];
  settings: RenderSettings;
  overlaySegments: OverlaySegment[];
}

export interface OverlayDrawableFrame {
  displayWidth: number;
  displayHeight: number;
  draw(
    ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
    dx: number,
    dy: number,
    dw: number,
    dh: number,
  ): void;
  close(): void;
}
