import { SeekMode } from "@tauri-apps/plugin-fs";
import { packAudioFeatures } from "./audioFeatureProtocol";
import type { SeekableBinaryFile } from "./mediaBunnySink";
import type {
  RenderWorkerInputMessage,
  RenderWorkerOutputMessage,
  RenderWorkerStartMessage,
  RenderWorkerTelemetry,
  WorkerRenderAsset,
} from "./renderWorkerProtocol";
import type { AudioFrameFeatures, RenderSnapshot } from "./types";

export interface RunRenderWorkerOptions {
  snapshot: RenderSnapshot;
  bitrate: number;
  features: AudioFrameFeatures[];
  file: SeekableBinaryFile;
  assets: RenderWorkerStartMessage["assets"];
  overlayUrls: Record<string, string>;
  signal?: AbortSignal;
  onProgress?: (
    completedFrames: number,
    totalFrames: number,
    encodeFps: number,
    elapsedRenderMs: number,
    hardwareAcceleration: RenderWorkerTelemetry["hardwareAcceleration"],
    telemetry: RenderWorkerTelemetry,
  ) => void;
}

export function canRunRenderWorker(): boolean {
  return typeof Worker !== "undefined" && typeof OffscreenCanvas !== "undefined";
}

export function runRenderWorker(options: RunRenderWorkerOptions): Promise<RenderWorkerTelemetry> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./renderWorker.ts", import.meta.url), { type: "module" });
    let settled = false;
    const cleanup = () => {
      options.signal?.removeEventListener("abort", onAbort);
      worker.terminate();
    };
    const finish = (callback: () => void) => {
      if (settled) return;
      settled = true;
      cleanup();
      callback();
    };
    const onAbort = () => {
      worker.postMessage({ type: "cancel" } satisfies RenderWorkerInputMessage);
      finish(() => reject(new DOMException("Render dibatalkan", "AbortError")));
    };

    worker.onerror = (event) => {
      finish(() => reject(new Error(event.message || "Render worker gagal.")));
    };
    worker.onmessage = async (event: MessageEvent<RenderWorkerOutputMessage>) => {
      const message = event.data;
      if (message.type === "chunk") {
        try {
          await options.file.seek(message.position, SeekMode.Start);
          const data = new Uint8Array(message.data);
          const bytesWritten = await options.file.write(data);
          if (bytesWritten !== data.byteLength) {
            throw new Error(`${bytesWritten}/${data.byteLength} bytes ditulis`);
          }
          worker.postMessage({ type: "chunk-ack", chunkId: message.chunkId } satisfies RenderWorkerInputMessage);
        } catch (error) {
          worker.postMessage({
            type: "chunk-ack",
            chunkId: message.chunkId,
            error: error instanceof Error ? error.message : String(error),
          } satisfies RenderWorkerInputMessage);
        }
        return;
      }
      if (message.type === "progress") {
        options.onProgress?.(
          message.completedFrames,
          message.totalFrames,
          message.encodeFps,
          message.elapsedRenderMs,
          message.hardwareAcceleration,
          message.telemetry,
        );
        return;
      }
      if (message.type === "error") {
        const error = message.name === "AbortError"
          ? new DOMException(message.message, "AbortError")
          : new Error(message.message);
        finish(() => reject(error));
        return;
      }
      finish(() => resolve(message.telemetry));
    };

    options.signal?.addEventListener("abort", onAbort, { once: true });
    if (options.signal?.aborted) {
      onAbort();
      return;
    }

    const features = packAudioFeatures(options.features);
    const message: RenderWorkerStartMessage = {
      type: "start",
      snapshot: options.snapshot,
      bitrate: options.bitrate,
      features,
      assets: options.assets,
      overlayUrls: options.overlayUrls,
    };
    const assetTransfers = Object.values(options.assets)
      .filter((asset): asset is WorkerRenderAsset => asset !== null)
      .map((asset) => asset.bitmap);
    worker.postMessage(message, [
      features.spectrum,
      features.waveform,
      features.scalars,
      ...assetTransfers,
    ]);
  });
}
