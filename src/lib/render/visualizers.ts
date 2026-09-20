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

export interface RadialSpectrumBar {
  angle: number;
  innerRadius: number;
  outerRadius: number;
  amplitude: number;
}

export interface RadialSpectrumGeometry {
  baseRadius: number;
  logoRadius: number;
  rotation: number;
  pulse: number;
  bars: RadialSpectrumBar[];
}

/**
 * Pure geometry for the radial visualizer. Keeping this separate from Canvas
 * drawing makes preview/export parity easy to test and keeps audio response
 * predictable for every frame.
 */
export function computeRadialSpectrumGeometry(
  features: Pick<AudioFrameFeatures, "spectrum" | "bass" | "beatEnvelope">,
  scale: number,
  timeSeconds: number,
  barCount = 96,
): RadialSpectrumGeometry {
  const safeScale = Math.max(0.1, scale);
  const safeBass = Math.max(0, Math.min(1, features.bass));
  const pulse = Math.max(0, Math.min(1, features.beatEnvelope));
  const count = Math.max(24, Math.floor(barCount));
  const baseRadius = (112 + safeBass * 10 + pulse * 18) * safeScale;
  const rotation = timeSeconds * 0.22 + Math.sin(timeSeconds * 0.7) * 0.025;
  const spectrumLimit = Math.max(1, Math.min(features.spectrum.length, 192));
  const bars = Array.from({ length: count }, (_, index) => {
    const spectrumIndex = Math.min(
      features.spectrum.length - 1,
      Math.floor((index / count) * spectrumLimit),
    );
    const amplitude = features.spectrum.length > 0
      ? Math.max(0, Math.min(1, (features.spectrum[spectrumIndex] ?? 0) / 255))
      : 0;
    const ripple = Math.sin(timeSeconds * 3.2 + index * 0.31) * 0.5 + 0.5;
    const innerRadius = baseRadius + (ripple * 2 + pulse * 4) * safeScale;
    const barLength = (12 + amplitude * 92 + pulse * (10 + amplitude * 22)) * safeScale;
    return {
      angle: rotation + (index / count) * Math.PI * 2,
      innerRadius,
      outerRadius: innerRadius + barLength,
      amplitude,
    };
  });

  return {
    baseRadius,
    logoRadius: baseRadius * (0.66 + pulse * 0.06),
    rotation,
    pulse,
    bars,
  };
}

export function drawVisualizer(
  ctx: CanvasContext,
  settings: RenderSettings,
  features: AudioFrameFeatures,
  logo: CanvasImageSource | null,
  logoSize: { width: number; height: number } | null,
  width: number,
  height: number,
  timeSeconds = 0,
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
  } else if (settings.visualizer === "radial_spectrum") {
    const geometry = computeRadialSpectrumGeometry(features, scale, timeSeconds);
    const gradient = ctx.createConicGradient(geometry.rotation, 0, 0);
    gradient.addColorStop(0, "#f43f5e");
    gradient.addColorStop(0.25, "#eab308");
    gradient.addColorStop(0.5, "#06b6d4");
    gradient.addColorStop(0.75, "#a855f7");
    gradient.addColorStop(1, "#f43f5e");
    const style = colorStyle(settings, gradient);

    // A soft halo gives the beat pulse depth without obscuring the spectrum.
    const haloRadius = geometry.baseRadius + (42 + geometry.pulse * 24) * scale;
    const halo = ctx.createRadialGradient(0, 0, geometry.baseRadius * 0.35, 0, 0, haloRadius);
    halo.addColorStop(0, effectColorForVisualizer(settings, 0.22 + geometry.pulse * 0.16));
    halo.addColorStop(0.55, effectColorForVisualizer(settings, 0.08 + geometry.pulse * 0.08));
    halo.addColorStop(1, "rgba(0, 0, 0, 0)");
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(0, 0, haloRadius, 0, Math.PI * 2);
    ctx.fill();

    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    ctx.globalAlpha = 0.76 + geometry.pulse * 0.2;
    ctx.lineCap = "round";
    for (const bar of geometry.bars) {
      const cos = Math.cos(bar.angle);
      const sin = Math.sin(bar.angle);
      ctx.beginPath();
      ctx.moveTo(cos * bar.innerRadius, sin * bar.innerRadius);
      ctx.lineTo(cos * bar.outerRadius, sin * bar.outerRadius);
      ctx.lineWidth = Math.max(1.5, (1.8 + bar.amplitude * 2.4 + geometry.pulse * 0.8) * scale);
      ctx.strokeStyle = style;
      ctx.stroke();
    }
    ctx.restore();

    ctx.beginPath();
    ctx.arc(0, 0, geometry.baseRadius, 0, Math.PI * 2);
    ctx.lineWidth = Math.max(1.5, 2.5 * scale);
    ctx.strokeStyle = style;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 0, geometry.baseRadius * (0.9 + geometry.pulse * 0.025), 0, Math.PI * 2);
    ctx.lineWidth = Math.max(1, 1.2 * scale);
    ctx.globalAlpha = 0.55;
    ctx.strokeStyle = style;
    ctx.stroke();
    ctx.globalAlpha = 1;

    if (!logo || !logoSize) {
      ctx.fillStyle = "rgba(8, 13, 28, 0.82)";
      ctx.beginPath();
      ctx.arc(0, 0, geometry.logoRadius, 0, Math.PI * 2);
      ctx.fill();
    }
    drawCircularLogo(ctx, logo, logoSize, geometry.logoRadius, scale, style);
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

function effectColorForVisualizer(settings: RenderSettings, alpha: number): string {
  const safeAlpha = Math.max(0, Math.min(1, alpha));
  switch (settings.visualizerColor) {
    case "cyan": return `rgba(6, 182, 212, ${safeAlpha})`;
    case "pink": return `rgba(236, 72, 153, ${safeAlpha})`;
    case "gold": return `rgba(234, 179, 8, ${safeAlpha})`;
    case "purple": return `rgba(168, 85, 247, ${safeAlpha})`;
    case "white": return `rgba(255, 255, 255, ${safeAlpha})`;
    default: return `rgba(99, 102, 241, ${safeAlpha})`;
  }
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
