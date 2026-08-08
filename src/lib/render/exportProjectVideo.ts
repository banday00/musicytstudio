import { convertFileSrc } from "@tauri-apps/api/core";
import { open, type FileHandle } from "@tauri-apps/plugin-fs";
import {
  CanvasSource,
  Mp4OutputFormat,
  Output,
  canEncodeVideo,
} from "mediabunny";
import {
  abortEncodedVideo,
  finishEncodedVideo,
  initEncodedVideo,
  muxRenderOutput,
  prepareRenderAudio,
} from "../tauri";
import { mixAudioBufferToMono } from "./audioFeatures";
import { getCachedAudioFeatureTimeline } from "./audioFeatureTimeline";
import { createMediaBunnyStreamTarget } from "./mediaBunnySink";
import {
  MediaBunnySequentialOverlayFrameProvider,
  buildOverlaySegments,
} from "./overlayFrames";
import type { AudioFrameFeatures, RenderSnapshot } from "./types";
import { renderFrame, type RenderAsset } from "./visualRenderer";
import { canRunRenderWorker, runRenderWorker } from "./renderWorkerClient";
import { buildRenderDiagnostics } from "./renderProfiler";
import type { RenderDiagnostics } from "../../types";

export type ExportPhase = "analysis" | "video" | "audio" | "mux";

export interface ExportProgress {
  phase: ExportPhase;
  progress: number;
  completedFrames?: number;
  totalFrames?: number;
  message: string;
  diagnostics?: RenderDiagnostics;
}

export interface ExportProjectVideoOptions {
  signal?: AbortSignal;
  onProgress?: (progress: ExportProgress) => void;
}

const EMPTY_FEATURES: AudioFrameFeatures = {
  spectrum: new Uint8Array(64),
  waveform: new Uint8Array(256).fill(128),
  bass: 0,
  mid: 0,
  high: 0,
  beatEnvelope: 0,
};

function assertNotCancelled(signal?: AbortSignal): void {
  if (signal?.aborted) throw new DOMException("Render dibatalkan", "AbortError");
}

type LoadedRenderAsset = RenderAsset & { source: ImageBitmap; close(): void };

async function loadRenderAsset(path: string | null): Promise<LoadedRenderAsset | null> {
  if (!path) return null;
  const response = await fetch(convertFileSrc(path));
  if (!response.ok) throw new Error(`Gagal membaca aset gambar: ${path}`);
  const bitmap = await createImageBitmap(await response.blob());
  return {
    source: bitmap,
    width: bitmap.width,
    height: bitmap.height,
    close: () => bitmap.close(),
  };
}

function bitrateFor(width: number, fps: number): number {
  const scale = width >= 3840 ? 35_000_000 : width >= 1920 ? 14_000_000 : 8_000_000;
  return Math.round(scale * Math.max(1, fps / 30));
}

export async function exportProjectVideo(
  frozenSnapshot: RenderSnapshot,
  options: ExportProjectVideoOptions = {},
): Promise<string> {
  const snapshot: RenderSnapshot = {
    ...frozenSnapshot,
    tracks: frozenSnapshot.tracks.map((track) => ({ ...track })),
    settings: structuredClone(frozenSnapshot.settings),
    overlaySegments: frozenSnapshot.overlaySegments.map((segment) => ({ ...segment })),
  };
  const { signal, onProgress } = options;
  let output: Output | null = null;
  let encodedVideoFile: FileHandle | null = null;
  let overlayProvider: MediaBunnySequentialOverlayFrameProvider | null = null;
  const assets: Array<LoadedRenderAsset | null> = [];
  let audioContext: AudioContext | null = null;

  try {
    assertNotCancelled(signal);
    if (!("VideoEncoder" in globalThis)) {
      throw new Error("WebCodecs VideoEncoder tidak tersedia pada WebView ini. Perbarui WebView2.");
    }
    const bitrate = bitrateFor(snapshot.width, snapshot.fps);
    const supported = await canEncodeVideo("avc", {
      width: snapshot.width,
      height: snapshot.height,
      bitrate,
      hardwareAcceleration: "no-preference",
    });
    if (!supported) {
      throw new Error(`Encoder H.264 WebCodecs tidak mendukung ${snapshot.width}x${snapshot.height}.`);
    }

    const encodedVideoPath = await initEncodedVideo(snapshot.jobId);
    encodedVideoFile = await open(encodedVideoPath, { write: true, truncate: false });
    const analysisStartedAt = performance.now();
    onProgress?.({ phase: "analysis", progress: 1, message: "Menganalisis audio di worker..." });
    audioContext = new AudioContext();
    const features = await getCachedAudioFeatureTimeline(
      snapshot.tracks,
      snapshot.fps,
      async (path) => {
        assertNotCancelled(signal);
        const response = await fetch(convertFileSrc(path));
        if (!response.ok) throw new Error(`Gagal membaca audio: ${path}`);
        const decoded = await audioContext!.decodeAudioData(await response.arrayBuffer());
        return { samples: mixAudioBufferToMono(decoded), sampleRate: decoded.sampleRate };
      },
      (completed, total) => onProgress?.({
        phase: "analysis",
        progress: 1 + (completed / Math.max(1, total)) * 9,
        message: `Analisis audio ${completed}/${total}`,
      }),
    );
    await audioContext.close();
    audioContext = null;
    const analysisMs = performance.now() - analysisStartedAt;
    assertNotCancelled(signal);

    if (snapshot.overlaySegments.length === 0 && snapshot.settings.overlayVideos.length > 0) {
      snapshot.overlaySegments = await buildOverlaySegments(
        snapshot.settings.overlayVideos,
        snapshot.duration,
        convertFileSrc,
      );
    }
    const [background, overlayGraphic, centerLogo] = await Promise.all([
      loadRenderAsset(snapshot.settings.backgroundImage),
      loadRenderAsset(snapshot.settings.overlayImage),
      loadRenderAsset(snapshot.settings.centerLogo),
    ]);
    assets.push(background, overlayGraphic, centerLogo);

    if (canRunRenderWorker()) {
      const overlayUrls = Object.fromEntries(
        snapshot.overlaySegments.map(({ path }) => [path, convertFileSrc(path)]),
      );
      const telemetry = await runRenderWorker({
        snapshot,
        bitrate,
        features,
        file: encodedVideoFile,
        assets: {
          background: background
            ? { bitmap: background.source, width: background.width, height: background.height }
            : null,
          overlayGraphic: overlayGraphic
            ? { bitmap: overlayGraphic.source, width: overlayGraphic.width, height: overlayGraphic.height }
            : null,
          centerLogo: centerLogo
            ? { bitmap: centerLogo.source, width: centerLogo.width, height: centerLogo.height }
            : null,
        },
        overlayUrls,
        signal,
        onProgress: (
          completedFrames,
          totalFrames,
          encodeFps,
          elapsedRenderMs,
          acceleration,
          workerTelemetry,
        ) => {
          const diagnostics = buildRenderDiagnostics({
            completedFrames,
            totalFrames,
            elapsedMs: elapsedRenderMs,
            telemetry: workerTelemetry,
          });
          onProgress?.({
            phase: "video",
            progress: 10 + (completedFrames / totalFrames) * 75,
            completedFrames,
            totalFrames,
            message: `Render worker ${completedFrames}/${totalFrames} `
              + `(${encodeFps.toFixed(1)} fps, hardware requested: ${acceleration})`,
            diagnostics,
          });
        },
      });
      onProgress?.({
        phase: "video",
        progress: 85,
        message: `Video selesai: analisis ${(analysisMs / 1000).toFixed(1)}s, `
          + `draw ${(telemetry.canvasDrawMs / 1000).toFixed(1)}s, `
          + `encode ${(telemetry.encodeWaitMs / 1000).toFixed(1)}s, `
          + `write ${(telemetry.writerWaitMs / 1000).toFixed(1)}s`,
      });
    } else {
      overlayProvider = new MediaBunnySequentialOverlayFrameProvider(
        snapshot.overlaySegments,
        convertFileSrc,
      );
      const canvas = typeof OffscreenCanvas !== "undefined"
        ? new OffscreenCanvas(snapshot.width, snapshot.height)
        : Object.assign(document.createElement("canvas"), { width: snapshot.width, height: snapshot.height });
      const ctx = canvas.getContext("2d", { alpha: false });
      if (!ctx || !("fillRect" in ctx)) throw new Error("Canvas 2D tidak tersedia untuk export.");

      const target = createMediaBunnyStreamTarget(encodedVideoFile);
      output = new Output({ format: new Mp4OutputFormat({ fastStart: false }), target });
      const source = new CanvasSource(canvas, {
        codec: "avc",
        bitrate,
        keyFrameInterval: 2,
        hardwareAcceleration: "no-preference",
        latencyMode: "quality",
      });
      output.addVideoTrack(source, { frameRate: snapshot.fps });
      await output.start();

      const totalFrames = Math.max(1, Math.ceil(snapshot.duration * snapshot.fps));
      const frameDuration = 1 / snapshot.fps;
      const startedAt = performance.now();
      const compositionTimes = Array.from(
        { length: totalFrames },
        (_, frameIndex) => frameIndex * frameDuration,
      );
      const overlayFrames = overlayProvider.framesAtCompositionTimestamps(compositionTimes);
      try {
        for (let frameIndex = 0; frameIndex < totalFrames; frameIndex += 1) {
          assertNotCancelled(signal);
          const compositionTime = frameIndex * frameDuration;
          const overlayFrame = (await overlayFrames.next()).value ?? null;
          try {
            renderFrame({
              ctx,
              snapshot,
              frameIndex,
              features: features[frameIndex] ?? EMPTY_FEATURES,
              background,
              overlayGraphic,
              centerLogo,
              overlayVideoFrame: overlayFrame,
            });
            await source.add(compositionTime, frameDuration);
          } finally {
            overlayFrame?.close();
          }
          if (frameIndex % Math.max(1, Math.round(snapshot.fps / 4)) === 0 || frameIndex + 1 === totalFrames) {
            const elapsed = Math.max(0.001, (performance.now() - startedAt) / 1000);
            const encodeFps = (frameIndex + 1) / elapsed;
            onProgress?.({
              phase: "video",
              progress: 10 + ((frameIndex + 1) / totalFrames) * 75,
              completedFrames: frameIndex + 1,
              totalFrames,
              message: `Render fallback ${frameIndex + 1}/${totalFrames} (${encodeFps.toFixed(1)} fps)`,
            });
          }
        }
      } finally {
        await overlayFrames.return(undefined);
      }
      await output.finalize();
      output = null;
    }
    await encodedVideoFile.close();
    encodedVideoFile = null;
    await finishEncodedVideo(snapshot.jobId);

    onProgress?.({ phase: "audio", progress: 88, message: "Menyiapkan audio AAC..." });
    const audioPath = await prepareRenderAudio(
      snapshot.jobId,
      snapshot.tracks,
      snapshot.settings.eqBands,
      snapshot.duration,
    );
    assertNotCancelled(signal);
    onProgress?.({ phase: "mux", progress: 96, message: "Menggabungkan video dan audio tanpa encode ulang..." });
    return await muxRenderOutput({
      jobId: snapshot.jobId,
      audioPath,
      outputFolder: snapshot.settings.outputFolder,
      outputFilename: snapshot.settings.outputFilename,
      width: snapshot.width,
      height: snapshot.height,
      fps: snapshot.fps,
      duration: snapshot.duration,
    });
  } catch (error) {
    if (output && output.state !== "finalized" && output.state !== "canceled") {
      await output.cancel().catch(() => {});
    }
    await encodedVideoFile?.close().catch(() => {});
    encodedVideoFile = null;
    await abortEncodedVideo(snapshot.jobId).catch(() => {});
    throw error;
  } finally {
    await overlayProvider?.close().catch(() => {});
    for (const asset of assets) {
      try { asset?.close(); } catch { /* transferred ImageBitmap */ }
    }
    if (audioContext && audioContext.state !== "closed") await audioContext.close().catch(() => {});
    await encodedVideoFile?.close().catch(() => {});
  }
}
