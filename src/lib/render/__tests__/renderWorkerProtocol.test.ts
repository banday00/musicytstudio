import { describe, expect, it } from "vitest";
import { isRenderWorkerChunk, type RenderWorkerOutputMessage } from "../renderWorkerProtocol";

describe("render worker protocol", () => {
  it("identifies transferable positional chunks", () => {
    const message: RenderWorkerOutputMessage = {
      type: "chunk",
      chunkId: 7,
      position: 1024,
      data: new Uint8Array([1, 2, 3]).buffer,
    };
    expect(isRenderWorkerChunk(message)).toBe(true);
    if (isRenderWorkerChunk(message)) {
      expect(message.position).toBe(1024);
      expect(Array.from(new Uint8Array(message.data))).toEqual([1, 2, 3]);
    }
  });

  it("does not confuse progress with file chunks", () => {
    const message: RenderWorkerOutputMessage = {
      type: "progress",
      completedFrames: 10,
      totalFrames: 100,
      encodeFps: 12.5,
      elapsedRenderMs: 800,
      hardwareAcceleration: "prefer-hardware",
      telemetry: {
        overlayDecodeMs: 100,
        canvasDrawMs: 300,
        encodeWaitMs: 1_500,
        writerWaitMs: 200,
        hardwareAcceleration: "prefer-hardware",
      },
    };
    expect(isRenderWorkerChunk(message)).toBe(false);
    if (message.type === "progress") {
      expect(message.elapsedRenderMs).toBe(800);
      expect(message.telemetry.canvasDrawMs).toBe(300);
    }
  });
});
