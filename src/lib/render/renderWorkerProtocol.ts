import type { PackedAudioFeatures } from "./audioFeatureProtocol";
import type { RenderSnapshot } from "./types";

export interface WorkerRenderAsset {
  bitmap: ImageBitmap;
  width: number;
  height: number;
}

export interface RenderWorkerStartMessage {
  type: "start";
  snapshot: RenderSnapshot;
  bitrate: number;
  features: PackedAudioFeatures;
  assets: {
    background: WorkerRenderAsset | null;
    overlayGraphic: WorkerRenderAsset | null;
    centerLogo: WorkerRenderAsset | null;
  };
  overlayUrls: Record<string, string>;
}

export type RenderWorkerInputMessage =
  | RenderWorkerStartMessage
  | { type: "cancel" }
  | { type: "chunk-ack"; chunkId: number; error?: string };

export interface RenderWorkerTelemetry {
  overlayDecodeMs: number;
  canvasDrawMs: number;
  encodeWaitMs: number;
  writerWaitMs: number;
  hardwareAcceleration: "prefer-hardware" | "no-preference";
}

export type RenderWorkerOutputMessage =
  | {
    type: "chunk";
    chunkId: number;
    position: number;
    data: ArrayBuffer;
  }
  | {
    type: "progress";
    completedFrames: number;
    totalFrames: number;
    encodeFps: number;
    elapsedRenderMs: number;
    hardwareAcceleration: RenderWorkerTelemetry["hardwareAcceleration"];
    telemetry: RenderWorkerTelemetry;
  }
  | { type: "complete"; telemetry: RenderWorkerTelemetry }
  | { type: "error"; message: string; name?: string };

export function isRenderWorkerChunk(
  message: RenderWorkerOutputMessage,
): message is Extract<RenderWorkerOutputMessage, { type: "chunk" }> {
  return message.type === "chunk";
}
