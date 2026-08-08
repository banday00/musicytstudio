import { useEffect, useState, useCallback } from "react";
import {
  Music2,
  Save,
  FilePlus,
  Trash2,
  Loader2,
  Lock,
  Video,
  XCircle,
  CheckCircle2,
} from "lucide-react";
import { useProjectStore } from "./store/useProjectStore";
import { listProjects, saveProject, loadProject, deleteProject, onRenderProgress } from "./lib/tauri";
import { PreviewPlayer } from "./components/preview/PreviewPlayer";
import { PlaylistBuilder } from "./components/playlist/PlaylistBuilder";
import { ImagePicker } from "./components/assets/ImagePicker";
import { OverlayVideoPicker } from "./components/assets/OverlayVideoPicker";
import { EqualizerPanel } from "./components/equalizer/EqualizerPanel";
import { RenderSettings } from "./components/render/RenderSettings";
import { RenderQueue } from "./components/render/RenderQueue";
import { formatDuration } from "./types";
import type { ProjectInfo, ProjectData } from "./types";
import { cancelProjectExport } from "./lib/render/activeExports";

function App() {
  const [projects, setProjects] = useState<ProjectInfo[]>([]);
  const [loading, setLoading] = useState(false);

  const store = useProjectStore();

  // Load project list on mount
  useEffect(() => {
    refreshProjects();
  }, []);

  // Listen for render progress events
  useEffect(() => {
    const unlisten = onRenderProgress((progress) => {
      store.updateJobProgress(progress.job_id, progress);
    });
    return () => {
      unlisten.then((fn) => fn());
    };
  }, []);

  const refreshProjects = useCallback(async () => {
    try {
      const list = await listProjects();
      setProjects(list);
    } catch {
      // silently fail if backend isn't ready
    }
  }, []);

  const handleNewProject = useCallback(() => {
    store.resetProject();
    const now = new Date();
    const dd = String(now.getDate()).padStart(2, '0');
    const mm = String(now.getMonth() + 1).padStart(2, '0');
    const yyyy = now.getFullYear();
    store.setProjectName(`BD-${dd}${mm}${yyyy}`);
  }, []);

  const handleSaveProject = useCallback(async () => {
    setLoading(true);
    try {
      const data: ProjectData = {
        visualSeed: store.visualSeed,
        tracks: store.tracks,
        renderSettings: {
          resolution: store.renderSettings.resolution,
          encoder: store.renderSettings.encoder,
          outputFolder: store.renderSettings.outputFolder,
          outputFilename: store.renderSettings.outputFilename,
          backgroundImage: store.backgroundImage,
          centerLogo: store.centerLogo,
          overlayVideos: store.overlayVideos,
          overlayEffect: store.renderSettings.overlayEffect,
          overlayEffectSettings: store.renderSettings.overlayEffectSettings,
          fastMode: store.renderSettings.fastMode,
          fps: store.renderSettings.fps,
          kenBurns: store.renderSettings.kenBurns,
          progressBar: store.renderSettings.progressBar,
          visualizer: store.renderSettings.visualizer,
          visualizerPosition: store.renderSettings.visualizerPosition,
          visualizerCustomX: store.renderSettings.visualizerCustomX,
          visualizerCustomY: store.renderSettings.visualizerCustomY,
          visualizerSize: store.renderSettings.visualizerSize,
          visualizerColor: store.renderSettings.visualizerColor,
          beatEffect: store.renderSettings.beatEffect,
        },
        eqBands: store.eqBands,
        backgroundImage: store.backgroundImage,
        overlayVideos: store.overlayVideos,
      };
      await saveProject(store.projectName, data);
      store.markClean();
      await refreshProjects();
    } catch (err) {
      console.error("Failed to save project:", err);
    } finally {
      setLoading(false);
    }
  }, [store.projectName, store.tracks, store.renderSettings, store.eqBands, store.backgroundImage, store.overlayVideos]);

  const handleLoadProject = useCallback(async (name: string) => {
    setLoading(true);
    try {
      const data = (await loadProject(name)) as ProjectData;
      store.setProjectName(name);
      store.hydrateFromProject({
        tracks: data.tracks || [],
        renderSettings: data.renderSettings || {},
        eqBands: data.eqBands || {},
        backgroundImage: data.backgroundImage || null,
        centerLogo: data.centerLogo || null,
        overlayVideos: data.overlayVideos || [],
        overlayVideo: (data as any).overlayVideo || null, // backward compat
        visualSeed: data.visualSeed,
      });
    } catch (err) {
      console.error("Failed to load project:", err);
    } finally {
      setLoading(false);
    }
  }, []);

  const handleDeleteProject = useCallback(async (name: string) => {
    try {
      await deleteProject(name);
      await refreshProjects();
    } catch (err) {
      console.error("Failed to delete project:", err);
    }
  }, []);

  const tabs = [
    { key: "image", label: "Image" },
    { key: "overlay", label: "Overlay" },
    { key: "eq", label: "EQ" },
    { key: "render", label: "Render" },
  ];

  return (
    <div className="app-layout">
      {/* ====== SIDEBAR ====== */}
      {/* ====== LEFT PANEL (Playlist & Projects) ====== */}
      <aside className={`sidebar ${store.isRecordingRender ? "pointer-events-none opacity-50" : ""}`}>
        <div className="panel-header">
          <h2 className="flex items-center gap-2">
            <Music2 size={16} className="text-[var(--color-accent)]" />
            Projects
          </h2>
          <div className="flex gap-1">
            <button
              className="btn btn-icon btn-ghost"
              onClick={handleNewProject}
              title="New Project"
            >
              <FilePlus size={15} />
            </button>
            <button
              className="btn btn-icon btn-ghost"
              onClick={handleSaveProject}
              disabled={loading}
              title="Save Project"
            >
              {loading ? <Loader2 size={15} className="animate-spin" /> : <Save size={15} />}
            </button>
          </div>
        </div>

        {/* Current project name */}
        <div className="px-4 py-3 border-b border-[var(--color-border)]">
          <input
            className="input text-sm font-semibold"
            value={store.projectName}
            onChange={(e) => store.setProjectName(e.target.value)}
            placeholder="Project name..."
          />
          {store.isDirty && (
            <span className="text-[10px] text-[var(--color-warning)] mt-1 block">
              ● Unsaved changes
            </span>
          )}
        </div>

        {/* Project list (compact) */}
        <div className="max-h-[160px] overflow-y-auto border-b border-[var(--color-border)] flex-shrink-0">
          <div className="px-4 py-1.5 flex items-center justify-between">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-[var(--color-text-muted)]">
              Recent Projects ({projects.length})
            </span>
          </div>
          {projects.length === 0 ? (
            <div className="px-4 py-2 text-center text-xs text-[var(--color-text-muted)]">
              No saved projects
            </div>
          ) : (
            projects.map((project) => (
              <div
                key={project.name}
                className={`project-item group py-1.5 ${
                  project.name === store.projectName ? "active" : ""
                }`}
                onClick={() => handleLoadProject(project.name)}
              >
                <Music2 size={13} className="text-[var(--color-accent)] flex-shrink-0" />
                <div className="flex-1 min-w-0">
                  <div className="text-xs font-medium truncate">{project.name}</div>
                </div>
                <button
                  className="btn btn-icon btn-ghost btn-sm opacity-0 group-hover:opacity-100 p-1 h-6 w-6"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleDeleteProject(project.name);
                  }}
                  title="Delete"
                >
                  <Trash2 size={11} />
                </button>
              </div>
            ))
          )}
        </div>

        {/* Playlist Section (moved to sidebar) */}
        <div className="flex-1 overflow-hidden flex flex-col min-h-0">
          <PlaylistBuilder />
        </div>
      </aside>

      {/* ====== MAIN PANEL ====== */}
      <main className="main-panel flex flex-col overflow-hidden bg-[var(--color-surface-0)] justify-center p-4">
        <div className="w-full max-w-[1280px] mx-auto my-auto shadow-2xl rounded-xl overflow-hidden border border-[var(--color-border)]">
          <PreviewPlayer />
        </div>
      </main>

      {/* ====== RIGHT PANEL ====== */}
      <aside className={`right-panel ${store.isRecordingRender ? "pointer-events-none opacity-50" : ""}`}>
        <div className="p-3">
          <div className="tab-bar">
            {tabs.map((tab) => (
              <button
                key={tab.key}
                className={`tab-item ${store.activeTab === tab.key ? "active" : ""}`}
                onClick={() => store.setActiveTab(tab.key)}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto">
          {store.activeTab === "image" && <ImagePicker />}
          {store.activeTab === "overlay" && <OverlayVideoPicker />}
          {store.activeTab === "eq" && <EqualizerPanel />}
          {store.activeTab === "render" && <RenderSettings />}
        </div>
      </aside>

      {/* ====== BOTTOM BAR ====== */}
      <div className="bottom-bar">
        <RenderQueue />
      </div>

      {/* ====== FULL SCREEN RECORDING LOCK POPUP MODAL ====== */}
      {store.isRecordingRender && (() => {
        const activeJob = store.renderJobs.find((j) => j.id === store.activeRenderJobId);
        const currentStage = activeJob?.stage || (activeJob?.status === "done" ? 2 : 1);
        const pct = Math.round(activeJob?.progress || 0);
        const curMs = activeJob?.currentTimeMs || 0;
        const totalMs = activeJob?.totalDurationMs || 0;
        const message = activeJob?.message || "Menyiapkan render deterministik...";

        const isDone = activeJob?.status === "done";
        const stage1Pct = currentStage > 1 || isDone ? 100 : pct;
        const stage2Pct = currentStage === 2 ? pct : (isDone ? 100 : 0);

        return (
          <div
            className="fixed inset-0 z-50 bg-black/80 backdrop-blur-xl flex flex-col items-center justify-center p-6 text-white select-none pointer-events-auto"
            onClick={(e) => {
              e.stopPropagation();
            }}
            onKeyDown={(e) => {
              e.stopPropagation();
            }}
          >
            <div className="bg-[#0f172a]/95 border-2 border-red-500/80 rounded-2xl p-8 max-w-lg w-full shadow-[0_0_60px_rgba(239,68,68,0.3)] flex flex-col items-center gap-5 text-center animate-in fade-in zoom-in duration-200">

              {/* Badge & Lock Icon */}
              <div className="flex items-center gap-2 bg-red-600/90 text-white font-bold px-4 py-1.5 rounded-full text-xs shadow-lg uppercase tracking-wider animate-pulse">
                <span className="w-2.5 h-2.5 rounded-full bg-white animate-ping" />
                <Video size={14} /> MEDIABUNNY H.264 / MP4
              </div>

              {/* Title & Subtext */}
              <div className="space-y-1.5">
                <h3 className="text-xl font-extrabold text-white flex items-center justify-center gap-2">
                  <Lock size={20} className="text-amber-400" />
                  {currentStage === 1 ? "Tahap 1: Analisis & Render Frame" : "Tahap 2: Audio & Finalisasi MP4"}
                </h3>
                <p className="text-xs text-slate-300 max-w-md">
                  {message}
                </p>
              </div>

              {/* 2-Stage Progress Cards */}
              <div className="w-full bg-slate-900/90 border border-white/10 rounded-xl p-4 flex flex-col gap-4 text-left">

                {/* TAHAP 1 CARD */}
                <div className={`p-3 rounded-lg border transition-all ${
                  currentStage === 1 && !isDone
                    ? "bg-red-950/40 border-red-500/50 shadow-md"
                    : "bg-slate-800/40 border-emerald-500/40"
                }`}>
                  <div className="flex justify-between items-center text-xs mb-1.5">
                    <span className="font-semibold text-slate-200 flex items-center gap-1.5">
                      {currentStage > 1 || isDone ? (
                        <CheckCircle2 size={15} className="text-emerald-400 flex-shrink-0" />
                      ) : (
                        <span className="w-2 h-2 rounded-full bg-red-500 animate-ping flex-shrink-0" />
                      )}
                      Tahap 1: Analisis & Render Canvas (0% - 85%)
                    </span>
                    <span className={`font-mono text-xs font-extrabold ${currentStage > 1 || isDone ? "text-emerald-400" : "text-red-400"}`}>
                      {stage1Pct}%
                    </span>
                  </div>
                  <div className="w-full bg-slate-800 rounded-full h-2.5 overflow-hidden border border-white/10">
                    <div
                      className={`h-full rounded-full transition-all duration-300 ${
                        currentStage > 1 || isDone ? "bg-emerald-500" : "bg-gradient-to-r from-red-600 via-rose-500 to-pink-500"
                      }`}
                      style={{ width: `${Math.max(2, stage1Pct)}%` }}
                    />
                  </div>
                  <div className="text-[10px] text-slate-400 mt-1 flex justify-between">
                    <span>Frame deterministik dengan seluruh efek preview</span>
                    <span className="font-mono text-cyan-400">
                      {formatDuration(curMs / 1000)} / {formatDuration(totalMs / 1000)}
                    </span>
                  </div>
                </div>

                {/* TAHAP 2 CARD */}
                <div className={`p-3 rounded-lg border transition-all ${
                  currentStage === 2 && !isDone
                    ? "bg-cyan-950/40 border-cyan-500/50 shadow-md animate-pulse"
                    : isDone
                      ? "bg-slate-800/40 border-emerald-500/40"
                      : "bg-slate-800/20 border-white/5 opacity-60"
                }`}>
                  <div className="flex justify-between items-center text-xs mb-1.5">
                    <span className="font-semibold text-slate-200 flex items-center gap-1.5">
                      {isDone ? (
                        <CheckCircle2 size={15} className="text-emerald-400 flex-shrink-0" />
                      ) : currentStage === 2 ? (
                        <Loader2 size={15} className="text-cyan-400 animate-spin flex-shrink-0" />
                      ) : (
                        <span className="w-2 h-2 rounded-full bg-slate-600 flex-shrink-0" />
                      )}
                      Tahap 2: AAC & Stream-copy Mux (85% - 100%)
                    </span>
                    <span className={`font-mono text-xs font-extrabold ${
                      isDone ? "text-emerald-400" : currentStage === 2 ? "text-cyan-400" : "text-slate-500"
                    }`}>
                      {stage2Pct}%
                    </span>
                  </div>
                  <div className="w-full bg-slate-800 rounded-full h-2.5 overflow-hidden border border-white/10">
                    <div
                      className={`h-full rounded-full transition-all duration-300 ${
                        isDone ? "bg-emerald-500" : "bg-gradient-to-r from-cyan-500 via-blue-500 to-indigo-500"
                      }`}
                      style={{ width: `${Math.max(0, stage2Pct)}%` }}
                    />
                  </div>
                  <div className="text-[10px] text-slate-400 mt-1">
                    {currentStage === 1 && !isDone ? "Menunggu render frame selesai..." : "Menggabungkan H.264 dan AAC tanpa encode ulang video"}
                  </div>
                </div>

              </div>

              {/* Cancel / Stop Render Button */}
              <div className="pt-2 w-full flex justify-center">
                <button
                  onClick={() => {
                    if (store.activeRenderJobId) {
                      void cancelProjectExport(store.activeRenderJobId);
                    }
                    store.triggerCancelRecording();
                  }}
                  className="btn bg-red-600 hover:bg-red-700 active:scale-95 text-white font-bold text-xs px-6 py-3 rounded-xl shadow-xl flex items-center justify-center gap-2 transition-all border border-red-400/30 hover:border-red-400"
                  title="Paksa Berhenti & Hentikan Render"
                >
                  <XCircle size={18} />
                  <span>Batalkan & Hentikan Render</span>
                </button>
              </div>

            </div>
          </div>
        );
      })()}
    </div>
  );
}

export default App;
