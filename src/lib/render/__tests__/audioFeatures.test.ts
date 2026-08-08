import { describe, expect, it } from "vitest";
import { analyzePcmFrames } from "../audioFeatures";

describe("audio feature analysis", () => {
  it("produces one stable feature record per video frame", () => {
    const samples = new Float32Array(48_000);
    for (let i = 0; i < samples.length; i++) {
      samples[i] = Math.sin((i / 48_000) * Math.PI * 2 * 120);
    }

    const a = analyzePcmFrames(samples, 48_000, 30);
    const b = analyzePcmFrames(samples, 48_000, 30);

    expect(a).toHaveLength(30);
    expect(Array.from(a[10].spectrum)).toEqual(Array.from(b[10].spectrum));
    expect(Array.from(a[10].waveform)).toEqual(Array.from(b[10].waveform));
    expect(a[10].beatEnvelope).toBe(b[10].beatEnvelope);
  });

  it("returns silence features for an empty signal", () => {
    const result = analyzePcmFrames(new Float32Array(0), 48_000, 30);
    expect(result).toEqual([]);
  });
});
