import { describe, expect, it } from "vitest";
import {
  frameToSeconds,
  locatePlaylistTime,
  normalizeRenderResolution,
  normalizeVisualSeed,
  resolutionSize,
  secondsToFrame,
} from "../timeline";

describe("render timeline", () => {
  it("maps frames and seconds without wall-clock state", () => {
    expect(frameToSeconds(90, 30)).toBe(3);
    expect(secondsToFrame(3.02, 30)).toBe(90);
  });

  it("maps playlist time across track boundaries", () => {
    expect(locatePlaylistTime([10, 20], 12)).toEqual({
      trackIndex: 1,
      localTime: 2,
    });
  });

  it("keeps an existing seed and deterministically migrates an old project", () => {
    expect(normalizeVisualSeed("abc", "project-a")).toBe("abc");
    expect(normalizeVisualSeed(undefined, "project-a")).toBe(
      normalizeVisualSeed(undefined, "project-a"),
    );
  });

  it("normalizes legacy and unknown resolutions to 1080p", () => {
    expect(normalizeRenderResolution("720p")).toBe("720p");
    expect(normalizeRenderResolution("1080p")).toBe("1080p");
    expect(normalizeRenderResolution("4k")).toBe("1080p");
    expect(normalizeRenderResolution(undefined)).toBe("1080p");
    expect(resolutionSize("4k")).toEqual({ width: 1920, height: 1080 });
  });
});
