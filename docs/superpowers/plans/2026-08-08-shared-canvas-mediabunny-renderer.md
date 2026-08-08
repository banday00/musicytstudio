# Shared Canvas + MediaBunny Renderer Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace real-time WebM screen recording with a deterministic shared Canvas renderer that previews and exports the same frames, encodes H.264 through MediaBunny, and stream-copy muxes AAC audio through FFmpeg.

**Architecture:** Extract time, seeded animation, audio features, and Canvas drawing from `PreviewPlayer` into focused pure modules. Preview and an export worker both call the same renderer; MediaBunny writes video-only MP4 through a chunked positional sink, while Rust prepares AAC and performs final `-c copy` muxing.

**Tech Stack:** React 19, TypeScript 5.8, Vite 7, Tauri 2, Rust, MediaBunny, WebCodecs, OffscreenCanvas, FFmpeg/FFprobe, Vitest.

---

## Scope and working-tree constraint

The current worktree contains pre-existing user changes in the same render files this plan must modify. Preserve those changes. Do not stage or commit implementation files unless the user explicitly authorizes committing the combined state. Use `git diff --check`, focused tests, builds, and source diffs as checkpoints instead of automatic implementation commits.

## File map

### New frontend files

- `src/lib/render/types.ts`: immutable render snapshot, frame inputs, audio features, and asset interfaces.
- `src/lib/render/timeline.ts`: frame/time conversion, playlist mapping, stable visual seed, and overlay segments.
- `src/lib/render/audioFeatures.ts`: deterministic PCM-to-feature analysis.
- `src/lib/render/particles.ts`: deterministic particle drawing.
- `src/lib/render/visualizers.ts`: waveform, bars, circular, and orb drawing.
- `src/lib/render/visualRenderer.ts`: shared composition entry point.
- `src/lib/render/overlayFrames.ts`: MediaBunny overlay timeline decoding shared by preview and export.
- `src/lib/render/mediaBunnySink.ts`: MediaBunny `StreamTarget` adapter to positional Tauri writes.
- `src/lib/render/exportProjectVideo.ts`: export orchestration and progress mapping.
- `src/lib/render/render.worker.ts`: OffscreenCanvas + MediaBunny frame loop.
- `src/lib/render/__tests__/*.test.ts`: deterministic unit and parity-contract tests.

### Modified frontend files

- `package.json`, `package-lock.json`: MediaBunny and Vitest.
- `src/types.ts`: persisted `visualSeed` and export phase types.
- `src/store/useProjectStore.ts`: seed migration and export state.
- `src/components/preview/PreviewPlayer.tsx`: consume the shared renderer.
- `src/components/render/RenderSettings.tsx`: start deterministic export.
- `src/components/render/RenderQueue.tsx`: cancel the new job path.
- `src/App.tsx`: phase-neutral render modal text.
- `src/lib/tauri.ts`: positional-file, audio-preparation, mux, probe, and cancellation commands.

### Modified Rust files

- `src-tauri/src/commands/render.rs`: job-scoped temporary video files, audio preparation, stream-copy mux, codec/process errors, cleanup.
- `src-tauri/src/lib.rs`: register new commands.

### Removed after replacement verification

- `src/lib/canvasExporter.ts`: JPEG-per-frame IPC exporter.
- Real-time MediaRecorder-specific code in `PreviewPlayer.tsx`.
- Obsolete WebM append/finalize commands after no callers remain.

---

### Task 1: Add MediaBunny and a TypeScript test harness

**Files:**
- Modify: `package.json`
- Modify: `package-lock.json`
- Create: `src/lib/render/__tests__/smoke.test.ts`

- [ ] **Step 1: Install runtime and test dependencies**

Run:

```powershell
npm install mediabunny
npm install --save-dev vitest
```

Expected: `package.json` contains `mediabunny` under dependencies and `vitest` under devDependencies.

- [ ] **Step 2: Add the test script**

Add to `package.json` scripts:

```json
"test": "vitest run"
```

- [ ] **Step 3: Write the initial smoke test**

```ts
import { describe, expect, it } from "vitest";

describe("render test harness", () => {
  it("runs TypeScript tests", () => {
    expect(30 * 2).toBe(60);
  });
});
```

- [ ] **Step 4: Run the test and build**

Run:

```powershell
npm test
npm run build
```

Expected: one passing test and a successful Vite production build.

---

### Task 2: Create deterministic timeline and render snapshot primitives

**Files:**
- Create: `src/lib/render/types.ts`
- Create: `src/lib/render/timeline.ts`
- Create: `src/lib/render/__tests__/timeline.test.ts`
- Modify: `src/types.ts`
- Modify: `src/store/useProjectStore.ts`

- [ ] **Step 1: Write failing timeline tests**

```ts
import { describe, expect, it } from "vitest";
import {
  frameToSeconds,
  secondsToFrame,
  locatePlaylistTime,
  normalizeVisualSeed,
} from "../timeline";

describe("render timeline", () => {
  it("maps frames and seconds without wall-clock state", () => {
    expect(frameToSeconds(90, 30)).toBe(3);
    expect(secondsToFrame(3.02, 30)).toBe(90);
  });

  it("maps playlist time across track boundaries", () => {
    expect(locatePlaylistTime([10, 20], 12)).toEqual({
      trackIndex: 1,
      localTime: 2,
    });
  });

  it("keeps an existing seed and deterministically migrates an old project", () => {
    expect(normalizeVisualSeed("abc", "project-a")).toBe("abc");
    expect(normalizeVisualSeed(undefined, "project-a"))
      .toBe(normalizeVisualSeed(undefined, "project-a"));
  });
});
```

- [ ] **Step 2: Run the focused test to verify failure**

Run:

```powershell
npx vitest run src/lib/render/__tests__/timeline.test.ts
```

Expected: FAIL because `timeline.ts` does not exist.

- [ ] **Step 3: Define shared render types**

Create types with these exact responsibilities:

```ts
import type { RenderSettings, TrackItem } from "../../types";

export interface AudioFrameFeatures {
  spectrum: Uint8Array;
  waveform: Uint8Array;
  bass: number;
  mid: number;
  high: number;
  beatEnvelope: number;
}

export interface OverlaySegment {
  path: string;
  start: number;
  end: number;
  sourceDuration: number;
}

export interface RenderSnapshot {
  jobId: string;
  visualSeed: string;
  width: number;
  height: number;
  fps: number;
  duration: number;
  tracks: TrackItem[];
  settings: RenderSettings;
  overlaySegments: OverlaySegment[];
}
```

- [ ] **Step 4: Implement pure timeline functions**

```ts
export const frameToSeconds = (frame: number, fps: number) => frame / fps;

export const secondsToFrame = (seconds: number, fps: number) =>
  Math.max(0, Math.floor(seconds * fps + 1e-7));

export function locatePlaylistTime(durations: number[], time: number) {
  let offset = 0;
  for (let trackIndex = 0; trackIndex < durations.length; trackIndex++) {
    const duration = durations[trackIndex];
    if (time < offset + duration || trackIndex === durations.length - 1) {
      return { trackIndex, localTime: Math.max(0, time - offset) };
    }
    offset += duration;
  }
  return { trackIndex: 0, localTime: 0 };
}

export function normalizeVisualSeed(seed: string | undefined, projectName: string) {
  if (seed) return seed;
  let hash = 2166136261;
  for (const char of projectName) {
    hash ^= char.charCodeAt(0);
    hash = Math.imul(hash, 16777619);
  }
  return `visual-${(hash >>> 0).toString(16).padStart(8, "0")}`;
}
```

- [ ] **Step 5: Persist the seed**

Add `visualSeed?: string` to persisted `ProjectData`, add `visualSeed: string` to the store, initialize it with `normalizeVisualSeed`, and migrate old project data during hydration. Do not generate it from job ID or `Date.now()`.

- [ ] **Step 6: Run focused tests and typecheck**

Run:

```powershell
npx vitest run src/lib/render/__tests__/timeline.test.ts
npm run build
```

Expected: timeline tests pass and TypeScript builds.

---

### Task 3: Build deterministic audio features

**Files:**
- Create: `src/lib/render/audioFeatures.ts`
- Create: `src/lib/render/__tests__/audioFeatures.test.ts`

- [ ] **Step 1: Write failing tests for stable features**

```ts
import { describe, expect, it } from "vitest";
import { analyzePcmFrames } from "../audioFeatures";

describe("audio feature analysis", () => {
  it("produces one stable feature record per video frame", () => {
    const samples = new Float32Array(48_000);
    for (let i = 0; i < samples.length; i++) {
      samples[i] = Math.sin((i / 48_000) * Math.PI * 2 * 120);
    }
    const a = analyzePcmFrames(samples, 48_000, 30);
    const b = analyzePcmFrames(samples, 48_000, 30);
    expect(a).toHaveLength(30);
    expect(Array.from(a[10].spectrum)).toEqual(Array.from(b[10].spectrum));
    expect(a[10].beatEnvelope).toBe(b[10].beatEnvelope);
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run:

```powershell
npx vitest run src/lib/render/__tests__/audioFeatures.test.ts
```

Expected: FAIL because the analyzer is missing.

- [ ] **Step 3: Implement deterministic window analysis**

Implement `analyzePcmFrames(samples, sampleRate, fps)` using:

- A fixed 2048-sample Hann window.
- A fixed hop determined by `sampleRate / fps`.
- 64 logarithmic spectrum bands.
- 256 waveform samples.
- Bass/mid/high band averages.
- Onset delta and deterministic exponential decay.

Return `AudioFrameFeatures[]`. Do not call `AnalyserNode`, `performance.now()`, or `Math.random()`.

The public signature must be:

```ts
export function analyzePcmFrames(
  samples: Float32Array,
  sampleRate: number,
  fps: number,
): AudioFrameFeatures[];
```

- [ ] **Step 4: Add playlist concatenation without retaining decoded tracks**

Expose:

```ts
export async function buildAudioFeatureTimeline(
  tracks: TrackItem[],
  fps: number,
  decodeTrack: (path: string) => Promise<{ samples: Float32Array; sampleRate: number }>,
  onProgress?: (completed: number, total: number) => void,
): Promise<AudioFrameFeatures[]>;
```

Analyze tracks sequentially and release each decoded PCM buffer before decoding the next track.

Implement the first `decodeTrack` adapter with `fetch(convertFileSrc(path))`, `AudioContext.decodeAudioData`, and deterministic channel mixing. For stereo or multichannel input, average all channels sample-by-sample into one `Float32Array` used only for visual analysis; audio output continues through FFmpeg.

- [ ] **Step 5: Run tests and build**

Run:

```powershell
npx vitest run src/lib/render/__tests__/audioFeatures.test.ts
npm run build
```

Expected: deterministic feature tests pass and the build succeeds.

---

### Task 4: Extract the shared Canvas visual renderer

**Files:**
- Create: `src/lib/render/particles.ts`
- Create: `src/lib/render/visualizers.ts`
- Create: `src/lib/render/visualRenderer.ts`
- Create: `src/lib/render/__tests__/visualMath.test.ts`
- Modify: `src/components/preview/PreviewPlayer.tsx`

- [ ] **Step 1: Write failing visual-math tests**

Test seeded particles and beat transforms independently from the browser canvas:

```ts
import { describe, expect, it } from "vitest";
import { computeBeatTransform, particleState } from "../visualRenderer";

describe("visual frame math", () => {
  it("returns identical particle state for identical seed and time", () => {
    expect(particleState("seed", 7, 2.5, 1920, 1080))
      .toEqual(particleState("seed", 7, 2.5, 1920, 1080));
  });

  it("uses only explicit frame input for beat transforms", () => {
    expect(computeBeatTransform(0.8, 0.6, "punch", 1920))
      .toEqual(computeBeatTransform(0.8, 0.6, "punch", 1920));
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run:

```powershell
npx vitest run src/lib/render/__tests__/visualMath.test.ts
```

Expected: FAIL because the visual modules do not exist.

- [ ] **Step 3: Move particle and visualizer drawing unchanged first**

Move the current Canvas formulas into `particles.ts` and `visualizers.ts`. Replace runtime randomness with `particleState(visualSeed, particleIndex, timeSeconds, width, height)`. Preserve current colors, opacity, sizes, and composition order.

- [ ] **Step 4: Add the shared renderer entry point**

Export:

```ts
export interface RenderFrameInput {
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
  snapshot: RenderSnapshot;
  frameIndex: number;
  features: AudioFrameFeatures;
  background: CanvasImageSource | null;
  overlayGraphic: CanvasImageSource | null;
  centerLogo: CanvasImageSource | null;
  overlayVideoFrame: OverlayDrawableFrame | null;
}

export interface OverlayDrawableFrame {
  displayWidth: number;
  displayHeight: number;
  draw(
    ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
    dx: number,
    dy: number,
    dw: number,
    dh: number,
  ): void;
  close(): void;
}

export function renderFrame(input: RenderFrameInput): void;
```

Render order must match the existing preview: clear, transformed background/footage, RGB split, static overlay, flash, particles, visualizer/logo, progress bar.

- [ ] **Step 5: Make preview call the shared renderer**

Replace the duplicated Canvas body in `PreviewPlayer` with explicit frame selection and `renderFrame(...)`. The preview may continue to use `requestAnimationFrame` for presentation, but visual time must come from playlist time and `secondsToFrame`.

Do not remove playback controls, playlist transitions, image loading, or overlay-video behavior in this step.

- [ ] **Step 6: Run visual tests and build**

Run:

```powershell
npx vitest run src/lib/render/__tests__/visualMath.test.ts
npm run build
```

Expected: tests and build pass; preview still renders all existing effects.

---

### Task 5: Decode overlay-video frames from the deterministic timeline

**Files:**
- Create: `src/lib/render/overlayFrames.ts`
- Create: `src/lib/render/__tests__/overlayFrames.test.ts`
- Modify: `src/components/preview/PreviewPlayer.tsx`

- [ ] **Step 1: Write failing overlay timestamp tests**

```ts
import { describe, expect, it } from "vitest";
import { locateOverlayFrame } from "../overlayFrames";

describe("overlay timeline", () => {
  const segments = [
    { path: "a.mp4", start: 0, end: 4, sourceDuration: 4 },
    { path: "b.mp4", start: 4, end: 10, sourceDuration: 6 },
  ];

  it("maps composition time to source time", () => {
    expect(locateOverlayFrame(segments, 5.25)).toEqual({
      path: "b.mp4",
      sourceTime: 1.25,
      segmentIndex: 1,
    });
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run:

```powershell
npx vitest run src/lib/render/__tests__/overlayFrames.test.ts
```

Expected: FAIL because `overlayFrames.ts` is missing.

- [ ] **Step 3: Implement timeline mapping and decoder ownership**

Expose:

```ts
export function locateOverlayFrame(
  segments: OverlaySegment[],
  compositionTime: number,
): { path: string; sourceTime: number; segmentIndex: number } | null;

export interface OverlayFrameProvider {
  getFrame(compositionTime: number): Promise<OverlayDrawableFrame | null>;
  close(): Promise<void>;
}
```

Create MediaBunny `Input` instances from Tauri asset URLs using `UrlSource` and `ALL_FORMATS`. Use `VideoSampleSink.getSample(sourceTime)` for seeks and sequential sample iteration during linear export. Adapt each `VideoSample` to `OverlayDrawableFrame`, then close it immediately after the renderer has drawn it. Close inputs when changing job or cancelling.

- [ ] **Step 4: Use one provider contract in preview and export**

Preview and export both call `locateOverlayFrame` and the same provider implementation. Preview may skip a late presentation frame but may not change segment selection or source time. Export must await each requested frame.

- [ ] **Step 5: Verify range-based input and add an actionable fallback**

In a Tauri runtime smoke test, confirm the asset URL supports MediaBunny `UrlSource` reads for a representative MP4/WebM. If the asset protocol cannot satisfy range reads, surface a specific error before export; do not silently load an arbitrarily large overlay into a `BlobSource`.

- [ ] **Step 6: Run tests and build**

Run:

```powershell
npx vitest run src/lib/render/__tests__/overlayFrames.test.ts
npm run build
```

Expected: timestamp tests and build pass.

---

### Task 6: Add job-scoped positional video file commands

**Files:**
- Modify: `src-tauri/src/commands/render.rs`
- Modify: `src-tauri/src/lib.rs`
- Modify: `src/lib/tauri.ts`

- [ ] **Step 1: Add Rust unit tests for validated job IDs and byte positions**

Inside the render command module, test that job IDs only contain ASCII letters, digits, `_`, and `-`, and that checked offset arithmetic rejects overflow.

```rust
#[test]
fn validates_render_job_id() {
    assert!(validate_job_id("job-123_ab").is_ok());
    assert!(validate_job_id("../escape").is_err());
}
```

- [ ] **Step 2: Run Rust tests to verify failure**

Run:

```powershell
cargo test --manifest-path src-tauri/Cargo.toml validates_render_job_id
```

Expected: FAIL because `validate_job_id` is not implemented.

- [ ] **Step 3: Extend render state with positional files**

Add a job-scoped file map and metadata map. Implement commands:

```rust
init_encoded_video(job_id) -> temp_path
write_encoded_video_chunk(job_id, position: u64, bytes: Vec<u8>)
finish_encoded_video(job_id)
abort_encoded_video(job_id)
```

`write_encoded_video_chunk` must seek to `position` before writing and must not assume append-only order.

- [ ] **Step 4: Add TypeScript wrappers**

Expose the same commands in `src/lib/tauri.ts` using `Uint8Array` payloads and numeric byte positions.

- [ ] **Step 5: Register commands and verify Rust**

Run:

```powershell
cargo test --manifest-path src-tauri/Cargo.toml
cargo check --manifest-path src-tauri/Cargo.toml
```

Expected: Rust tests pass and the backend compiles.

---

### Task 7: Implement MediaBunny streamed video export

**Files:**
- Create: `src/lib/render/mediaBunnySink.ts`
- Create: `src/lib/render/render.worker.ts`
- Create: `src/lib/render/exportProjectVideo.ts`
- Create: `src/lib/render/__tests__/mediaBunnySink.test.ts`

- [ ] **Step 1: Write a failing positional-sink test**

```ts
import { describe, expect, it, vi } from "vitest";
import { createPositionalWritable } from "../mediaBunnySink";

describe("MediaBunny positional sink", () => {
  it("preserves chunk positions", async () => {
    const write = vi.fn().mockResolvedValue(undefined);
    const stream = createPositionalWritable("job-1", write);
    const writer = stream.getWriter();
    await writer.write({ data: new Uint8Array([1, 2]), position: 99 });
    expect(write).toHaveBeenCalledWith("job-1", 99, new Uint8Array([1, 2]));
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run:

```powershell
npx vitest run src/lib/render/__tests__/mediaBunnySink.test.ts
```

Expected: FAIL because the sink is missing.

- [ ] **Step 3: Implement the chunked StreamTarget adapter**

Create a `WritableStream<StreamTargetChunk>` that awaits each positional Rust write. Use MediaBunny `StreamTarget` with chunked mode and an 8 MiB chunk size. Bound the number of concurrent Rust writes.

- [ ] **Step 4: Implement the worker protocol**

Worker input includes snapshot, transferable `OffscreenCanvas`, serialized features, resolved image bitmaps, and overlay-frame access strategy. Worker messages are:

```ts
type WorkerOut =
  | { type: "progress"; completedFrames: number; totalFrames: number; fps: number }
  | { type: "done" }
  | { type: "error"; message: string; detail?: string }
  | { type: "cancelled" };
```

Probe exact AVC support before `Output.start()`. Configure `Mp4OutputFormat`, `CanvasSource` with `codec: "avc"`, selected bitrate, and `hardwareAcceleration: "no-preference"`. Add frames with explicit timestamp and duration, then finalize.

- [ ] **Step 5: Implement orchestration and cancellation**

`exportProjectVideo` freezes the snapshot, initializes the temp video file, starts the worker, maps worker progress to job progress, and aborts the temp file on worker error/cancel.

- [ ] **Step 6: Run focused tests and build**

Run:

```powershell
npx vitest run src/lib/render/__tests__/mediaBunnySink.test.ts
npm run build
```

Expected: positional sink tests and production build pass.

---

### Task 8: Prepare AAC audio and stream-copy mux the final MP4

**Files:**
- Modify: `src-tauri/src/commands/render.rs`
- Modify: `src/lib/tauri.ts`
- Create: `src/lib/render/__tests__/progress.test.ts`

- [ ] **Step 1: Write progress mapping tests**

Test that analysis, frame rendering, audio preparation, mux, done, error, and cancelled phases map monotonically to UI progress without reporting 100 before FFprobe validation.

- [ ] **Step 2: Add backend audio preparation**

Implement a command that:

- Writes a validated concat list.
- Applies the existing EQ filter.
- Encodes AAC 192 kbps to a job-scoped M4A.
- Trims or pads to exact snapshot duration.
- Drains stdout and stderr concurrently.
- Tracks the child PID under the job ID.

- [ ] **Step 3: Add final stream-copy mux**

Implement a command equivalent to:

```text
ffmpeg -y -i video.mp4 -i audio.m4a \
  -map 0:v:0 -map 1:a:0 \
  -c:v copy -c:a copy -shortest -movflags +faststart output.mp4
```

After success, run FFprobe and verify H.264, AAC, width, height, FPS, and duration tolerance. Only then emit `done`.

- [ ] **Step 4: Add cleanup and actionable errors**

On success, error, or cancellation, close handles and delete job-scoped temporary files. Preserve the final destination on success. Return the last relevant stderr lines on failure.

- [ ] **Step 5: Run tests and Rust checks**

Run:

```powershell
npm test
cargo test --manifest-path src-tauri/Cargo.toml
cargo check --manifest-path src-tauri/Cargo.toml
```

Expected: frontend and Rust tests pass.

---

### Task 9: Integrate deterministic export into the UI

**Files:**
- Modify: `src/components/render/RenderSettings.tsx`
- Modify: `src/components/render/RenderQueue.tsx`
- Modify: `src/components/preview/PreviewPlayer.tsx`
- Modify: `src/store/useProjectStore.ts`
- Modify: `src/App.tsx`

- [ ] **Step 1: Replace `startRealtimeRecording` at the render entry point**

Create the render job, freeze its snapshot, and call `exportProjectVideo`. The UI must not start `MediaRecorder` or play the playlist as part of export.

- [ ] **Step 2: Route cancellation to the active exporter**

Cancel the worker and the backend job from both modal and queue. Ensure one final cancelled status and unlock the UI.

- [ ] **Step 3: Make modal copy phase-neutral**

Replace “screen recording/WebM” language with validation, analysis, frame rendering, audio preparation, and finalization phases. Do not promise 60 FPS when the selected FPS differs.

- [ ] **Step 4: Keep preview available before export and lock edits during export**

Preview continues to use the shared renderer. During export, prevent snapshot-changing controls from mutating the active job.

- [ ] **Step 5: Run the complete frontend suite**

Run:

```powershell
npm test
npm run build
```

Expected: all tests pass and the app builds without unused old APIs.

---

### Task 10: Remove obsolete render paths after replacement passes

**Files:**
- Delete: `src/lib/canvasExporter.ts`
- Modify: `src/components/preview/PreviewPlayer.tsx`
- Modify: `src/lib/tauri.ts`
- Modify: `src-tauri/src/commands/render.rs`
- Modify: `src-tauri/src/lib.rs`

- [ ] **Step 1: Prove no callers remain**

Run:

```powershell
rg "MediaRecorder|captureStream|startCanvasRender|pushCanvasFrameChunk|initWebmRecording|appendWebmChunk|finishWebmRecording|saveCanvasRecording" src src-tauri/src
```

Expected: only obsolete definitions remain.

- [ ] **Step 2: Delete obsolete frontend and backend APIs**

Remove the real-time WebM recording lifecycle, JPEG frame pipe, WebM append file state, and unused command registrations. Preserve the native `start_render` path only if it remains intentionally exposed; otherwise leave it unreachable until a separate cleanup decision.

- [ ] **Step 3: Run dead-code search again**

Run the same `rg` command.

Expected: no matches.

- [ ] **Step 4: Run all compile checks**

Run:

```powershell
npm test
npm run build
cargo test --manifest-path src-tauri/Cargo.toml
cargo check --manifest-path src-tauri/Cargo.toml
```

Expected: all commands exit 0.

---

### Task 11: Verify parity and representative export behavior

**Files:**
- Create: `src/lib/render/__tests__/parityContract.test.ts`
- Modify: project documentation only if runtime requirements need recording.

- [ ] **Step 1: Add parity-contract fixtures**

Create deterministic snapshots covering background, overlay graphic, every visualizer, beat zoom/shake/flash/RGB split, progress bar, and particle presets. Assert that preview and export call `renderFrame` with identical snapshot, frame index, feature record, seed, and overlay source timestamp.

- [ ] **Step 2: Run automated verification**

Run:

```powershell
npm test
npm run build
cargo test --manifest-path src-tauri/Cargo.toml
cargo check --manifest-path src-tauri/Cargo.toml
git diff --check
```

Expected: all tests/builds pass and no whitespace errors are reported.

- [ ] **Step 3: Run a short real export matrix**

Export a short fixture at 720p30 and 1080p30. Inspect with FFprobe for:

- `codec_name=h264`
- AAC audio
- requested resolution
- requested FPS
- expected duration tolerance

Compare preview and decoded output at the first frame, a beat peak, a particle-heavy frame, an overlay-video frame, and the final frame.

- [ ] **Step 4: Report measured performance without inventing a target**

Record total frames, average rendered FPS, real-time multiplier, peak memory, encoder selected by WebCodecs, and final mux duration. Do not claim a universal speed multiplier from one machine.
