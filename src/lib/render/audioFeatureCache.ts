import type { TrackItem } from "../../types";
import type { AudioFrameFeatures } from "./types";

export interface AudioFeatureCache {
  get(
    key: string,
    build: () => Promise<AudioFrameFeatures[]>,
  ): Promise<AudioFrameFeatures[]>;
  clear(): void;
}

export function audioFeatureCacheKey(tracks: TrackItem[], fps: number): string {
  return JSON.stringify({
    fps,
    tracks: tracks.map(({ path, duration }) => [path, duration]),
  });
}

export function createAudioFeatureCache(maxEntries = 2): AudioFeatureCache {
  const entries = new Map<string, Promise<AudioFrameFeatures[]>>();

  return {
    get(key, build) {
      const cached = entries.get(key);
      if (cached) return cached;

      const pending = build().catch((error) => {
        if (entries.get(key) === pending) entries.delete(key);
        throw error;
      });
      entries.set(key, pending);

      while (entries.size > Math.max(1, maxEntries)) {
        const oldestKey = entries.keys().next().value;
        if (typeof oldestKey === "string") entries.delete(oldestKey);
        else break;
      }
      return pending;
    },
    clear() {
      entries.clear();
    },
  };
}

export const sharedAudioFeatureCache = createAudioFeatureCache();
