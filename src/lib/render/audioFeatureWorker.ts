/// <reference lib="webworker" />

import { analyzePcmFrames } from "./audioFeatures";
import {
  packAudioFeatures,
  type AnalyzeAudioRequest,
  type AnalyzeAudioResponse,
} from "./audioFeatureProtocol";
import type { AudioFrameFeatures } from "./types";

const workerScope: DedicatedWorkerGlobalScope = self as unknown as DedicatedWorkerGlobalScope;

workerScope.onmessage = (event: MessageEvent<AnalyzeAudioRequest>) => {
  const request = event.data;
  if (request.type !== "analyze") return;
  try {
    const timeline: AudioFrameFeatures[] = [];
    for (let index = 0; index < request.tracks.length; index += 1) {
      const track = request.tracks[index];
      const frames = analyzePcmFrames(
        new Float32Array(track.samples),
        track.sampleRate,
        request.fps,
      );
      for (const frame of frames) timeline.push(frame);
      const progress: AnalyzeAudioResponse = {
        type: "progress",
        requestId: request.requestId,
        completed: index + 1,
        total: request.tracks.length,
      };
      workerScope.postMessage(progress);
    }

    const packed = packAudioFeatures(timeline);
    const response: AnalyzeAudioResponse = {
      type: "complete",
      requestId: request.requestId,
      packed,
    };
    workerScope.postMessage(response, [packed.spectrum, packed.waveform, packed.scalars]);
  } catch (error) {
    const response: AnalyzeAudioResponse = {
      type: "error",
      requestId: request.requestId,
      message: error instanceof Error ? error.message : String(error),
    };
    workerScope.postMessage(response);
  }
};

export {};
