import { useEffect, useRef, useState, useCallback } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { join } from "@tauri-apps/api/path";
import { open as openFile, remove } from "@tauri-apps/plugin-fs";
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
  Lock,
  Video,
  Loader2,
} from "lucide-react";
import { useProjectStore } from "../../store/useProjectStore";
import { formatDuration, EQ_FREQUENCIES } from "../../types";
import { resolutionSize, secondsToFrame } from "../../lib/render/timeline";
import { renderFrame, type RenderAsset } from "../../lib/render/visualRenderer";
import type { AudioFrameFeatures, OverlayDrawableFrame, OverlaySegment, RenderSnapshot } from "../../lib/render/types";
import { mixAudioBufferToMono } from "../../lib/render/audioFeatures";
import { getCachedAudioFeatureTimeline } from "../../lib/render/audioFeatureTimeline";
import type { OverlayFrameProvider } from "../../lib/render/overlayFrames";
import {
  SerializedChunkWriter,
  WEBM_AUDIO_BITRATE,
  normalizeWebmFilename,
  normalizeWebmFps,
  selectWebmMimeType,
  startRecorderThenPlayback,
  webmVideoBitrate,
} from "../../lib/render/mediaRecorderWebm";

async function loadCanvasImage(path: string): Promise<HTMLImageElement> {
  const response = await fetch(convertFileSrc(path));
  if (!response.ok) throw new Error(`Gagal membaca image asset: ${path}`);
  const objectUrl = URL.createObjectURL(await response.blob());
  try {
    return await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error(`Gagal decode image asset: ${path}`));
      image.src = objectUrl;
    });
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export function PreviewPlayer() {
  const {
    tracks,
    backgroundImage,
    centerLogo,
    overlayVideos,
    renderSettings,
    eqBands,
    visualSeed,
    isRecordingRender,
    activeRenderJobId,
    cancelRecordingSignal,
    stopRealtimeRecording,
    updateJobProgress,
    updateTrackDuration,
  } = useProjectStore();

  const [currentTrackIndex, setCurrentTrackIndex] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [volume, setVolume] = useState(0.8);
  const [isMuted, setIsMuted] = useState(false);
  const [isFinishingRecording, setIsFinishingRecording] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const videoOverlayRef = useRef<HTMLVideoElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const isCancelledRef = useRef<boolean>(false);
  const recordingAbortRef = useRef<AbortController | null>(null);
  const activeChunkWriterRef = useRef<SerializedChunkWriter | null>(null);
  const activeOutputPathRef = useRef<string | null>(null);
  const recordingStreamRef = useRef<MediaStream | null>(null);

  // Web Audio API refs
  const audioCtxRef = useRef<AudioContext | null>(null);
  const sourceNodeRef = useRef<MediaElementAudioSourceNode | null>(null);
  const eqFiltersRef = useRef<Record<string, BiquadFilterNode>>({});
  const analyserRef = useRef<AnalyserNode | null>(null);
  const audioCaptureDestinationRef = useRef<MediaStreamAudioDestinationNode | null>(null);
  const monitorGainRef = useRef<GainNode | null>(null);

  // Loaded media refs for canvas drawing
  const bgImageRef = useRef<HTMLImageElement | null>(null);
  const overlayGraphicRef = useRef<HTMLImageElement | null>(null);
  const logoImageRef = useRef<HTMLImageElement | null>(null);
  const animFrameIdRef = useRef<number | null>(null);
  const deterministicFeaturesRef = useRef<AudioFrameFeatures[]>([]);
  const deterministicFeaturesReadyRef = useRef<Promise<void>>(Promise.resolve());
  const backgroundReadyRef = useRef<Promise<void>>(Promise.resolve());
  const overlayGraphicReadyRef = useRef<Promise<void>>(Promise.resolve());
  const logoReadyRef = useRef<Promise<void>>(Promise.resolve());
  const overlayProviderReadyRef = useRef<Promise<void>>(Promise.resolve());
  const overlayProviderRef = useRef<OverlayFrameProvider | null>(null);
  const overlaySegmentsRef = useRef<OverlaySegment[]>([]);
  const overlayDecodedFrameRef = useRef<OverlayDrawableFrame | null>(null);
  const requestedOverlayFrameRef = useRef<number>(-1);

  // Beat effect simulation state & onset detection refs for canvas
  const beatPulseRef = useRef<number>(0);
  const prevBassEnergyRef = useRef<number>(0);
  const lastBeatTimeRef = useRef<number>(0);

  const currentTrack = tracks[currentTrackIndex] || null;

  // Calculate total playlist duration
  const totalPlaylistDuration = tracks.reduce((acc, t) => acc + t.duration, 0);

  // Calculate accumulated time up to current track
  const trackStartTimeOffset = tracks
    .slice(0, currentTrackIndex)
    .reduce((acc, t) => acc + t.duration, 0);

  const overallCurrentTime = trackStartTimeOffset + currentTime;
  const previewSize = resolutionSize(renderSettings.resolution);

  // Preview uses the same deterministic PCM analysis as export.
  useEffect(() => {
    let cancelled = false;
    deterministicFeaturesRef.current = [];
    if (tracks.length === 0) {
      deterministicFeaturesReadyRef.current = Promise.resolve();
      return;
    }
    let audioContext: AudioContext | null = null;
    const readiness = getCachedAudioFeatureTimeline(tracks, renderSettings.fps, async (path) => {
      audioContext ??= new AudioContext();
      const response = await fetch(convertFileSrc(path));
      if (!response.ok) throw new Error(`Gagal membaca audio preview: ${path}`);
      const decoded = await audioContext.decodeAudioData(await response.arrayBuffer());
      return { samples: mixAudioBufferToMono(decoded), sampleRate: decoded.sampleRate };
    }).then((features) => {
      if (!cancelled) deterministicFeaturesRef.current = features;
    }).catch((error) => {
      console.warn("Deterministic preview analysis failed:", error);
      throw error;
    }).finally(() => {
      if (audioContext) void audioContext.close().catch(() => {});
    });
    deterministicFeaturesReadyRef.current = readiness;
    void readiness.catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [tracks, renderSettings.fps]);

  // Decode overlay video at composition timestamps through the same MediaBunny provider as export.
  useEffect(() => {
    let cancelled = false;
    requestedOverlayFrameRef.current = -1;
    overlayDecodedFrameRef.current?.close();
    overlayDecodedFrameRef.current = null;
    void overlayProviderRef.current?.close();
    overlayProviderRef.current = null;
    overlaySegmentsRef.current = [];
    if (overlayVideos.length === 0 || totalPlaylistDuration <= 0) {
      overlayProviderReadyRef.current = Promise.resolve();
      return;
    }
    const readiness = import("../../lib/render/overlayFrames").then(async ({
      buildOverlaySegments,
      MediaBunnyOverlayFrameProvider,
    }) => {
      const segments = await buildOverlaySegments(overlayVideos, totalPlaylistDuration, convertFileSrc);
      if (cancelled) return;
      overlaySegmentsRef.current = segments;
      overlayProviderRef.current = new MediaBunnyOverlayFrameProvider(segments, convertFileSrc);
    }).catch((error) => {
      console.warn("Overlay preview decoder failed:", error);
      throw error;
    });
    overlayProviderReadyRef.current = readiness;
    void readiness.catch(() => {});
    return () => {
      cancelled = true;
      overlayDecodedFrameRef.current?.close();
      overlayDecodedFrameRef.current = null;
      void overlayProviderRef.current?.close();
      overlayProviderRef.current = null;
    };
  }, [overlayVideos, totalPlaylistDuration]);

  // Load background image
  useEffect(() => {
    let cancelled = false;
    if (backgroundImage) {
      const readiness = loadCanvasImage(backgroundImage).then((img) => {
        if (!cancelled) bgImageRef.current = img;
      });
      backgroundReadyRef.current = readiness;
      void readiness.catch(() => {});
    } else {
      bgImageRef.current = null;
      backgroundReadyRef.current = Promise.resolve();
    }
    return () => {
      cancelled = true;
    };
  }, [backgroundImage]);

  // Load overlay graphic / text PNG image
  useEffect(() => {
    let cancelled = false;
    const ovlImgPath = renderSettings.overlayImage;
    if (ovlImgPath) {
      const readiness = loadCanvasImage(ovlImgPath).then((img) => {
        if (!cancelled) overlayGraphicRef.current = img;
      });
      overlayGraphicReadyRef.current = readiness;
      void readiness.catch(() => {});
    } else {
      overlayGraphicRef.current = null;
      overlayGraphicReadyRef.current = Promise.resolve();
    }
    return () => {
      cancelled = true;
    };
  }, [renderSettings.overlayImage]);

  // Load center logo image
  useEffect(() => {
    let cancelled = false;
    if (centerLogo) {
      const readiness = loadCanvasImage(centerLogo).then((img) => {
        if (!cancelled) logoImageRef.current = img;
      });
      logoReadyRef.current = readiness;
      void readiness.catch(() => {});
    } else {
      logoImageRef.current = null;
      logoReadyRef.current = Promise.resolve();
    }
    return () => {
      cancelled = true;
    };
  }, [centerLogo]);

  // Synchronize track index and safety bounds when tracks list changes (e.g. project load/reset/track deleted)
  useEffect(() => {
    if (tracks.length === 0) {
      setCurrentTrackIndex(0);
      setIsPlaying(false);
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current.src = "";
        setCurrentTime(0);
      }
    } else if (currentTrackIndex >= tracks.length) {
      setCurrentTrackIndex(0);
    }
  }, [tracks, tracks.length]);

  // Handle track src change and clean audio refresh
  useEffect(() => {
    if (!audioRef.current) return;
    if (currentTrack) {
      const srcUrl = convertFileSrc(currentTrack.path);
      if (audioRef.current.src !== srcUrl) {
        audioRef.current.src = srcUrl;
        audioRef.current.load();
        setCurrentTime(0);
        beatPulseRef.current = 0;
        prevBassEnergyRef.current = 0;
        if (isPlaying) {
          audioRef.current.play().catch((err) => console.warn("Audio play error:", err));
        }
      }
    } else {
      audioRef.current.pause();
      audioRef.current.src = "";
      setCurrentTime(0);
      setIsPlaying(false);
    }
  }, [currentTrackIndex, currentTrack?.path, isPlaying]);

  // Load overlay video
  useEffect(() => {
    if (videoOverlayRef.current) {
      if (overlayVideos.length > 0) {
        const videoUrl = convertFileSrc(overlayVideos[0]);
        if (videoOverlayRef.current.src !== videoUrl) {
          videoOverlayRef.current.src = videoUrl;
          videoOverlayRef.current.load();
          if (isPlaying) {
            videoOverlayRef.current.play().catch(() => {});
          }
        }
      } else {
        videoOverlayRef.current.pause();
        videoOverlayRef.current.src = "";
      }
    }
  }, [overlayVideos, isPlaying]);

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
      const captureDestination = ctx.createMediaStreamDestination();
      const monitorGain = ctx.createGain();
      monitorGain.gain.value = isMuted ? 0 : volume;
      analyser.connect(captureDestination);
      analyser.connect(monitorGain);
      monitorGain.connect(ctx.destination);
      audioRef.current.volume = 1;
      analyserRef.current = analyser;
      audioCaptureDestinationRef.current = captureDestination;
      monitorGainRef.current = monitorGain;
    } catch (err) {
      console.warn("Web Audio API init error:", err);
    }
  }, [eqBands, isMuted, volume]);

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

  // Handle cancel signal from Modal or Queue
  useEffect(() => {
    if (cancelRecordingSignal > 0 && isRecordingRender) {
      isCancelledRef.current = true;
      recordingAbortRef.current?.abort();
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
        mediaRecorderRef.current.stop();
      }
      if (audioRef.current) {
        audioRef.current.pause();
      }
      setIsPlaying(false);
    }
  }, [cancelRecordingSignal]);

  // Handle WebM Realtime Recording Lifecycle & Auto-Play from beginning
  useEffect(() => {
    if (useProjectStore.getState().renderSettings.encoder !== "mediarecorder") return;
    if (!isRecordingRender || !activeRenderJobId) return;
    console.log("[REC] Recording lifecycle triggered. jobId:", activeRenderJobId);

    // Reset state
    isCancelledRef.current = false;
    const abortController = new AbortController();
    recordingAbortRef.current = abortController;
    setIsFinishingRecording(false);
    setCurrentTrackIndex(0);
    setCurrentTime(0);
    updateJobProgress(activeRenderJobId, {
      job_id: activeRenderJobId,
      progress: 0,
      status: "rendering",
      eta_seconds: totalPlaylistDuration,
      current_time_ms: 0,
      total_duration_ms: totalPlaylistDuration * 1000,
      message: "Menyiapkan MediaRecorder WebM...",
      stage: 1,
    });

    // Initialize Web Audio API if needed
    if (!audioCtxRef.current) {
      initWebAudio();
    }
    if (audioCtxRef.current && audioCtxRef.current.state === "suspended") {
      audioCtxRef.current.resume().catch(() => {});
    }

    const startSession = async () => {
      let writer: SerializedChunkWriter | null = null;
      let outputPath: string | null = null;
      let combinedStream: MediaStream | null = null;
      let sessionError: unknown = null;
      let finalized = false;

      const finalizeSession = async (error?: unknown) => {
        if (finalized) return;
        finalized = true;
        setIsFinishingRecording(true);
        let finalError = error ?? sessionError;

        if (writer) {
          try {
            await writer.close();
          } catch (writeError) {
            finalError ??= writeError;
          }
        }

        combinedStream?.getVideoTracks().forEach((track) => track.stop());
        recordingStreamRef.current = null;
        activeChunkWriterRef.current = null;
        mediaRecorderRef.current = null;
        recordingAbortRef.current = null;
        audioRef.current?.pause();
        videoOverlayRef.current?.pause();
        setIsPlaying(false);

        const cancelled = isCancelledRef.current;
        if ((cancelled || finalError) && outputPath && writer) {
          await remove(outputPath).catch((removeError) => {
            console.warn("[REC] Gagal menghapus WebM parsial:", removeError);
          });
        }

        updateJobProgress(activeRenderJobId, {
          job_id: activeRenderJobId,
          progress: cancelled || finalError ? 0 : 100,
          status: cancelled ? "cancelled" : finalError ? "error" : "done",
          eta_seconds: 0,
          current_time_ms: cancelled || finalError ? 0 : totalPlaylistDuration * 1000,
          total_duration_ms: totalPlaylistDuration * 1000,
          message: cancelled
            ? "Perekaman WebM dibatalkan."
            : finalError
              ? `MediaRecorder gagal: ${finalError instanceof Error ? finalError.message : String(finalError)}`
              : "WebM selesai.",
          stage: 1,
        });

        activeOutputPathRef.current = null;
        setIsFinishingRecording(false);
        stopRealtimeRecording();
      };

      // Capture the live canvas at the project FPS and write directly to WebM.
      try {
        const abortPromise = new Promise<never>((_, reject) => {
          abortController.signal.addEventListener("abort", () => {
            reject(new DOMException("Perekaman dibatalkan.", "AbortError"));
          }, { once: true });
        });
        await Promise.race([
          Promise.all([
            deterministicFeaturesReadyRef.current,
            backgroundReadyRef.current,
            overlayGraphicReadyRef.current,
            logoReadyRef.current,
            overlayProviderReadyRef.current,
          ]),
          abortPromise,
        ]);
        if (abortController.signal.aborted) {
          throw new DOMException("Perekaman dibatalkan.", "AbortError");
        }

        const audio = audioRef.current;
        const captureDestination = audioCaptureDestinationRef.current;
        if (!audio || tracks.length === 0) throw new Error("Track audio tidak tersedia.");
        if (!captureDestination) throw new Error("Web Audio capture belum siap.");
        if (audioCtxRef.current?.state === "suspended") {
          await audioCtxRef.current.resume();
        }

        const firstTrackUrl = convertFileSrc(tracks[0].path);
        if (audio.src !== firstTrackUrl) {
          audio.src = firstTrackUrl;
          audio.load();
        }
        if (audio.readyState < HTMLMediaElement.HAVE_METADATA) {
          await Promise.race([
            new Promise<void>((resolve, reject) => {
              audio.addEventListener("loadedmetadata", () => resolve(), { once: true });
              audio.addEventListener("error", () => reject(new Error("Metadata audio gagal dimuat.")), { once: true });
            }),
            abortPromise,
          ]);
        }

        outputPath = await join(
          renderSettings.outputFolder,
          normalizeWebmFilename(renderSettings.outputFilename),
        );
        const file = await openFile(outputPath, {
          create: true,
          write: true,
          truncate: true,
        });
        writer = new SerializedChunkWriter(file);
        activeChunkWriterRef.current = writer;
        activeOutputPathRef.current = outputPath;

        const canvas = canvasRef.current;
        if (!canvas) throw new Error("Canvas preview tidak tersedia.");
        if (canvas.width <= 0 || canvas.height <= 0) {
          throw new Error(`Ukuran canvas tidak valid: ${canvas.width}x${canvas.height}.`);
        }
        try {
          const canvasContext = canvas.getContext("2d");
          if (!canvasContext) throw new Error("2D context canvas tidak tersedia.");
          canvasContext.getImageData(0, 0, 1, 1);
        } catch (error) {
          throw new Error(
            "Canvas tidak origin-clean; asset visual masih dimuat sebagai cross-origin. "
            + `Detail: ${error instanceof Error ? error.message : String(error)}`,
          );
        }
        const captureFps = normalizeWebmFps(renderSettings.fps);
        let canvasStream: MediaStream;
        try {
          canvasStream = canvas.captureStream(captureFps);
        } catch (captureError) {
          console.warn("[REC] captureStream(fps) gagal, mencoba tanpa FPS:", captureError);
          try {
            canvasStream = canvas.captureStream();
          } catch (fallbackError) {
            throw new Error(
              "Canvas capture gagal. Pastikan canvas origin-clean dan WebView mendukung captureStream. "
              + `Detail: ${fallbackError instanceof Error ? fallbackError.message : String(fallbackError)}`,
            );
          }
        }
        combinedStream = new MediaStream([
          ...canvasStream.getVideoTracks(),
          ...captureDestination.stream.getAudioTracks(),
        ]);
        recordingStreamRef.current = combinedStream;
        console.log("[REC] Canvas stream captured.");

        const mimeType = selectWebmMimeType();
        console.log("[REC] Using mimeType:", mimeType);

        const recorder = new MediaRecorder(combinedStream, {
          mimeType,
          videoBitsPerSecond: webmVideoBitrate(
            renderSettings.resolution,
            captureFps,
          ),
          audioBitsPerSecond: WEBM_AUDIO_BITRATE,
        });
        mediaRecorderRef.current = recorder;

        // Stream ordered 1-second chunks directly to the final WebM file.
        recorder.ondataavailable = (event) => {
          if (event.data.size > 0 && writer) {
            void writer.enqueue(event.data).catch((error) => {
              sessionError ??= error;
              if (recorder.state !== "inactive") recorder.stop();
            });
          }
        };

        recorder.onstop = () => {
          console.log("[REC] MediaRecorder stopped. cancelled:", isCancelledRef.current);
          void finalizeSession();
        };

        recorder.onerror = (event) => {
          sessionError ??= (event as Event & { error?: DOMException }).error
            ?? new Error("MediaRecorder mengalami error.");
          if (recorder.state !== "inactive") recorder.stop();
        };

        await startRecorderThenPlayback(recorder, async () => {
          if (abortController.signal.aborted) {
            throw new DOMException("Perekaman dibatalkan.", "AbortError");
          }
          audio.currentTime = 0;
          audio.volume = 1;
          await audio.play();
          setIsPlaying(true);
          if (videoOverlayRef.current) {
            await videoOverlayRef.current.play().catch(() => {});
          }
        });
        console.log("[REC] MediaRecorder started with 1000ms timeslice chunking.");
      } catch (err) {
        console.error("[REC] Failed to start MediaRecorder:", err);
        sessionError = err;
        const activeRecorder = mediaRecorderRef.current;
        if (activeRecorder && activeRecorder.state !== "inactive") {
          activeRecorder.stop();
        } else {
          await finalizeSession(err);
        }
      }
    };

    const startTimer = window.setTimeout(() => {
      void startSession();
    }, 0);
    return () => {
      window.clearTimeout(startTimer);
      abortController.abort();
      const activeRecorder = mediaRecorderRef.current;
      if (activeRecorder && activeRecorder.state !== "inactive") {
        activeRecorder.stop();
      }
    };
  }, [isRecordingRender]);

  // Track completion & playlist end auto-stop
  const handleAudioEnded = useCallback(() => {
    console.log(`[REC] handleAudioEnded called. currentTrackIndex: ${currentTrackIndex}/${tracks.length - 1}`);
    if (currentTrackIndex < tracks.length - 1) {
      console.log(`[REC] Moving to next track: ${currentTrackIndex + 1}`);
      setCurrentTrackIndex((prev) => prev + 1);
    } else {
      console.log("[REC] Last track finished playing! Stopping MediaRecorder...");
      setIsPlaying(false);
      if (videoOverlayRef.current) videoOverlayRef.current.pause();
      if (audioRef.current) audioRef.current.pause();

      if (mediaRecorderRef.current && mediaRecorderRef.current.state === "recording") {
        console.log("[REC] Calling mediaRecorder.stop()...");
        mediaRecorderRef.current.stop();
      } else {
        console.warn("[REC] mediaRecorder not in recording state:", mediaRecorderRef.current?.state);
      }
    }
  }, [currentTrackIndex, tracks.length]);

  // Playback Control Handlers (Locked during recording)
  const handlePlayPause = async () => {
    if (isRecordingRender) return; // Locked during rendering
    if (!audioRef.current || tracks.length === 0) return;

    if (!audioCtxRef.current) {
      initWebAudio();
    }
    if (audioCtxRef.current && audioCtxRef.current.state === "suspended") {
      await audioCtxRef.current.resume().catch(() => {});
    }

    if (isPlaying) {
      audioRef.current.pause();
      if (videoOverlayRef.current) videoOverlayRef.current.pause();
      setIsPlaying(false);
    } else {
      if (monitorGainRef.current && audioCtxRef.current) {
        monitorGainRef.current.gain.setValueAtTime(
          isMuted ? 0 : volume,
          audioCtxRef.current.currentTime,
        );
        audioRef.current.volume = 1;
      } else {
        audioRef.current.volume = isMuted ? 0 : volume;
      }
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
    if (isRecordingRender) return; // Locked during rendering
    if (currentTrackIndex < tracks.length - 1) {
      setCurrentTrackIndex((prev) => prev + 1);
    }
  };

  const handlePrevTrack = () => {
    if (isRecordingRender) return; // Locked during rendering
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
    if (monitorGainRef.current && audioCtxRef.current) {
      monitorGainRef.current.gain.setValueAtTime(
        isMuted ? 0 : val,
        audioCtxRef.current.currentTime,
      );
    } else if (audioRef.current) {
      audioRef.current.volume = isMuted ? 0 : val;
    }
  };

  const toggleMute = () => {
    const nextMute = !isMuted;
    setIsMuted(nextMute);
    if (monitorGainRef.current && audioCtxRef.current) {
      monitorGainRef.current.gain.setValueAtTime(
        nextMute ? 0 : volume,
        audioCtxRef.current.currentTime,
      );
    } else if (audioRef.current) {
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

  // Shared deterministic canvas renderer used by both preview and export.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let startTime = performance.now();
    let lastRenderedAt = Number.NEGATIVE_INFINITY;
    const frameIntervalMs = 1000 / normalizeWebmFps(renderSettings.fps);

    const render = (timestamp: number) => {
      if (timestamp - lastRenderedAt < frameIntervalMs - 0.5) {
        animFrameIdRef.current = requestAnimationFrame(render);
        return;
      }
      lastRenderedAt = timestamp;
      if (typeof renderFrame === "function") {
      const liveSpectrum = new Uint8Array(64);
      const liveWaveform = new Uint8Array(256);
      liveWaveform.fill(128);

      if (isPlaying && audioRef.current && !audioCtxRef.current) {
        initWebAudio();
      }
      if (isPlaying && audioCtxRef.current?.state === "suspended") {
        audioCtxRef.current.resume().catch(() => {});
      }

      if (analyserRef.current) {
        const analyserSpectrum = new Uint8Array(analyserRef.current.frequencyBinCount);
        const analyserWaveform = new Uint8Array(analyserRef.current.fftSize);
        analyserRef.current.getByteFrequencyData(analyserSpectrum);
        analyserRef.current.getByteTimeDomainData(analyserWaveform);
        for (let index = 0; index < liveSpectrum.length; index += 1) {
          liveSpectrum[index] = analyserSpectrum[Math.min(analyserSpectrum.length - 1, index * 2)] ?? 0;
        }
        for (let index = 0; index < liveWaveform.length; index += 1) {
          liveWaveform[index] = analyserWaveform[Math.floor(index * analyserWaveform.length / liveWaveform.length)] ?? 128;
        }
      }

      const averageBand = (start: number, end: number) => {
        let total = 0;
        for (let index = start; index < end; index += 1) total += liveSpectrum[index] ?? 0;
        return total / Math.max(1, end - start) / 255;
      };
      const bass = averageBand(0, 8);
      const mid = averageBand(8, 32);
      const high = averageBand(32, 64);
      const beatConfig = renderSettings.beatEffect;
      const selectedEnergy = beatConfig.freqBand === "high"
        ? high
        : beatConfig.freqBand === "all"
          ? bass * 0.7 + mid * 0.5
          : bass;
      const delta = selectedEnergy - prevBassEnergyRef.current;
      prevBassEnergyRef.current = selectedEnergy;
      const onsetThreshold = 0.02 + beatConfig.sensitivity * 0.08;
      if (
        isPlaying
        && delta > onsetThreshold
        && selectedEnergy > 0.04
        && timestamp - lastBeatTimeRef.current > 70
      ) {
        lastBeatTimeRef.current = timestamp;
        beatPulseRef.current = Math.min(1, beatPulseRef.current + 0.95);
      }
      const decayRate = 0.94 - (beatConfig.decay / 20) * 0.14;
      beatPulseRef.current *= decayRate;
      if (beatPulseRef.current < 0.005) beatPulseRef.current = 0;

      const features: AudioFrameFeatures = {
        spectrum: liveSpectrum,
        waveform: liveWaveform,
        bass,
        mid,
        high,
        beatEnvelope: beatPulseRef.current,
      };
      const renderTimelineTime = isPlaying && audioRef.current
        ? trackStartTimeOffset + audioRef.current.currentTime
        : overallCurrentTime;
      const previewFrameIndex = secondsToFrame(renderTimelineTime, renderSettings.fps);
      const deterministicFeatures = deterministicFeaturesRef.current[previewFrameIndex] ?? features;
      const snapshot: RenderSnapshot = {
        jobId: "preview",
        visualSeed,
        width: canvas.width,
        height: canvas.height,
        fps: renderSettings.fps,
        duration: totalPlaylistDuration,
        tracks,
        settings: renderSettings,
        overlaySegments: overlaySegmentsRef.current,
      };
      const asAsset = (image: HTMLImageElement | null): RenderAsset | null => image
        ? { source: image, width: image.naturalWidth || image.width, height: image.naturalHeight || image.height }
        : null;
      if (
        overlayProviderRef.current
        && requestedOverlayFrameRef.current !== previewFrameIndex
      ) {
        requestedOverlayFrameRef.current = previewFrameIndex;
        void overlayProviderRef.current.getFrame(renderTimelineTime).then((frame) => {
          if (requestedOverlayFrameRef.current !== previewFrameIndex) {
            frame?.close();
            return;
          }
          overlayDecodedFrameRef.current?.close();
          overlayDecodedFrameRef.current = frame;
        }).catch((error) => console.warn("Overlay preview frame failed:", error));
      }

      renderFrame({
        ctx,
        snapshot,
        frameIndex: previewFrameIndex,
        features: deterministicFeatures,
        background: asAsset(bgImageRef.current),
        overlayGraphic: asAsset(overlayGraphicRef.current),
        centerLogo: asAsset(logoImageRef.current),
        overlayVideoFrame: overlayDecodedFrameRef.current,
      });
      animFrameIdRef.current = requestAnimationFrame(render);
      return;
      }

      const timeSec = (timestamp - startTime) / 1000;
      const width = canvas.width;
      const height = canvas.height;

      // 1. Clear background
      ctx.fillStyle = "#090d16";
      ctx.fillRect(0, 0, width, height);

      // 2. Multi-Band Frequency Onset Detection for Jedag-Jedug
      const beatConfig = renderSettings.beatEffect;

      // Auto-initialize Web Audio API if audio is playing but analyser is not yet attached
      if (isPlaying && audioRef.current && !audioCtxRef.current) {
        initWebAudio();
      }
      if (isPlaying && audioCtxRef.current && audioCtxRef.current.state === "suspended") {
        audioCtxRef.current.resume().catch(() => {});
      }

      if (beatConfig.enabled && analyserRef.current && isPlaying) {
        const freqData = new Uint8Array(analyserRef.current.frequencyBinCount);
        analyserRef.current.getByteFrequencyData(freqData);

        // Sub-bass / Kick energy (first 8 bins: 20Hz - 250Hz)
        let bassSum = 0;
        for (let i = 0; i < 8; i++) bassSum += freqData[i];
        const bassEnergy = bassSum / 8 / 255;

        // Mid-High / Snare / Melody energy (bins 16..48: 500Hz - 4kHz)
        let midHighSum = 0;
        for (let i = 16; i < 48; i++) midHighSum += freqData[i];
        const midHighEnergy = midHighSum / 32 / 255;

        // Target Frequency Band energy selection
        let currentEnergy = bassEnergy;
        if (beatConfig.freqBand === "all") {
          currentEnergy = bassEnergy * 0.70 + midHighEnergy * 0.50;
        } else if (beatConfig.freqBand === "high") {
          currentEnergy = midHighEnergy * 1.25;
        }

        const delta = currentEnergy - prevBassEnergyRef.current;
        prevBassEnergyRef.current = currentEnergy;

        // Inverted sensitivity threshold (0.1 sensitivity = ultra-responsive to every note)
        const onsetThreshold = 0.02 + beatConfig.sensitivity * 0.08;
        const nowMs = performance.now();

        // 70ms minimum debounce for fast BPM tracks & rapid double kick hits
        if (delta > onsetThreshold && currentEnergy > 0.04 && nowMs - lastBeatTimeRef.current > 70) {
          lastBeatTimeRef.current = nowMs;
          beatPulseRef.current = Math.min(1.0, beatPulseRef.current + 0.95);
        }
      }

      // Harmonic Spring Decay (Fast initial punch, smooth elastic springback)
      const decayRate = 0.94 - (beatConfig.decay / 20) * 0.14; // 0.80 to 0.94
      beatPulseRef.current *= decayRate;
      if (beatPulseRef.current < 0.005) beatPulseRef.current = 0;

      const p = beatPulseRef.current;
      const effectiveIntensity = beatConfig.enabled ? beatConfig.intensity : 0;
      const style = beatConfig.motionStyle || "bounce";

      ctx.save();

      // 3. Shake & 3D Rotational Camera Tilt (Exclusively applied to Main Background)
      let offsetX = 0;
      let offsetY = 0;
      let rotationAngle = 0;

      if (beatConfig.enabled && beatConfig.shake && p > 0.02) {
        const shakeMult = style === "bounce" ? 1.3 : style === "punch" ? 1.7 : 1.0;
        const shakePx = p * effectiveIntensity * 24 * shakeMult;
        offsetX = Math.sin(timeSec * 48) * shakePx;
        offsetY = Math.cos(timeSec * 40) * shakePx * 0.75;
        rotationAngle = Math.sin(timeSec * 32) * (p * effectiveIntensity * 0.05 * shakeMult); // ~2.8 deg tilt
      }

      ctx.translate(width / 2 + offsetX, height / 2 + offsetY);
      if (rotationAngle !== 0) {
        ctx.rotate(rotationAngle);
      }

      // 4. Zoom Calculation (Ken Burns + Harmonic Spring Recoil Bounce)
      let scaleFactor = 1.0;

      if (renderSettings.kenBurns) {
        const kbProgress = (timeSec % 30) / 30; // 30s zoom cycle
        scaleFactor += kbProgress * 0.12;
      }

      if (beatConfig.enabled && beatConfig.zoom && p > 0.01) {
        const maxZoom = style === "punch" ? 0.45 : style === "bounce" ? 0.35 : style === "strobe" ? 0.25 : 0.16;
        // Harmonic dampening curve: sharp initial punch + micro recoil bounce
        const harmonicBounce = Math.sin(Math.min(1, p * 1.3) * Math.PI * 0.5) * (1.0 + 0.2 * Math.cos(p * Math.PI * 2));
        scaleFactor += harmonicBounce * effectiveIntensity * maxZoom;
      }

      ctx.scale(scaleFactor, scaleFactor);

      // 5. Render Main Background Image or Overlay Video Footage
      let hasDrawnBg = false;

      // A. If Background Image exists, draw it with Beat Effect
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

        const drawX = -drawW / 2;
        const drawY = -drawH / 2;

        ctx.drawImage(img, drawX, drawY, drawW, drawH);
        hasDrawnBg = true;

        // Dynamic RGB Chromatic Aberration Glitch Split on beat drop
        if (beatConfig.enabled && beatConfig.rgbSplit && p > 0.03) {
          const shiftX = p * effectiveIntensity * 20 * Math.cos(timeSec * 25);
          const shiftY = p * effectiveIntensity * 14 * Math.sin(timeSec * 30);

          ctx.save();
          ctx.globalCompositeOperation = "screen";

          // Red Channel Shift
          ctx.globalAlpha = p * effectiveIntensity * 0.6;
          ctx.fillStyle = "rgba(239, 68, 68, 0.6)";
          ctx.drawImage(img, drawX + shiftX, drawY + shiftY, drawW, drawH);

          // Cyan / Blue Channel Shift
          ctx.fillStyle = "rgba(6, 182, 212, 0.6)";
          ctx.drawImage(img, drawX - shiftX, drawY - shiftY, drawW, drawH);

          ctx.restore();
        }
      }

      // B. If Video Overlay Footage exists, draw video frame on background
      if (videoOverlayRef.current && videoOverlayRef.current.readyState >= 2) {
        const vid = videoOverlayRef.current;
        const vidAspect = vid.videoWidth / vid.videoHeight || width / height;
        const canvasAspect = width / height;

        let drawW = width;
        let drawH = height;

        if (canvasAspect > vidAspect) {
          drawH = width / vidAspect;
        } else {
          drawW = height * vidAspect;
        }

        const drawX = -drawW / 2;
        const drawY = -drawH / 2;

        ctx.save();
        if (hasDrawnBg) ctx.globalAlpha = 0.75; // Blend footage over background image if both present
        ctx.drawImage(vid, drawX, drawY, drawW, drawH);
        ctx.restore();
        hasDrawnBg = true;
      }

      // C. Fallback textured background if no image or video is loaded
      if (!hasDrawnBg) {
        ctx.fillStyle = "#0f172a";
        ctx.fillRect(-width / 2, -height / 2, width, height);

        // Draw a grid pattern so movement/zoom/tilt is 100% visible even with fallback
        ctx.strokeStyle = "rgba(255, 255, 255, 0.08)";
        ctx.lineWidth = 1;
        const gridSize = 60;
        for (let x = -width / 2; x <= width / 2; x += gridSize) {
          ctx.beginPath(); ctx.moveTo(x, -height / 2); ctx.lineTo(x, height / 2); ctx.stroke();
        }
        for (let y = -height / 2; y <= height / 2; y += gridSize) {
          ctx.beginPath(); ctx.moveTo(-width / 2, y); ctx.lineTo(width / 2, y); ctx.stroke();
        }
      }

      ctx.restore();

      // 5.5 Render Overlay Graphic PNG Image (Static Top Layer - Immune to Beat Effect)
      if (overlayGraphicRef.current) {
        const img = overlayGraphicRef.current;
        const imgW = img.width;
        const imgH = img.height;

        const posX = (width * (renderSettings.overlayImageX ?? 50)) / 100;
        const posY = (height * (renderSettings.overlayImageY ?? 50)) / 100;
        const scale = (renderSettings.overlayImageScale ?? 100) / 100;
        const opacity = (renderSettings.overlayImageOpacity ?? 100) / 100;

        const drawW = imgW * scale;
        const drawH = imgH * scale;

        ctx.save();
        ctx.globalAlpha = opacity;
        ctx.drawImage(img, posX - drawW / 2, posY - drawH / 2, drawW, drawH);
        ctx.restore();
      }

      // 6. Flash Effect (Vignette Brightness Pulse)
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

      // 6.5 Render Particle Overlay Effects (11 Independent Atmospheric Effects)
      const fx = renderSettings.overlayEffect;
      const fxSettings = renderSettings.overlayEffectSettings || {
        type: fx,
        count: 60,
        speed: 1.0,
        size: 1.0,
        opacity: 0.7,
        color: "default",
        reactToBeat: false,
        direction: "up",
      };

      if (fx && fx !== "none") {
        ctx.save();

        // Continuous monotonic time (seconds) - never resets on play/pause or state change
        const particleTime = timestamp / 1000;
        const count = fxSettings.count;
        const speed = fxSettings.speed;
        const sizeMult = fxSettings.size;
        const baseOpacity = fxSettings.opacity;

        // Color helper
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
          // Floating Dust Particles (Bokeh)
          for (let i = 0; i < count; i++) {
            const t = particleTime * speed;
            const px = ((Math.sin(i * 12.3 + t * 0.2) * 0.5 + 0.5) * width);
            const py = ((Math.cos(i * 34.1 + t * 0.15) * 0.5 + 0.5) * height);
            const pr = (1.5 + Math.sin(i + t * 2) * 1.0) * sizeMult;
            const alpha = 0.3 + Math.sin(i * 3 + t * 1.5) * 0.2;
            ctx.fillStyle = getFxColor("rgba(255, 255, 230, ALPHA)", alpha);
            ctx.beginPath();
            ctx.arc(px, py, Math.max(0.5, pr), 0, 2 * Math.PI);
            ctx.fill();
          }
        } else if (fx === "snow") {
          // Falling Snowflakes
          for (let i = 0; i < count; i++) {
            const spd = (40 + (i % 20) * 4) * speed;
            const px = ((i * 17 + Math.sin(particleTime * speed + i) * 25) % width);
            const py = ((particleTime * spd + i * 31) % height);
            const pr = (1.2 + (i % 4) * 0.8) * sizeMult;
            const alpha = 0.4 + (i % 3) * 0.2;

            ctx.fillStyle = getFxColor("rgba(255, 255, 255, ALPHA)", alpha);
            ctx.beginPath();
            ctx.arc(px, py, Math.max(0.5, pr), 0, 2 * Math.PI);
            ctx.fill();
          }
        } else if (fx === "rain") {
          // Diagonal Fast Rain Streaks
          ctx.lineWidth = 1.2 * sizeMult;
          for (let i = 0; i < count; i++) {
            const spd = (350 + (i % 10) * 35) * speed;
            const px = ((i * 23 + particleTime * 80 * speed) % (width + 200)) - 100;
            const py = ((particleTime * spd + i * 47) % (height + 100)) - 50;

            ctx.strokeStyle = getFxColor("rgba(200, 225, 255, ALPHA)", 0.5);
            ctx.beginPath();
            ctx.moveTo(px, py);
            ctx.lineTo(px - 8 * sizeMult, py + 22 * sizeMult);
            ctx.stroke();
          }
        } else if (fx === "light_leak") {
          // Cinematic Warm Light Leaks
          const leakPulse = (Math.sin(particleTime * 0.8 * speed) * 0.5 + 0.5) * 0.35 + 0.15;
          const grad = ctx.createRadialGradient(width * 0.1, height * 0.1, 10, width * 0.2, height * 0.2, width * 0.6 * sizeMult);
          const col0 = getFxColor("rgba(251, 191, 36, ALPHA)", leakPulse);
          const col1 = getFxColor("rgba(236, 72, 153, ALPHA)", leakPulse * 0.5);
          grad.addColorStop(0, col0);
          grad.addColorStop(0.5, col1);
          grad.addColorStop(1, "rgba(0, 0, 0, 0)");

          ctx.fillStyle = grad;
          ctx.fillRect(0, 0, width, height);
        } else if (fx === "sparkles") {
          // Twinkling Star Sparkles
          for (let i = 0; i < count; i++) {
            const px = ((i * 41 + 50) % width);
            const py = ((i * 67 + 30) % height);
            const alpha = Math.max(0, Math.sin(particleTime * 3 * speed + i * 2));
            const sz = (3 + Math.sin(particleTime * 4 * speed + i) * 2) * sizeMult;

            if (alpha > 0.1) {
              ctx.strokeStyle = getFxColor("rgba(255, 255, 255, ALPHA)", alpha * 0.8);
              ctx.lineWidth = 1 * sizeMult;
              ctx.beginPath();
              ctx.moveTo(px - sz, py); ctx.lineTo(px + sz, py);
              ctx.moveTo(px, py - sz); ctx.lineTo(px, py + sz);
              ctx.stroke();
            }
          }
        } else if (fx === "embers") {
          // Floating Fire Embers (Ash Particles Rising Up)
          for (let i = 0; i < count; i++) {
            const spd = (30 + (i % 15) * 3) * speed;
            const px = ((i * 19 + Math.sin(particleTime * speed * 1.5 + i) * 30) % width);
            const py = (height - ((particleTime * spd + i * 37) % height));
            const pr = (1.0 + (i % 3) * 0.7) * sizeMult;
            const alpha = 0.4 + Math.sin(i * 2 + particleTime * 2 * speed) * 0.3;

            ctx.fillStyle = getFxColor("rgba(239, 68, 68, ALPHA)", alpha);
            ctx.beginPath();
            ctx.arc(px, py, Math.max(0.5, pr), 0, 2 * Math.PI);
            ctx.fill();
          }
        } else if (fx === "bubbles") {
          // Floating Bubbles / Translucent Orbs
          for (let i = 0; i < count; i++) {
            const spd = (25 + (i % 12) * 2.5) * speed;
            const px = ((i * 29 + Math.sin(particleTime * speed * 0.8 + i) * 20) % width);
            const py = (height - ((particleTime * spd + i * 43) % (height + 80)));
            const pr = (3 + (i % 5) * 2.5) * sizeMult;
            const alpha = 0.35 + (i % 3) * 0.15;

            ctx.lineWidth = 1.2 * sizeMult;
            ctx.strokeStyle = getFxColor("rgba(6, 182, 212, ALPHA)", alpha);
            ctx.beginPath();
            ctx.arc(px, py, Math.max(1, pr), 0, 2 * Math.PI);
            ctx.stroke();

            // Inner bubble reflection highlight
            ctx.fillStyle = getFxColor("rgba(255, 255, 255, ALPHA)", alpha * 0.6);
            ctx.beginPath();
            ctx.arc(px - pr * 0.3, py - pr * 0.3, Math.max(0.5, pr * 0.25), 0, 2 * Math.PI);
            ctx.fill();
          }
        } else if (fx === "cosmic") {
          // Cosmic Nebula & Starfield
          const nebPulse = (Math.sin(particleTime * 0.5 * speed) * 0.5 + 0.5) * 0.2 + 0.1;
          const nebGrad = ctx.createRadialGradient(width * 0.5, height * 0.5, 40, width * 0.5, height * 0.5, width * 0.7 * sizeMult);
          nebGrad.addColorStop(0, getFxColor("rgba(168, 85, 247, ALPHA)", nebPulse));
          nebGrad.addColorStop(0.5, getFxColor("rgba(6, 182, 212, ALPHA)", nebPulse * 0.4));
          nebGrad.addColorStop(1, "rgba(0, 0, 0, 0)");
          ctx.fillStyle = nebGrad;
          ctx.fillRect(0, 0, width, height);

          // Starfield
          for (let i = 0; i < count; i++) {
            const px = ((i * 53 + 20) % width);
            const py = ((i * 79 + 40) % height);
            const alpha = Math.sin(particleTime * 2 * speed + i * 3) * 0.4 + 0.5;
            const pr = (0.8 + (i % 3) * 0.6) * sizeMult;

            ctx.fillStyle = getFxColor("rgba(255, 255, 255, ALPHA)", alpha);
            ctx.beginPath();
            ctx.arc(px, py, Math.max(0.5, pr), 0, 2 * Math.PI);
            ctx.fill();
          }
        } else if (fx === "cyber_rain") {
          // Cyberpunk Neon Digital Rain
          ctx.lineWidth = 1.5 * sizeMult;
          for (let i = 0; i < count; i++) {
            const spd = (200 + (i % 15) * 20) * speed;
            const px = ((i * 19) % width);
            const py = ((particleTime * spd + i * 53) % (height + 80)) - 40;
            const trailLen = (15 + (i % 4) * 8) * sizeMult;

            ctx.strokeStyle = getFxColor("rgba(34, 197, 94, ALPHA)", 0.6);
            ctx.beginPath();
            ctx.moveTo(px, py);
            ctx.lineTo(px, py - trailLen);
            ctx.stroke();
          }
        } else if (fx === "hearts") {
          // Floating Hearts
          for (let i = 0; i < count; i++) {
            const spd = (25 + (i % 10) * 3) * speed;
            const px = ((i * 29 + Math.sin(particleTime * speed + i) * 20) % width);
            const py = (height - ((particleTime * spd + i * 47) % (height + 50)));
            const hs = (4 + (i % 3) * 2) * sizeMult;
            const alpha = 0.5 + (i % 3) * 0.25;

            ctx.fillStyle = getFxColor("rgba(236, 72, 153, ALPHA)", alpha);
            ctx.beginPath();
            ctx.moveTo(px, py);
            ctx.bezierCurveTo(px - hs, py - hs, px - hs * 1.5, py + hs * 0.5, px, py + hs * 1.5);
            ctx.bezierCurveTo(px + hs * 1.5, py + hs * 0.5, px + hs, py - hs, px, py);
            ctx.fill();
          }
        }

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

          // Center Logo Drawing inside Circular Spectrum
          if (logoImageRef.current) {
            const logoRadius = (baseRadius - 4) * (1 + p * effectiveIntensity * 0.15);
            ctx.save();
            ctx.beginPath();
            ctx.arc(0, 0, Math.max(1, logoRadius), 0, 2 * Math.PI);
            ctx.clip();

            const img = logoImageRef.current;
            const size = logoRadius * 2;
            ctx.drawImage(img, -logoRadius, -logoRadius, size, size);
            ctx.restore();

            // Circular border ring around logo
            ctx.beginPath();
            ctx.arc(0, 0, Math.max(1, logoRadius), 0, 2 * Math.PI);
            ctx.lineWidth = 2.5 * scale;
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

          // Center Logo Drawing inside Glowing Orb
          if (logoImageRef.current) {
            const logoRadius = (orbRadius * 0.55) * (1 + p * effectiveIntensity * 0.15);
            ctx.save();
            ctx.beginPath();
            ctx.arc(0, 0, Math.max(1, logoRadius), 0, 2 * Math.PI);
            ctx.clip();

            const img = logoImageRef.current;
            const size = logoRadius * 2;
            ctx.drawImage(img, -logoRadius, -logoRadius, size, size);
            ctx.restore();

            // Circular border ring around logo
            ctx.beginPath();
            ctx.arc(0, 0, Math.max(1, logoRadius), 0, 2 * Math.PI);
            ctx.lineWidth = 2 * scale;
            ctx.strokeStyle = "#ffffff";
            ctx.stroke();
          }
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
    visualSeed,
    tracks,
    overlayVideos.length,
    overallCurrentTime,
    trackStartTimeOffset,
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
        crossOrigin="anonymous"
        onTimeUpdate={() => {
          if (audioRef.current) {
            const cur = audioRef.current.currentTime;
            setCurrentTime(cur);
            if (
              useProjectStore.getState().renderSettings.encoder === "mediarecorder"
              && isRecordingRender
              && activeRenderJobId
              && totalPlaylistDuration > 0
            ) {
              const overall = trackStartTimeOffset + cur;
              const pct = Math.min(99.9, (overall / totalPlaylistDuration) * 100);
              updateJobProgress(activeRenderJobId, {
                job_id: activeRenderJobId,
                progress: pct,
                status: "rendering",
                eta_seconds: Math.max(0, Math.ceil(totalPlaylistDuration - overall)),
                current_time_ms: overall * 1000,
                total_duration_ms: totalPlaylistDuration * 1000,
                message: `Merekam WebM realtime (${pct.toFixed(1)}%)...`,
                stage: 1,
              });
            }
          }
        }}
        onLoadedMetadata={() => {
          if (audioRef.current && currentTrack) {
            const realDur = audioRef.current.duration;
            if (realDur && isFinite(realDur) && realDur > 0 && Math.abs(currentTrack.duration - realDur) > 0.1) {
              updateTrackDuration(currentTrack.id, realDur);
            }
          }
        }}
        onPause={() => {
          if (
            useProjectStore.getState().renderSettings.encoder === "mediarecorder"
            && isRecordingRender
            && mediaRecorderRef.current?.state === "recording"
            && audioRef.current
          ) {
            const isNearEnd =
              audioRef.current.ended ||
              (audioRef.current.duration > 0 &&
                audioRef.current.currentTime >= audioRef.current.duration - 0.5);
            if (!isNearEnd) {
              console.log("[REC] Unexpected pause detected during render. Resuming...");
              audioRef.current.play().catch(() => {});
            }
          }
        }}
        onEnded={handleAudioEnded}
      />
      <video ref={videoOverlayRef} loop muted className="hidden" />

      {/* Canvas Display Viewport (16:9) */}
      <div className="relative w-full aspect-video bg-black flex items-center justify-center overflow-hidden">
        <canvas
          ref={canvasRef}
          width={previewSize.width}
          height={previewSize.height}
          className="w-full h-full object-contain"
        />

        {/* Recording Screen Lock Overlay Banner */}
        {isRecordingRender && (
          <div className="absolute inset-0 bg-black/75 backdrop-blur-md z-30 flex flex-col items-center justify-center gap-3 text-white p-6 border-2 border-red-500/60 rounded-lg pointer-events-auto">
            <div className="flex items-center gap-2 bg-red-600 text-white font-bold px-4 py-1.5 rounded-full text-xs shadow-xl uppercase tracking-wider animate-pulse">
              <span className="w-2.5 h-2.5 rounded-full bg-white animate-ping" />
              <Video size={14} /> Recording WebM via MediaRecorder (Locked)
            </div>
            <div className="flex items-center gap-2 text-sm text-slate-200 font-medium bg-black/50 px-4 py-2 rounded-lg border border-white/10">
              <Lock size={16} className="text-amber-400" /> Snapshot project dikunci agar hasil export tetap sama dengan preview.
            </div>
            {isFinishingRecording && (
              <div className="flex items-center gap-2 text-xs text-cyan-300 bg-cyan-950/90 px-3.5 py-1.5 rounded-md border border-cyan-500/40 animate-bounce shadow-lg">
                <Loader2 size={14} className="animate-spin" /> Menyimpan output WebM...
              </div>
            )}
          </div>
        )}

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
            disabled={isRecordingRender || tracks.length === 0}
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
              disabled={isRecordingRender || currentTrackIndex === 0 || tracks.length === 0}
              className="p-1.5 rounded-lg text-[var(--color-text-secondary)] hover:text-white hover:bg-[var(--color-surface-2)] disabled:opacity-30 transition-all"
              title="Previous Track"
            >
              <SkipBack size={16} />
            </button>
            <button
              onClick={handlePlayPause}
              disabled={isRecordingRender || tracks.length === 0}
              className="p-2 rounded-lg bg-[var(--color-accent)] hover:bg-[var(--color-accent-hover)] text-white disabled:opacity-30 transition-all shadow-md"
              title={isPlaying ? "Pause" : "Play"}
            >
              {isPlaying ? <Pause size={18} /> : <Play size={18} className="ml-0.5" />}
            </button>
            <button
              onClick={handleNextTrack}
              disabled={isRecordingRender || currentTrackIndex >= tracks.length - 1 || tracks.length === 0}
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
