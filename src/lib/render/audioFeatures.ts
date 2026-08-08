import type { TrackItem } from "../../types";
import type { AudioFrameFeatures } from "./types";

const FFT_SIZE = 2048;
const SPECTRUM_BANDS = 64;
const WAVEFORM_SAMPLES = 256;
const MIN_FREQUENCY = 20;
const MAX_FREQUENCY = 20_000;

const HANN_WINDOW = new Float64Array(
  Array.from(
    { length: FFT_SIZE },
    (_, index) => 0.5 - 0.5 * Math.cos((2 * Math.PI * index) / (FFT_SIZE - 1)),
  ),
);

function fftInPlace(real: Float64Array, imaginary: Float64Array): void {
  const size = real.length;
  for (let index = 1, reversed = 0; index < size; index++) {
    let bit = size >> 1;
    while (reversed & bit) {
      reversed ^= bit;
      bit >>= 1;
    }
    reversed ^= bit;
    if (index < reversed) {
      [real[index], real[reversed]] = [real[reversed], real[index]];
      [imaginary[index], imaginary[reversed]] = [
        imaginary[reversed],
        imaginary[index],
      ];
    }
  }

  for (let length = 2; length <= size; length <<= 1) {
    const angle = (-2 * Math.PI) / length;
    const stepReal = Math.cos(angle);
    const stepImaginary = Math.sin(angle);

    for (let offset = 0; offset < size; offset += length) {
      let twiddleReal = 1;
      let twiddleImaginary = 0;
      const half = length >> 1;

      for (let index = 0; index < half; index++) {
        const evenIndex = offset + index;
        const oddIndex = evenIndex + half;
        const oddReal =
          real[oddIndex] * twiddleReal - imaginary[oddIndex] * twiddleImaginary;
        const oddImaginary =
          real[oddIndex] * twiddleImaginary + imaginary[oddIndex] * twiddleReal;

        real[oddIndex] = real[evenIndex] - oddReal;
        imaginary[oddIndex] = imaginary[evenIndex] - oddImaginary;
        real[evenIndex] += oddReal;
        imaginary[evenIndex] += oddImaginary;

        const nextTwiddleReal =
          twiddleReal * stepReal - twiddleImaginary * stepImaginary;
        twiddleImaginary =
          twiddleReal * stepImaginary + twiddleImaginary * stepReal;
        twiddleReal = nextTwiddleReal;
      }
    }
  }
}

function averageRange(values: Uint8Array, start: number, end: number): number {
  const safeStart = Math.max(0, Math.min(values.length, start));
  const safeEnd = Math.max(safeStart + 1, Math.min(values.length, end));
  let sum = 0;
  for (let index = safeStart; index < safeEnd; index++) sum += values[index];
  return sum / (safeEnd - safeStart) / 255;
}

export function analyzePcmFrames(
  samples: Float32Array,
  sampleRate: number,
  fps: number,
): AudioFrameFeatures[] {
  if (samples.length === 0 || sampleRate <= 0 || fps <= 0) return [];

  const duration = samples.length / sampleRate;
  const totalFrames = Math.max(1, Math.ceil(duration * fps));
  const samplesPerFrame = sampleRate / fps;
  const frames: AudioFrameFeatures[] = new Array(totalFrames);
  const real = new Float64Array(FFT_SIZE);
  const imaginary = new Float64Array(FFT_SIZE);
  let previousBass = 0;
  let beatEnvelope = 0;

  for (let frameIndex = 0; frameIndex < totalFrames; frameIndex++) {
    const center = Math.floor(frameIndex * samplesPerFrame);
    const windowStart = center - (FFT_SIZE >> 1);

    for (let index = 0; index < FFT_SIZE; index++) {
      const sampleIndex = windowStart + index;
      real[index] =
        (sampleIndex >= 0 && sampleIndex < samples.length ? samples[sampleIndex] : 0) *
        HANN_WINDOW[index];
      imaginary[index] = 0;
    }

    fftInPlace(real, imaginary);

    const spectrum = new Uint8Array(SPECTRUM_BANDS);
    for (let band = 0; band < SPECTRUM_BANDS; band++) {
      const startRatio = band / SPECTRUM_BANDS;
      const endRatio = (band + 1) / SPECTRUM_BANDS;
      const startFrequency =
        MIN_FREQUENCY * Math.pow(MAX_FREQUENCY / MIN_FREQUENCY, startRatio);
      const endFrequency =
        MIN_FREQUENCY * Math.pow(MAX_FREQUENCY / MIN_FREQUENCY, endRatio);
      const startBin = Math.max(1, Math.floor((startFrequency * FFT_SIZE) / sampleRate));
      const endBin = Math.min(
        FFT_SIZE >> 1,
        Math.max(startBin + 1, Math.ceil((endFrequency * FFT_SIZE) / sampleRate)),
      );

      let magnitude = 0;
      for (let bin = startBin; bin < endBin; bin++) {
        magnitude = Math.max(magnitude, Math.hypot(real[bin], imaginary[bin]));
      }
      const normalized = Math.min(1, (magnitude * 4) / FFT_SIZE);
      spectrum[band] = Math.round(
        (Math.log1p(normalized * 20) / Math.log1p(20)) * 255,
      );
    }

    const waveform = new Uint8Array(WAVEFORM_SAMPLES);
    const frameStart = Math.floor(frameIndex * samplesPerFrame);
    for (let index = 0; index < WAVEFORM_SAMPLES; index++) {
      const sampleIndex = Math.min(
        samples.length - 1,
        frameStart + Math.floor((index / WAVEFORM_SAMPLES) * samplesPerFrame),
      );
      const value = sampleIndex >= 0 ? samples[sampleIndex] : 0;
      waveform[index] = Math.round((Math.max(-1, Math.min(1, value)) + 1) * 127.5);
    }

    const bass = averageRange(spectrum, 0, 22);
    const mid = averageRange(spectrum, 22, 46);
    const high = averageRange(spectrum, 46, 64);
    const onset = Math.max(0, bass - previousBass);
    previousBass = bass;
    beatEnvelope = Math.max(onset * 4.5, beatEnvelope * 0.82);

    frames[frameIndex] = {
      spectrum,
      waveform,
      bass,
      mid,
      high,
      beatEnvelope: Math.min(1, beatEnvelope),
    };
  }

  return frames;
}

export async function buildAudioFeatureTimeline(
  tracks: TrackItem[],
  fps: number,
  decodeTrack: (
    path: string,
  ) => Promise<{ samples: Float32Array; sampleRate: number }>,
  onProgress?: (completed: number, total: number) => void,
): Promise<AudioFrameFeatures[]> {
  const timeline: AudioFrameFeatures[] = [];
  for (let index = 0; index < tracks.length; index++) {
    const decoded = await decodeTrack(tracks[index].path);
    timeline.push(...analyzePcmFrames(decoded.samples, decoded.sampleRate, fps));
    onProgress?.(index + 1, tracks.length);
  }
  return timeline;
}

export function mixAudioBufferToMono(buffer: AudioBuffer): Float32Array {
  const mono = new Float32Array(buffer.length);
  const channelCount = Math.max(1, buffer.numberOfChannels);
  for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
    const data = buffer.getChannelData(channel);
    for (let index = 0; index < data.length; index++) {
      mono[index] += data[index] / channelCount;
    }
  }
  return mono;
}
