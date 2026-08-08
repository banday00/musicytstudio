# Shared Canvas + MediaBunny Renderer Design

## Status

Approved direction, awaiting written-spec review before implementation planning.

## Problem

The application currently has multiple rendering implementations that do not share one deterministic visual engine:

- The preview draws effects with Canvas 2D and live Web Audio data.
- The active export path records `canvas.captureStream()` through `MediaRecorder`, so export cannot run faster than playback.
- The recorded 1280x720 WebM is subsequently re-encoded to MP4, regardless of the selected output resolution and hardware encoder.
- The older native FFmpeg filter graph can render faster, but it cannot reliably reproduce every Canvas effect, color, and timing decision.

The required outcome is that preview and exported video have the same composition, effects, colors, beat reactions, overlay timing, and animation state.

## Goals

1. Use one visual renderer for preview and export.
2. Preserve the current Canvas effects and appearance.
3. Remove the real-time-duration limitation from export.
4. Produce an MP4 containing H.264 video and AAC audio.
5. Avoid video re-encoding after the Canvas frames have been encoded.
6. Keep memory bounded for long playlists.
7. Provide reliable progress, cancellation, cleanup, and actionable errors.
8. Keep a fallback path when WebCodecs AVC encoding is unavailable.

## Non-goals

- Rewriting the visual engine as FFmpeg filters.
- Migrating all Canvas effects to WebGL during the first implementation.
- Guaranteeing a fixed render-time multiplier on every machine.
- Running multiple simultaneous export jobs in the first implementation.
- Making encoded MP4 pixels byte-identical to the uncompressed Canvas; codec compression is expected. The pre-encode export frame must match the preview frame.

## Selected Architecture

The selected approach is a shared deterministic Canvas 2D renderer, MediaBunny for video encoding, and FFmpeg only for audio preparation and final stream-copy muxing.

```text
Project snapshot + assets
          |
          +--> AudioFeatureTimeline
          |      RMS, spectrum, waveform, beat envelope
          |
          +--> OverlayTimeline
          |      deterministic clip order and timestamps
          |
          v
Shared VisualRenderer.renderFrame(frameIndex)
          |
       +--+--------------------+
       |                       |
   Preview clock          Export worker
   audio.currentTime      frame = 0..N-1
       |                       |
       v                       v
 OffscreenCanvas          OffscreenCanvas
       |                       |
 display bitmap          MediaBunny CanvasSource
                               |
                         temporary H.264 MP4

FFmpeg audio concat + EQ --> temporary AAC M4A

temporary video MP4 + temporary audio M4A
                  |
                  v
FFmpeg stream-copy mux (`-c copy`) --> final MP4
```

FFmpeg never recreates the visual effects and never re-encodes the successful MediaBunny H.264 video.

## Approaches Considered

### Shared Canvas 2D + MediaBunny

Selected. It preserves the existing visual implementation, supports deterministic timestamps, and avoids raw-frame IPC between JavaScript and Rust.

### Shared WebGL2 + MediaBunny

Potentially faster for particles, blur, glow, RGB split, and 4K, but it requires rewriting the effects. It is deferred until profiling proves Canvas 2D is the bottleneck.

### Shared Canvas + FFmpeg rawvideo pipe

It preserves the composition but moves very large uncompressed frames through an IPC or pipe boundary. It is retained only as a possible future fallback, not the main renderer.

## Render Snapshot

Starting an export creates an immutable `RenderSnapshot`. It contains:

- Resolution and FPS.
- Total timeline duration.
- Track order and durations.
- All visual settings and effect parameters.
- Resolved asset paths.
- A deterministic `visualSeed` persisted with the project.
- Overlay-video timeline segments.
- Output path and codec configuration.

Changes made in the UI after export starts do not change the active job.

## Deterministic Timing Contract

All visual state is derived from the snapshot and timeline time.

```text
timeSeconds = frameIndex / fps
```

The visual renderer must not use:

- `performance.now()` for animation state.
- Wall-clock time.
- `Math.random()`.
- React render timing.
- The current speed of audio or video HTML elements.

Particles and randomized clip order use a seeded pseudo-random generator derived from `visualSeed`. The seed is created once for older projects that do not have one, then persisted in project data. It must not be derived from job ID, wall-clock time, or export filename. Preview and export therefore use the same seed, and the same project snapshot produces the same frame.

## Shared Visual Renderer

The current drawing logic will be extracted from `PreviewPlayer` into focused modules. The central API will conceptually be:

```ts
renderFrame({
  canvas,
  frameIndex,
  timeSeconds,
  snapshot,
  audioFeatures,
  overlayFrame,
  assets,
}): void
```

It owns visual composition only:

- Background image or fallback background.
- Overlay-video frame.
- Ken Burns transforms.
- Beat zoom, shake, flash, and RGB split.
- Static overlay graphic.
- Particle atmosphere effects.
- Waveform, equalizer bars, circular visualizer, and logo.
- Progress bar.

Coordinates and effect sizes are normalized against the selected render resolution. Preview renders at the selected output resolution and is downscaled only for display by the presentation canvas or CSS.

## Audio Feature Timeline

Live `AnalyserNode` output cannot be the source of truth because it depends on playback scheduling. Before preview/export parity can be guaranteed, audio features are generated deterministically.

For each track, PCM is decoded and analyzed sequentially using a fixed window, hop size, and band mapping. The analyzer produces compact typed arrays containing:

- Waveform samples.
- Spectrum bands.
- Bass, mid, and high energy.
- Beat-onset strength.
- Smoothed beat envelope.

Tracks are processed one at a time so memory is bounded by the largest decoded track plus the compact feature timeline. Preview and export read the same feature record for a given frame index.

The existing EQ audio processing remains independent of the feature timeline in the first implementation. Visual analysis uses the same decoded source consistently for preview and export.

## Overlay Video Timeline

Overlay-video order, looping, and clip boundaries are resolved once in `RenderSnapshot`. A seeded ordering algorithm replaces runtime randomness.

MediaBunny input and `VideoSampleSink` or `CanvasSink` provide the overlay frame for a requested timeline timestamp. Sequential export uses sequential decoding. Preview seeking may reopen or reposition the decoder, but the requested source timestamp remains identical.

Both preview and export pass the resulting frame to the same `VisualRenderer`.

## Preview Pipeline

Preview uses the shared renderer rather than maintaining separate effect formulas.

1. The preview clock comes from playlist time.
2. Playlist time maps to a deterministic frame index.
3. Audio features and overlay frame are selected for that frame.
4. The shared renderer draws to an `OffscreenCanvas` where supported.
5. The rendered bitmap is presented in the visible canvas.

Preview may skip presentation frames when the UI is overloaded, but it must not alter the state of later frames.

## Export Pipeline

1. Freeze `RenderSnapshot`.
2. Resolve and validate all assets.
3. Build the audio-feature and overlay timelines.
4. Runtime-probe MediaBunny/WebCodecs AVC support for the exact resolution, FPS, and bitrate.
5. Start an export worker with an `OffscreenCanvas`.
6. For each frame index, call the shared renderer and `await CanvasSource.add(timestamp, duration)`.
7. Stream encoded MP4 writes to a temporary file using chunked positional writes; do not retain the complete output in a `BufferTarget`.
8. Prepare concatenated, EQ-processed AAC audio with FFmpeg.
9. Mux the temporary H.264 video and AAC audio with FFmpeg stream copy.
10. Validate the final file with FFprobe, move it into the requested destination, and remove temporary files.

The renderer loop has no playback delay. Its speed is limited only by drawing, overlay decoding, encoding, and disk throughput.

## MediaBunny Output and Disk Writing

The primary output is video-only MP4 using `CanvasSource` with AVC. Encoder configuration is checked at runtime rather than assumed from browser version.

Large jobs use `StreamTarget` with chunked writes. Each chunk includes a target byte position; Rust writes the bytes at that position. Chunks must not be blindly appended because MP4 output may rewrite earlier byte ranges.

The initial chunk size is 8 MiB and can be changed after profiling. At most a small bounded number of writes may be in flight.

## Audio and Final Mux

FFmpeg remains responsible for:

- Concatenating playlist audio.
- Applying the configured EQ.
- Encoding AAC to a temporary M4A file.
- Trimming or padding audio to the exact video duration.
- Final MP4 muxing with `-c:v copy -c:a copy` and fast-start metadata.

The final mux must not decode or re-encode the H.264 video.

## Codec Fallback

The application probes AVC encoding for the requested settings before starting a long job.

Fallback order:

1. MediaBunny AVC using the runtime-selected WebCodecs implementation.
2. MediaBunny VP9 WebM followed by an explicit compatibility conversion warning when AVC is unavailable.
3. Fail before rendering with an actionable message if neither supported encoder is available.

The fallback must continue to use the shared Canvas renderer. It must never silently switch to the visually different native FFmpeg filter renderer.

## Progress Reporting

Progress is phase-based:

- Validation and asset loading.
- Audio analysis.
- Frame rendering and video encoding.
- Audio preparation.
- Final stream-copy mux and validation.

Frame-render progress is calculated from completed frame count. ETA uses a moving average of recent frame throughput rather than total elapsed time from the first frame.

## Cancellation and Cleanup

Cancellation must:

- Signal the export worker.
- Stop adding MediaBunny frames and cancel the output.
- Kill only the FFmpeg process owned by the job, if running.
- Close temporary file handles.
- Delete job-scoped temporary files.
- Emit one final `cancelled` state.

Cleanup is also executed after errors. Temporary paths are scoped by validated job IDs.

## Error Handling

Errors are reported with phase, actionable summary, and technical detail. Required cases include:

- Unsupported AVC configuration.
- Missing or unreadable assets.
- Overlay decode failure.
- MediaBunny encoder failure.
- Disk full or positional-write failure.
- FFmpeg/FFprobe unavailable.
- Audio preparation failure.
- Final mux or validation failure.

FFmpeg stdout and stderr are drained concurrently to prevent pipe-buffer deadlocks. The last relevant stderr lines are preserved in the render job.

## Migration Strategy

### Phase 1: Deterministic shared renderer

- Extract drawing code without changing its intended appearance.
- Introduce snapshot, seeded timing, and audio-feature interfaces.
- Make preview use the shared renderer.
- Add frame snapshot tests.

### Phase 2: MediaBunny video export

- Add codec probing and export worker.
- Add streamed positional writes to Rust.
- Produce and validate video-only MP4.

### Phase 3: Audio and final mux

- Prepare AAC/EQ audio.
- Stream-copy mux and validate final output.
- Implement progress, cancel, and cleanup.

### Phase 4: Remove obsolete paths

- Remove real-time `MediaRecorder` WebM export.
- Remove unused JPEG-per-frame IPC export.
- Keep native FFmpeg visual rendering only if explicitly exposed as a separate non-parity mode; otherwise remove it after the replacement passes acceptance tests.

## Verification

### Unit tests

- Frame-index/time conversion.
- Seeded particle and overlay ordering.
- Timeline-to-track mapping.
- Beat envelope decay.
- Resolution-normalized positioning.
- Progress and ETA calculations.

### Frame parity tests

For representative project snapshots, render preview and export-source frames at fixed timestamps and compare uncompressed pixels. The pre-encode canvases must be identical for the same runtime, resolution, frame index, assets, and snapshot.

Required timestamps include:

- First and last frames.
- Track transitions.
- Overlay-video boundaries.
- Beat peaks and decay frames.
- Ken Burns cycle boundaries.
- Particle-heavy scenes.

### Encoded-output tests

- FFprobe confirms H.264 video, AAC audio, selected resolution/FPS, and expected duration.
- Decoded-frame comparisons use a compression-aware tolerance.
- Audio/video sync is checked at track transitions and final duration.
- Cancellation leaves no active process or locked temporary file.
- Long-job tests confirm bounded memory and no real-time wait.

### Manual acceptance matrix

- 720p, 1080p, and 4K.
- 24, 25, 30, and 60 FPS.
- Every visualizer type.
- Every beat preset and individual beat toggle.
- Every particle effect and color.
- Background image only, overlay video only, and both combined.
- Static overlay image and center logo.
- Single-track and multi-track playlists.

## Acceptance Criteria

1. Preview and pre-encode export frames use the same `VisualRenderer` and match for the same frame inputs.
2. Export is not tied to audio playback duration.
3. Successful AVC jobs produce MP4 without video re-encoding during final mux.
4. Output resolution, FPS, duration, video codec, and audio codec match the selected settings.
5. All current visual effects remain available.
6. Overlay order and particle behavior are deterministic.
7. Long exports use streamed output rather than retaining the complete video in JavaScript memory.
8. Cancellation and errors clean up job resources and expose a useful message.
9. Existing project files and settings remain loadable.
10. Frontend production build, Rust checks, automated tests, and representative parity fixtures pass.
