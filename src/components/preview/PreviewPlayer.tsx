import { useEffect, useRef, useState, useCallback } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import {
  Play,
  Pause,
  SkipForward,
  SkipBack,
  Volume2,
  VolumeX,
  Maximize2,
  Eye,
  Headphones,
  Activity,
} from "lucide-react";
import { useProjectStore } from "../../store/useProjectStore";
import { formatDuration, EQ_FREQUENCIES } from "../../types";

export function PreviewPlayer() {
  const {
    tracks,
    backgroundImage,
    overlayVideos,
    renderSettings,
    eqBands,
  } = useProjectStore();

  const [currentTrackIndex, setCurrentTrackIndex] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [volume, setVolume] = useState(0.8);
  const [isMuted, setIsMuted] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const videoOverlayRef = useRef<HTMLVideoElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  // Web Audio API refs
  const audioCtxRef = useRef<AudioContext | null>(null);
  const sourceNodeRef = useRef<MediaElementAudioSourceNode | null>(null);
  const eqFiltersRef = useRef<Record<string, BiquadFilterNode>>({});
  const analyserRef = useRef<AnalyserNode | null>(null);

  // Loaded media refs for canvas drawing
  const bgImageRef = useRef<HTMLImageElement | null>(null);
  const animFrameIdRef = useRef<number | null>(null);

  // Beat effect simulation state for canvas
  const beatPulseRef = useRef<number>(0);

  const currentTrack = tracks[currentTrackIndex] || null;

  // Calculate total playlist duration
  const totalPlaylistDuration = tracks.reduce((acc, t) => acc + t.duration, 0);

  // Calculate accumulated time up to current track
  const trackStartTimeOffset = tracks
    .slice(0, currentTrackIndex)
    .reduce((acc, t) => acc + t.duration, 0);

  const overallCurrentTime = trackStartTimeOffset + currentTime;

  // Load background image
  useEffect(() => {
    if (backgroundImage) {
      const img = new Image();
      img.src = convertFileSrc(backgroundImage);
      img.onload = () => {
        bgImageRef.current = img;
      };
      img.onerror = () => {
        bgImageRef.current = null;
      };
    } else {
      bgImageRef.current = null;
    }
  }, [backgroundImage]);

  // Handle track src change
  useEffect(() => {
    if (!audioRef.current) return;
    if (currentTrack) {
      audioRef.current.src = convertFileSrc(currentTrack.path);
      audioRef.current.load();
      if (isPlaying) {
        audioRef.current.play().catch((err) => console.warn("Audio play error:", err));
      }
    } else {
      audioRef.current.pause();
      audioRef.current.src = "";
      setCurrentTime(0);
    }
  }, [currentTrackIndex, currentTrack?.path]);

  // Load overlay video
  useEffect(() => {
    if (overlayVideos.length > 0 && videoOverlayRef.current) {
      videoOverlayRef.current.src = convertFileSrc(overlayVideos[0]);
      videoOverlayRef.current.load();
      if (isPlaying) {
        videoOverlayRef.current.play().catch(() => {});
      }
    }
  }, [overlayVideos]);

  // Initialize Web Audio API & EQ Biquad Filters
  const initWebAudio = useCallback(() => {
    if (audioCtxRef.current || !audioRef.current) return;

    try {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      const ctx = new AudioCtx();
      audioCtxRef.current = ctx;

      const source = ctx.createMediaElementSource(audioRef.current);
      sourceNodeRef.current = source;

      // Create 8-band BiquadFilter chain
      let lastNode: AudioNode = source;
      const filters: Record<string, BiquadFilterNode> = {};

      EQ_FREQUENCIES.forEach(({ key }) => {
        const freq = parseFloat(key);
        const filter = ctx.createBiquadFilter();

        if (freq <= 100) {
          filter.type = "lowshelf";
        } else if (freq >= 10000) {
          filter.type = "highshelf";
        } else {
          filter.type = "peaking";
          filter.Q.value = 1.4;
        }

        filter.frequency.value = freq;
        filter.gain.value = eqBands[key] ?? 0;

        lastNode.connect(filter);
        lastNode = filter;
        filters[key] = filter;
      });

      eqFiltersRef.current = filters;

      // Create AnalyserNode
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      lastNode.connect(analyser);
      analyser.connect(ctx.destination);
      analyserRef.current = analyser;
    } catch (err) {
      console.warn("Web Audio API init error:", err);
    }
  }, [eqBands]);

  // Update Web Audio EQ Filter gains dynamically when eqBands change
  useEffect(() => {
    if (!eqFiltersRef.current) return;
    EQ_FREQUENCIES.forEach(({ key }) => {
      const filter = eqFiltersRef.current[key];
      if (filter && eqBands[key] !== undefined) {
        filter.gain.setValueAtTime(eqBands[key], audioCtxRef.current?.currentTime || 0);
      }
    });
  }, [eqBands]);

  // Playback Control Handlers
  const handlePlayPause = () => {
    if (!audioRef.current || tracks.length === 0) return;

    if (!audioCtxRef.current) {
      initWebAudio();
    }
    if (audioCtxRef.current?.state === "suspended") {
      audioCtxRef.current.resume();
    }

    if (isPlaying) {
      audioRef.current.pause();
      if (videoOverlayRef.current) videoOverlayRef.current.pause();
      setIsPlaying(false);
    } else {
      audioRef.current
        .play()
        .then(() => {
          setIsPlaying(true);
          if (videoOverlayRef.current) videoOverlayRef.current.play().catch(() => {});
        })
        .catch((err) => console.error("Play error:", err));
    }
  };

  const handleNextTrack = () => {
    if (currentTrackIndex < tracks.length - 1) {
      setCurrentTrackIndex((prev) => prev + 1);
    }
  };

  const handlePrevTrack = () => {
    if (currentTrackIndex > 0) {
      setCurrentTrackIndex((prev) => prev - 1);
    }
  };

  const handleSeek = (e: React.ChangeEvent<HTMLInputElement>) => {
    const targetOverallTime = parseFloat(e.target.value);
    
    // Find which track corresponds to targetOverallTime
    let accumulated = 0;
    for (let i = 0; i < tracks.length; i++) {
      const trackDur = tracks[i].duration;
      if (targetOverallTime >= accumulated && targetOverallTime <= accumulated + trackDur) {
        setCurrentTrackIndex(i);
        const offsetInTrack = targetOverallTime - accumulated;
        if (audioRef.current) {
          audioRef.current.currentTime = offsetInTrack;
          setCurrentTime(offsetInTrack);
        }
        break;
      }
      accumulated += trackDur;
    }
  };

  const handleVolumeChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = parseFloat(e.target.value);
    setVolume(val);
    if (audioRef.current) {
      audioRef.current.volume = isMuted ? 0 : val;
    }
  };

  const toggleMute = () => {
    const nextMute = !isMuted;
    setIsMuted(nextMute);
    if (audioRef.current) {
      audioRef.current.volume = nextMute ? 0 : volume;
    }
  };

  const toggleFullscreen = () => {
    if (!containerRef.current) return;
    if (!document.fullscreenElement) {
      containerRef.current.requestFullscreen().catch(() => {});
    } else {
      document.exitFullscreen().catch(() => {});
    }
  };

  // Canvas Render Loop (60 FPS)
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let startTime = performance.now();

    const render = (timestamp: number) => {
      const timeSec = (timestamp - startTime) / 1000;
      const width = canvas.width;
      const height = canvas.height;

      // 1. Clear background
      ctx.fillStyle = "#090d16";
      ctx.fillRect(0, 0, width, height);

      // 2. Audio Beat Detection for Jedag-Jedug simulation
      const beatConfig = renderSettings.beatEffect;

      if (analyserRef.current && isPlaying) {
        const freqData = new Uint8Array(analyserRef.current.frequencyBinCount);
        analyserRef.current.getByteFrequencyData(freqData);

        // Low frequency / bass energy (first 10 bins)
        let bassSum = 0;
        for (let i = 0; i < 10; i++) {
          bassSum += freqData[i];
        }
        const bassAvg = bassSum / 10 / 255; // 0 to 1

        const threshold = beatConfig.sensitivity * 0.8;
        if (bassAvg > threshold) {
          beatPulseRef.current = 1.0;
        }
      }

      // Decay beat pulse
      beatPulseRef.current = Math.max(0, beatPulseRef.current - 0.05 * (beatConfig.decay / 10));

      const pulse = beatPulseRef.current * beatConfig.intensity;

      ctx.save();

      // 3. Shake Offset
      let offsetX = 0;
      let offsetY = 0;
      if (beatConfig.enabled && beatConfig.shake && pulse > 0.05) {
        const shakePx = pulse * 12;
        offsetX = Math.sin(timeSec * 45) * shakePx;
        offsetY = Math.cos(timeSec * 38) * shakePx * 0.7;
      }

      ctx.translate(width / 2 + offsetX, height / 2 + offsetY);

      // 4. Zoom Calculation (Ken Burns + Beat Zoom)
      let scaleFactor = 1.0;

      if (renderSettings.kenBurns) {
        const kbProgress = (timeSec % 30) / 30; // 30s zoom cycle
        scaleFactor += kbProgress * 0.15;
      }

      if (beatConfig.enabled && beatConfig.zoom) {
        scaleFactor += pulse * 0.15;
      }

      ctx.scale(scaleFactor, scaleFactor);

      // 5. Render Background Image
      if (bgImageRef.current) {
        const img = bgImageRef.current;
        const imgAspect = img.width / img.height;
        const canvasAspect = width / height;

        let drawW = width;
        let drawH = height;

        if (canvasAspect > imgAspect) {
          drawH = width / imgAspect;
        } else {
          drawW = height * imgAspect;
        }

        ctx.drawImage(img, -drawW / 2, -drawH / 2, drawW, drawH);
      } else {
        // Fallback default background
        ctx.fillStyle = "#1e293b";
        ctx.fillRect(-width / 2, -height / 2, width, height);
      }

      ctx.restore();

      // 6. Render Overlay Video
      if (overlayVideos.length > 0 && videoOverlayRef.current && !videoOverlayRef.current.paused) {
        ctx.save();
        ctx.globalAlpha = 0.5; // subtle blend
        ctx.drawImage(videoOverlayRef.current, 0, 0, width, height);
        ctx.restore();
      }

      // 7. Flash Effect (Brightness Pulse)
      if (beatConfig.enabled && beatConfig.flash && pulse > 0.05) {
        ctx.save();
        ctx.fillStyle = `rgba(255, 255, 255, ${pulse * 0.35})`;
        ctx.fillRect(0, 0, width, height);
        ctx.restore();
      }

      // 8. Render Visualizer (Waveform, EQ Bars, Circular Spectrum, Glowing Orb)
      if (renderSettings.visualizer !== "none" && analyserRef.current) {
        const viz = renderSettings.visualizer;
        const posX = (width * renderSettings.visualizerCustomX) / 100;
        const posY = (height * renderSettings.visualizerCustomY) / 100;
        const scale = renderSettings.visualizerSize / 100;

        ctx.save();
        ctx.translate(posX, posY);

        // Helper function for color theme gradient or stroke
        const getColorStyle = (fallbackGradient: string) => {
          switch (renderSettings.visualizerColor) {
            case "cyan": return "#06b6d4";
            case "pink": return "#ec4899";
            case "gold": return "#eab308";
            case "purple": return "#a855f7";
            case "rainbow": return fallbackGradient;
            case "white":
            default: return "#ffffff";
          }
        };

        if (viz === "waveform") {
          const waveData = new Uint8Array(analyserRef.current.fftSize);
          analyserRef.current.getByteTimeDomainData(waveData);

          ctx.beginPath();
          ctx.lineWidth = 2.5 * scale;
          
          const gradient = ctx.createLinearGradient(-250 * scale, 0, 250 * scale, 0);
          gradient.addColorStop(0, "#ec4899");
          gradient.addColorStop(0.5, "#06b6d4");
          gradient.addColorStop(1, "#eab308");

          ctx.strokeStyle = getColorStyle(gradient as any);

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
          const freqData = new Uint8Array(analyserRef.current.frequencyBinCount);
          analyserRef.current.getByteFrequencyData(freqData);

          const barCount = 48;
          const totalWidth = 600 * scale;
          const barWidth = totalWidth / barCount - 2;
          const startX = -totalWidth / 2;

          const rainbowGrad = ctx.createLinearGradient(startX, 0, startX + totalWidth, 0);
          rainbowGrad.addColorStop(0, "#f43f5e");
          rainbowGrad.addColorStop(0.33, "#eab308");
          rainbowGrad.addColorStop(0.66, "#06b6d4");
          rainbowGrad.addColorStop(1, "#a855f7");

          ctx.fillStyle = getColorStyle(rainbowGrad as any);

          for (let i = 0; i < barCount; i++) {
            const index = Math.floor((i / barCount) * freqData.length * 0.7);
            const value = freqData[index] / 255;
            const barHeight = value * (130 * scale);
            const x = startX + i * (barWidth + 2);
            const y = -barHeight;

            ctx.fillRect(x, y, barWidth, barHeight);
          }
        } else if (viz === "circular") {
          // Circular / Ring Spectrum 360° (NCS Style)
          const freqData = new Uint8Array(analyserRef.current.frequencyBinCount);
          analyserRef.current.getByteFrequencyData(freqData);

          const numBars = 64;
          const baseRadius = 80 * scale;

          const rainbowGrad = ctx.createConicGradient(0, 0, 0);
          rainbowGrad.addColorStop(0, "#f43f5e");
          rainbowGrad.addColorStop(0.25, "#eab308");
          rainbowGrad.addColorStop(0.5, "#06b6d4");
          rainbowGrad.addColorStop(0.75, "#a855f7");
          rainbowGrad.addColorStop(1, "#f43f5e");

          ctx.fillStyle = getColorStyle(rainbowGrad as any);

          // Center ring
          ctx.beginPath();
          ctx.arc(0, 0, baseRadius - 2, 0, 2 * Math.PI);
          ctx.lineWidth = 2 * scale;
          ctx.strokeStyle = getColorStyle(rainbowGrad as any);
          ctx.stroke();

          for (let i = 0; i < numBars; i++) {
            const angle = (i / numBars) * 2 * Math.PI;
            const index = Math.floor((i / numBars) * freqData.length * 0.5);
            const value = freqData[index] / 255;
            const barLen = value * (90 * scale);

            const x1 = Math.cos(angle) * baseRadius;
            const y1 = Math.sin(angle) * baseRadius;
            const x2 = Math.cos(angle) * (baseRadius + barLen);
            const y2 = Math.sin(angle) * (baseRadius + barLen);

            ctx.beginPath();
            ctx.moveTo(x1, y1);
            ctx.lineTo(x2, y2);
            ctx.lineWidth = 3 * scale;
            ctx.lineCap = "round";
            ctx.strokeStyle = getColorStyle(rainbowGrad as any);
            ctx.stroke();
          }
        } else if (viz === "glowing_orb") {
          // Glowing Beat Orb (Pulsating Bass Sphere)
          const freqData = new Uint8Array(analyserRef.current.frequencyBinCount);
          analyserRef.current.getByteFrequencyData(freqData);

          let bassSum = 0;
          for (let i = 0; i < 8; i++) bassSum += freqData[i];
          const bassLevel = bassSum / 8 / 255; // 0 to 1

          const orbRadius = (60 + bassLevel * 50) * scale;

          const mainColor = renderSettings.visualizerColor === "cyan" ? "#06b6d4"
            : renderSettings.visualizerColor === "pink" ? "#ec4899"
            : renderSettings.visualizerColor === "gold" ? "#eab308"
            : renderSettings.visualizerColor === "purple" ? "#a855f7"
            : "#a78bfa";

          // Radial Glowing Gradient
          const radGrad = ctx.createRadialGradient(0, 0, orbRadius * 0.1, 0, 0, orbRadius);
          radGrad.addColorStop(0, "#ffffff");
          radGrad.addColorStop(0.4, mainColor);
          radGrad.addColorStop(1, "rgba(139, 92, 246, 0)");

          ctx.fillStyle = radGrad;
          ctx.beginPath();
          ctx.arc(0, 0, orbRadius, 0, 2 * Math.PI);
          ctx.fill();
        }

        ctx.restore();
      }

      // 9. Progress Bar at bottom
      if (renderSettings.progressBar && totalPlaylistDuration > 0) {
        const progressPct = overallCurrentTime / totalPlaylistDuration;
        ctx.save();
        ctx.fillStyle = "rgba(255, 255, 255, 0.85)";
        ctx.fillRect(0, height - 8, width * progressPct, 8);
        ctx.restore();
      }

      animFrameIdRef.current = requestAnimationFrame(render);
    };

    animFrameIdRef.current = requestAnimationFrame(render);

    return () => {
      if (animFrameIdRef.current) {
        cancelAnimationFrame(animFrameIdRef.current);
      }
    };
  }, [
    isPlaying,
    renderSettings,
    overlayVideos.length,
    overallCurrentTime,
    totalPlaylistDuration,
  ]);

  return (
    <div
      ref={containerRef}
      className="relative flex flex-col bg-[#0b0f19] border-b border-[var(--color-border)] shadow-xl overflow-hidden group"
    >
      {/* Hidden Audio & Video Overlay elements for Web Audio / Canvas */}
      <audio
        ref={audioRef}
        onTimeUpdate={() => {
          if (audioRef.current) {
            setCurrentTime(audioRef.current.currentTime);
          }
        }}
        onEnded={() => {
          if (currentTrackIndex < tracks.length - 1) {
            setCurrentTrackIndex((prev) => prev + 1);
          } else {
            setIsPlaying(false);
          }
        }}
      />
      <video ref={videoOverlayRef} loop muted className="hidden" />

      {/* Canvas Display Viewport (16:9) */}
      <div className="relative w-full aspect-video bg-black flex items-center justify-center overflow-hidden">
        <canvas
          ref={canvasRef}
          width={1280}
          height={720}
          className="w-full h-full object-contain"
        />

        {/* Live Badge Overlay */}
        <div className="absolute top-3 left-3 flex items-center gap-2 bg-black/60 backdrop-blur-md px-2.5 py-1 rounded-md border border-white/10 text-[11px] font-semibold text-white pointer-events-none">
          <span className="w-2 h-2 rounded-full bg-[var(--color-accent)] animate-ping" />
          <Eye size={12} className="text-[var(--color-accent-light)]" />
          <span>LIVE PREVIEW</span>
          {renderSettings.beatEffect.enabled && (
            <span className="ml-1 bg-purple-500/20 text-purple-300 text-[9px] px-1.5 py-0.5 rounded border border-purple-500/30 flex items-center gap-1">
              <Headphones size={9} /> BEAT SYNC
            </span>
          )}
          {renderSettings.visualizer !== "none" && (
            <span className="bg-blue-500/20 text-blue-300 text-[9px] px-1.5 py-0.5 rounded border border-blue-500/30 flex items-center gap-1">
              <Activity size={9} /> VIZ
            </span>
          )}
        </div>

        {/* Overlay Track Name */}
        {currentTrack && (
          <div className="absolute top-3 right-3 bg-black/60 backdrop-blur-md px-3 py-1 rounded-md border border-white/10 text-xs font-medium text-slate-200 pointer-events-none truncate max-w-[220px]">
            🎵 {currentTrack.title}
          </div>
        )}

        {/* Center Big Play Button when paused */}
        {!isPlaying && tracks.length > 0 && (
          <button
            onClick={handlePlayPause}
            className="absolute inset-0 m-auto w-16 h-16 rounded-full bg-[var(--color-accent)]/80 hover:bg-[var(--color-accent)] text-white flex items-center justify-center shadow-2xl transition-all transform hover:scale-110 active:scale-95 border border-white/20 backdrop-blur-sm"
          >
            <Play size={28} className="ml-1" />
          </button>
        )}
      </div>

      {/* Player Control Bar */}
      <div className="p-3 bg-[var(--color-surface-1)] border-t border-[var(--color-border)] flex flex-col gap-2">
        {/* Timeline Scrubber */}
        <div className="flex items-center gap-3">
          <span className="text-[11px] font-mono text-[var(--color-text-muted)] w-12 text-right">
            {formatDuration(overallCurrentTime)}
          </span>
          <input
            type="range"
            min="0"
            max={totalPlaylistDuration || 1}
            step="0.1"
            value={overallCurrentTime}
            onChange={handleSeek}
            disabled={tracks.length === 0}
            className="flex-1 h-1.5 bg-[var(--color-surface-2)] accent-[var(--color-accent)] rounded-lg cursor-pointer disabled:opacity-30"
          />
          <span className="text-[11px] font-mono text-[var(--color-text-muted)] w-12">
            {formatDuration(totalPlaylistDuration)}
          </span>
        </div>

        {/* Controls Row */}
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <button
              onClick={handlePrevTrack}
              disabled={currentTrackIndex === 0 || tracks.length === 0}
              className="p-1.5 rounded-lg text-[var(--color-text-secondary)] hover:text-white hover:bg-[var(--color-surface-2)] disabled:opacity-30 transition-all"
              title="Previous Track"
            >
              <SkipBack size={16} />
            </button>
            <button
              onClick={handlePlayPause}
              disabled={tracks.length === 0}
              className="p-2 rounded-lg bg-[var(--color-accent)] hover:bg-[var(--color-accent-hover)] text-white disabled:opacity-30 transition-all shadow-md"
              title={isPlaying ? "Pause" : "Play"}
            >
              {isPlaying ? <Pause size={18} /> : <Play size={18} className="ml-0.5" />}
            </button>
            <button
              onClick={handleNextTrack}
              disabled={currentTrackIndex >= tracks.length - 1 || tracks.length === 0}
              className="p-1.5 rounded-lg text-[var(--color-text-secondary)] hover:text-white hover:bg-[var(--color-surface-2)] disabled:opacity-30 transition-all"
              title="Next Track"
            >
              <SkipForward size={16} />
            </button>
            <span className="text-xs text-[var(--color-text-muted)] ml-2 hidden sm:inline">
              Track {tracks.length > 0 ? currentTrackIndex + 1 : 0} of {tracks.length}
            </span>
          </div>

          {/* Right Volume & Fullscreen */}
          <div className="flex items-center gap-3">
            <div className="flex items-center gap-1.5">
              <button
                onClick={toggleMute}
                className="text-[var(--color-text-muted)] hover:text-white transition-all"
              >
                {isMuted || volume === 0 ? <VolumeX size={16} /> : <Volume2 size={16} />}
              </button>
              <input
                type="range"
                min="0"
                max="1"
                step="0.05"
                value={isMuted ? 0 : volume}
                onChange={handleVolumeChange}
                className="w-16 h-1 bg-[var(--color-surface-2)] accent-[var(--color-accent)] rounded-lg cursor-pointer"
              />
            </div>
            <button
              onClick={toggleFullscreen}
              className="p-1.5 rounded-lg text-[var(--color-text-muted)] hover:text-white hover:bg-[var(--color-surface-2)] transition-all"
              title="Toggle Fullscreen Preview"
            >
              <Maximize2 size={16} />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
