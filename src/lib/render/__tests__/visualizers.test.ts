import { describe, expect, it } from "vitest";
import { computeRadialSpectrumGeometry } from "../visualizers";

function features(beatEnvelope: number, bass: number, spectrumValue: number) {
  return {
    spectrum: new Uint8Array(64).fill(spectrumValue),
    bass,
    beatEnvelope,
  };
}

describe("radial spectrum geometry", () => {
  it("is deterministic for the same audio frame and timestamp", () => {
    const input = features(0.35, 0.4, 120);
    expect(computeRadialSpectrumGeometry(input, 1, 2.5)).toEqual(
      computeRadialSpectrumGeometry(input, 1, 2.5),
    );
  });

  it("uses beat energy to expand the ring and bars", () => {
    const calm = computeRadialSpectrumGeometry(features(0, 0.2, 80), 1, 1);
    const hit = computeRadialSpectrumGeometry(features(1, 1, 80), 1, 1);

    expect(hit.baseRadius).toBeGreaterThan(calm.baseRadius);
    expect(hit.logoRadius).toBeGreaterThan(calm.logoRadius);
    expect(hit.bars[0].outerRadius).toBeGreaterThan(calm.bars[0].outerRadius);
  });

  it("keeps the requested bar count and rotates smoothly over time", () => {
    const first = computeRadialSpectrumGeometry(features(0.2, 0.3, 100), 1, 0, 96);
    const second = computeRadialSpectrumGeometry(features(0.2, 0.3, 100), 1, 1, 96);

    expect(first.bars).toHaveLength(96);
    expect(second.bars[0].angle).not.toBe(first.bars[0].angle);
  });
});
