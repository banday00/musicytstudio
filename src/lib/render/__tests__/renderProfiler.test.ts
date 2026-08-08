import { describe, expect, it } from "vitest";
import {
  buildRenderDiagnostics,
  createRenderProfileDocument,
  formatRenderDiagnostics,
  renderProfileFilename,
} from "../renderProfiler";

const telemetry = {
  overlayDecodeMs: 100,
  canvasDrawMs: 300,
  encodeWaitMs: 1_500,
  writerWaitMs: 200,
  hardwareAcceleration: "prefer-hardware" as const,
};

describe("render profiler", () => {
  it("computes exclusive per-frame timings and bottleneck", () => {
    const diagnostics = buildRenderDiagnostics({
      completedFrames: 10,
      totalFrames: 100,
      elapsedMs: 2_000,
      telemetry,
    });

    expect(diagnostics).toMatchObject({
      effectiveFps: 5,
      bottleneck: "encode",
      perFrameMs: {
        overlay: 10,
        draw: 30,
        encode: 130,
        write: 20,
      },
      hardwareAccelerationPreference: "prefer-hardware",
    });
    expect(diagnostics.phaseSharePercent.encode).toBeCloseTo((130 / 190) * 100);
  });

  it("returns stable zero values before the first completed frame", () => {
    const diagnostics = buildRenderDiagnostics({
      completedFrames: 0,
      totalFrames: 100,
      elapsedMs: 500,
      telemetry: {
        ...telemetry,
        overlayDecodeMs: 0,
        canvasDrawMs: 0,
        encodeWaitMs: 0,
        writerWaitMs: 0,
      },
    });
    expect(diagnostics.effectiveFps).toBe(0);
    expect(diagnostics.bottleneck).toBe("unknown");
    expect(diagnostics.perFrameMs).toEqual({ overlay: 0, draw: 0, encode: 0, write: 0 });
    expect(diagnostics.phaseSharePercent).toEqual({ overlay: 0, draw: 0, encode: 0, write: 0 });
  });

  it("formats a compact live summary", () => {
    const diagnostics = buildRenderDiagnostics({
      completedFrames: 10,
      totalFrames: 100,
      elapsedMs: 2_000,
      telemetry,
    });
    expect(formatRenderDiagnostics(diagnostics)).toBe(
      "5.0 fps | bottleneck: encode 68% | overlay 10.0 | draw 30.0 | encode 130.0 | write 20.0 ms/f",
    );
  });

  it("creates the expected profile filename", () => {
    expect(renderProfileFilename("song.mp4")).toBe("song.render-profile.json");
    expect(renderProfileFilename("song.final.webm")).toBe("song.final.render-profile.json");
  });

  it("creates a privacy-safe document without accepting source paths", () => {
    const document = createRenderProfileDocument({
      status: "cancelled",
      generatedAt: "2026-08-08T00:00:00.000Z",
      width: 1920,
      height: 1080,
      fps: 30,
      durationSeconds: 360,
      diagnostics: buildRenderDiagnostics({
        completedFrames: 10,
        totalFrames: 10_800,
        elapsedMs: 2_000,
        telemetry,
      }),
      ...({ sourcePath: "C:/music/song.mp3" } as Record<string, unknown>),
    });
    const json = JSON.stringify(document);
    expect(json).not.toContain("C:/music/song.mp3");
    expect(document).toMatchObject({
      schemaVersion: 1,
      status: "cancelled",
      video: { width: 1920, height: 1080, fps: 30, durationSeconds: 360 },
    });
  });
});
