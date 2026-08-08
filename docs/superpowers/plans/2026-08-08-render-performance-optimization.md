# Render Performance Optimization Implementation Plan

> Execute on `codex/render-performance`. Preserve visual parity: the same snapshot, `renderFrame`, frame count, FPS, effect parameters, and quality mode remain authoritative.

## Task 1: Replace JSON byte IPC with a binary positional file sink

**Files:**
- Modify: `src/lib/render/mediaBunnySink.ts`
- Modify: `src/lib/render/__tests__/mediaBunnySink.test.ts`
- Modify: `src/lib/render/exportProjectVideo.ts`

1. Add a test double for a seekable file and assert each MediaBunny chunk performs `seek(position)` followed by `write(Uint8Array)`.
2. Implement a `FileHandle`-backed stream target without `Array.from` or command serialization.
3. Open the temporary video path returned by `initEncodedVideo`, close the handle before finalize/mux, and retain abort cleanup.
4. Run the sink test and TypeScript build.

## Task 2: Move FFT analysis off the UI thread and share cached results

**Files:**
- Add: `src/lib/render/audioFeatureProtocol.ts`
- Add: `src/lib/render/audioFeatureWorker.ts`
- Add: `src/lib/render/audioFeatureCache.ts`
- Add: `src/lib/render/__tests__/audioFeatureCache.test.ts`
- Modify: `src/lib/render/audioFeatures.ts`
- Modify: `src/lib/render/exportProjectVideo.ts`
- Modify: preview integration that currently calls `buildAudioFeatureTimeline`

1. Add cache tests proving identical track/FPS requests share one in-flight analysis and different keys do not.
2. Define a worker protocol using transferable mono PCM buffers.
3. Keep `AudioContext.decodeAudioData` on the main thread, but run `analyzePcmFrames` in a module worker.
4. Add a bounded shared cache and route preview/export through it.
5. Run audio tests and build.

## Task 3: Make export overlay decoding sequential

**Files:**
- Modify: `src/lib/render/overlayFrames.ts`
- Modify: `src/lib/render/__tests__/overlayFrames.test.ts`
- Modify: `src/lib/render/exportProjectVideo.ts`

1. Add tests for monotonic frame requests and segment transitions.
2. Add an export-only sequential provider based on MediaBunny `samplesAtTimestamps`; keep sparse `getSample` for preview seeks.
3. Ensure every sample is closed after drawing and each input is disposed at a segment/path transition.
4. Run overlay tests and build.

## Task 4: Move the canvas/encoder loop to a module worker

**Files:**
- Add: `src/lib/render/renderWorkerProtocol.ts`
- Add: `src/lib/render/renderWorker.ts`
- Add: `src/lib/render/renderWorkerClient.ts`
- Add: `src/lib/render/__tests__/renderWorkerProtocol.test.ts`
- Modify: `src/lib/render/exportProjectVideo.ts`
- Modify: `src/lib/render/mediaBunnySink.ts`

1. Add protocol tests for progress, transferable chunks, acknowledgements, cancellation, and errors.
2. Transfer an `OffscreenCanvas`, image bitmaps, packed audio features, snapshot, and resolved overlay URLs to the worker.
3. Run `renderFrame` and MediaBunny `CanvasSource` in the worker with `latencyMode: \"quality\"`.
4. Probe `prefer-hardware`; fall back to `no-preference` without changing frames or effects.
5. Apply writer backpressure with per-chunk acknowledgement and cancel safely.
6. If the runtime/API cannot support MediaBunny encoding in a worker, retain the verified main-thread loop and still ship Tasks 1–3; document the detected limitation instead of changing visual output.

## Task 5: Telemetry and verification

**Files:**
- Modify: `src/lib/render/exportProjectVideo.ts`
- Modify: render progress UI if required

1. Report analysis time, effective render FPS, and selected encoder acceleration in progress messages.
2. Run `npm test`.
3. Run `npm run build`.
4. Run Rust tests/check for `src-tauri`.
5. Run `git diff --check` and inspect the final diff for accidental changes.
6. Benchmark binary write conversion and audio analysis against the recorded baseline.
