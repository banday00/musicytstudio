import { useCallback } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { Film, X, Video, Plus, Trash2, Shuffle, Sparkles } from "lucide-react";
import { useProjectStore } from "../../store/useProjectStore";
import type { OverlayEffectType } from "../../types";

export function OverlayVideoPicker() {
  const { overlayVideos, addOverlayVideos, removeOverlayVideo, clearOverlayVideos, renderSettings, updateRenderSettings } =
    useProjectStore();

  const handleAddVideos = useCallback(async () => {
    try {
      const selected = await open({
        multiple: true,
        title: "Select Footage Videos",
        filters: [
          {
            name: "Videos",
            extensions: ["mp4", "mov", "webm", "mkv", "avi"],
          },
        ],
      });

      if (selected) {
        const paths = Array.isArray(selected) ? selected : [selected];
        const validPaths = paths.filter((p): p is string => typeof p === "string");
        if (validPaths.length > 0) {
          addOverlayVideos(validPaths);
        }
      }
    } catch (err) {
      console.error("Video picker error:", err);
    }
  }, [addOverlayVideos]);

  const getFilename = (path: string) => {
    return path.split(/[/\\]/).pop() || path;
  };

  return (
    <div className="p-4 flex flex-col gap-4">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Video size={14} className="text-[var(--color-accent)]" />
          <span className="text-xs font-semibold uppercase tracking-wider text-[var(--color-text-secondary)]">
            Video Footage
          </span>
          {overlayVideos.length > 0 && (
            <span className="text-[10px] text-[var(--color-accent)] bg-[var(--color-accent-dim)] px-2 py-0.5 rounded-full font-semibold">
              {overlayVideos.length} video{overlayVideos.length !== 1 ? "s" : ""}
            </span>
          )}
        </div>
        {overlayVideos.length > 0 && (
          <button
            className="btn btn-ghost btn-sm text-[var(--color-error)] hover:bg-[rgba(239,68,68,0.1)]"
            onClick={clearOverlayVideos}
            title="Remove all videos"
          >
            <Trash2 size={12} />
            <span className="text-[10px]">Clear</span>
          </button>
        )}
      </div>

      {/* Video List */}
      {overlayVideos.length > 0 ? (
        <div className="flex flex-col gap-1.5 max-h-[280px] overflow-y-auto pr-1">
          {overlayVideos.map((videoPath, index) => (
            <div
              key={videoPath}
              className="group flex items-center gap-2.5 p-2.5 rounded-lg border border-[var(--color-border)] bg-[var(--color-surface-0)] hover:border-[var(--color-border-hover)] transition-all"
            >
              {/* Index */}
              <span className="text-[10px] text-[var(--color-text-muted)] font-mono w-4 text-center flex-shrink-0">
                {index + 1}
              </span>

              {/* Icon */}
              <div className="p-1.5 rounded-md bg-[var(--color-bg)] flex-shrink-0">
                <Film size={12} className="text-[var(--color-accent)]" />
              </div>

              {/* Filename */}
              <span className="text-xs text-[var(--color-text-secondary)] font-medium truncate flex-1 min-w-0">
                {getFilename(videoPath)}
              </span>

              {/* Remove button */}
              <button
                className="btn btn-icon btn-ghost btn-sm opacity-0 group-hover:opacity-100 transition-opacity flex-shrink-0 text-[var(--color-text-muted)] hover:text-[var(--color-error)]"
                onClick={() => removeOverlayVideo(videoPath)}
                title="Remove video"
              >
                <X size={12} />
              </button>
            </div>
          ))}
        </div>
      ) : null}

      {/* Add Videos Button */}
      {overlayVideos.length === 0 ? (
        <button
          className="w-full aspect-video rounded-xl border-2 border-dashed border-[var(--color-border)] hover:border-[var(--color-accent)] bg-[var(--color-surface-0)] flex flex-col items-center justify-center gap-3 transition-colors cursor-pointer"
          onClick={handleAddVideos}
        >
          <Film
            size={32}
            strokeWidth={1.5}
            className="text-[var(--color-text-muted)]"
          />
          <div className="text-center">
            <p className="text-sm font-medium text-[var(--color-text-secondary)]">
              Add Footage Videos
            </p>
            <p className="text-[10px] text-[var(--color-text-muted)] mt-0.5">
              MP4, MOV, MKV • Multiple files supported
            </p>
          </div>
        </button>
      ) : (
        <button
          className="w-full flex items-center justify-center gap-2 py-2.5 rounded-lg border border-dashed border-[var(--color-border)] hover:border-[var(--color-accent)] bg-[var(--color-surface-0)] transition-colors cursor-pointer"
          onClick={handleAddVideos}
        >
          <Plus size={14} className="text-[var(--color-text-muted)]" />
          <span className="text-xs font-medium text-[var(--color-text-secondary)]">
            Add More Videos
          </span>
        </button>
      )}

      {/* Particle Overlay Effects */}
      <div className="pt-2 border-t border-[var(--color-border)]">
        <div className="flex items-center gap-2 mb-2">
          <Sparkles size={14} className="text-[var(--color-accent)]" />
          <span className="text-xs font-semibold uppercase tracking-wider text-[var(--color-text-secondary)]">
            Particle Atmosphere Effects
          </span>
        </div>
        <div className="grid grid-cols-3 gap-1.5">
          {([
            { id: "none", label: "None", icon: "🚫" },
            { id: "dust", label: "Floating Dust", icon: "🌌" },
            { id: "snow", label: "Snowfall", icon: "❄️" },
            { id: "rain", label: "Rain Streaks", icon: "🌧️" },
            { id: "light_leak", label: "Light Leaks", icon: "💡" },
            { id: "sparkles", label: "Sparkles", icon: "✨" },
          ] as { id: OverlayEffectType; label: string; icon: string }[]).map((fx) => (
            <button
              key={fx.id}
              className={`flex flex-col items-center p-2 rounded-lg border transition-all ${
                renderSettings.overlayEffect === fx.id
                  ? "border-[var(--color-accent)] bg-[var(--color-accent-dim)] text-[var(--color-accent-light)] font-semibold shadow-sm"
                  : "border-[var(--color-border)] bg-[var(--color-surface-0)] text-[var(--color-text-secondary)] hover:border-[var(--color-border-hover)]"
              }`}
              onClick={() => updateRenderSettings({ overlayEffect: fx.id })}
            >
              <span className="text-sm">{fx.icon}</span>
              <span className="text-[10px] font-medium mt-0.5 text-center leading-tight">{fx.label}</span>
            </button>
          ))}
        </div>
      </div>

      {/* Info box */}
      <div className="bg-[var(--color-surface-0)] rounded-lg p-3 border border-[var(--color-border)]">
        <div className="flex items-start gap-2">
          <Shuffle size={12} className="text-[var(--color-accent)] mt-0.5 flex-shrink-0" />
          <p className="text-[11px] text-[var(--color-text-muted)] leading-relaxed">
            Video footage akan di-<strong className="text-[var(--color-text-secondary)]">random shuffle</strong> dan di-loop terus-menerus hingga mengisi seluruh durasi audio. Efek partikel (debu, salju, hujan, light leak) akan di-render di atas video secara live!
          </p>
        </div>
      </div>
    </div>
  );
}
