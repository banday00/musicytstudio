import type { OverlayEffectSettings, OverlayEffectType } from "../../types";
import type { AudioFrameFeatures } from "./types";

type CanvasContext = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

function hashSeed(seed: string, index: number): number {
  let hash = 2166136261 ^ index;
  for (const char of seed) {
    hash ^= char.charCodeAt(0);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) / 0xffff_ffff;
}

export function particleState(
  seed: string,
  index: number,
  timeSeconds: number,
  width: number,
  height: number,
): { phase: number; x: number; y: number } {
  const unit = hashSeed(seed, index);
  const phase = unit * Math.PI * 2;
  return {
    phase,
    x: ((unit * width + timeSeconds * (13 + unit * 19)) % width + width) % width,
    y: (((1 - unit) * height + timeSeconds * (17 + unit * 23)) % height + height) % height,
  };
}

export interface TriangleTrailState {
  direction: "up" | "down";
  x: number;
  y: number;
  size: number;
  tailLength: number;
  alpha: number;
  rotation: number;
}

/** Pure, seed-stable geometry shared by preview and export. */
export function triangleTrailState(
  seed: string,
  index: number,
  timeSeconds: number,
  width: number,
  height: number,
  settings: OverlayEffectSettings,
  beatEnvelope = 0,
): TriangleTrailState {
  const unit = hashSeed(seed, index + 10_000);
  const phase = unit * Math.PI * 2;
  const direction = settings.direction ?? "up";
  const pulse = settings.reactToBeat
    ? Math.max(0, Math.min(1, beatEnvelope))
    : 0;
  const scale = Math.max(0.25, settings.size * (width / 1280));
  const speed = (50 + (index % 15) * 5) * Math.max(0.2, settings.speed) * (1 + pulse * 0.42);
  const tailLength = (22 + (index % 5) * 7) * scale * (1 + pulse * 1.6);
  const cycleHeight = height + tailLength * 2;
  const travel = (timeSeconds * speed + unit * cycleHeight) % cycleHeight;
  const y = direction === "up"
    ? height + tailLength - travel
    : -tailLength + travel;
  const x = ((unit * width + Math.sin(timeSeconds * 0.8 + phase) * width * 0.035) % width + width) % width;
  const size = (5.5 + (index % 4) * 1.5) * scale * (1 + pulse * 0.55);
  const alpha = (0.32 + (index % 4) * 0.11) * (1 + pulse * 0.5);

  return {
    direction,
    x,
    y,
    size,
    tailLength,
    alpha,
    rotation: direction === "up" ? 0 : Math.PI,
  };
}

function effectColor(
  color: OverlayEffectSettings["color"],
  defaultRgb: string,
  alpha: number,
  baseOpacity: number,
): string {
  const safeAlpha = Math.min(1, Math.max(0, alpha * baseOpacity));
  switch (color) {
    case "gold": return `rgba(251, 191, 36, ${safeAlpha})`;
    case "cyan": return `rgba(6, 182, 212, ${safeAlpha})`;
    case "pink": return `rgba(236, 72, 153, ${safeAlpha})`;
    case "red": return `rgba(239, 68, 68, ${safeAlpha})`;
    case "green": return `rgba(34, 197, 94, ${safeAlpha})`;
    case "purple": return `rgba(168, 85, 247, ${safeAlpha})`;
    case "white": return `rgba(255, 255, 255, ${safeAlpha})`;
    default: return defaultRgb.replace("ALPHA", safeAlpha.toFixed(3));
  }
}

export function drawParticleEffect(
  ctx: CanvasContext,
  effect: OverlayEffectType,
  settings: OverlayEffectSettings,
  timeSeconds: number,
  width: number,
  height: number,
  visualSeed: string,
  features?: Pick<AudioFrameFeatures, "beatEnvelope">,
): void {
  if (effect === "none") return;

  const count = Math.max(0, settings.count);
  const speed = settings.speed;
  const size = settings.size * (width / 1280);
  const opacity = settings.opacity;
  const t = timeSeconds * speed;
  const beatEnvelope = features?.beatEnvelope ?? 0;

  ctx.save();

  if (effect === "triangle_trails") {
    ctx.globalCompositeOperation = "lighter";
  }

  if (effect === "light_leak") {
    const pulse = (Math.sin(t * 0.8) * 0.5 + 0.5) * 0.35 + 0.15;
    const gradient = ctx.createRadialGradient(
      width * 0.1,
      height * 0.1,
      10,
      width * 0.2,
      height * 0.2,
      width * 0.6 * size,
    );
    gradient.addColorStop(0, effectColor(settings.color, "rgba(251, 191, 36, ALPHA)", pulse, opacity));
    gradient.addColorStop(0.5, effectColor(settings.color, "rgba(236, 72, 153, ALPHA)", pulse * 0.5, opacity));
    gradient.addColorStop(1, "rgba(0, 0, 0, 0)");
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, width, height);
    ctx.restore();
    return;
  }

  if (effect === "cosmic") {
    const pulse = (Math.sin(t * 0.5) * 0.5 + 0.5) * 0.2 + 0.1;
    const gradient = ctx.createRadialGradient(
      width * 0.5,
      height * 0.5,
      40,
      width * 0.5,
      height * 0.5,
      width * 0.7 * size,
    );
    gradient.addColorStop(0, effectColor(settings.color, "rgba(168, 85, 247, ALPHA)", pulse, opacity));
    gradient.addColorStop(0.5, effectColor(settings.color, "rgba(6, 182, 212, ALPHA)", pulse * 0.4, opacity));
    gradient.addColorStop(1, "rgba(0, 0, 0, 0)");
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, width, height);
  }

  for (let index = 0; index < count; index++) {
    const state = particleState(visualSeed, index, timeSeconds, width, height);
    const phase = state.phase;

    if (effect === "dust") {
      const x = (Math.sin(index * 12.3 + t * 0.2 + phase) * 0.5 + 0.5) * width;
      const y = (Math.cos(index * 34.1 + t * 0.15 + phase) * 0.5 + 0.5) * height;
      const radius = Math.max(0.5, (1.5 + Math.sin(index + t * 2 + phase)) * size);
      ctx.fillStyle = effectColor(settings.color, "rgba(255, 255, 230, ALPHA)", 0.3 + Math.sin(index * 3 + t * 1.5) * 0.2, opacity);
      ctx.beginPath();
      ctx.arc(x, y, radius, 0, Math.PI * 2);
      ctx.fill();
    } else if (effect === "snow") {
      const fallSpeed = (40 + (index % 20) * 4) * speed;
      const x = ((index * 17 + Math.sin(t + index + phase) * 25) % width + width) % width;
      const y = (timeSeconds * fallSpeed + index * 31 + phase * 10) % height;
      const radius = Math.max(0.5, (1.2 + (index % 4) * 0.8) * size);
      ctx.fillStyle = effectColor(settings.color, "rgba(255, 255, 255, ALPHA)", 0.4 + (index % 3) * 0.2, opacity);
      ctx.beginPath();
      ctx.arc(x, y, radius, 0, Math.PI * 2);
      ctx.fill();
    } else if (effect === "rain") {
      const fallSpeed = (350 + (index % 10) * 35) * speed;
      const x = ((index * 23 + timeSeconds * 80 * speed + phase * 20) % (width + 200)) - 100;
      const y = ((timeSeconds * fallSpeed + index * 47) % (height + 100)) - 50;
      ctx.lineWidth = 1.2 * size;
      ctx.strokeStyle = effectColor(settings.color, "rgba(200, 225, 255, ALPHA)", 0.5, opacity);
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x - 8 * size, y + 22 * size);
      ctx.stroke();
    } else if (effect === "sparkles") {
      const x = (index * 41 + 50 + state.x * 0.08) % width;
      const y = (index * 67 + 30 + state.y * 0.08) % height;
      const alpha = Math.max(0, Math.sin(t * 3 + index * 2 + phase));
      const sparkleSize = (3 + Math.sin(t * 4 + index) * 2) * size;
      if (alpha > 0.1) {
        ctx.strokeStyle = effectColor(settings.color, "rgba(255, 255, 255, ALPHA)", alpha * 0.8, opacity);
        ctx.lineWidth = size;
        ctx.beginPath();
        ctx.moveTo(x - sparkleSize, y); ctx.lineTo(x + sparkleSize, y);
        ctx.moveTo(x, y - sparkleSize); ctx.lineTo(x, y + sparkleSize);
        ctx.stroke();
      }
    } else if (effect === "embers") {
      const riseSpeed = (30 + (index % 15) * 3) * speed;
      const x = ((index * 19 + Math.sin(t * 1.5 + index + phase) * 30) % width + width) % width;
      const y = height - ((timeSeconds * riseSpeed + index * 37) % height);
      const radius = Math.max(0.5, (1 + (index % 3) * 0.7) * size);
      ctx.fillStyle = effectColor(settings.color, "rgba(239, 68, 68, ALPHA)", 0.4 + Math.sin(index * 2 + t * 2) * 0.3, opacity);
      ctx.beginPath();
      ctx.arc(x, y, radius, 0, Math.PI * 2);
      ctx.fill();
    } else if (effect === "bubbles") {
      const riseSpeed = (25 + (index % 12) * 2.5) * speed;
      const x = ((index * 29 + Math.sin(t * 0.8 + index + phase) * 20) % width + width) % width;
      const y = height - ((timeSeconds * riseSpeed + index * 43) % (height + 80));
      const radius = Math.max(1, (3 + (index % 5) * 2.5) * size);
      const alpha = 0.35 + (index % 3) * 0.15;
      ctx.lineWidth = 1.2 * size;
      ctx.strokeStyle = effectColor(settings.color, "rgba(6, 182, 212, ALPHA)", alpha, opacity);
      ctx.beginPath();
      ctx.arc(x, y, radius, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = effectColor(settings.color, "rgba(255, 255, 255, ALPHA)", alpha * 0.6, opacity);
      ctx.beginPath();
      ctx.arc(x - radius * 0.3, y - radius * 0.3, Math.max(0.5, radius * 0.25), 0, Math.PI * 2);
      ctx.fill();
    } else if (effect === "cosmic") {
      const x = (index * 53 + 20 + state.x * 0.06) % width;
      const y = (index * 79 + 40 + state.y * 0.06) % height;
      const alpha = Math.sin(t * 2 + index * 3 + phase) * 0.4 + 0.5;
      const radius = Math.max(0.5, (0.8 + (index % 3) * 0.6) * size);
      ctx.fillStyle = effectColor(settings.color, "rgba(255, 255, 255, ALPHA)", alpha, opacity);
      ctx.beginPath();
      ctx.arc(x, y, radius, 0, Math.PI * 2);
      ctx.fill();
    } else if (effect === "cyber_rain") {
      const fallSpeed = (200 + (index % 15) * 20) * speed;
      const x = (index * 19 + state.x * 0.05) % width;
      const y = ((timeSeconds * fallSpeed + index * 53) % (height + 80)) - 40;
      const trailLength = (15 + (index % 4) * 8) * size;
      ctx.lineWidth = 1.5 * size;
      ctx.strokeStyle = effectColor(settings.color, "rgba(34, 197, 94, ALPHA)", 0.6, opacity);
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x, y - trailLength);
      ctx.stroke();
    } else if (effect === "hearts") {
      const riseSpeed = (25 + (index % 10) * 3) * speed;
      const x = ((index * 29 + Math.sin(t + index + phase) * 20) % width + width) % width;
      const y = height - ((timeSeconds * riseSpeed + index * 47) % (height + 50));
      const heartSize = (4 + (index % 3) * 2) * size;
      ctx.fillStyle = effectColor(settings.color, "rgba(236, 72, 153, ALPHA)", 0.5 + (index % 3) * 0.25, opacity);
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.bezierCurveTo(x - heartSize, y - heartSize, x - heartSize * 1.5, y + heartSize * 0.5, x, y + heartSize * 1.5);
      ctx.bezierCurveTo(x + heartSize * 1.5, y + heartSize * 0.5, x + heartSize, y - heartSize, x, y);
      ctx.fill();
    } else if (effect === "triangle_trails") {
      const triangle = triangleTrailState(
        visualSeed,
        index,
        timeSeconds,
        width,
        height,
        settings,
        beatEnvelope,
      );
      const tailY = triangle.direction === "up"
        ? triangle.y + triangle.tailLength
        : triangle.y - triangle.tailLength;
      const tailColor = effectColor(
        settings.color,
        "rgba(125, 211, 252, ALPHA)",
        triangle.alpha * 0.22,
        opacity,
      );
      const midColor = effectColor(
        settings.color,
        "rgba(125, 211, 252, ALPHA)",
        triangle.alpha * 0.48,
        opacity,
      );
      const headColor = effectColor(
        settings.color,
        "rgba(224, 242, 254, ALPHA)",
        triangle.alpha,
        opacity,
      );

      // Layered strokes are cheaper than a gradient per particle while still
      // producing a tapered luminous tail at high frame rates.
      const dy = triangle.y - tailY;
      const drawTailSegment = (lineWidth: number, color: string, progress: number) => {
        ctx.strokeStyle = color;
        ctx.lineWidth = Math.max(1, lineWidth);
        ctx.beginPath();
        ctx.moveTo(triangle.x, tailY);
        ctx.lineTo(triangle.x, tailY + dy * progress);
        ctx.stroke();
      };
      ctx.lineCap = "round";
      drawTailSegment(triangle.size * 3.2, tailColor, 0.62);
      drawTailSegment(triangle.size * 1.8, midColor, 0.84);
      drawTailSegment(triangle.size * 0.75, headColor, 1);

      const point = triangle.size * 1.45;
      const base = triangle.size * 0.9;
      ctx.shadowBlur = triangle.size * 1.8;
      ctx.shadowColor = headColor;
      ctx.fillStyle = headColor;
      ctx.beginPath();
      if (triangle.direction === "up") {
        ctx.moveTo(triangle.x, triangle.y - point);
        ctx.lineTo(triangle.x - base, triangle.y + base * 0.75);
        ctx.lineTo(triangle.x + base, triangle.y + base * 0.75);
      } else {
        ctx.moveTo(triangle.x, triangle.y + point);
        ctx.lineTo(triangle.x - base, triangle.y - base * 0.75);
        ctx.lineTo(triangle.x + base, triangle.y - base * 0.75);
      }
      ctx.closePath();
      ctx.fill();
      ctx.shadowBlur = 0;
    }
  }

  ctx.restore();
}
