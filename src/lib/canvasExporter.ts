import { convertFileSrc } from "@tauri-apps/api/core";
import { startCanvasRender, pushCanvasFrameChunk, finishCanvasRender, readImageBase64 } from "./tauri";
import type { TrackItem, RenderSettings } from "../types";

export interface StartCanvasExportOptions {
  jobId: string;
  tracks: TrackItem[];
  renderSettings: RenderSettings;
  backgroundImage: string | null;
  centerLogo: string | null;
  overlayVideos: string[];
  eqBands: Record<string, number>;
  onProgress?: (pct: number, msg: string) => void;
}

export async function exportCanvasVideo(options: StartCanvasExportOptions): Promise<string> {
  const {
    jobId,
    tracks,
    renderSettings,
    backgroundImage,
    centerLogo,
    overlayVideos,
    onProgress,
  } = options;

  // The active export path is MediaRecorder WebM. Keep the retired FFmpeg
  // canvas path from silently dropping the newer Canvas-only effects.
  if (renderSettings.visualizer === "radial_spectrum" || renderSettings.overlayEffect === "triangle_trails") {
    throw new Error(
      "Radial Spectrum dan Triangle Trails membutuhkan jalur MediaRecorder WebM.",
    );
  }

  onProgress?.(2, "Initializing Canvas Exporter...");

  // 1. Resolution & Framerate setup
  let width = 1920;
  let height = 1080;
  if (renderSettings.resolution === "720p") {
    width = 1280;
    height = 720;
  }
  const fps = renderSettings.fps || 30;

  // 2. Start Tauri Canvas Render session (spawns FFmpeg pipe + audio concat)
  const concatAudioPath = await startCanvasRender({
    jobId,
    tracks: tracks.map((t) => ({ id: t.id, title: t.title, path: t.path, duration: t.duration })),
    settings: {
      resolution: renderSettings.resolution,
      encoder: renderSettings.encoder,
      output_folder: renderSettings.outputFolder,
      output_filename: renderSettings.outputFilename,
      background_image: backgroundImage,
      overlay_image: renderSettings.overlayImage || null,
      overlay_image_x: renderSettings.overlayImageX ?? 50,
      overlay_image_y: renderSettings.overlayImageY ?? 50,
      overlay_image_scale: renderSettings.overlayImageScale ?? 100,
      overlay_image_opacity: renderSettings.overlayImageOpacity ?? 100,
      center_logo: centerLogo,
      overlay_video: overlayVideos.length > 0 ? overlayVideos : null,
      overlay_effect: renderSettings.overlayEffect,
      overlay_effect_settings: {
        type: renderSettings.overlayEffectSettings.type,
        count: renderSettings.overlayEffectSettings.count,
        speed: renderSettings.overlayEffectSettings.speed,
        size: renderSettings.overlayEffectSettings.size,
        opacity: renderSettings.overlayEffectSettings.opacity,
        color: renderSettings.overlayEffectSettings.color,
        react_to_beat: renderSettings.overlayEffectSettings.reactToBeat,
        direction: renderSettings.overlayEffectSettings.direction,
      },
      eq_bands: options.eqBands,
      fast_mode: false,
      fps,
      visualizer: renderSettings.visualizer,
      visualizer_position: renderSettings.visualizerPosition,
      visualizer_custom_x: renderSettings.visualizerCustomX,
      visualizer_custom_y: renderSettings.visualizerCustomY,
      visualizer_size: renderSettings.visualizerSize,
      visualizer_color: renderSettings.visualizerColor,
      ken_burns: renderSettings.kenBurns,
      progress_bar: renderSettings.progressBar,
      beat_effect: renderSettings.beatEffect.enabled ? {
        enabled: true,
        motion_style: renderSettings.beatEffect.motionStyle,
        freq_band: renderSettings.beatEffect.freqBand,
        rgb_split: renderSettings.beatEffect.rgbSplit,
        zoom: renderSettings.beatEffect.zoom,
        flash: renderSettings.beatEffect.flash,
        shake: renderSettings.beatEffect.shake,
        sensitivity: renderSettings.beatEffect.sensitivity,
        intensity: renderSettings.beatEffect.intensity,
        decay: renderSettings.beatEffect.decay,
      } : null,
    },
  });

  onProgress?.(5, "Decoding audio stream for frame analysis...");

  // 3. Load & Decode Audio ArrayBuffer for FFT Analysis
  const audioUrl = convertFileSrc(concatAudioPath);
  const audioResponse = await fetch(audioUrl);
  const audioArrayBuffer = await audioResponse.arrayBuffer();

  const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
  const tempCtx = new AudioCtx();
  const audioBuffer = await tempCtx.decodeAudioData(audioArrayBuffer);
  await tempCtx.close();

  const totalDurationSec = audioBuffer.duration;
  const totalFrames = Math.max(1, Math.ceil(totalDurationSec * fps));

  onProgress?.(10, `Analyzing ${totalFrames} frames at ${fps} FPS...`);

  // 4. Pre-compute FFT Frequency & Waveform Data per frame using OfflineAudioContext
  const channelData = audioBuffer.getChannelData(0);
  const sampleRate = audioBuffer.sampleRate;
  const samplesPerFrame = Math.floor(sampleRate / fps);

  // Pre-calculate per-frame energy & FFT approximations
  const frameFreqData: Uint8Array[] = [];
  const frameWaveData: Uint8Array[] = [];

  for (let k = 0; k < totalFrames; k++) {
    const startSample = k * samplesPerFrame;
    const endSample = Math.min(channelData.length, startSample + samplesPerFrame);

    const freq = new Uint8Array(256);
    const wave = new Uint8Array(256);

    // Compute simple FFT / Spectrum approximation for 48 bands & time domain
    let frameRms = 0;
    const numSubChunks = 32;
    const chunkSize = Math.max(1, Math.floor((endSample - startSample) / numSubChunks));

    for (let b = 0; b < numSubChunks; b++) {
      let subSum = 0;
      const subStart = startSample + b * chunkSize;
      const subEnd = Math.min(endSample, subStart + chunkSize);

      for (let s = subStart; s < subEnd; s++) {
        const val = channelData[s];
        subSum += val * val;
      }

      const rms = Math.sqrt(subSum / Math.max(1, subEnd - subStart));
      frameRms += rms;

      const norm = Math.min(255, Math.floor(rms * 450));
      freq[b] = norm;
      freq[b + 32] = Math.min(255, Math.floor(norm * 0.8));
    }

    for (let w = 0; w < 256; w++) {
      const idx = startSample + Math.floor((w / 256) * samplesPerFrame);
      const val = idx < channelData.length ? channelData[idx] : 0;
      wave[w] = Math.min(255, Math.max(0, Math.floor((val + 1) * 127.5)));
    }

    frameFreqData.push(freq);
    frameWaveData.push(wave);
  }

  // 5. Pre-load Images (Background, Overlay Graphic, Center Logo)
  const bgImg = await loadImage(backgroundImage);
  const overlayImg = await loadImage(renderSettings.overlayImage);
  const logoImg = await loadImage(centerLogo);

  // 6. Create Canvas for rendering frames
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("Failed to create 2D Canvas context for exporter");

  // Beat effect spring state tracker
  let beatPulse = 0;
  let prevBassEnergy = 0;
  let lastBeatFrame = -100;

  // 7. Deterministic 60 FPS Frame Stepper Loop
  const beatConfig = renderSettings.beatEffect;
  const overlayEffect = renderSettings.overlayEffect;
  const fxSettings = renderSettings.overlayEffectSettings || {
    type: overlayEffect,
    count: 60,
    speed: 1.0,
    size: 1.0,
    opacity: 0.7,
    color: "default",
    reactToBeat: false,
    direction: "up",
  };
  const pendingPushes: Promise<void>[] = [];

  for (let k = 0; k < totalFrames; k++) {
    const timeSec = k / fps;
    const freqData = frameFreqData[k];
    const waveData = frameWaveData[k];

    // Clear background
    ctx.fillStyle = "#090d16";
    ctx.fillRect(0, 0, width, height);

    // Onset Beat Detection
    if (beatConfig.enabled) {
      let bassSum = 0;
      for (let i = 0; i < 8; i++) bassSum += freqData[i];
      const bassEnergy = bassSum / 8 / 255;

      let midHighSum = 0;
      for (let i = 16; i < 48; i++) midHighSum += freqData[i];
      const midHighEnergy = midHighSum / 32 / 255;

      let currentEnergy = bassEnergy;
      if (beatConfig.freqBand === "all") {
        currentEnergy = bassEnergy * 0.70 + midHighEnergy * 0.50;
      } else if (beatConfig.freqBand === "high") {
        currentEnergy = midHighEnergy * 1.25;
      }

      const delta = currentEnergy - prevBassEnergy;
      prevBassEnergy = currentEnergy;

      const onsetThreshold = 0.02 + beatConfig.sensitivity * 0.08;
      const minFrameGap = Math.max(2, Math.floor(0.08 * fps));

      if (delta > onsetThreshold && currentEnergy > 0.04 && (k - lastBeatFrame) > minFrameGap) {
        lastBeatFrame = k;
        beatPulse = Math.min(1.0, beatPulse + 0.95);
      }
    }

    // Spring Decay
    const decayRate = 0.94 - (beatConfig.decay / 20) * 0.14;
    beatPulse *= decayRate;
    if (beatPulse < 0.005) beatPulse = 0;

    const p = beatPulse;
    const effectiveIntensity = beatConfig.enabled ? beatConfig.intensity : 0;
    const style = beatConfig.motionStyle || "bounce";

    // --- Main Background Transform (Beat Effect + Shake + Ken Burns) ---
    ctx.save();

    let offsetX = 0;
    let offsetY = 0;
    let rotationAngle = 0;

    if (beatConfig.enabled && beatConfig.shake && p > 0.02) {
      const shakeMult = style === "bounce" ? 1.3 : style === "punch" ? 1.7 : 1.0;
      const shakePx = p * effectiveIntensity * (width * 0.015) * shakeMult;
      offsetX = Math.sin(timeSec * 48) * shakePx;
      offsetY = Math.cos(timeSec * 40) * shakePx * 0.75;
      rotationAngle = Math.sin(timeSec * 32) * (p * effectiveIntensity * 0.05 * shakeMult);
    }

    ctx.translate(width / 2 + offsetX, height / 2 + offsetY);
    if (rotationAngle !== 0) ctx.rotate(rotationAngle);

    let scaleFactor = 1.0;
    if (renderSettings.kenBurns) {
      const kbProgress = (timeSec % 30) / 30;
      scaleFactor += kbProgress * 0.12;
    }

    if (beatConfig.enabled && beatConfig.zoom && p > 0.01) {
      const maxZoom = style === "punch" ? 0.45 : style === "bounce" ? 0.35 : style === "strobe" ? 0.25 : 0.16;
      const harmonicBounce = Math.sin(Math.min(1, p * 1.3) * Math.PI * 0.5) * (1.0 + 0.2 * Math.cos(p * Math.PI * 2));
      scaleFactor += harmonicBounce * effectiveIntensity * maxZoom;
    }

    ctx.scale(scaleFactor, scaleFactor);

    // Draw Background Image
    if (bgImg) {
      const imgAspect = bgImg.width / bgImg.height;
      const canvasAspect = width / height;
      let drawW = width;
      let drawH = height;
      if (canvasAspect > imgAspect) drawH = width / imgAspect;
      else drawW = height * imgAspect;

      const drawX = -drawW / 2;
      const drawY = -drawH / 2;

      ctx.drawImage(bgImg, drawX, drawY, drawW, drawH);

      // RGB Chromatic Aberration Glitch Split
      if (beatConfig.enabled && beatConfig.rgbSplit && p > 0.03) {
        const shiftX = p * effectiveIntensity * (width * 0.012) * Math.cos(timeSec * 25);
        const shiftY = p * effectiveIntensity * (height * 0.012) * Math.sin(timeSec * 30);

        ctx.save();
        ctx.globalCompositeOperation = "screen";
        ctx.globalAlpha = p * effectiveIntensity * 0.6;
        ctx.fillStyle = "rgba(239, 68, 68, 0.6)";
        ctx.drawImage(bgImg, drawX + shiftX, drawY + shiftY, drawW, drawH);
        ctx.fillStyle = "rgba(6, 182, 212, 0.6)";
        ctx.drawImage(bgImg, drawX - shiftX, drawY - shiftY, drawW, drawH);
        ctx.restore();
      }
    } else {
      ctx.fillStyle = "#0f172a";
      ctx.fillRect(-width / 2, -height / 2, width, height);
      ctx.strokeStyle = "rgba(255, 255, 255, 0.08)";
      ctx.lineWidth = 1;
      const gridSize = Math.floor(width / 20);
      for (let x = -width / 2; x <= width / 2; x += gridSize) {
        ctx.beginPath(); ctx.moveTo(x, -height / 2); ctx.lineTo(x, height / 2); ctx.stroke();
      }
      for (let y = -height / 2; y <= height / 2; y += gridSize) {
        ctx.beginPath(); ctx.moveTo(-width / 2, y); ctx.lineTo(width / 2, y); ctx.stroke();
      }
    }

    ctx.restore();

    // --- Static Overlay Graphic PNG (Text / Watermark) ---
    if (overlayImg) {
      const imgW = overlayImg.width;
      const imgH = overlayImg.height;

      const posX = (width * (renderSettings.overlayImageX ?? 50)) / 100;
      const posY = (height * (renderSettings.overlayImageY ?? 50)) / 100;
      const scale = (renderSettings.overlayImageScale ?? 100) / 100;
      const opacity = (renderSettings.overlayImageOpacity ?? 100) / 100;

      const drawW = imgW * scale * (width / 1280);
      const drawH = imgH * scale * (height / 720);

      ctx.save();
      ctx.globalAlpha = opacity;
      ctx.drawImage(overlayImg, posX - drawW / 2, posY - drawH / 2, drawW, drawH);
      ctx.restore();
    }

    // --- Flash Effect ---
    if (beatConfig.enabled && beatConfig.flash && p > 0.02) {
      ctx.save();
      const flashAlpha = p * effectiveIntensity * 0.38;
      const flashGrad = ctx.createRadialGradient(width / 2, height / 2, 40, width / 2, height / 2, width * 0.7);
      flashGrad.addColorStop(0, `rgba(255, 255, 255, ${flashAlpha})`);
      flashGrad.addColorStop(0.6, `rgba(255, 255, 255, ${flashAlpha * 0.4})`);
      flashGrad.addColorStop(1, "rgba(255, 255, 255, 0)");
      ctx.fillStyle = flashGrad;
      ctx.fillRect(0, 0, width, height);
      ctx.restore();
    }

    // --- Particle Atmosphere Effects ---
    if (overlayEffect && overlayEffect !== "none") {
      renderParticleEffect(ctx, overlayEffect, fxSettings, timeSec, width, height);
    }

    // --- Visualizer ---
    if (renderSettings.visualizer !== "none") {
      renderVisualizer(ctx, renderSettings, freqData, waveData, logoImg, width, height);
    }

    // --- Bottom Progress Bar ---
    if (renderSettings.progressBar && totalDurationSec > 0) {
      const progressPct = timeSec / totalDurationSec;
      ctx.save();
      ctx.fillStyle = "rgba(255, 255, 255, 0.85)";
      ctx.fillRect(0, height - Math.max(6, height * 0.008), width * progressPct, Math.max(6, height * 0.008));
      ctx.restore();
    }

    // Capture lightweight JPEG frame buffer & push to Rust FFmpeg Pipe (Pipelined Concurrent Worker Queue)
    const frameBytes = await getCanvasJpegBytes(canvas, 0.82);

    const pushPromise = pushCanvasFrameChunk(jobId, frameBytes);
    pendingPushes.push(pushPromise);

    if (pendingPushes.length >= 4) {
      await pendingPushes.shift();
    }

    if (k % 20 === 0 || k === totalFrames - 1) {
      const progressPct = Math.min(99, Math.floor(10 + (k / totalFrames) * 88));
      onProgress?.(progressPct, `Rendering Canvas Frame ${k + 1} of ${totalFrames} (${Math.round((k / totalFrames) * 100)}%)...`);
    }
  }

  // Flush remaining pipelined frame pushes
  await Promise.all(pendingPushes);

  onProgress?.(99, "Finalizing MP4 Video File Header...");
  const finalMsg = await finishCanvasRender(jobId);
  return finalMsg;
}

function getCanvasJpegBytes(canvas: HTMLCanvasElement, quality = 0.82): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      async (blob) => {
        if (!blob) return reject(new Error("Failed to export canvas JPEG blob"));
        const buffer = await blob.arrayBuffer();
        resolve(new Uint8Array(buffer));
      },
      "image/jpeg",
      quality
    );
  });
}

// Helpers
async function loadImage(src: string | null): Promise<HTMLImageElement | null> {
  if (!src) return null;
  let dataUrl = src;
  if (!src.startsWith("data:")) {
    try {
      dataUrl = await readImageBase64(src);
    } catch {
      dataUrl = convertFileSrc(src);
    }
  }
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.src = dataUrl;
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
  });
}

function renderParticleEffect(
  ctx: CanvasRenderingContext2D,
  fx: string,
  fxSettings: any,
  timeSec: number,
  width: number,
  height: number
) {
  ctx.save();
  const count = fxSettings.count || 60;
  const speed = fxSettings.speed || 1.0;
  const sizeMult = (fxSettings.size || 1.0) * (width / 1280);
  const baseOpacity = fxSettings.opacity || 0.7;

  const getFxColor = (defaultRgb: string, alpha: number): string => {
    const a = Math.min(1.0, Math.max(0.0, alpha * baseOpacity));
    switch (fxSettings.color) {
      case "gold": return `rgba(251, 191, 36, ${a})`;
      case "cyan": return `rgba(6, 182, 212, ${a})`;
      case "pink": return `rgba(236, 72, 153, ${a})`;
      case "red": return `rgba(239, 68, 68, ${a})`;
      case "green": return `rgba(34, 197, 94, ${a})`;
      case "purple": return `rgba(168, 85, 247, ${a})`;
      case "white": return `rgba(255, 255, 255, ${a})`;
      default: return defaultRgb.replace("ALPHA", a.toFixed(2));
    }
  };

  if (fx === "dust") {
    for (let i = 0; i < count; i++) {
      const t = timeSec * speed;
      const px = ((Math.sin(i * 12.3 + t * 0.2) * 0.5 + 0.5) * width);
      const py = ((Math.cos(i * 34.1 + t * 0.15) * 0.5 + 0.5) * height);
      const pr = (1.5 + Math.sin(i + t * 2) * 1.0) * sizeMult;
      const alpha = 0.3 + Math.sin(i * 3 + t * 1.5) * 0.2;
      ctx.fillStyle = getFxColor("rgba(255, 255, 230, ALPHA)", alpha);
      ctx.beginPath(); ctx.arc(px, py, Math.max(0.5, pr), 0, 2 * Math.PI); ctx.fill();
    }
  } else if (fx === "snow") {
    for (let i = 0; i < count; i++) {
      const spd = (40 + (i % 20) * 4) * speed;
      const px = ((i * 17 + Math.sin(timeSec * speed + i) * 25) % width);
      const py = ((timeSec * spd + i * 31) % height);
      const pr = (1.2 + (i % 4) * 0.8) * sizeMult;
      const alpha = 0.4 + (i % 3) * 0.2;
      ctx.fillStyle = getFxColor("rgba(255, 255, 255, ALPHA)", alpha);
      ctx.beginPath(); ctx.arc(px, py, Math.max(0.5, pr), 0, 2 * Math.PI); ctx.fill();
    }
  } else if (fx === "rain") {
    ctx.lineWidth = 1.2 * sizeMult;
    for (let i = 0; i < count; i++) {
      const spd = (350 + (i % 10) * 35) * speed;
      const px = ((i * 23 + timeSec * 80 * speed) % (width + 200)) - 100;
      const py = ((timeSec * spd + i * 47) % (height + 100)) - 50;
      ctx.strokeStyle = getFxColor("rgba(200, 225, 255, ALPHA)", 0.5);
      ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(px - 8 * sizeMult, py + 22 * sizeMult); ctx.stroke();
    }
  } else if (fx === "embers") {
    for (let i = 0; i < count; i++) {
      const spd = (30 + (i % 15) * 3) * speed;
      const px = ((i * 19 + Math.sin(timeSec * speed * 1.5 + i) * 30) % width);
      const py = (height - ((timeSec * spd + i * 37) % height));
      const pr = (1.0 + (i % 3) * 0.7) * sizeMult;
      const alpha = 0.4 + Math.sin(i * 2 + timeSec * 2 * speed) * 0.3;
      ctx.fillStyle = getFxColor("rgba(239, 68, 68, ALPHA)", alpha);
      ctx.beginPath(); ctx.arc(px, py, Math.max(0.5, pr), 0, 2 * Math.PI); ctx.fill();
    }
  } else if (fx === "bubbles") {
    for (let i = 0; i < count; i++) {
      const spd = (25 + (i % 12) * 2.5) * speed;
      const px = ((i * 29 + Math.sin(timeSec * speed * 0.8 + i) * 20) % width);
      const py = (height - ((timeSec * spd + i * 43) % (height + 80)));
      const pr = (3 + (i % 5) * 2.5) * sizeMult;
      const alpha = 0.35 + (i % 3) * 0.15;
      ctx.lineWidth = 1.2 * sizeMult;
      ctx.strokeStyle = getFxColor("rgba(6, 182, 212, ALPHA)", alpha);
      ctx.beginPath(); ctx.arc(px, py, Math.max(1, pr), 0, 2 * Math.PI); ctx.stroke();
    }
  }
  ctx.restore();
}

function renderVisualizer(
  ctx: CanvasRenderingContext2D,
  renderSettings: RenderSettings,
  freqData: Uint8Array,
  waveData: Uint8Array,
  logoImg: HTMLImageElement | null,
  width: number,
  height: number
) {
  const viz = renderSettings.visualizer;
  const posX = (width * renderSettings.visualizerCustomX) / 100;
  const posY = (height * renderSettings.visualizerCustomY) / 100;
  const scale = (renderSettings.visualizerSize / 100) * (width / 1280);

  ctx.save();
  ctx.translate(posX, posY);

  const getColorStyle = () => {
    switch (renderSettings.visualizerColor) {
      case "cyan": return "#06b6d4";
      case "pink": return "#ec4899";
      case "gold": return "#eab308";
      case "purple": return "#a855f7";
      case "white": default: return "#ffffff";
    }
  };

  if (viz === "waveform") {
    ctx.beginPath();
    ctx.lineWidth = 2.5 * scale;
    ctx.strokeStyle = getColorStyle();
    const totalWidth = 600 * scale;
    const sliceWidth = totalWidth / waveData.length;
    let x = -totalWidth / 2;

    for (let i = 0; i < waveData.length; i++) {
      const v = waveData[i] / 128.0;
      const y = (v - 1.0) * (80 * scale);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
      x += sliceWidth;
    }
    ctx.stroke();
  } else if (viz === "eq_bars") {
    const barCount = 48;
    const totalWidth = 600 * scale;
    const barWidth = totalWidth / barCount - 2;
    const startX = -totalWidth / 2;

    ctx.fillStyle = getColorStyle();
    for (let i = 0; i < barCount; i++) {
      const val = freqData[i] || 0;
      const barHeight = Math.max(4, (val / 255) * (160 * scale));
      const x = startX + i * (barWidth + 2);
      ctx.fillRect(x, -barHeight, barWidth, barHeight);
    }
  } else if (viz === "circular") {
    const barCount = 64;
    const radius = 110 * scale;
    ctx.strokeStyle = getColorStyle();
    ctx.lineWidth = 3 * scale;

    for (let i = 0; i < barCount; i++) {
      const angle = (i / barCount) * Math.PI * 2;
      const val = freqData[i % 32] || 0;
      const barLen = Math.max(6, (val / 255) * (85 * scale));

      const x1 = Math.cos(angle) * radius;
      const y1 = Math.sin(angle) * radius;
      const x2 = Math.cos(angle) * (radius + barLen);
      const y2 = Math.sin(angle) * (radius + barLen);

      ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
    }

    if (logoImg) {
      const logoRadius = radius - 6 * scale;
      ctx.save();
      ctx.beginPath(); ctx.arc(0, 0, Math.max(1, logoRadius), 0, 2 * Math.PI); ctx.clip();
      ctx.drawImage(logoImg, -logoRadius, -logoRadius, logoRadius * 2, logoRadius * 2);
      ctx.restore();
    }
  }

  ctx.restore();
}
