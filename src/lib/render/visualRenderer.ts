import type { BeatMotionStyle } from "../../types";
import { drawParticleEffect, particleState } from "./particles";
import type {
  AudioFrameFeatures,
  OverlayDrawableFrame,
  RenderSnapshot,
} from "./types";
import { drawVisualizer } from "./visualizers";

type CanvasContext = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

export { particleState };

export interface RenderAsset {
  source: CanvasImageSource;
  width: number;
  height: number;
}

export interface RenderFrameInput {
  ctx: CanvasContext;
  snapshot: RenderSnapshot;
  frameIndex: number;
  features: AudioFrameFeatures;
  background: RenderAsset | null;
  overlayGraphic: RenderAsset | null;
  centerLogo: RenderAsset | null;
  overlayVideoFrame: OverlayDrawableFrame | null;
}

export interface BeatTransform {
  offsetX: number;
  offsetY: number;
  rotation: number;
  zoom: number;
}

export function computeBeatTransform(
  pulse: number,
  intensity: number,
  style: BeatMotionStyle,
  width: number,
  timeSeconds = 0,
  shake = true,
  zoom = true,
): BeatTransform {
  const safePulse = Math.max(0, Math.min(1, pulse));
  const safeIntensity = Math.max(0, Math.min(1, intensity));
  const styleMultiplier = style === "bounce" ? 1.3 : style === "punch" ? 1.7 : 1;
  const shakePixels = shake
    ? safePulse * safeIntensity * 24 * (width / 1280) * styleMultiplier
    : 0;
  const maxZoom = style === "punch" ? 0.45
    : style === "bounce" ? 0.35
    : style === "strobe" ? 0.25
    : 0.16;
  const harmonicBounce = Math.sin(Math.min(1, safePulse * 1.3) * Math.PI * 0.5)
    * (1 + 0.2 * Math.cos(safePulse * Math.PI * 2));

  return {
    offsetX: Math.sin(timeSeconds * 48) * shakePixels,
    offsetY: Math.cos(timeSeconds * 40) * shakePixels * 0.75,
    rotation: Math.sin(timeSeconds * 32)
      * safePulse * safeIntensity * 0.05 * styleMultiplier,
    zoom: zoom ? harmonicBounce * safeIntensity * maxZoom : 0,
  };
}

function drawCoverImage(
  ctx: CanvasContext,
  asset: RenderAsset,
  width: number,
  height: number,
  centerAtOrigin: boolean,
  offsetX = 0,
  offsetY = 0,
): void {
  const imageAspect = asset.width / asset.height;
  const canvasAspect = width / height;
  let drawWidth = width;
  let drawHeight = height;
  if (canvasAspect > imageAspect) drawHeight = width / imageAspect;
  else drawWidth = height * imageAspect;
  const originX = centerAtOrigin ? -drawWidth / 2 : (width - drawWidth) / 2;
  const originY = centerAtOrigin ? -drawHeight / 2 : (height - drawHeight) / 2;
  ctx.drawImage(
    asset.source,
    originX + offsetX,
    originY + offsetY,
    drawWidth,
    drawHeight,
  );
}

function drawOverlayFrame(
  ctx: CanvasContext,
  frame: OverlayDrawableFrame,
  width: number,
  height: number,
): void {
  const videoAspect = frame.displayWidth / frame.displayHeight || width / height;
  const canvasAspect = width / height;
  let drawWidth = width;
  let drawHeight = height;
  if (canvasAspect > videoAspect) drawHeight = width / videoAspect;
  else drawWidth = height * videoAspect;
  frame.draw(ctx, -drawWidth / 2, -drawHeight / 2, drawWidth, drawHeight);
}

export function renderFrame({
  ctx,
  snapshot,
  frameIndex,
  features,
  background,
  overlayGraphic,
  centerLogo,
  overlayVideoFrame,
}: RenderFrameInput): void {
  const { width, height, fps, duration, settings } = snapshot;
  const timeSeconds = frameIndex / fps;
  const beat = settings.beatEffect;
  const pulse = beat.enabled
    ? Math.min(1, features.beatEnvelope * (1.1 - beat.sensitivity * 0.2))
    : 0;
  const intensity = beat.enabled ? beat.intensity : 0;
  const transform = computeBeatTransform(
    pulse,
    intensity,
    beat.motionStyle,
    width,
    timeSeconds,
    beat.shake,
    beat.zoom,
  );

  ctx.fillStyle = "#090d16";
  ctx.fillRect(0, 0, width, height);

  ctx.save();
  ctx.translate(width / 2 + transform.offsetX, height / 2 + transform.offsetY);
  if (transform.rotation !== 0) ctx.rotate(transform.rotation);
  const kenBurnsZoom = settings.kenBurns ? ((timeSeconds % 30) / 30) * 0.12 : 0;
  ctx.scale(1 + kenBurnsZoom + transform.zoom, 1 + kenBurnsZoom + transform.zoom);

  let hasBackground = false;
  if (background) {
    drawCoverImage(ctx, background, width, height, true);
    hasBackground = true;
    if (beat.enabled && beat.rgbSplit && pulse > 0.03) {
      const shiftX = pulse * intensity * 20 * (width / 1280) * Math.cos(timeSeconds * 25);
      const shiftY = pulse * intensity * 14 * (height / 720) * Math.sin(timeSeconds * 30);
      ctx.save();
      ctx.globalCompositeOperation = "screen";
      ctx.globalAlpha = pulse * intensity * 0.6;
      drawCoverImage(ctx, background, width, height, true, shiftX, shiftY);
      drawCoverImage(ctx, background, width, height, true, -shiftX, -shiftY);
      ctx.restore();
    }
  }

  if (overlayVideoFrame) {
    ctx.save();
    if (hasBackground) ctx.globalAlpha = 0.75;
    drawOverlayFrame(ctx, overlayVideoFrame, width, height);
    ctx.restore();
    hasBackground = true;
  }

  if (!hasBackground) {
    ctx.fillStyle = "#0f172a";
    ctx.fillRect(-width / 2, -height / 2, width, height);
    ctx.strokeStyle = "rgba(255, 255, 255, 0.08)";
    ctx.lineWidth = Math.max(1, width / 1280);
    const gridSize = 60 * (width / 1280);
    for (let x = -width / 2; x <= width / 2; x += gridSize) {
      ctx.beginPath();
      ctx.moveTo(x, -height / 2);
      ctx.lineTo(x, height / 2);
      ctx.stroke();
    }
    for (let y = -height / 2; y <= height / 2; y += gridSize) {
      ctx.beginPath();
      ctx.moveTo(-width / 2, y);
      ctx.lineTo(width / 2, y);
      ctx.stroke();
    }
  }
  ctx.restore();

  if (overlayGraphic) {
    const positionX = (width * (settings.overlayImageX ?? 50)) / 100;
    const positionY = (height * (settings.overlayImageY ?? 50)) / 100;
    const scale = ((settings.overlayImageScale ?? 100) / 100) * (width / 1280);
    const drawWidth = overlayGraphic.width * scale;
    const drawHeight = overlayGraphic.height * scale;
    ctx.save();
    ctx.globalAlpha = (settings.overlayImageOpacity ?? 100) / 100;
    ctx.drawImage(
      overlayGraphic.source,
      positionX - drawWidth / 2,
      positionY - drawHeight / 2,
      drawWidth,
      drawHeight,
    );
    ctx.restore();
  }

  if (beat.enabled && beat.flash && pulse > 0.02) {
    const flashAlpha = pulse * intensity * 0.38;
    const gradient = ctx.createRadialGradient(
      width / 2,
      height / 2,
      40,
      width / 2,
      height / 2,
      width * 0.7,
    );
    gradient.addColorStop(0, `rgba(255, 255, 255, ${flashAlpha})`);
    gradient.addColorStop(0.6, `rgba(255, 255, 255, ${flashAlpha * 0.4})`);
    gradient.addColorStop(1, "rgba(255, 255, 255, 0)");
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, width, height);
  }

  drawParticleEffect(
    ctx,
    settings.overlayEffect,
    settings.overlayEffectSettings,
    timeSeconds,
    width,
    height,
    snapshot.visualSeed,
    features,
  );

  drawVisualizer(
    ctx,
    settings,
    features,
    centerLogo?.source ?? null,
    centerLogo ? { width: centerLogo.width, height: centerLogo.height } : null,
    width,
    height,
    timeSeconds,
  );

  if (settings.progressBar && duration > 0) {
    const progress = Math.max(0, Math.min(1, timeSeconds / duration));
    const barHeight = Math.max(6, 8 * (height / 720));
    ctx.fillStyle = "rgba(255, 255, 255, 0.85)";
    ctx.fillRect(0, height - barHeight, width * progress, barHeight);
  }
}
