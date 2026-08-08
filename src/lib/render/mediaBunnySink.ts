import { SeekMode, type FileHandle } from "@tauri-apps/plugin-fs";
import { StreamTarget, type StreamTargetChunk } from "mediabunny";

export type SeekableBinaryFile = Pick<FileHandle, "seek" | "write">;

export function createPositionalWritable(
  file: SeekableBinaryFile,
): WritableStream<StreamTargetChunk> {
  return new WritableStream<StreamTargetChunk>({
    async write(chunk) {
      if (chunk.type !== "write") return;
      await file.seek(chunk.position, SeekMode.Start);
      const bytesWritten = await file.write(chunk.data);
      if (bytesWritten !== chunk.data.byteLength) {
        throw new Error(
          `Penulisan video tidak lengkap pada posisi ${chunk.position}: `
          + `${bytesWritten}/${chunk.data.byteLength} bytes`,
        );
      }
    },
  }, new CountQueuingStrategy({ highWaterMark: 1 }));
}

export function createMediaBunnyStreamTarget(
  file: SeekableBinaryFile,
): StreamTarget {
  return new StreamTarget(createPositionalWritable(file), {
    chunked: true,
    chunkSize: 8 * 1024 * 1024,
  });
}
