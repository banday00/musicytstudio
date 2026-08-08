import { describe, expect, it } from "vitest";
import { locateOverlayFrame } from "../overlayFrames";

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
});
