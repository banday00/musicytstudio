import { analyzePcmFrames } from "./audioFeatures";
import {
  unpackAudioFeatures,
  type AnalyzeAudioRequest,
  type AnalyzeAudioResponse,
  type DecodedPcmTrack,
} from "./audioFeatureProtocol";
import type { AudioFrameFeatures } from "./types";

function analyzeOnCurrentThread(
  tracks: DecodedPcmTrack[],
  fps: number,
  onProgress?: (completed: number, total: number) => void,
): AudioFrameFeatures[] {
  const result: AudioFrameFeatures[] = [];
  tracks.forEach((track, index) => {
    for (const frame of analyzePcmFrames(track.samples, track.sampleRate, fps)) result.push(frame);
    onProgress?.(index + 1, tracks.length);
  });
  return result;
}

export function analyzeDecodedTracksInWorker(
  tracks: DecodedPcmTrack[],
  fps: number,
  onProgress?: (completed: number, total: number) => void,
  signal?: AbortSignal,
): Promise<AudioFrameFeatures[]> {
  if (typeof Worker === "undefined") {
    return Promise.resolve(analyzeOnCurrentThread(tracks, fps, onProgress));
  }

  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./audioFeatureWorker.ts", import.meta.url), { type: "module" });
    const requestId = crypto.randomUUID();
    const cleanup = () => {
      signal?.removeEventListener("abort", onAbort);
      worker.terminate();
    };
    const onAbort = () => {
      cleanup();
      reject(new DOMException("Analisis audio dibatalkan", "AbortError"));
    };
    worker.onerror = (event) => {
      cleanup();
      reject(new Error(event.message || "Audio analysis worker gagal."));
    };
    worker.onmessage = (event: MessageEvent<AnalyzeAudioResponse>) => {
      const response = event.data;
      if (response.requestId !== requestId) return;
      if (response.type === "progress") {
        onProgress?.(response.completed, response.total);
        return;
      }
      cleanup();
      if (response.type === "error") reject(new Error(response.message));
      else resolve(unpackAudioFeatures(response.packed));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    if (signal?.aborted) {
      onAbort();
      return;
    }

    const requestTracks = tracks.map((track) => ({
      samples: track.samples.buffer as ArrayBuffer,
      sampleRate: track.sampleRate,
    }));
    const request: AnalyzeAudioRequest = {
      type: "analyze",
      requestId,
      fps,
      tracks: requestTracks,
    };
    worker.postMessage(request, requestTracks.map((track) => track.samples));
  });
}
