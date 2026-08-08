import { describe, expect, it, vi } from "vitest";
import { createPositionalWritable } from "../mediaBunnySink";

describe("MediaBunny positional sink", () => {
  it("preserves chunk positions", async () => {
    const write = vi.fn().mockResolvedValue(undefined);
    const stream = createPositionalWritable("job-1", write);
    const writer = stream.getWriter();
    await writer.write({
      type: "write",
      data: new Uint8Array([1, 2]),
      position: 99,
    });
    await writer.close();
    expect(write).toHaveBeenCalledWith("job-1", 99, new Uint8Array([1, 2]));
  });

  it("applies backpressure by awaiting writes in order", async () => {
    const calls: number[] = [];
    const stream = createPositionalWritable("job-1", async (_jobId, position) => {
      await Promise.resolve();
      calls.push(position);
    });
    const writer = stream.getWriter();
    await writer.write({ type: "write", data: new Uint8Array([1]), position: 20 });
    await writer.write({ type: "write", data: new Uint8Array([2]), position: 10 });
    expect(calls).toEqual([20, 10]);
  });
});
