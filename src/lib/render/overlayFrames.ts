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
