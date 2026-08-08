/// <reference lib="webworker" />

import {
  CanvasSource,
  Mp4OutputFormat,
  Output,
  StreamTarget,
  canEncodeVideo,
  type StreamTargetChunk,
} from "mediabunny";
import { unpackAudioFeatures } from "./audioFeatureProtocol";
import { MediaBunnySequentialOverlayFrameProvider } from "./overlayFrames";
import type {
  RenderWorkerInputMessage,
  RenderWorkerOutputMessage,
  RenderWorkerStartMessage,
  RenderWorkerTelemetry,
} from "./renderWorkerProtocol";
import type { AudioFrameFeatures } from "./types";
import { renderFrame, type RenderAsset } from "./visualRenderer";

const scope: DedicatedWorkerGlobalScope = self as unknown as DedicatedWorkerGlobalScope;
const chunkAcks = new Map<number, { resolve: () => void; reject: (error: Error) => void }>();
let nextChunkId = 1;
let cancelled = false;

const EMPTY_FEATURES: AudioFrameFeatures = {
  spectrum: new Uint8Array(64),
  waveform: new Uint8Array(256).fill(128),
  bass: 0,
  mid: 0,
  high: 0,
  beatEnvelope: 0,
};

function post(message: RenderWorkerOutputMessage, transfer: Transferable[] = []): void {
  scope.postMessage(message, transfer);
}

function assertNotCancelled(): void {
  if (cancelled) throw new DOMException("Render dibatalkan", "AbortError");
}

function createChunkTarget(telemetry: RenderWorkerTelemetry): StreamTarget {
  const stream = new WritableStream<StreamTargetChunk>({
    async write(chunk) {
      if (chunk.type !== "write") return;
      assertNotCancelled();
      const chunkId = nextChunkId++;
      const data = chunk.data.byteOffset === 0
        && chunk.data.byteLength === chunk.data.buffer.byteLength
        && chunk.data.buffer instanceof ArrayBuffer
        ? chunk.data.buffer
        : chunk.data.slice().buffer;
      const waitStartedAt = performance.now();
      const ack = new Promise<void>((resolve, reject) => {
        chunkAcks.set(chunkId, { resolve, reject });
      });
      post({ type: "chunk", chunkId, position: chunk.position, data }, [data]);
      await ack;
      telemetry.writerWaitMs += performance.now() - waitStartedAt;
    },
  }, new CountQueuingStrategy({ highWaterMark: 1 }));
  return new StreamTarget(stream, {
    chunked: true,
    chunkSize: 8 * 1024 * 1024,
  });
}

async function selectHardwareAcceleration(
  snapshot: RenderWorkerStartMessage["snapshot"],
  bitrate: number,
): Promise<RenderWorkerTelemetry["hardwareAcceleration"]> {
  for (const hardwareAcceleration of ["prefer-hardware", "no-preference"] as const) {
    if (await canEncodeVideo("avc", {
      width: snapshot.width,
      height: snapshot.height,
      bitrate,
      hardwareAcceleration,
    })) return hardwareAcceleration;
  }
  throw new Error(`Encoder H.264 WebCodecs tidak mendukung ${snapshot.width}x${snapshot.height}.`);
}

function toRenderAsset(asset: RenderWorkerStartMessage["assets"]["background"]): RenderAsset | null {
  return asset ? { source: asset.bitmap, width: asset.width, height: asset.height } : null;
}

async function runRender(message: RenderWorkerStartMessage): Promise<void> {
  const { snapshot, bitrate } = message;
  const telemetry: RenderWorkerTelemetry = {
    overlayDecodeMs: 0,
    canvasDrawMs: 0,
    encodeWaitMs: 0,
    writerWaitMs: 0,
    hardwareAcceleration: "no-preference",
  };
  let output: Output | null = null;
  const provider = new MediaBunnySequentialOverlayFrameProvider(
    snapshot.overlaySegments,
    (path) => message.overlayUrls[path] ?? path,
  );

  try {
    assertNotCancelled();
    telemetry.hardwareAcceleration = await selectHardwareAcceleration(snapshot, bitrate);
    const features = unpackAudioFeatures(message.features);
    const canvas = new OffscreenCanvas(snapshot.width, snapshot.height);
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) throw new Error("OffscreenCanvas 2D tidak tersedia di render worker.");

    output = new Output({
      format: new Mp4OutputFormat({ fastStart: false }),
      target: createChunkTarget(telemetry),
    });
    const source = new CanvasSource(canvas, {
      codec: "avc",
      bitrate,
      keyFrameInterval: 2,
      hardwareAcceleration: telemetry.hardwareAcceleration,
      latencyMode: "quality",
    });
    output.addVideoTrack(source, { frameRate: snapshot.fps });
    await output.start();

    const totalFrames = Math.max(1, Math.ceil(snapshot.duration * snapshot.fps));
    const frameDuration = 1 / snapshot.fps;
    const compositionTimes = Array.from(
      { length: totalFrames },
      (_, frameIndex) => frameIndex * frameDuration,
    );
    const overlayFrames = provider.framesAtCompositionTimestamps(compositionTimes);
    const startedAt = performance.now();
    try {
      for (let frameIndex = 0; frameIndex < totalFrames; frameIndex += 1) {
        assertNotCancelled();
        const decodeStartedAt = performance.now();
        const overlayFrame = (await overlayFrames.next()).value ?? null;
        telemetry.overlayDecodeMs += performance.now() - decodeStartedAt;
        try {
          const drawStartedAt = performance.now();
          renderFrame({
            ctx,
            snapshot,
            frameIndex,
            features: features[frameIndex] ?? EMPTY_FEATURES,
            background: toRenderAsset(message.assets.background),
            overlayGraphic: toRenderAsset(message.assets.overlayGraphic),
            centerLogo: toRenderAsset(message.assets.centerLogo),
            overlayVideoFrame: overlayFrame,
          });
          telemetry.canvasDrawMs += performance.now() - drawStartedAt;
          const encodeStartedAt = performance.now();
          await source.add(frameIndex * frameDuration, frameDuration);
          telemetry.encodeWaitMs += performance.now() - encodeStartedAt;
        } finally {
          overlayFrame?.close();
        }

        if (frameIndex % Math.max(1, Math.round(snapshot.fps / 4)) === 0 || frameIndex + 1 === totalFrames) {
          const elapsedRenderMs = performance.now() - startedAt;
          post({
            type: "progress",
            completedFrames: frameIndex + 1,
            totalFrames,
            encodeFps: (frameIndex + 1) / Math.max(0.001, elapsedRenderMs / 1000),
            elapsedRenderMs,
            hardwareAcceleration: telemetry.hardwareAcceleration,
            telemetry: { ...telemetry },
          });
        }
      }
    } finally {
      await overlayFrames.return(undefined);
    }
    await output.finalize();
    output = null;
    post({ type: "complete", telemetry });
  } catch (error) {
    if (output && output.state !== "finalized" && output.state !== "canceled") {
      await output.cancel().catch(() => {});
    }
    post({
      type: "error",
      message: error instanceof Error ? error.message : String(error),
      name: error instanceof Error ? error.name : undefined,
    });
  } finally {
    await provider.close().catch(() => {});
    message.assets.background?.bitmap.close();
    message.assets.overlayGraphic?.bitmap.close();
    message.assets.centerLogo?.bitmap.close();
  }
}

scope.onmessage = (event: MessageEvent<RenderWorkerInputMessage>) => {
  const message = event.data;
  if (message.type === "cancel") {
    cancelled = true;
    for (const ack of chunkAcks.values()) ack.reject(new DOMException("Render dibatalkan", "AbortError"));
    chunkAcks.clear();
    return;
  }
  if (message.type === "chunk-ack") {
    const ack = chunkAcks.get(message.chunkId);
    if (!ack) return;
    chunkAcks.delete(message.chunkId);
    if (message.error) ack.reject(new Error(message.error));
    else ack.resolve();
    return;
  }
  cancelled = false;
  void runRender(message);
};

export {};
