export function frameToSeconds(frame: number, fps: number): number {
  if (!Number.isFinite(frame) || frame < 0) return 0;
  if (!Number.isFinite(fps) || fps <= 0) return 0;
  return frame / fps;
}

export function secondsToFrame(seconds: number, fps: number): number {
  if (!Number.isFinite(seconds) || seconds <= 0) return 0;
  if (!Number.isFinite(fps) || fps <= 0) return 0;
  return Math.max(0, Math.floor(seconds * fps + 1e-7));
}

export function locatePlaylistTime(
  durations: number[],
  time: number,
): { trackIndex: number; localTime: number } {
  if (durations.length === 0) return { trackIndex: 0, localTime: 0 };

  const safeTime = Number.isFinite(time) ? Math.max(0, time) : 0;
  let offset = 0;
  for (let trackIndex = 0; trackIndex < durations.length; trackIndex++) {
    const duration = Math.max(0, durations[trackIndex] ?? 0);
    if (safeTime < offset + duration || trackIndex === durations.length - 1) {
      return {
        trackIndex,
        localTime: Math.min(duration, Math.max(0, safeTime - offset)),
      };
    }
    offset += duration;
  }

  return { trackIndex: 0, localTime: 0 };
}

export function normalizeVisualSeed(
  seed: string | undefined,
  projectIdentity: string,
): string {
  if (seed?.trim()) return seed.trim();

  let hash = 2166136261;
  const source = projectIdentity || "Untitled Project";
  for (const char of source) {
    hash ^= char.charCodeAt(0);
    hash = Math.imul(hash, 16777619);
  }
  return `visual-${(hash >>> 0).toString(16).padStart(8, "0")}`;
}

export function resolutionSize(resolution: string): { width: number; height: number } {
  if (resolution === "720p") return { width: 1280, height: 720 };
  if (resolution.toLowerCase() === "4k") return { width: 3840, height: 2160 };
  return { width: 1920, height: 1080 };
}
