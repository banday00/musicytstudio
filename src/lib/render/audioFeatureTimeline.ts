import type { TrackItem } from "../../types";
import {
  audioFeatureCacheKey,
  sharedAudioFeatureCache,
} from "./audioFeatureCache";
import type { DecodedPcmTrack } from "./audioFeatureProtocol";
import { analyzeDecodedTracksInWorker } from "./audioFeatureWorkerClient";
import type { AudioFrameFeatures } from "./types";

export async function getCachedAudioFeatureTimeline(
  tracks: TrackItem[],
  fps: number,
  decodeTrack: (path: string) => Promise<DecodedPcmTrack>,
  onProgress?: (completed: number, total: number) => void,
): Promise<AudioFrameFeatures[]> {
  const key = audioFeatureCacheKey(tracks, fps);
  const features = await sharedAudioFeatureCache.get(key, async () => {
    const decoded: DecodedPcmTrack[] = [];
    for (const track of tracks) decoded.push(await decodeTrack(track.path));
    return analyzeDecodedTracksInWorker(decoded, fps, onProgress);
  });
  onProgress?.(tracks.length, tracks.length);
  return features;
}
