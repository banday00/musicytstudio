export type WebmResolution = "720p" | "1080p";

export const WEBM_AUDIO_BITRATE = 192_000;

const WEBM_MIME_TYPES = [
  "video/webm;codecs=vp8,opus",
  "video/webm;codecs=vp9,opus",
  "video/webm",
] as const;

export function normalizeWebmFilename(filename: string): string {
  const trimmed = filename.trim();
  if (!trimmed) return "output.webm";
  return `${trimmed.replace(/\.[^./\\]+$/, "")}.webm`;
}

export function selectWebmMimeType(
  isSupported: (mimeType: string) => boolean = (mimeType) => (
    MediaRecorder.isTypeSupported(mimeType)
  ),
): string {
  return WEBM_MIME_TYPES.find(isSupported) ?? "video/webm";
}

export function webmVideoBitrate(
  resolution: WebmResolution,
  fps: number,
): number {
  const baseline = resolution === "720p" ? 6_000_000 : 12_000_000;
  const safeFps = Number.isFinite(fps) && fps > 0 ? fps : 30;
  return Math.round(baseline * safeFps / 30);
}

export function normalizeWebmFps(value: unknown): number {
  const fps = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(fps) || fps <= 0) return 30;
  return Math.min(60, Math.max(1, fps));
}

export interface StartableRecorder {
  addEventListener(
    type: "start",
    listener: () => void,
    options?: AddEventListenerOptions,
  ): void;
  start(timeslice?: number): void;
}

export function startRecorderThenPlayback(
  recorder: StartableRecorder,
  startPlayback: () => void | Promise<void>,
  timeslice = 1000,
): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    recorder.addEventListener("start", () => {
      Promise.resolve(startPlayback()).then(resolve, reject);
    }, { once: true });
    recorder.start(timeslice);
  });
}

export interface BinaryChunkSink {
  write(bytes: Uint8Array): Promise<number>;
  close(): Promise<void>;
}

async function writeFully(
  sink: BinaryChunkSink,
  bytes: Uint8Array,
): Promise<void> {
  let offset = 0;
  while (offset < bytes.byteLength) {
    const remaining = bytes.subarray(offset);
    const written = await sink.write(remaining);
    if (!Number.isInteger(written) || written <= 0 || written > remaining.byteLength) {
      throw new Error(
        `Penulisan WebM tidak membuat progres (${written}/${remaining.byteLength} bytes).`,
      );
    }
    offset += written;
  }
}

export class SerializedChunkWriter {
  private pending: Promise<void> = Promise.resolve();
  private isClosed = false;

  constructor(private readonly sink: BinaryChunkSink) {}

  enqueue(blob: Blob): Promise<void> {
    if (this.isClosed) {
      throw new Error("Writer WebM sudah ditutup.");
    }
    this.pending = this.pending.then(async () => {
      const bytes = new Uint8Array(await blob.arrayBuffer());
      if (bytes.byteLength > 0) await writeFully(this.sink, bytes);
    });
    return this.pending;
  }

  async close(): Promise<void> {
    if (this.isClosed) return this.pending;
    this.isClosed = true;

    let writeError: unknown;
    try {
      await this.pending;
    } catch (error) {
      writeError = error;
    }

    let closeError: unknown;
    try {
      await this.sink.close();
    } catch (error) {
      closeError = error;
    }

    if (writeError) throw writeError;
    if (closeError) throw closeError;
  }
}
