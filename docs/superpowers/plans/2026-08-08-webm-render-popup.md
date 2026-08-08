# WebM Realtime Render Popup Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the obsolete two-stage H.264/MP4 render popup with one WebM realtime progress view.

**Architecture:** Keep render job state and cancellation unchanged. Refactor only the active lock popup in `App.tsx` to read `progress`, `currentTimeMs`, `totalDurationMs`, and `message` directly, and update the smaller PreviewPlayer lock banner so no stale MP4 terminology remains visible during the same recording.

**Tech Stack:** React, TypeScript, Zustand render jobs, existing Tailwind utility classes, Vitest/build verification.

---

### Task 1: Replace the App render popup with one WebM progress view

**Files:**
- Modify: `src/App.tsx:271-408`

- [ ] **Step 1: Confirm the stale two-stage surface**

Run:

```powershell
rg -n "currentStage|stage1Pct|stage2Pct|Tahap 1|Tahap 2|MP4|AAC|mux|MEDIABUNNY" src/App.tsx
```

Expected: the existing two-stage calculations/cards and obsolete badge/title are listed.

- [ ] **Step 2: Replace the popup calculations**

Use only:

```ts
const activeJob = store.renderJobs.find((job) => job.id === store.activeRenderJobId);
const pct = Math.min(100, Math.max(0, Math.round(activeJob?.progress ?? 0)));
const curMs = Math.max(0, activeJob?.currentTimeMs ?? 0);
const totalMs = Math.max(0, activeJob?.totalDurationMs ?? 0);
const message = activeJob?.message || "Menyiapkan perekaman WebM realtime...";
const isDone = activeJob?.status === "done";
const isError = activeJob?.status === "error";
const isCancelled = activeJob?.status === "cancelled";
```

Render one card with badge `MEDIARECORDER WEBM`, title `Merekam WebM realtime`, one progress bar using `pct`, percentage text, and `{formatDuration(curMs / 1000)} / {formatDuration(totalMs / 1000)}`. Show `message` as the status line. Use a success/error/warning color for terminal states, while keeping the existing cancel button and `store.triggerCancelRecording()` call.

- [ ] **Step 3: Verify the obsolete surface is gone**

Run:

```powershell
rg -n "currentStage|stage1Pct|stage2Pct|Tahap 1|Tahap 2|AAC|mux|MEDIABUNNY|Finalisasi MP4" src/App.tsx
```

Expected: no matches.

### Task 2: Update the PreviewPlayer lock banner terminology

**Files:**
- Modify: `src/components/preview/PreviewPlayer.tsx:1626-1645`

- [ ] **Step 1: Replace stale labels**

Change the badge from `Rendering H.264 via MediaBunny (Locked)` to `Recording WebM via MediaRecorder (Locked)`. Change the finishing message from `Memproses output MP4...` to `Menyimpan output WebM...`. Keep the lock behavior and spinner unchanged.

- [ ] **Step 2: Verify all active render UI terminology**

Run:

```powershell
rg -n "H\.264 via MediaBunny|output MP4|Tahap 1|Tahap 2|AAC|mux|MEDIABUNNY" src/App.tsx src/components/preview/PreviewPlayer.tsx
```

Expected: no matches.

### Task 3: Run verification

**Files:**
- No additional files.

- [ ] **Step 1: Run frontend tests**

Run: `npm test`

Expected: all Vitest tests pass.

- [ ] **Step 2: Run production build**

Run: `npm run build`

Expected: TypeScript and Vite build exit with code 0.

- [ ] **Step 3: Check diff whitespace**

Run: `git diff --check`

Expected: no whitespace errors.
