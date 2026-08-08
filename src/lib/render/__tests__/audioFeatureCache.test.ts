import { describe, expect, it, vi } from "vitest";
import {
  audioFeatureCacheKey,
  createAudioFeatureCache,
} from "../audioFeatureCache";
import type { AudioFrameFeatures } from "../types";

const FEATURES: AudioFrameFeatures[] = [{
  spectrum: new Uint8Array(64),
  waveform: new Uint8Array(256),
  bass: 0.1,
  mid: 0.2,
  high: 0.3,
  beatEnvelope: 0.4,
}];

describe("audio feature cache", () => {
  it("shares an in-flight analysis for identical track timelines", async () => {
    const cache = createAudioFeatureCache(2);
    const build = vi.fn(async () => FEATURES);
    const key = audioFeatureCacheKey([
      { id: "a", title: "A", path: "C:/a.mp3", duration: 12, format: "MP3" },
    ], 30);

    const first = cache.get(key, build);
    const second = cache.get(key, build);

    expect(first).toBe(second);
    await expect(first).resolves.toBe(FEATURES);
    expect(build).toHaveBeenCalledTimes(1);
  });

  it("uses a different key when path, duration, order, or FPS changes", () => {
    const a = { id: "a", title: "A", path: "C:/a.mp3", duration: 12, format: "MP3" };
    const b = { id: "b", title: "B", path: "C:/b.mp3", duration: 8, format: "MP3" };
    expect(audioFeatureCacheKey([a, b], 30)).not.toBe(audioFeatureCacheKey([b, a], 30));
    expect(audioFeatureCacheKey([a], 30)).not.toBe(audioFeatureCacheKey([{ ...a, duration: 13 }], 30));
    expect(audioFeatureCacheKey([a], 30)).not.toBe(audioFeatureCacheKey([a], 60));
  });

  it("removes rejected work so a later request can retry", async () => {
    const cache = createAudioFeatureCache(2);
    const firstBuild = vi.fn(async () => { throw new Error("decode failed"); });
    await expect(cache.get("key", firstBuild)).rejects.toThrow("decode failed");
    await expect(cache.get("key", async () => FEATURES)).resolves.toBe(FEATURES);
  });
});
