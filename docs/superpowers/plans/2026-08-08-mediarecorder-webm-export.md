# MediaRecorder WebM Export Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the active offline WebCodecs/MediaBunny export with direct realtime WebM recording at 720p or 1080p, including processed audio and every canvas effect shown by the shared renderer.

**Architecture:** `RenderSettings` creates one realtime job and delegates lifecycle ownership to `PreviewPlayer`. `PreviewPlayer` combines `canvas.captureStream(fps)` with the post-EQ Web Audio stream, records VP8/Opus-preferring WebM chunks, and writes those chunks in order to the final file using Tauri FS without FFmpeg or an in-memory whole-file buffer. Pure helpers isolate filename, codec, bitrate, resolution migration, and serialized writing so the risky behavior is unit-testable.

**Tech Stack:** React 19, TypeScript 5.8, Zustand, MediaRecorder, CanvasCaptureMediaStream, Web Audio API, Tauri v2 FS plugin, Vitest.

---

## File map

- Create `src/lib/render/mediaRecorderWebm.ts`: pure WebM configuration helpers and ordered chunk writer.
- Create `src/lib/render/__tests__/mediaRecorderWebm.test.ts`: filename, codec, bitrate, and write-order tests.
- Modify `src/types.ts`: restrict resolution and document the MediaRecorder encoder.
- Modify `src/lib/render/timeline.ts`: normalize legacy resolution and map only 720p/1080p.
- Modify `src/lib/render/__tests__/timeline.test.ts`: verify legacy 4K migration.
- Modify `src/store/useProjectStore.ts`: default to MediaRecorder/WebM and normalize hydrated projects.
- Modify `src/components/render/RenderSettings.tsx`: create a `.webm` realtime job without invoking offline export.
- Modify `src/components/preview/PreviewPlayer.tsx`: own direct file recording, processed audio capture, start ordering, progress, completion, failure, and cancellation.
- Modify `src/components/render/RenderQueue.tsx`: route cancel to the active MediaRecorder job.
- Modify `src/lib/tauri.ts`: remove obsolete frontend WebM-to-Rust wrappers after all callers disappear.

### Task 1: WebM configuration and ordered chunk writer

**Files:**
- Create: `src/lib/render/mediaRecorderWebm.ts`
- Create: `src/lib/render/__tests__/mediaRecorderWebm.test.ts`

- [ ] **Step 1: Write failing helper and writer tests**

Cover these exact contracts:

```ts
expect(normalizeWebmFilename("mix.mp4")).toBe("mix.webm");
expect(normalizeWebmFilename("mix")).toBe("mix.webm");
expect(selectWebmMimeType((value) => value.includes("vp8"))).toBe("video/webm;codecs=vp8,opus");
expect(webmVideoBitrate("720p", 30)).toBe(6_000_000);
expect(webmVideoBitrate("1080p", 30)).toBe(12_000_000);
expect(webmVideoBitrate("1080p", 60)).toBe(24_000_000);
```

Use a fake sink whose first write is deliberately delayed, enqueue `[1, 2]` and `[3]`, call `close()`, then assert writes are `[[1, 2], [3]]` and sink closure occurs last. Add a rejecting write case and assert `close()` rejects with that write error.

- [ ] **Step 2: Run the focused test and verify RED**

Run: `npm test -- src/lib/render/__tests__/mediaRecorderWebm.test.ts`

Expected: FAIL because `mediaRecorderWebm.ts` does not exist.

- [ ] **Step 3: Implement the minimal helper module**

Export:

```ts
export type WebmResolution = "720p" | "1080p";
export const WEBM_AUDIO_BITRATE = 192_000;

export function normalizeWebmFilename(filename: string): string;
export function selectWebmMimeType(isSupported?: (mime: string) => boolean): string;
export function webmVideoBitrate(resolution: WebmResolution, fps: number): number;

export interface BinaryChunkSink {
  write(bytes: Uint8Array): Promise<number>;
  close(): Promise<void>;
}

export class SerializedChunkWriter {
  constructor(sink: BinaryChunkSink);
  enqueue(blob: Blob): void;
  close(): Promise<void>;
}
```

`selectWebmMimeType` checks VP8+Opus, VP9+Opus, then generic WebM. `SerializedChunkWriter.enqueue` appends Blob conversion and a full-write loop to one Promise chain; the first error is retained and rethrown by `close()` after the sink is closed.

- [ ] **Step 4: Run the focused test and verify GREEN**

Run: `npm test -- src/lib/render/__tests__/mediaRecorderWebm.test.ts`

Expected: all new tests PASS.

- [ ] **Step 5: Commit the helper boundary**

```powershell
git add -- src/lib/render/mediaRecorderWebm.ts src/lib/render/__tests__/mediaRecorderWebm.test.ts
git commit -m "feat: add direct WebM recording helpers"
```

### Task 2: Remove 4K and migrate stored settings

**Files:**
- Modify: `src/types.ts`
- Modify: `src/lib/render/timeline.ts`
- Modify: `src/lib/render/__tests__/timeline.test.ts`
- Modify: `src/store/useProjectStore.ts`

- [ ] **Step 1: Write failing migration tests**

Add:

```ts
expect(normalizeRenderResolution("720p")).toBe("720p");
expect(normalizeRenderResolution("1080p")).toBe("1080p");
expect(normalizeRenderResolution("4k")).toBe("1080p");
expect(normalizeRenderResolution(undefined)).toBe("1080p");
expect(resolutionSize("4k")).toEqual({ width: 1920, height: 1080 });
```

Add a store hydrate test that passes `{ resolution: "4k" }` through a compatibility cast and asserts `renderSettings.resolution === "1080p"` and `encoder === "mediarecorder"`.

- [ ] **Step 2: Run the focused tests and verify RED**

Run: `npm test -- src/lib/render/__tests__/timeline.test.ts src/store/__tests__/renderSettingsHydration.test.ts`

Expected: FAIL because normalization/defaults are not implemented.

- [ ] **Step 3: Implement resolution and default migration**

Change the public type to:

```ts
resolution: "720p" | "1080p";
encoder: "mediarecorder" | string;
```

Implement:

```ts
export function normalizeRenderResolution(value: unknown): "720p" | "1080p" {
  return value === "720p" ? "720p" : "1080p";
}
```

Make `resolutionSize` call this helper. Set default output to `output.webm` and encoder to `mediarecorder`. During hydration normalize `data.renderSettings.resolution` before assigning the merged settings and force the active encoder to `mediarecorder`.

- [ ] **Step 4: Run the focused tests and verify GREEN**

Run: `npm test -- src/lib/render/__tests__/timeline.test.ts src/store/__tests__/renderSettingsHydration.test.ts`

Expected: all focused tests PASS.

- [ ] **Step 5: Commit the settings migration**

```powershell
git add -- src/types.ts src/lib/render/timeline.ts src/lib/render/__tests__/timeline.test.ts src/store/useProjectStore.ts src/store/__tests__/renderSettingsHydration.test.ts
git commit -m "feat: restrict WebM export to 720p and 1080p"
```

### Task 3: Route Render Settings to realtime WebM only

**Files:**
- Modify: `src/components/render/RenderSettings.tsx`

- [ ] **Step 1: Add pure launch configuration assertions**

Move launch-name construction behind `normalizeWebmFilename` and use the existing helper tests to cover extension behavior. Confirm with `rg` that the handler still references `exportProjectVideo` before the change:

Run: `rg -n "exportProjectVideo|beginProjectExport|saveFinalRenderProfile|\.mp4|4k" src/components/render/RenderSettings.tsx`

Expected: matches show the offline path that must be removed.

- [ ] **Step 2: Replace the handler with job creation only**

The callback must:

```ts
const filename = normalizeWebmFilename(
  renderSettings.outputFilename || projectName.replace(/[^a-zA-Z0-9]/g, "_")
);
const totalDurationMs = tracks.reduce((sum, track) => sum + track.duration, 0) * 1000;
addRenderJob({
  id: jobId,
  name: filename,
  status: "waiting",
  progress: 0,
  etaSeconds: Math.ceil(totalDurationMs / 1000),
  currentTimeMs: 0,
  totalDurationMs,
  message: "Menyiapkan perekaman WebM...",
  createdAt: Date.now(),
  outputFolder: renderSettings.outputFolder,
});
updateRenderSettings({ encoder: "mediarecorder", outputFilename: filename });
startRealtimeRecording(jobId);
```

Remove imports and state used only by offline export/profiling. Prevent another launch while `isRecordingRender` or `isStarting` is true. Generate `.webm` filenames on project-name changes. Restrict the resolution cards and casts to 720p/1080p. Label encoder `MediaRecorder WebM (VP8/Opus)`.

- [ ] **Step 3: Type-check the route**

Run: `npm run build`

Expected: TypeScript and Vite build PASS, with no `exportProjectVideo` caller in `RenderSettings.tsx`.

- [ ] **Step 4: Commit the route switch**

```powershell
git add -- src/components/render/RenderSettings.tsx
git commit -m "feat: launch realtime WebM exports"
```

### Task 4: Capture processed audio and stream WebM to the final file

**Files:**
- Modify: `src/components/preview/PreviewPlayer.tsx`

- [ ] **Step 1: Add lifecycle readiness state**

Add refs for `MediaStreamAudioDestinationNode`, deterministic-feature readiness, active output path, active chunk writer, and recording session generation. Store the Promise returned by `getCachedAudioFeatureTimeline` so export can await the same feature timeline instead of using a fixed delay.

- [ ] **Step 2: Split the post-EQ graph to speakers and recorder**

After the analyser is connected, create one capture destination:

```ts
const captureDestination = ctx.createMediaStreamDestination();
analyser.connect(ctx.destination);
analyser.connect(captureDestination);
audioCaptureDestinationRef.current = captureDestination;
```

This ensures the recorded Opus track contains the same EQ-processed audio heard in preview.

- [ ] **Step 3: Open the final WebM and construct the combined stream**

Import `open`, `remove`, and `type FileHandle` from `@tauri-apps/plugin-fs`, `join` from `@tauri-apps/api/path`, and helpers from `mediaRecorderWebm.ts`. In the recording effect:

```ts
const outputPath = await join(renderSettings.outputFolder, normalizeWebmFilename(renderSettings.outputFilename));
const file = await open(outputPath, { create: true, write: true, truncate: true });
const writer = new SerializedChunkWriter(file);
const canvasStream = canvas.captureStream(renderSettings.fps);
const stream = new MediaStream([
  ...canvasStream.getVideoTracks(),
  ...audioCaptureDestination.stream.getAudioTracks(),
]);
```

Create `MediaRecorder` with selected MIME type, resolution/FPS video bitrate, and 192 kbps audio bitrate. In `ondataavailable`, call `writer.enqueue(event.data)` only when size is positive.

- [ ] **Step 4: Enforce recorder-first playback ordering**

Await feature readiness and media metadata, call `recorder.start(1000)`, and start the first track only from the recorder `start` event:

```ts
recorder.addEventListener("start", () => {
  audio.currentTime = 0;
  void audio.play().then(() => setIsPlaying(true));
}, { once: true });
```

Remove the 150 ms timer, the hardcoded 60 fps capture, and all Rust WebM initialization/finalization calls.

- [ ] **Step 5: Finalize safely on success, error, and cancel**

On final playlist end call `recorder.stop()`. In `onstop`, await `writer.close()` so final `dataavailable` and every prior write complete, then stop combined-stream tracks. For success update job to `done` with `WebM selesai.` and call `stopRealtimeRecording()`. For cancel/error, close the writer, remove the partial output path, update the job to `cancelled`/`error`, and stop recording state exactly once.

Update progress from accumulated playlist time:

```ts
const progress = totalPlaylistDuration > 0
  ? Math.min(99.9, overallCurrentTime / totalPlaylistDuration * 100)
  : 0;
const etaSeconds = Math.max(0, Math.ceil(totalPlaylistDuration - overallCurrentTime));
```

- [ ] **Step 6: Build and inspect forbidden legacy calls**

Run: `npm run build`

Expected: PASS.

Run: `rg -n "initWebmRecording|appendWebmChunk|finishWebmRecording|captureStream\(60\)|exportProjectVideo" src/components/preview/PreviewPlayer.tsx src/components/render/RenderSettings.tsx`

Expected: no matches.

- [ ] **Step 7: Commit the recording lifecycle**

```powershell
git add -- src/components/preview/PreviewPlayer.tsx
git commit -m "feat: record processed canvas output directly to WebM"
```

### Task 5: Wire queue cancellation and retire obsolete frontend wrappers

**Files:**
- Modify: `src/components/render/RenderQueue.tsx`
- Modify: `src/lib/tauri.ts`

- [ ] **Step 1: Route cancellation based on active realtime job**

Read `activeRenderJobId` and `triggerCancelRecording` from the store. If the selected job is active, call `triggerCancelRecording()`; otherwise retain `cancelProjectExport(jobId)` for any legacy/offline job already running.

- [ ] **Step 2: Remove unused Rust WebM wrappers**

Delete frontend exports `initWebmRecording`, `appendWebmChunk`, `finishWebmRecording`, and `saveCanvasRecording` from `src/lib/tauri.ts`. Leave Rust commands untouched and inactive in this migration.

- [ ] **Step 3: Verify there are no frontend callers**

Run: `rg -n "initWebmRecording|appendWebmChunk|finishWebmRecording|saveCanvasRecording" src`

Expected: no matches.

- [ ] **Step 4: Commit cancellation and cleanup**

```powershell
git add -- src/components/render/RenderQueue.tsx src/lib/tauri.ts
git commit -m "refactor: retire converted WebM export path"
```

### Task 6: Full verification and manual acceptance

**Files:**
- Modify only files needed to resolve failures caused by Tasks 1-5.

- [ ] **Step 1: Run all frontend tests**

Run: `npm test`

Expected: all Vitest tests PASS.

- [ ] **Step 2: Run production build**

Run: `npm run build`

Expected: TypeScript compilation and Vite production build PASS.

- [ ] **Step 3: Run Rust tests**

Run: `cargo test --manifest-path src-tauri/Cargo.toml`

Expected: all Rust tests PASS; inactive legacy commands do not affect the new path.

- [ ] **Step 4: Check diff integrity and active path**

Run: `git diff --check`

Expected: no whitespace errors.

Run: `rg -n "4K Ultra HD|value: \"4k\"|\.mp4|finishWebmRecording|exportProjectVideo" src/components src/store src/types.ts`

Expected: no active export UI/path matches; unrelated import/export support may remain outside the active route.

- [ ] **Step 5: Manual desktop acceptance**

Run the Tauri app and export a short effect-heavy sample once at 720p/30 and once at 1080p/30. Verify each result is `.webm`, contains audible EQ-processed audio, matches preview composition/effects, starts at the first audio sample without a blank lead, completes near source duration, and cancellation removes the partial file.

- [ ] **Step 6: Final implementation commit if verification required fixes**

```powershell
git add -- src
git commit -m "fix: harden realtime WebM export"
```
