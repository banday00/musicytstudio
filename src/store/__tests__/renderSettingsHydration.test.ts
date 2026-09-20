import { afterEach, describe, expect, it } from "vitest";
import type { RenderSettings } from "../../types";
import { useProjectStore } from "../useProjectStore";

describe("render settings hydration", () => {
  afterEach(() => {
    useProjectStore.getState().resetProject();
  });

  it("migrates saved 4K projects to 1080p MediaRecorder WebM", () => {
    useProjectStore.getState().hydrateFromProject({
      tracks: [],
      renderSettings: {
        resolution: "4k",
        encoder: "webcodecs",
        outputFilename: "legacy.mp4",
        fps: Number.NaN,
      } as unknown as Partial<RenderSettings>,
      eqBands: {},
      backgroundImage: null,
    });

    const settings = useProjectStore.getState().renderSettings;
    expect(settings.resolution).toBe("1080p");
    expect(settings.encoder).toBe("mediarecorder");
    expect(settings.outputFilename).toBe("legacy.webm");
    expect(settings.fps).toBe(30);
  });

  it("adds the default particle direction to older effect settings", () => {
    useProjectStore.getState().hydrateFromProject({
      tracks: [],
      renderSettings: {
        overlayEffect: "triangle_trails",
        overlayEffectSettings: {
          type: "triangle_trails",
          count: 80,
          speed: 1.2,
          size: 1,
          opacity: 0.8,
          color: "cyan",
          reactToBeat: true,
        } as unknown as RenderSettings["overlayEffectSettings"],
      },
      eqBands: {},
      backgroundImage: null,
    });

    expect(useProjectStore.getState().renderSettings.overlayEffectSettings.direction).toBe("up");
  });
});
