import { useCallback, useEffect, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { ImagePlus, X, Image as ImageIcon, Sliders, Type } from "lucide-react";
import { useProjectStore } from "../../store/useProjectStore";
import { readImageBase64 } from "../../lib/tauri";

export function ImagePicker() {
  const {
    backgroundImage,
    setBackgroundImage,
    renderSettings,
    updateRenderSettings,
  } = useProjectStore();

  const [bgPreviewUrl, setBgPreviewUrl] = useState<string | null>(null);
  const [overlayPreviewUrl, setOverlayPreviewUrl] = useState<string | null>(null);

  const overlayImage = renderSettings.overlayImage || null;

  // Fetch Base64 for background image
  useEffect(() => {
    if (!backgroundImage) {
      setBgPreviewUrl(null);
      return;
    }
    let isMounted = true;
    readImageBase64(backgroundImage)
      .then((b64) => {
        if (isMounted) setBgPreviewUrl(b64);
      })
      .catch((err) => {
        console.error("Failed to load bg image preview:", err);
        if (isMounted) setBgPreviewUrl(null);
      });
    return () => {
      isMounted = false;
    };
  }, [backgroundImage]);

  // Fetch Base64 for overlay graphic image
  useEffect(() => {
    if (!overlayImage) {
      setOverlayPreviewUrl(null);
      return;
    }
    let isMounted = true;
    readImageBase64(overlayImage)
      .then((b64) => {
        if (isMounted) setOverlayPreviewUrl(b64);
      })
      .catch((err) => {
        console.error("Failed to load overlay image preview:", err);
        if (isMounted) setOverlayPreviewUrl(null);
      });
    return () => {
      isMounted = false;
    };
  }, [overlayImage]);

  const handleSelectBg = useCallback(async () => {
    try {
      const selected = await open({
        multiple: false,
        title: "Select Background Image",
        filters: [{ name: "Images", extensions: ["jpg", "jpeg", "png", "bmp", "webp"] }],
      });
      if (selected && typeof selected === "string") {
        setBackgroundImage(selected);
      }
    } catch (err) {
      console.error("BG image picker error:", err);
    }
  }, [setBackgroundImage]);

  const handleSelectOverlay = useCallback(async () => {
    try {
      const selected = await open({
        multiple: false,
        title: "Select Overlay Graphic / Text PNG",
        filters: [{ name: "Images", extensions: ["png", "webp", "jpg", "jpeg", "bmp"] }],
      });
      if (selected && typeof selected === "string") {
        updateRenderSettings({ overlayImage: selected });
      }
    } catch (err) {
      console.error("Overlay image picker error:", err);
    }
  }, [updateRenderSettings]);

  return (
    <div className="p-4 flex flex-col gap-6 overflow-y-auto max-h-full">
      {/* SECTION 1: BACKGROUND IMAGE */}
      <div className="space-y-3">
        <div className="flex items-center gap-2">
          <ImageIcon size={14} className="text-[var(--color-accent)]" />
          <span className="text-xs font-semibold uppercase tracking-wider text-[var(--color-text-secondary)]">
            Main Background Image
          </span>
        </div>

        {backgroundImage ? (
          <div className="relative group">
            <div className="w-full aspect-video rounded-xl overflow-hidden border-2 border-[var(--color-border)] bg-[var(--color-surface-0)] flex items-center justify-center">
              {bgPreviewUrl ? (
                <img src={bgPreviewUrl} alt="Background" className="w-full h-full object-cover" />
              ) : (
                <div className="flex flex-col items-center gap-2 text-[var(--color-text-muted)]">
                  <div className="w-6 h-6 border-2 border-[var(--color-accent)] border-t-transparent rounded-full animate-spin" />
                  <span className="text-xs">Loading preview...</span>
                </div>
              )}
            </div>

            <button
              className="absolute top-2 right-2 btn btn-icon btn-danger btn-sm opacity-0 group-hover:opacity-100 transition-opacity"
              onClick={() => setBackgroundImage(null)}
              title="Remove background image"
            >
              <X size={14} />
            </button>
            <p className="text-[10px] text-[var(--color-text-muted)] mt-1.5 truncate font-mono">
              {backgroundImage.split(/[/\\]/).pop()}
            </p>
          </div>
        ) : (
          <button
            className="w-full aspect-video rounded-xl border-2 border-dashed border-[var(--color-border)] hover:border-[var(--color-accent)] bg-[var(--color-surface-0)] flex flex-col items-center justify-center gap-2 transition-colors cursor-pointer"
            onClick={handleSelectBg}
          >
            <ImagePlus size={28} strokeWidth={1.5} className="text-[var(--color-text-muted)]" />
            <div className="text-center">
              <p className="text-xs font-medium text-[var(--color-text-secondary)]">Select Background Image</p>
              <p className="text-[9px] text-[var(--color-text-muted)] mt-0.5">JPG, PNG, WebP • Base layer (receives beat effect)</p>
            </div>
          </button>
        )}
      </div>

      <div className="border-t border-[var(--color-border)]/60" />

      {/* SECTION 2: OVERLAY GRAPHIC / TEXT PNG */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Type size={14} className="text-[var(--color-accent-light)]" />
            <span className="text-xs font-semibold uppercase tracking-wider text-[var(--color-text-secondary)]">
              Overlay Graphic / Text PNG
            </span>
          </div>
          <span className="text-[9px] bg-purple-500/20 text-purple-300 px-1.5 py-0.5 rounded border border-purple-500/30">
            Immune to Beat Effect
          </span>
        </div>

        <p className="text-[10px] text-[var(--color-text-muted)] leading-relaxed">
          Tambahkan gambar PNG transparan (seperti logo banner, tulisan/judul lagu, atau watermark). Layer ini **bebas dari efek Jedag-Jedug** sehingga tetap diam & tajam.
        </p>

        {overlayImage ? (
          <div className="space-y-3">
            <div className="relative group">
              <div className="w-full aspect-video rounded-xl overflow-hidden border-2 border-[var(--color-accent)]/40 bg-[var(--color-surface-0)] flex items-center justify-center p-4">
                {overlayPreviewUrl ? (
                  <img src={overlayPreviewUrl} alt="Overlay Graphic" className="max-w-full max-h-full object-contain" />
                ) : (
                  <div className="flex flex-col items-center gap-2 text-[var(--color-text-muted)]">
                    <div className="w-6 h-6 border-2 border-[var(--color-accent)] border-t-transparent rounded-full animate-spin" />
                    <span className="text-xs">Loading overlay...</span>
                  </div>
                )}
              </div>

              <button
                className="absolute top-2 right-2 btn btn-icon btn-danger btn-sm opacity-0 group-hover:opacity-100 transition-opacity"
                onClick={() => updateRenderSettings({ overlayImage: null })}
                title="Remove overlay graphic"
              >
                <X size={14} />
              </button>
              <p className="text-[10px] text-[var(--color-text-muted)] mt-1.5 truncate font-mono">
                {overlayImage.split(/[/\\]/).pop()}
              </p>
            </div>

            {/* Controls for Position, Scale, Opacity */}
            <div className="p-3 bg-[var(--color-surface-0)] border border-[var(--color-border)] rounded-xl space-y-3">
              <div className="flex items-center gap-1.5 text-[10px] font-semibold text-[var(--color-text-secondary)] uppercase tracking-wider">
                <Sliders size={12} className="text-[var(--color-accent)]" />
                Overlay Position & Size Controls
              </div>

              {/* Position X */}
              <div className="space-y-1">
                <div className="flex justify-between text-[10px]">
                  <span className="text-[var(--color-text-muted)]">X Position (Horizontal)</span>
                  <span className="font-mono text-[var(--color-accent-light)]">{renderSettings.overlayImageX}%</span>
                </div>
                <input
                  type="range"
                  min="0"
                  max="100"
                  value={renderSettings.overlayImageX}
                  onChange={(e) => updateRenderSettings({ overlayImageX: parseInt(e.target.value) })}
                  className="w-full h-1 bg-[var(--color-surface-2)] accent-[var(--color-accent)] rounded cursor-pointer"
                />
              </div>

              {/* Position Y */}
              <div className="space-y-1">
                <div className="flex justify-between text-[10px]">
                  <span className="text-[var(--color-text-muted)]">Y Position (Vertical)</span>
                  <span className="font-mono text-[var(--color-accent-light)]">{renderSettings.overlayImageY}%</span>
                </div>
                <input
                  type="range"
                  min="0"
                  max="100"
                  value={renderSettings.overlayImageY}
                  onChange={(e) => updateRenderSettings({ overlayImageY: parseInt(e.target.value) })}
                  className="w-full h-1 bg-[var(--color-surface-2)] accent-[var(--color-accent)] rounded cursor-pointer"
                />
              </div>

              {/* Scale / Size */}
              <div className="space-y-1">
                <div className="flex justify-between text-[10px]">
                  <span className="text-[var(--color-text-muted)]">Scale / Size</span>
                  <span className="font-mono text-[var(--color-accent-light)]">{renderSettings.overlayImageScale}%</span>
                </div>
                <input
                  type="range"
                  min="10"
                  max="200"
                  value={renderSettings.overlayImageScale}
                  onChange={(e) => updateRenderSettings({ overlayImageScale: parseInt(e.target.value) })}
                  className="w-full h-1 bg-[var(--color-surface-2)] accent-[var(--color-accent)] rounded cursor-pointer"
                />
              </div>

              {/* Opacity */}
              <div className="space-y-1">
                <div className="flex justify-between text-[10px]">
                  <span className="text-[var(--color-text-muted)]">Opacity</span>
                  <span className="font-mono text-[var(--color-accent-light)]">{renderSettings.overlayImageOpacity}%</span>
                </div>
                <input
                  type="range"
                  min="10"
                  max="100"
                  value={renderSettings.overlayImageOpacity}
                  onChange={(e) => updateRenderSettings({ overlayImageOpacity: parseInt(e.target.value) })}
                  className="w-full h-1 bg-[var(--color-surface-2)] accent-[var(--color-accent)] rounded cursor-pointer"
                />
              </div>
            </div>
          </div>
        ) : (
          <button
            className="w-full aspect-video rounded-xl border-2 border-dashed border-[var(--color-border)] hover:border-[var(--color-accent)] bg-[var(--color-surface-0)] flex flex-col items-center justify-center gap-2 transition-colors cursor-pointer"
            onClick={handleSelectOverlay}
          >
            <Type size={28} strokeWidth={1.5} className="text-[var(--color-text-muted)]" />
            <div className="text-center">
              <p className="text-xs font-medium text-[var(--color-text-secondary)]">Select Overlay PNG Graphic</p>
              <p className="text-[9px] text-[var(--color-text-muted)] mt-0.5">Transparent PNG Title / Logo / Watermark</p>
            </div>
          </button>
        )}
      </div>
    </div>
  );
}
