import type {
  RenderBottleneck,
  RenderDiagnostics,
  RenderJobStatus,
} from "../../types";

export interface RenderTelemetrySnapshot {
  overlayDecodeMs: number;
  canvasDrawMs: number;
  encodeWaitMs: number;
  writerWaitMs: number;
  hardwareAcceleration: "prefer-hardware" | "no-preference";
}

export interface BuildRenderDiagnosticsInput {
  completedFrames: number;
  totalFrames: number;
  elapsedMs: number;
  telemetry: RenderTelemetrySnapshot;
}

function finiteNonNegative(value: number): number {
  return Number.isFinite(value) ? Math.max(0, value) : 0;
}

export function buildRenderDiagnostics({
  completedFrames,
  totalFrames,
  elapsedMs,
  telemetry,
}: BuildRenderDiagnosticsInput): RenderDiagnostics {
  const safeCompletedFrames = Math.max(0, Math.floor(finiteNonNegative(completedFrames)));
  const safeTotalFrames = Math.max(safeCompletedFrames, Math.floor(finiteNonNegative(totalFrames)));
  const safeElapsedMs = finiteNonNegative(elapsedMs);
  const overlayDecode = finiteNonNegative(telemetry.overlayDecodeMs);
  const canvasDraw = finiteNonNegative(telemetry.canvasDrawMs);
  const encodeWait = finiteNonNegative(telemetry.encodeWaitMs);
  const writerWait = finiteNonNegative(telemetry.writerWaitMs);
  const divisor = Math.max(1, safeCompletedFrames);
  const perFrameMs = {
    overlay: safeCompletedFrames === 0 ? 0 : overlayDecode / divisor,
    draw: safeCompletedFrames === 0 ? 0 : canvasDraw / divisor,
    encode: safeCompletedFrames === 0 ? 0 : Math.max(0, encodeWait - writerWait) / divisor,
    write: safeCompletedFrames === 0 ? 0 : writerWait / divisor,
  };
  const candidates: Array<[Exclude<RenderBottleneck, "unknown">, number]> = [
    ["overlay", perFrameMs.overlay],
    ["draw", perFrameMs.draw],
    ["encode", perFrameMs.encode],
    ["write", perFrameMs.write],
  ];
  const largest = candidates.reduce((best, candidate) => (
    candidate[1] > best[1] ? candidate : best
  ));
  const measuredPerFrameMs = candidates.reduce((sum, [, value]) => sum + value, 0);
  const phaseSharePercent = {
    overlay: measuredPerFrameMs > 0 ? (perFrameMs.overlay / measuredPerFrameMs) * 100 : 0,
    draw: measuredPerFrameMs > 0 ? (perFrameMs.draw / measuredPerFrameMs) * 100 : 0,
    encode: measuredPerFrameMs > 0 ? (perFrameMs.encode / measuredPerFrameMs) * 100 : 0,
    write: measuredPerFrameMs > 0 ? (perFrameMs.write / measuredPerFrameMs) * 100 : 0,
  };

  return {
    completedFrames: safeCompletedFrames,
    totalFrames: safeTotalFrames,
    elapsedMs: safeElapsedMs,
    effectiveFps: safeCompletedFrames > 0 && safeElapsedMs > 0
      ? safeCompletedFrames / (safeElapsedMs / 1000)
      : 0,
    cumulativeMs: { overlayDecode, canvasDraw, encodeWait, writerWait },
    perFrameMs,
    phaseSharePercent,
    hardwareAccelerationPreference: telemetry.hardwareAcceleration,
    bottleneck: safeCompletedFrames > 0 && largest[1] > 0 ? largest[0] : "unknown",
  };
}

export function formatRenderDiagnostics(diagnostics: RenderDiagnostics): string {
  const { perFrameMs } = diagnostics;
  const bottleneckShare = diagnostics.bottleneck === "unknown"
    ? 0
    : diagnostics.phaseSharePercent[diagnostics.bottleneck];
  return `${diagnostics.effectiveFps.toFixed(1)} fps | bottleneck: ${diagnostics.bottleneck}`
    + ` ${bottleneckShare.toFixed(0)}%`
    + ` | overlay ${perFrameMs.overlay.toFixed(1)}`
    + ` | draw ${perFrameMs.draw.toFixed(1)}`
    + ` | encode ${perFrameMs.encode.toFixed(1)}`
    + ` | write ${perFrameMs.write.toFixed(1)} ms/f`;
}

export function renderProfileFilename(outputFilename: string): string {
  const trimmed = outputFilename.trim();
  const withoutExtension = trimmed.replace(/\.[^./\\]+$/, "");
  return `${withoutExtension || "render"}.render-profile.json`;
}

export interface CreateRenderProfileDocumentInput {
  status: RenderJobStatus;
  generatedAt?: string;
  width: number;
  height: number;
  fps: number;
  durationSeconds: number;
  diagnostics?: RenderDiagnostics;
  error?: string;
}

export function createRenderProfileDocument({
  status,
  generatedAt = new Date().toISOString(),
  width,
  height,
  fps,
  durationSeconds,
  diagnostics,
  error,
}: CreateRenderProfileDocumentInput) {
  return {
    schemaVersion: 1 as const,
    generatedAt,
    status,
    video: {
      width,
      height,
      fps,
      durationSeconds,
      completedFrames: diagnostics?.completedFrames ?? 0,
      totalFrames: diagnostics?.totalFrames ?? Math.max(0, Math.ceil(durationSeconds * fps)),
    },
    diagnostics: diagnostics ?? null,
    ...(error ? { error } : {}),
  };
}
