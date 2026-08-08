import { describe, expect, it, vi } from "vitest";
import {
  locateOverlayFrame,
  MediaBunnySequentialOverlayFrameProvider,
} from "../overlayFrames";

describe("overlay timeline", () => {
  const segments = [
    { path: "a.mp4", start: 0, end: 4, sourceDuration: 4 },
    { path: "b.mp4", start: 4, end: 10, sourceDuration: 6 },
  ];

  it("maps composition time to source time", () => {
    expect(locateOverlayFrame(segments, 5.25)).toEqual({
      path: "b.mp4",
      sourceTime: 1.25,
      segmentIndex: 1,
    });
  });

  it("uses half-open segment boundaries and clamps source time", () => {
    expect(locateOverlayFrame(segments, 4)).toEqual({
      path: "b.mp4",
      sourceTime: 0,
      segmentIndex: 1,
    });
    expect(locateOverlayFrame(segments, 10)).toBeNull();
  });

  it("decodes monotonic timestamps once per segment for export", async () => {
    const requested: Array<{ path: string; timestamps: number[] }> = [];
    const close = vi.fn(async () => {});
    const provider = new MediaBunnySequentialOverlayFrameProvider(
      segments,
      (path) => path,
      async (path) => ({
        async *samplesAtTimestamps(timestamps) {
          requested.push({ path, timestamps: [...timestamps] });
          for (const _timestamp of timestamps) yield null;
        },
        close,
      }),
    );

    const frames = [];
    for await (const frame of provider.framesAtCompositionTimestamps([0, 1, 3.5, 4, 5, 10])) {
      frames.push(frame);
    }

    expect(frames).toEqual([null, null, null, null, null, null]);
    expect(requested).toEqual([
      { path: "a.mp4", timestamps: [0, 1, 3.5] },
      { path: "b.mp4", timestamps: [0, 1] },
    ]);
    expect(close).toHaveBeenCalledTimes(2);
  });
});
