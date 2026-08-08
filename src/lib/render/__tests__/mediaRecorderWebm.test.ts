import { describe, expect, it } from "vitest";
import {
  SerializedChunkWriter,
  normalizeWebmFilename,
  normalizeWebmFps,
  selectWebmMimeType,
  startRecorderThenPlayback,
  webmVideoBitrate,
} from "../mediaRecorderWebm";

describe("MediaRecorder WebM helpers", () => {
  it("normalizes every output name to WebM", () => {
    expect(normalizeWebmFilename("mix.mp4")).toBe("mix.webm");
    expect(normalizeWebmFilename("mix.WEBM")).toBe("mix.webm");
    expect(normalizeWebmFilename("mix")).toBe("mix.webm");
    expect(normalizeWebmFilename("  ")).toBe("output.webm");
  });

  it("prefers VP8 with Opus before the other WebM fallbacks", () => {
    expect(selectWebmMimeType((value) => value.includes("vp8"))).toBe(
      "video/webm;codecs=vp8,opus",
    );
    expect(selectWebmMimeType((value) => value.includes("vp9"))).toBe(
      "video/webm;codecs=vp9,opus",
    );
    expect(selectWebmMimeType((value) => value === "video/webm")).toBe(
      "video/webm",
    );
  });

  it("scales bitrate from the 30 fps resolution baseline", () => {
    expect(webmVideoBitrate("720p", 30)).toBe(6_000_000);
    expect(webmVideoBitrate("1080p", 30)).toBe(12_000_000);
    expect(webmVideoBitrate("1080p", 60)).toBe(24_000_000);
  });

  it("normalizes invalid persisted FPS before canvas capture", () => {
    expect(normalizeWebmFps(undefined)).toBe(30);
    expect(normalizeWebmFps(Number.NaN)).toBe(30);
    expect(normalizeWebmFps(0)).toBe(30);
    expect(normalizeWebmFps(120)).toBe(60);
  });

  it("starts playback only after MediaRecorder emits start", async () => {
    const events: string[] = [];
    let onStart!: () => void;
    const recorder = {
      addEventListener(_type: "start", listener: () => void) {
        onStart = listener;
      },
      start(timeslice?: number) {
        events.push(`recorder-${timeslice}`);
      },
    };

    const started = startRecorderThenPlayback(recorder, async () => {
      events.push("playback");
    });
    expect(events).toEqual(["recorder-1000"]);
    onStart();
    await started;
    expect(events).toEqual(["recorder-1000", "playback"]);
  });
});

describe("SerializedChunkWriter", () => {
  it("writes asynchronous Blob chunks in event order and closes last", async () => {
    const events: string[] = [];
    const writes: number[][] = [];
    let releaseFirstWrite!: () => void;
    const firstWriteBlocked = new Promise<void>((resolve) => {
      releaseFirstWrite = resolve;
    });
    let writeCount = 0;
    const writer = new SerializedChunkWriter({
      async write(bytes) {
        writeCount += 1;
        if (writeCount === 1) await firstWriteBlocked;
        writes.push([...bytes]);
        events.push(`write-${writeCount}`);
        return bytes.byteLength;
      },
      async close() {
        events.push("close");
      },
    });

    writer.enqueue(new Blob([new Uint8Array([1, 2])]));
    writer.enqueue(new Blob([new Uint8Array([3])]));
    const closing = writer.close();
    releaseFirstWrite();
    await closing;

    expect(writes).toEqual([[1, 2], [3]]);
    expect(events).toEqual(["write-1", "write-2", "close"]);
  });

  it("continues partial writes until a chunk is complete", async () => {
    const writes: number[][] = [];
    const writer = new SerializedChunkWriter({
      async write(bytes) {
        writes.push([...bytes]);
        return Math.min(1, bytes.byteLength);
      },
      async close() {},
    });

    writer.enqueue(new Blob([new Uint8Array([4, 5, 6])]));
    await writer.close();

    expect(writes).toEqual([[4, 5, 6], [5, 6], [6]]);
  });

  it("closes the sink and rejects when a write makes no progress", async () => {
    let closed = false;
    const writer = new SerializedChunkWriter({
      async write() {
        return 0;
      },
      async close() {
        closed = true;
      },
    });

    writer.enqueue(new Blob([new Uint8Array([1])]));
    await expect(writer.close()).rejects.toThrow("tidak membuat progres");
    expect(closed).toBe(true);
  });
});
