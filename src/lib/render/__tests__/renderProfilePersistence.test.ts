import { describe, expect, it, vi } from "vitest";
import { buildRenderDiagnostics, createRenderProfileDocument } from "../renderProfiler";
import { persistRenderProfile } from "../renderProfilePersistence";

const document = createRenderProfileDocument({
  status: "cancelled",
  generatedAt: "2026-08-08T00:00:00.000Z",
  width: 1920,
  height: 1080,
  fps: 30,
  durationSeconds: 360,
  diagnostics: buildRenderDiagnostics({
    completedFrames: 30,
    totalFrames: 10_800,
    elapsedMs: 5_000,
    telemetry: {
      overlayDecodeMs: 300,
      canvasDrawMs: 900,
      encodeWaitMs: 4_000,
      writerWaitMs: 100,
      hardwareAcceleration: "prefer-hardware",
    },
  }),
});

describe("render profile persistence", () => {
  it("writes a privacy-safe JSON profile beside the output", async () => {
    const writeText = vi.fn(async (_path: string, _contents: string) => {});
    const result = await persistRenderProfile({
      outputFolder: "D:/exports",
      outputFilename: "song.mp4",
      document,
    }, {
      joinPath: async (...parts) => parts.join("/"),
      writeText,
    });

    expect(result).toEqual({
      saved: true,
      path: "D:/exports/song.render-profile.json",
    });
    expect(writeText).toHaveBeenCalledTimes(1);
    const [, json] = writeText.mock.calls[0];
    expect(json).not.toContain(".mp3");
    expect(JSON.parse(json)).toMatchObject({ schemaVersion: 1, status: "cancelled" });
  });

  it("returns a failure result instead of throwing", async () => {
    const result = await persistRenderProfile({
      outputFolder: "D:/exports",
      outputFilename: "song.mp4",
      document,
    }, {
      joinPath: async (...parts) => parts.join("/"),
      writeText: async () => { throw new Error("disk full"); },
    });
    expect(result).toEqual({ saved: false, error: "disk full" });
  });
});
