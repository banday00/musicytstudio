import type { RenderSettings } from "../../types";
import type { AudioFrameFeatures } from "./types";

type CanvasContext = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

function colorStyle(
  settings: RenderSettings,
  fallback: string | CanvasGradient,
): string | CanvasGradient {
  switch (settings.visualizerColor) {
    case "cyan": return "#06b6d4";
    case "pink": return "#ec4899";
    case "gold": return "#eab308";
    case "purple": return "#a855f7";
    case "rainbow": return fallback;
    default: return "#ffffff";
  }
}

export function drawVisualizer(
  ctx: CanvasContext,
  settings: RenderSettings,
  features: AudioFrameFeatures,
  logo: CanvasImageSource | null,
  logoSize: { width: number; height: number } | null,
  width: number,
  height: number,
): void {
  if (settings.visualizer === "none") return;

  const scale = (settings.visualizerSize / 100) * (width / 1280);
  const positionX = (width * settings.visualizerCustomX) / 100;
  const positionY = (height * settings.visualizerCustomY) / 100;

  ctx.save();
  ctx.translate(positionX, positionY);

  if (settings.visualizer === "waveform") {
    const gradient = ctx.createLinearGradient(-250 * scale, 0, 250 * scale, 0);
    gradient.addColorStop(0, "#ec4899");
    gradient.addColorStop(0.5, "#06b6d4");
    gradient.addColorStop(1, "#eab308");
    ctx.beginPath();
    ctx.lineWidth = 2.5 * scale;
    ctx.strokeStyle = colorStyle(settings, gradient);
    const totalWidth = 600 * scale;
    const sliceWidth = totalWidth / features.waveform.length;
    let x = -totalWidth / 2;
    for (let index = 0; index < features.waveform.length; index++) {
      const y = (features.waveform[index] / 128 - 1) * 80 * scale;
      if (index === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
      x += sliceWidth;
    }
    ctx.stroke();
  } else if (settings.visualizer === "eq_bars") {
    const barCount = 48;
    const totalWidth = 600 * scale;
    const barWidth = totalWidth / barCount - 2;
    const startX = -totalWidth / 2;
    const gradient = ctx.createLinearGradient(startX, 0, startX + totalWidth, 0);
    gradient.addColorStop(0, "#f43f5e");
    gradient.addColorStop(0.33, "#eab308");
    gradient.addColorStop(0.66, "#06b6d4");
    gradient.addColorStop(1, "#a855f7");
    ctx.fillStyle = colorStyle(settings, gradient);
    for (let index = 0; index < barCount; index++) {
      const spectrumIndex = Math.floor((index / barCount) * features.spectrum.length);
      const barHeight = (features.spectrum[spectrumIndex] / 255) * 130 * scale;
      ctx.fillRect(startX + index * (barWidth + 2), -barHeight, barWidth, barHeight);
    }
  } else if (settings.visualizer === "circular") {
    const baseRadius = 80 * scale;
    const gradient = ctx.createConicGradient(0, 0, 0);
    gradient.addColorStop(0, "#f43f5e");
    gradient.addColorStop(0.25, "#eab308");
    gradient.addColorStop(0.5, "#06b6d4");
    gradient.addColorStop(0.75, "#a855f7");
    gradient.addColorStop(1, "#f43f5e");
    const style = colorStyle(settings, gradient);
    ctx.beginPath();
    ctx.arc(0, 0, baseRadius - 2, 0, Math.PI * 2);
    ctx.lineWidth = 2 * scale;
    ctx.strokeStyle = style;
    ctx.stroke();

    for (let index = 0; index < 64; index++) {
      const angle = (index / 64) * Math.PI * 2;
      const length = (features.spectrum[index] / 255) * 90 * scale;
      ctx.beginPath();
      ctx.moveTo(Math.cos(angle) * baseRadius, Math.sin(angle) * baseRadius);
      ctx.lineTo(Math.cos(angle) * (baseRadius + length), Math.sin(angle) * (baseRadius + length));
      ctx.lineWidth = 3 * scale;
      ctx.lineCap = "round";
      ctx.strokeStyle = style;
      ctx.stroke();
    }

    drawCircularLogo(ctx, logo, logoSize, baseRadius - 4, scale, style);
  } else if (settings.visualizer === "glowing_orb") {
    const radius = (60 + features.bass * 50) * scale;
    const mainColor = settings.visualizerColor === "cyan" ? "#06b6d4"
      : settings.visualizerColor === "pink" ? "#ec4899"
      : settings.visualizerColor === "gold" ? "#eab308"
      : settings.visualizerColor === "purple" ? "#a855f7"
      : "#a78bfa";
    const gradient = ctx.createRadialGradient(0, 0, radius * 0.1, 0, 0, radius);
    gradient.addColorStop(0, "#ffffff");
    gradient.addColorStop(0.4, mainColor);
    gradient.addColorStop(1, "rgba(139, 92, 246, 0)");
    ctx.fillStyle = gradient;
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, Math.PI * 2);
    ctx.fill();
    drawCircularLogo(ctx, logo, logoSize, radius * 0.55, scale, "#ffffff");
  }

  ctx.restore();
}

function drawCircularLogo(
  ctx: CanvasContext,
  logo: CanvasImageSource | null,
  logoSize: { width: number; height: number } | null,
  radius: number,
  scale: number,
  strokeStyle: string | CanvasGradient,
): void {
  if (!logo || !logoSize || logoSize.width <= 0 || logoSize.height <= 0) return;
  ctx.save();
  ctx.beginPath();
  ctx.arc(0, 0, Math.max(1, radius), 0, Math.PI * 2);
  ctx.clip();
  ctx.drawImage(logo, -radius, -radius, radius * 2, radius * 2);
  ctx.restore();
  ctx.beginPath();
  ctx.arc(0, 0, Math.max(1, radius), 0, Math.PI * 2);
  ctx.lineWidth = 2.5 * scale;
  ctx.strokeStyle = strokeStyle;
  ctx.stroke();
}
