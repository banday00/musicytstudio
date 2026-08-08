import { describe, expect, it } from "vitest";
import type { RenderDiagnostics, RenderJob, RenderProgress } from "../../types";
import { mergeRenderJobProgress } from "../useProjectStore";

const diagnostics: RenderDiagnostics = {
  completedFrames: 10,
  totalFrames: 100,
  elapsedMs: 2_000,
  effectiveFps: 5,
  cumulativeMs: { overlayDecode: 100, canvasDraw: 300, encodeWait: 1_500, writerWait: 200 },
  perFrameMs: { overlay: 10, draw: 30, encode: 130, write: 20 },
  phaseSharePercent: { overlay: 5.26, draw: 15.79, encode: 68.42, write: 10.53 },
  hardwareAccelerationPreference: "prefer-hardware",
  bottleneck: "encode",
};

const job: RenderJob = {
  id: "job-1",
  name: "song.mp4",
  status: "rendering",
  progress: 20,
  etaSeconds: 10,
  currentTimeMs: 2_000,
  totalDurationMs: 10_000,
  message: "rendering",
  createdAt: 1,
  diagnostics,
};

function progress(overrides: Partial<RenderProgress> = {}): RenderProgress {
  return {
    job_id: "job-1",
    progress: 100,
    status: "done",
    eta_seconds: 0,
    current_time_ms: 10_000,
    total_duration_ms: 10_000,
    message: "done",
    ...overrides,
  };
}

describe("render job progress", () => {
  it("retains diagnostics when a final update omits them", () => {
    expect(mergeRenderJobProgress(job, progress()).diagnostics).toBe(diagnostics);
  });

  it("replaces diagnostics when a newer snapshot arrives", () => {
    const next = { ...diagnostics, completedFrames: 20 };
    expect(mergeRenderJobProgress(job, progress({ diagnostics: next })).diagnostics).toBe(next);
  });
});
