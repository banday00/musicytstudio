import {
  ALL_FORMATS,
  Input,
  UrlSource,
  VideoSampleSink,
  type VideoSample,
} from "mediabunny";
import type { OverlayDrawableFrame, OverlaySegment } from "./types";

export interface LocatedOverlayFrame {
  path: string;
  sourceTime: number;
  segmentIndex: number;
}

export function locateOverlayFrame(
  segments: OverlaySegment[],
  compositionTime: number,
): LocatedOverlayFrame | null {
  if (!Number.isFinite(compositionTime) || compositionTime < 0) return null;

  for (let segmentIndex = 0; segmentIndex < segments.length; segmentIndex += 1) {
    const segment = segments[segmentIndex];
    if (compositionTime < segment.start || compositionTime >= segment.end) continue;
    const compositionOffset = compositionTime - segment.start;
    return {
      path: segment.path,
      sourceTime: Math.max(0, Math.min(segment.sourceDuration, compositionOffset)),
      segmentIndex,
    };
  }

  return null;
}

export interface OverlayFrameProvider {
  getFrame(compositionTime: number): Promise<OverlayDrawableFrame | null>;
  close(): Promise<void>;
}

export interface SequentialOverlaySampleSource {
  samplesAtTimestamps(timestamps: number[]): AsyncIterable<VideoSample | null>;
  close(): Promise<void>;
}

export type SequentialOverlaySampleSourceFactory = (
  path: string,
  resolvedUrl: string,
) => Promise<SequentialOverlaySampleSource>;

async function createMediaBunnySequentialSource(
  path: string,
  resolvedUrl: string,
): Promise<SequentialOverlaySampleSource> {
  const input = new Input({ formats: ALL_FORMATS, source: new UrlSource(resolvedUrl) });
  const track = await input.getPrimaryVideoTrack();
  if (!track) {
    input.dispose();
    throw new Error(`File tidak memiliki track video: ${path}`);
  }
  const sink = new VideoSampleSink(track, { hardwareAcceleration: "no-preference" });
  return {
    samplesAtTimestamps: (timestamps) => sink.samplesAtTimestamps(timestamps),
    close: async () => input.dispose(),
  };
}

export class MediaBunnySequentialOverlayFrameProvider {
  private activeSource: SequentialOverlaySampleSource | null = null;
  private closed = false;

  constructor(
    private readonly segments: OverlaySegment[],
    private readonly resolveUrl: (path: string) => string,
    private readonly createSource: SequentialOverlaySampleSourceFactory = createMediaBunnySequentialSource,
  ) {}

  async *framesAtCompositionTimestamps(
    timestamps: Iterable<number>,
  ): AsyncGenerator<OverlayDrawableFrame | null> {
    const requests = Array.from(timestamps, (compositionTime) => ({
      compositionTime,
      located: locateOverlayFrame(this.segments, compositionTime),
    }));

    let index = 0;
    while (index < requests.length && !this.closed) {
      const current = requests[index];
      if (!current.located) {
        yield null;
        index += 1;
        continue;
      }

      const segmentIndex = current.located.segmentIndex;
      const sourceTimes: number[] = [];
      let groupEnd = index;
      while (
        groupEnd < requests.length
        && requests[groupEnd].located?.segmentIndex === segmentIndex
      ) {
        sourceTimes.push(requests[groupEnd].located!.sourceTime);
        groupEnd += 1;
      }

      const source = await this.createSource(
        current.located.path,
        this.resolveUrl(current.located.path),
      );
      this.activeSource = source;
      let yielded = 0;
      try {
        for await (const sample of source.samplesAtTimestamps(sourceTimes)) {
          if (this.closed) {
            sample?.close();
            break;
          }
          yielded += 1;
          yield sample ? adaptVideoSample(sample) : null;
        }
        while (!this.closed && yielded < sourceTimes.length) {
          yielded += 1;
          yield null;
        }
      } finally {
        if (this.activeSource === source) {
          this.activeSource = null;
          await source.close();
        }
      }
      index = groupEnd;
    }
  }

  async close(): Promise<void> {
    this.closed = true;
    const source = this.activeSource;
    this.activeSource = null;
    await source?.close();
  }
}

export async function buildOverlaySegments(
  paths: string[],
  compositionDuration: number,
  resolveUrl: (path: string) => string,
): Promise<OverlaySegment[]> {
  if (paths.length === 0 || compositionDuration <= 0) return [];
  const sources: Array<{ path: string; duration: number }> = [];
  for (const path of paths) {
    const input = new Input({ formats: ALL_FORMATS, source: new UrlSource(resolveUrl(path)) });
    try {
      const track = await input.getPrimaryVideoTrack();
      if (!track) throw new Error(`File tidak memiliki track video: ${path}`);
      const duration = await input.computeDuration();
      if (Number.isFinite(duration) && duration > 0) sources.push({ path, duration });
    } finally {
      input.dispose();
    }
  }
  if (sources.length === 0) return [];

  const segments: OverlaySegment[] = [];
  let cursor = 0;
  let sourceIndex = 0;
  while (cursor < compositionDuration) {
    const source = sources[sourceIndex % sources.length];
    const end = Math.min(compositionDuration, cursor + source.duration);
    segments.push({
      path: source.path,
      start: cursor,
      end,
      sourceDuration: source.duration,
    });
    cursor = end;
    sourceIndex += 1;
  }
  return segments;
}

export class MediaBunnyOverlayFrameProvider implements OverlayFrameProvider {
  private input: Input<UrlSource> | null = null;
  private sink: VideoSampleSink | null = null;
  private activePath: string | null = null;
  private closed = false;

  constructor(
    private readonly segments: OverlaySegment[],
    private readonly resolveUrl: (path: string) => string,
  ) {}

  async getFrame(compositionTime: number): Promise<OverlayDrawableFrame | null> {
    if (this.closed) return null;
    const located = locateOverlayFrame(this.segments, compositionTime);
    if (!located) return null;

    try {
      await this.ensureSink(located.path);
      const sample = await this.sink?.getSample(located.sourceTime);
      return sample ? adaptVideoSample(sample) : null;
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      throw new Error(
        `Video overlay tidak dapat dibaca secara seek/range (${located.path}). `
        + `Pastikan format didukung WebCodecs dan URL aset Tauri menerima range request. ${detail}`,
      );
    }
  }

  async close(): Promise<void> {
    this.closed = true;
    this.sink = null;
    this.activePath = null;
    this.input?.dispose();
    this.input = null;
  }

  private async ensureSink(path: string): Promise<void> {
    if (path === this.activePath && this.sink) return;

    this.input?.dispose();
    this.input = new Input({
      formats: ALL_FORMATS,
      source: new UrlSource(this.resolveUrl(path)),
    });
    const track = await this.input.getPrimaryVideoTrack();
    if (!track) {
      this.input.dispose();
      this.input = null;
      throw new Error("File tidak memiliki track video.");
    }
    this.sink = new VideoSampleSink(track, { hardwareAcceleration: "no-preference" });
    this.activePath = path;
  }
}

function adaptVideoSample(sample: VideoSample): OverlayDrawableFrame {
  let isClosed = false;
  return {
    displayWidth: sample.displayWidth,
    displayHeight: sample.displayHeight,
    draw: (ctx, dx, dy, dw, dh) => {
      if (!isClosed) sample.draw(ctx, dx, dy, dw, dh);
    },
    close: () => {
      if (isClosed) return;
      isClosed = true;
      sample.close();
    },
  };
}
