import { describe, expect, it } from "vitest";
import { computeBeatTransform, particleState } from "../visualRenderer";

describe("visual frame math", () => {
  it("returns identical particle state for identical seed and time", () => {
    expect(particleState("seed", 7, 2.5, 1920, 1080)).toEqual(
      particleState("seed", 7, 2.5, 1920, 1080),
    );
  });

  it("uses only explicit frame input for beat transforms", () => {
    expect(computeBeatTransform(0.8, 0.6, "punch", 1920)).toEqual(
      computeBeatTransform(0.8, 0.6, "punch", 1920),
    );
  });
});
