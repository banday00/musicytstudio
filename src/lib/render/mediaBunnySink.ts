import { StreamTarget, type StreamTargetChunk } from "mediabunny";
import { writeEncodedVideoChunk } from "../tauri";

export type PositionalChunkWriter = (
  jobId: string,
  position: number,
  data: Uint8Array,
) => Promise<void>;

export function createPositionalWritable(
  jobId: string,
  write: PositionalChunkWriter = writeEncodedVideoChunk,
): WritableStream<StreamTargetChunk> {
  return new WritableStream<StreamTargetChunk>({
    async write(chunk) {
      if (chunk.type !== "write") return;
      await write(jobId, chunk.position, chunk.data);
    },
  }, new CountQueuingStrategy({ highWaterMark: 1 }));
}

export function createMediaBunnyStreamTarget(
  jobId: string,
  write: PositionalChunkWriter = writeEncodedVideoChunk,
): StreamTarget {
  return new StreamTarget(createPositionalWritable(jobId, write), {
    chunked: true,
    chunkSize: 8 * 1024 * 1024,
  });
}
