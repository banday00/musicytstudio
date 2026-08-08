import { describe, expect, it, vi } from "vitest";
import { createPositionalWritable } from "../mediaBunnySink";

describe("MediaBunny positional sink", () => {
  it("seeks and writes the original Uint8Array", async () => {
    const calls: Array<[string, number | Uint8Array]> = [];
    const file = {
      seek: vi.fn(async (position: number) => {
        calls.push(["seek", position]);
        return position;
      }),
      write: vi.fn(async (data: Uint8Array) => {
        calls.push(["write", data]);
        return data.byteLength;
      }),
    };
    const stream = createPositionalWritable(file);
    const writer = stream.getWriter();
    const data = new Uint8Array([1, 2]);
    await writer.write({
      type: "write",
      data,
      position: 99,
    });
    await writer.close();
    expect(calls).toEqual([["seek", 99], ["write", data]]);
    expect(file.write).toHaveBeenCalledWith(data);
  });

  it("applies backpressure by awaiting writes in order", async () => {
    const calls: number[] = [];
    let currentPosition = 0;
    const stream = createPositionalWritable({
      seek: async (position) => {
        currentPosition = position;
        return position;
      },
      write: async (data) => {
        await Promise.resolve();
        calls.push(currentPosition);
        return data.byteLength;
      },
    });
    const writer = stream.getWriter();
    await writer.write({ type: "write", data: new Uint8Array([1]), position: 20 });
    await writer.write({ type: "write", data: new Uint8Array([2]), position: 10 });
    expect(calls).toEqual([20, 10]);
  });

  it("rejects partial writes", async () => {
    const stream = createPositionalWritable({
      seek: async (position) => position,
      write: async () => 1,
    });
    const writer = stream.getWriter();
    await expect(writer.write({
      type: "write",
      data: new Uint8Array([1, 2]),
      position: 0,
    })).rejects.toThrow("1/2 bytes");
  });
});
