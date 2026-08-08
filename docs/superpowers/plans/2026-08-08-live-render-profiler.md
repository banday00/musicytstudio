# Live Render Profiler Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add persistent live render diagnostics that identify the dominant 1080p/30 fps pipeline phase after a short or cancelled render without changing video output.

**Architecture:** The render worker sends cumulative timing snapshots with existing progress messages. A pure profiler module converts cumulative values into exclusive per-frame metrics and a bottleneck label; the job store retains the latest snapshot, the queue displays it, and a best-effort persistence module writes a privacy-safe JSON profile on done/error/cancel.

**Tech Stack:** TypeScript, React 19, Zustand, Web Workers, MediaBunny, Tauri v2 filesystem plugin, Vitest.

---

### Task 1: Pure profiler math and privacy-safe document

**Files:**
- Create: `src/lib/render/renderProfiler.ts`
- Create: `src/lib/render/__tests__/renderProfiler.test.ts`
- Modify: `src/types.ts`

- [ ] **Step 1: Write failing tests for exclusive timings, bottleneck selection, zero frames, filename, and JSON privacy**

```ts
expect(buildRenderDiagnostics({ completedFrames: 10, totalFrames: 100, elapsedMs: 2000, telemetry: {
  overlayDecodeMs: 100, canvasDrawMs: 300, encodeWaitMs: 1500,
  writerWaitMs: 200, hardwareAcceleration: "prefer-hardware",
} })).toMatchObject({ effectiveFps: 5, bottleneck: "encode" });
expect(renderProfileFilename("song.mp4")).toBe("song.render-profile.json");
expect(JSON.stringify(createRenderProfileDocument(input))).not.toContain("C:/music/song.mp3");
```

- [ ] **Step 2: Run the focused test and confirm missing exports fail**

Run: `npm test -- --run src/lib/render/__tests__/renderProfiler.test.ts`

Expected: FAIL because `renderProfiler.ts` does not exist.

- [ ] **Step 3: Define `RenderDiagnostics` in `src/types.ts` and implement pure calculations**

Use `exclusiveEncodeMs = Math.max(0, encodeWaitMs - writerWaitMs)` so writer time is not counted twice. Divide cumulative values by `Math.max(1, completedFrames)`, choose the largest of overlay/draw/encode/write, and return `unknown` when no frame completed.

- [ ] **Step 4: Implement profile filename and privacy-safe document creation**

The document accepts only output settings and diagnostics; it must not accept tracks or overlay segments. Strip the final output extension and append `.render-profile.json`.

- [ ] **Step 5: Run the focused tests**

Run: `npm test -- --run src/lib/render/__tests__/renderProfiler.test.ts`

Expected: all profiler tests PASS.

### Task 2: Send live telemetry through the worker protocol

**Files:**
- Modify: `src/lib/render/renderWorkerProtocol.ts`
- Modify: `src/lib/render/renderWorker.ts`
- Modify: `src/lib/render/renderWorkerClient.ts`
- Modify: `src/lib/render/__tests__/renderWorkerProtocol.test.ts`

- [ ] **Step 1: Extend the protocol test with a progress message containing elapsed time and telemetry**

```ts
const progress: RenderWorkerOutputMessage = {
  type: "progress", completedFrames: 10, totalFrames: 100,
  encodeFps: 5, elapsedRenderMs: 2000,
  hardwareAcceleration: "prefer-hardware", telemetry,
};
expect(progress.telemetry.canvasDrawMs).toBe(300);
```

- [ ] **Step 2: Run the protocol test**

Run: `npm test -- --run src/lib/render/__tests__/renderWorkerProtocol.test.ts`

Expected: TypeScript/Vitest FAIL until the progress union is extended.

- [ ] **Step 3: Add `elapsedRenderMs` and a cloned telemetry snapshot to progress messages**

At the existing progress cadence, calculate `elapsedRenderMs = performance.now() - startedAt` and send `telemetry: { ...telemetry }`. Do not add a new high-frequency timer.

- [ ] **Step 4: Extend the client callback signature**

Pass completed frames, total frames, effective FPS, elapsed milliseconds, acceleration preference, and telemetry to `exportProjectVideo`.

- [ ] **Step 5: Run protocol tests and production build**

Run: `npm test -- --run src/lib/render/__tests__/renderWorkerProtocol.test.ts && npm run build`

Expected: PASS and a render worker bundle in `dist/assets`.

### Task 3: Retain diagnostics in export progress and job state

**Files:**
- Modify: `src/lib/render/exportProjectVideo.ts`
- Modify: `src/types.ts`
- Modify: `src/store/useProjectStore.ts`
- Modify: `src/components/render/RenderSettings.tsx`
- Create: `src/store/__tests__/renderJobProgress.test.ts`

- [ ] **Step 1: Export `mergeRenderJobProgress` from the store and add a regression test for final-status retention**

The test must prove that `mergeRenderJobProgress(job, progress)` retains `job.diagnostics` when the update omits diagnostics, while a live update replaces it with the latest snapshot. The Zustand setter then maps jobs through this pure helper.

- [ ] **Step 2: Add `diagnostics?: RenderDiagnostics` to `ExportProgress`, `RenderProgress`, and `RenderJob`**

In `exportProjectVideo`, call `buildRenderDiagnostics` for every worker progress event and attach the result.

- [ ] **Step 3: Preserve diagnostics in Zustand updates**

Use `diagnostics: progress.diagnostics ?? job.diagnostics` so done/error/cancel messages cannot erase profiler data.

- [ ] **Step 4: Retain the latest diagnostics in the render callback**

Declare `let latestDiagnostics: RenderDiagnostics | undefined` outside the try block, update it in `onProgress`, and include it in final done/error/cancel progress objects.

- [ ] **Step 5: Run tests and build**

Run: `npm test && npm run build`

Expected: all tests and build PASS.

### Task 4: Display live diagnostics in Render Queue

**Files:**
- Modify: `src/components/render/RenderQueue.tsx`
- Modify: `src/lib/render/renderProfiler.ts`
- Modify: `src/lib/render/__tests__/renderProfiler.test.ts`

- [ ] **Step 1: Test the compact formatter**

```ts
expect(formatRenderDiagnostics(diagnostics)).toBe(
  "5.0 fps | bottleneck: encode | overlay 10.0 | draw 30.0 | encode 130.0 | write 20.0 ms/f",
);
```

- [ ] **Step 2: Implement the formatter and render it below the job message**

Use a non-truncated monospace line. Show `hardware requested` separately so it is not presented as confirmed GPU use.

- [ ] **Step 3: Run focused tests and build**

Run: `npm test -- --run src/lib/render/__tests__/renderProfiler.test.ts && npm run build`

Expected: PASS.

### Task 5: Persist a best-effort JSON profile

**Files:**
- Create: `src/lib/render/renderProfilePersistence.ts`
- Create: `src/lib/render/__tests__/renderProfilePersistence.test.ts`
- Modify: `src/components/render/RenderSettings.tsx`

- [ ] **Step 1: Test path construction and injected writer behavior**

Use injected `joinPath` and `writeText` functions in the persistence helper. Assert the filename ends in `.render-profile.json`, JSON excludes source media paths, and writer failures resolve with `{ saved: false }` instead of throwing.

- [ ] **Step 2: Implement persistence with Tauri `join` and `writeTextFile`**

Return `{ saved: true, path }` on success and `{ saved: false, error }` on failure. Never throw from the best-effort wrapper.

- [ ] **Step 3: Save profiles for done, error, and cancelled states**

Call persistence after the final job state update. Use only project name/output settings, status, optional error, and latest diagnostics. Log persistence failure with `console.warn` without changing render status.

- [ ] **Step 4: Run persistence tests and full verification**

Run: `npm test`

Run: `npm run build`

Run: `cargo test` in `src-tauri`

Run: `git diff --check`

Expected: all commands exit 0 with no test failures or whitespace errors.
