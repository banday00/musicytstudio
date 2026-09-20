import { describe, expect, it } from "vitest";
import { DEFAULT_OVERLAY_EFFECT_SETTINGS } from "../../../types";
import { triangleTrailState } from "../particles";

describe("triangle trail particle geometry", () => {
  it("is deterministic and preserves the configured direction", () => {
    const settings = {
      ...DEFAULT_OVERLAY_EFFECT_SETTINGS,
      type: "triangle_trails" as const,
      direction: "up" as const,
    };
    const first = triangleTrailState("seed", 4, 2.5, 1920, 1080, settings, 0.4);

    expect(first).toEqual(
      triangleTrailState("seed", 4, 2.5, 1920, 1080, settings, 0.4),
    );
    expect(first.direction).toBe("up");
    expect(first.rotation).toBe(0);
  });

  it("flips orientation for downward motion and reacts to a beat", () => {
    const base = {
      ...DEFAULT_OVERLAY_EFFECT_SETTINGS,
      type: "triangle_trails" as const,
      direction: "down" as const,
    };
    const calm = triangleTrailState("seed", 4, 2.5, 1920, 1080, base, 0);
    const hit = triangleTrailState("seed", 4, 2.5, 1920, 1080, base, 1);

    expect(calm.direction).toBe("down");
    expect(calm.rotation).toBe(Math.PI);
    expect(hit.tailLength).toBeGreaterThan(calm.tailLength);
    expect(hit.size).toBeGreaterThan(calm.size);
  });
});
