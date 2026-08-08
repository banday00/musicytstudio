import type { AudioFrameFeatures } from "./types";

export interface DecodedPcmTrack {
  samples: Float32Array;
  sampleRate: number;
}

export interface AnalyzeAudioRequest {
  type: "analyze";
  requestId: string;
  fps: number;
  tracks: Array<{ samples: ArrayBuffer; sampleRate: number }>;
}

export interface PackedAudioFeatures {
  frameCount: number;
  spectrum: ArrayBuffer;
  waveform: ArrayBuffer;
  scalars: ArrayBuffer;
}

export type AnalyzeAudioResponse =
  | { type: "progress"; requestId: string; completed: number; total: number }
  | { type: "complete"; requestId: string; packed: PackedAudioFeatures }
  | { type: "error"; requestId: string; message: string };

const SPECTRUM_SIZE = 64;
const WAVEFORM_SIZE = 256;
const SCALAR_SIZE = 4;

export function packAudioFeatures(frames: AudioFrameFeatures[]): PackedAudioFeatures {
  const spectrum = new Uint8Array(frames.length * SPECTRUM_SIZE);
  const waveform = new Uint8Array(frames.length * WAVEFORM_SIZE);
  const scalars = new Float64Array(frames.length * SCALAR_SIZE);
  for (let index = 0; index < frames.length; index += 1) {
    const frame = frames[index];
    spectrum.set(frame.spectrum, index * SPECTRUM_SIZE);
    waveform.set(frame.waveform, index * WAVEFORM_SIZE);
    scalars.set(
      [frame.bass, frame.mid, frame.high, frame.beatEnvelope],
      index * SCALAR_SIZE,
    );
  }
  return {
    frameCount: frames.length,
    spectrum: spectrum.buffer,
    waveform: waveform.buffer,
    scalars: scalars.buffer,
  };
}

export function unpackAudioFeatures(packed: PackedAudioFeatures): AudioFrameFeatures[] {
  const spectrum = new Uint8Array(packed.spectrum);
  const waveform = new Uint8Array(packed.waveform);
  const scalars = new Float64Array(packed.scalars);
  return Array.from({ length: packed.frameCount }, (_, index) => ({
    spectrum: spectrum.subarray(index * SPECTRUM_SIZE, (index + 1) * SPECTRUM_SIZE),
    waveform: waveform.subarray(index * WAVEFORM_SIZE, (index + 1) * WAVEFORM_SIZE),
    bass: scalars[index * SCALAR_SIZE],
    mid: scalars[index * SCALAR_SIZE + 1],
    high: scalars[index * SCALAR_SIZE + 2],
    beatEnvelope: scalars[index * SCALAR_SIZE + 3],
  }));
}
