use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Seek, SeekFrom};
use std::path::PathBuf;
use std::process::{Command, Stdio};
#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager};

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct RenderTrack {
    pub id: String,
    pub title: String,
    pub path: String,
    pub duration: f64,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct RenderSettings {
    pub resolution: String,       // "720p" | "1080p" | "4k"
    pub encoder: String,          // "h264_nvenc" | "h264_qsv" | "libx264"
    pub output_folder: String,
    pub output_filename: String,
    pub background_image: Option<String>,
    pub overlay_image: Option<String>,
    pub overlay_image_x: Option<u32>,
    pub overlay_image_y: Option<u32>,
    pub overlay_image_scale: Option<u32>,
    pub overlay_image_opacity: Option<u32>,
    pub overlay_video: Option<Vec<String>>,  // multiple footage videos
    pub overlay_effect: Option<String>,      // "none" | "dust" | "snow" | "rain" | "light_leak" | "sparkles" | "embers" | "bubbles" | "cosmic" | "cyber_rain" | "hearts"
    pub overlay_effect_settings: Option<OverlayEffectConfig>,
    pub center_logo: Option<String>,
    pub eq_bands: HashMap<String, f64>,
    pub fast_mode: bool,
    pub fps: Option<u32>,         // output framerate (24, 25, 30, 60)
    pub visualizer: String,
    pub visualizer_position: Option<String>,
    pub visualizer_custom_x: Option<u32>,
    pub visualizer_custom_y: Option<u32>,
    pub visualizer_size: Option<u32>,
    pub visualizer_color: Option<String>,
    pub ken_burns: bool,
    pub progress_bar: bool,
    pub beat_effect: Option<BeatEffectConfig>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct OverlayEffectConfig {
    pub r#type: String,
    pub count: u32,
    pub speed: f64,
    pub size: f64,
    pub opacity: f64,
    pub color: String,
    pub react_to_beat: bool,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct BeatEffectConfig {
    pub enabled: bool,
    pub motion_style: Option<String>,
    pub freq_band: Option<String>,
    pub rgb_split: Option<bool>,
    pub zoom: bool,
    pub flash: bool,
    pub shake: bool,
    pub sensitivity: f64,   // 0.1–1.0 (lower = more beats detected)
    pub intensity: f64,     // 0.1–1.0
    pub decay: f64,         // 5–20
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct RenderProgress {
    pub job_id: String,
    pub progress: f64,          // 0.0 to 100.0
    pub status: String,         // "rendering" | "done" | "error" | "cancelled"
    pub eta_seconds: f64,
    pub current_time_ms: f64,
    pub total_duration_ms: f64,
    pub message: String,
    pub stage: Option<u32>,     // 1 = Perekaman Layar, 2 = Penggabungan Video & Audio
}

use std::io::Write;

pub struct RenderState {
    pub active_processes: Mutex<HashMap<String, u32>>,  // job_id -> PID
    pub active_stdins: Mutex<HashMap<String, std::process::ChildStdin>>,
    pub active_children: Mutex<HashMap<String, std::process::Child>>,
    pub active_webm_files: Mutex<HashMap<String, std::fs::File>>,
    pub active_encoded_video_files: Mutex<HashMap<String, std::fs::File>>,
    pub encoded_video_paths: Mutex<HashMap<String, PathBuf>>,
}

impl RenderState {
    pub fn new() -> Self {
        RenderState {
            active_processes: Mutex::new(HashMap::new()),
            active_stdins: Mutex::new(HashMap::new()),
            active_children: Mutex::new(HashMap::new()),
            active_webm_files: Mutex::new(HashMap::new()),
            active_encoded_video_files: Mutex::new(HashMap::new()),
            encoded_video_paths: Mutex::new(HashMap::new()),
        }
    }
}

fn validate_job_id(job_id: &str) -> Result<(), String> {
    if job_id.is_empty()
        || !job_id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'_' || byte == b'-')
    {
        return Err("Invalid render job ID".to_string());
    }
    Ok(())
}

fn checked_write_end(position: u64, byte_len: usize) -> Result<u64, String> {
    let byte_len = u64::try_from(byte_len).map_err(|_| "Encoded chunk is too large".to_string())?;
    position
        .checked_add(byte_len)
        .ok_or_else(|| "Encoded-video write position overflow".to_string())
}

fn get_resolution(res: &str) -> (u32, u32) {
    match res {
        "720p" => (1280, 720),
        "1080p" => (1920, 1080),
        "4k" | "4K" => (3840, 2160),
        _ => (1920, 1080),
    }
}

fn build_eq_filter(eq_bands: &HashMap<String, f64>) -> String {
    let band_freqs = vec![
        ("60", 60.0), ("170", 170.0), ("310", 310.0), ("600", 600.0),
        ("1000", 1000.0), ("3000", 3000.0), ("6000", 6000.0), ("14000", 14000.0),
    ];

    let filters: Vec<String> = band_freqs
        .iter()
        .filter_map(|(key, freq)| {
            let db = eq_bands.get(*key).copied().unwrap_or(0.0);
            if db.abs() > 0.01 {
                Some(format!("equalizer=f={}:width_type=o:width=2:g={}", freq, db))
            } else {
                None
            }
        })
        .collect();

    if filters.is_empty() {
        "anull".to_string()
    } else {
        filters.join(",")
    }
}

// Removed build_flare_filter

// ==========================================
// Beat Effect: Audio Analysis & Expression Generation
// ==========================================

/// Analyze audio to extract per-frame RMS levels.
/// Returns Vec<(timestamp_secs, rms_db)>
fn analyze_audio_beats(concat_file: &std::path::Path, job_id: &str) -> Result<Vec<(f64, f64)>, String> {
    let temp_dir = std::env::temp_dir().join("music-content-tool");
    let analysis_file = temp_dir.join(format!("beat_analysis_{}.txt", job_id));

    // Run FFmpeg to extract per-frame RMS levels (audio-only, very fast)
    let mut cmd = Command::new("ffmpeg");
    cmd.args(&[
        "-y",
        "-f", "concat",
        "-safe", "0",
        "-i", &concat_file.to_string_lossy(),
        "-af", &format!(
            "astats=metadata=1:reset=1,ametadata=mode=print:key=lavfi.astats.Overall.RMS_level:file={}",
            analysis_file.to_string_lossy().replace('\\', "/")
        ),
        "-vn",
        "-f", "null",
        "-",
    ]);

    #[cfg(target_os = "windows")]
    cmd.creation_flags(0x08000000);

    let output = cmd.output().map_err(|e| format!("Beat analysis failed: {}", e))?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(format!("Beat analysis FFmpeg error: {}", stderr.chars().take(500).collect::<String>()));
    }

    // Parse the analysis file
    let content = std::fs::read_to_string(&analysis_file)
        .map_err(|e| format!("Failed to read analysis file: {}", e))?;
    
    let mut results: Vec<(f64, f64)> = Vec::new();
    let mut current_time: Option<f64> = None;

    for line in content.lines() {
        let line = line.trim();
        if line.starts_with("frame:") {
            // Extract pts_time from the frame line
            // Format: "frame:0    pts:0       pts_time:0.000000"
            if let Some(pts_part) = line.split("pts_time:").nth(1) {
                current_time = pts_part.trim().parse::<f64>().ok();
            }
        } else if line.starts_with("lavfi.astats.Overall.RMS_level=") {
            if let Some(time) = current_time {
                let rms_str = line.trim_start_matches("lavfi.astats.Overall.RMS_level=");
                if let Ok(rms_db) = rms_str.parse::<f64>() {
                    // Skip -inf values (silence)
                    if rms_db.is_finite() && rms_db > -90.0 {
                        results.push((time, rms_db));
                    }
                }
                current_time = None;
            }
        }
    }

    // Cleanup analysis file
    let _ = std::fs::remove_file(&analysis_file);

    Ok(results)
}

/// Detect beats from RMS data using adaptive moving-average onset detection.
/// Returns Vec<f64> of beat timestamps in seconds.
fn detect_beats(rms_data: &[(f64, f64)], sensitivity: f64) -> Vec<f64> {
    if rms_data.is_empty() {
        return Vec::new();
    }

    // Convert dB to linear amplitude
    let amplitudes: Vec<(f64, f64)> = rms_data
        .iter()
        .map(|(t, db)| (*t, 10.0_f64.powf(*db / 20.0)))
        .collect();

    // Find max amplitude
    let max_amp = amplitudes.iter().map(|(_, a)| *a).fold(0.0_f64, f64::max);
    if max_amp < 1e-10 {
        return Vec::new();
    }

    let min_gap = 0.13; // minimum 130ms between beats to avoid double-triggers
    let mut beats: Vec<f64> = Vec::new();

    // Moving window size for adaptive local average (approx 1 second)
    let window_size = 40;

    for i in 0..amplitudes.len() {
        let (time, amp) = amplitudes[i];

        // Compute local moving average around index i
        let start_win = i.saturating_sub(window_size);
        let end_win = (i + window_size).min(amplitudes.len());
        let win_sum: f64 = amplitudes[start_win..end_win].iter().map(|(_, a)| *a).sum();
        let local_avg = win_sum / ((end_win - start_win) as f64);

        // Adaptive threshold: multiplier depends on sensitivity slider (0.1 to 1.0)
        let adaptive_thresh = local_avg * (0.9 + sensitivity * 0.6);
        let absolute_min = max_amp * 0.15; // ignore quiet background noise

        if amp > adaptive_thresh && amp > absolute_min {
            // Check if this is an onset peak compared to previous frame
            let prev_amp = if i > 0 { amplitudes[i - 1].1 } else { 0.0 };
            if amp >= prev_amp {
                // Check minimum gap
                let can_add = beats.last().map_or(true, |last_t| time - last_t >= min_gap);
                if can_add {
                    beats.push(time);
                }
            }
        }
    }

    // Limit to 700 strongest beats
    if beats.len() > 700 {
        let mut beat_with_amp: Vec<(f64, f64)> = beats.iter().map(|t| {
            let closest = amplitudes.iter()
                .min_by(|a, b| (a.0 - t).abs().partial_cmp(&(b.0 - t).abs()).unwrap())
                .map(|(_, a)| *a)
                .unwrap_or(0.0);
            (*t, closest)
        }).collect();
        beat_with_amp.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap());
        beat_with_amp.truncate(700);
        beat_with_amp.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap());
        beats = beat_with_amp.iter().map(|(t, _)| *t).collect();
    }

    beats
}

/// Build zoompan zoom expression for beat-sync zoom pulse with exponential spring decay.
fn build_beat_zoom_expr(beats: &[f64], intensity: f64, decay: f64, ken_burns: bool) -> String {
    if beats.is_empty() {
        if ken_burns {
            return "min(pzoom+0.00015,1.2)".to_string();
        }
        return "1".to_string();
    }

    let zoom_amount = intensity * 0.22; // max zoom factor
    let decay_factor = decay * 1.5; // exponential decay rate

    // Build sum of pulse terms: if(gt(in_time, T), exp(-decay*(in_time-T)), 0)
    let mut terms: Vec<String> = Vec::with_capacity(beats.len());
    for beat_t in beats {
        terms.push(format!("if(gt(in_time,{:.3}),exp(-{}*(in_time-{:.3})),0)", beat_t, decay_factor, beat_t));
    }

    let beat_sum = terms.join("+");

    if ken_burns {
        format!("min(pzoom+0.00015,1.2)+{}*({})", zoom_amount, beat_sum)
    } else {
        format!("1+{}*({})", zoom_amount, beat_sum)
    }
}

/// Build eq brightness expression for beat-sync flash effect with exponential decay.
fn build_beat_flash_expr(beats: &[f64], intensity: f64, decay: f64) -> String {
    if beats.is_empty() {
        return "0".to_string();
    }

    let flash_amount = intensity * 0.35;
    let flash_decay = decay * 1.8;

    let mut terms: Vec<String> = Vec::with_capacity(beats.len());
    for beat_t in beats {
        terms.push(format!("if(gt(t,{:.3}),exp(-{}*(t-{:.3})),0)", beat_t, flash_decay, beat_t));
    }

    format!("{}*({})", flash_amount, terms.join("+"))
}

/// Build crop expressions for beat-sync shake effect.
/// Returns (x_expr, y_expr) for use in crop filter.
fn build_beat_shake_exprs(beats: &[f64], intensity: f64, decay: f64, width: u32, height: u32) -> (String, String) {
    if beats.is_empty() {
        return (
            format!("(iw-{})/2", width),
            format!("(ih-{})/2", height),
        );
    }

    let shake_px = (intensity * 12.0).round() as i32; // max shake pixels
    let shake_decay = decay * 1.0;

    let mut terms: Vec<String> = Vec::with_capacity(beats.len());
    for beat_t in beats {
        terms.push(format!("max(0,1-{}*abs(t-{:.3}))", shake_decay, beat_t));
    }

    let envelope = terms.join("+");

    // Use sin/cos with high frequency for rapid shaking, modulated by beat envelope
    let x_expr = format!("(iw-{})/2+{}*sin(45*t)*({})", width, shake_px, envelope);
    let y_expr = format!("(ih-{})/2+{}*cos(38*t)*({})", height, (shake_px as f64 * 0.7).round() as i32, envelope);

    (x_expr, y_expr)
}

/// Get video duration using ffprobe
fn get_video_duration(path: &str) -> Result<f64, String> {
    let mut cmd = Command::new("ffprobe");
    cmd.args(&[
        "-v", "quiet",
        "-show_entries", "format=duration",
        "-of", "csv=p=0",
        path,
    ]);

    #[cfg(target_os = "windows")]
    cmd.creation_flags(0x08000000);

    let output = cmd.output().map_err(|e| format!("ffprobe error: {}", e))?;
    let stdout = String::from_utf8_lossy(&output.stdout);
    stdout
        .trim()
        .parse::<f64>()
        .map_err(|e| format!("Failed to parse duration from ffprobe output '{}': {}", stdout.trim(), e))
}

/// Build a concat file with randomly shuffled footage videos that fills the total audio duration.
/// Returns the path to the generated concat file.
fn build_footage_concat(
    videos: &[String],
    total_duration_secs: f64,
    job_id: &str,
) -> Result<PathBuf, String> {
    if videos.is_empty() {
        return Err("No footage videos provided".to_string());
    }

    // Get duration of each video via ffprobe
    let mut video_durations: Vec<(String, f64)> = Vec::new();
    for video_path in videos {
        let dur = get_video_duration(video_path).unwrap_or(10.0); // fallback 10s if ffprobe fails
        video_durations.push((video_path.clone(), dur));
    }

    // Build random sequence until we exceed total_duration_secs
    let mut concat_content = String::new();
    let mut accumulated = 0.0;
    let video_count = video_durations.len();

    // Simple pseudo-random: use job_id hash + iteration as seed
    let mut seed: u64 = job_id.bytes().fold(0u64, |acc, b| acc.wrapping_mul(31).wrapping_add(b as u64));

    while accumulated < total_duration_secs {
        // Fisher-Yates-ish shuffle using simple LCG
        let mut indices: Vec<usize> = (0..video_count).collect();
        for i in (1..indices.len()).rev() {
            seed = seed.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
            let j = (seed >> 33) as usize % (i + 1);
            indices.swap(i, j);
        }

        for idx in indices {
            if accumulated >= total_duration_secs {
                break;
            }
            let (ref path, dur) = video_durations[idx];
            let formatted_path = path.replace("\\", "/").replace("'", "'\\''");
            concat_content.push_str(&format!("file '{}'\n", formatted_path));
            accumulated += dur;
        }
    }

    let temp_dir = std::env::temp_dir().join("music-content-tool");
    std::fs::create_dir_all(&temp_dir).map_err(|e| e.to_string())?;
    let concat_file = temp_dir.join(format!("footage_concat_{}.txt", job_id));
    std::fs::write(&concat_file, &concat_content).map_err(|e| e.to_string())?;

    Ok(concat_file)
}

#[tauri::command]
pub async fn start_render(
    app: AppHandle,
    job_id: String,
    tracks: Vec<RenderTrack>,
    settings: RenderSettings,
) -> Result<String, String> {
    let render_state = app.state::<RenderState>();

    // Calculate total duration
    let total_duration_ms: f64 = tracks.iter().map(|t| t.duration * 1000.0).sum();

    // Create concat list file
    let temp_dir = std::env::temp_dir().join("music-content-tool");
    std::fs::create_dir_all(&temp_dir).map_err(|e| e.to_string())?;
    let concat_file = temp_dir.join(format!("concat_{}.txt", &job_id));

    let mut concat_content = String::new();
    for track in &tracks {
        // Convert Windows backslashes to forward slashes for FFmpeg concat safe paths
        let formatted_path = track.path.replace("\\", "/").replace("'", "'\\''");
        concat_content.push_str(&format!("file '{}'\n", formatted_path));
    }
    std::fs::write(&concat_file, &concat_content).map_err(|e| e.to_string())?;

    // Build FFmpeg command
    let (width, height) = get_resolution(&settings.resolution);
    let eq_filter = build_eq_filter(&settings.eq_bands);
    
    // Beat effect: analyze audio and detect beats if enabled
    let beat_effect_active = settings.beat_effect.as_ref()
        .map_or(false, |be| be.enabled && !settings.fast_mode);
    
    let beats: Vec<f64> = if beat_effect_active {
        // Emit progress: analyzing beats
        let _ = app.emit("render-progress", RenderProgress {
            job_id: job_id.clone(),
            progress: 0.0,
            status: "rendering".to_string(),
            eta_seconds: 0.0,
            current_time_ms: 0.0,
            total_duration_ms,
            message: "Analyzing beats...".to_string(),
            stage: None,
        });

        match analyze_audio_beats(&concat_file, &job_id) {
            Ok(rms_data) => {
                let sensitivity = settings.beat_effect.as_ref().unwrap().sensitivity;
                let detected = detect_beats(&rms_data, sensitivity);
                let _ = app.emit("render-progress", RenderProgress {
                    job_id: job_id.clone(),
                    progress: 0.0,
                    status: "rendering".to_string(),
                    eta_seconds: 0.0,
                    current_time_ms: 0.0,
                    total_duration_ms,
                    message: format!("Found {} beats. Starting render...", detected.len()),
                    stage: None,
                });
                detected
            }
            Err(e) => {
                // Fallback: continue without beat effects
                let _ = app.emit("render-progress", RenderProgress {
                    job_id: job_id.clone(),
                    progress: 0.0,
                    status: "rendering".to_string(),
                    eta_seconds: 0.0,
                    current_time_ms: 0.0,
                    total_duration_ms,
                    message: format!("Beat analysis failed ({}), rendering without effects...", e),
                    stage: None,
                });
                Vec::new()
            }
        }
    } else {
        Vec::new()
    };

    let be_config = settings.beat_effect.as_ref();
    let has_beat_zoom = beat_effect_active && be_config.map_or(false, |c| c.zoom) && !beats.is_empty();
    let has_beat_flash = beat_effect_active && be_config.map_or(false, |c| c.flash) && !beats.is_empty();
    let has_beat_shake = beat_effect_active && be_config.map_or(false, |c| c.shake) && !beats.is_empty();
    
    // Note: Visualizer handles fast_mode override, Overlay video is separate

    let output_path = std::path::Path::new(&settings.output_folder)
        .join(&settings.output_filename);

    let mut args: Vec<String> = vec![
        "-y".to_string(),
        "-f".to_string(), "concat".to_string(),
        "-safe".to_string(), "0".to_string(),
        "-i".to_string(), concat_file.to_string_lossy().to_string(),
    ];

    // Add background image if available
    let has_bg = settings.background_image.as_ref().map_or(false, |p| std::path::Path::new(p).exists());
    let output_fps = settings.fps.unwrap_or(30);
    if has_bg {
        if let Some(ref bg_image) = settings.background_image {
            args.extend_from_slice(&[
                "-loop".to_string(), "1".to_string(),
                "-framerate".to_string(), output_fps.to_string(),
                "-i".to_string(), bg_image.clone(),
            ]);
        }
    } else {
        // No background image — generate a black background at output fps
        args.extend_from_slice(&[
            "-f".to_string(), "lavfi".to_string(),
            "-i".to_string(), format!("color=c=black:s={}x{}:r={}", width, height, output_fps),
        ]);
    }

    // Add overlay video(s) if available — build random concat footage
    let mut has_overlay = false;
    let mut overlay_idx = 2; // default
    let mut footage_concat_file: Option<PathBuf> = None;
    if let Some(ref ovl_videos) = settings.overlay_video {
        let existing_videos: Vec<String> = ovl_videos
            .iter()
            .filter(|p| std::path::Path::new(p).exists())
            .cloned()
            .collect();
        if !existing_videos.is_empty() {
            let total_audio_secs = total_duration_ms / 1000.0;
            let footage_file = build_footage_concat(&existing_videos, total_audio_secs, &job_id)?;
            args.extend_from_slice(&[
                "-f".to_string(), "concat".to_string(),
                "-safe".to_string(), "0".to_string(),
                "-an".to_string(),           // strip audio from footage (we only need video)
                "-i".to_string(), footage_file.to_string_lossy().to_string(),
            ]);
            footage_concat_file = Some(footage_file);
            has_overlay = true;
            overlay_idx = args.iter().filter(|x| *x == "-i").count() - 1;
        }
    }

    // Add progress bar dummy video if available
    let mut pb_idx = 0;
    if settings.progress_bar {
        args.extend_from_slice(&[
            "-f".to_string(), "lavfi".to_string(),
            "-i".to_string(), format!("color=c=white@0.7:s={}x12:r={}", width, output_fps),
        ]);
        pb_idx = args.iter().filter(|x| *x == "-i").count() - 1;
    }

    // Add center logo input image if available
    let has_center_logo = settings.center_logo.as_ref().map_or(false, |p| std::path::Path::new(p).exists())
        && (settings.visualizer == "circular" || settings.visualizer == "glowing_orb");
    let mut logo_idx = 0;
    if has_center_logo {
        if let Some(ref logo_path) = settings.center_logo {
            args.extend_from_slice(&[
                "-loop".to_string(), "1".to_string(),
                "-i".to_string(), logo_path.clone(),
            ]);
            logo_idx = args.iter().filter(|x| *x == "-i").count() - 1;
        }
    }

    // Add overlay graphic PNG image (Text / Watermark / Title) if available
    let has_overlay_image = settings.overlay_image.as_ref().map_or(false, |p| std::path::Path::new(p).exists());
    let mut ovl_img_idx = 0;
    if has_overlay_image {
        if let Some(ref ovl_path) = settings.overlay_image {
            args.extend_from_slice(&[
                "-loop".to_string(), "1".to_string(),
                "-i".to_string(), ovl_path.clone(),
            ]);
            ovl_img_idx = args.iter().filter(|x| *x == "-i").count() - 1;
        }
    }

    // Build filter complex
    let has_viz = settings.visualizer != "none" && !settings.fast_mode; // visualizer disabled in fast mode

    let audio_filter = if has_viz {
        format!("[0:a]{},aformat=fltp[a_eq];[a_eq]asplit=2[aout][a_viz]", eq_filter)
    } else {
        format!("[0:a]{},aformat=fltp[aout]", eq_filter)
    };


    let mut video_filter = if has_beat_zoom {
        let be = be_config.unwrap();
        let zoom_expr = build_beat_zoom_expr(&beats, be.intensity, be.decay, settings.ken_burns && has_bg);
        if settings.ken_burns && has_bg {
            // Ken Burns + Beat Zoom combined in zoompan
            format!("[1:v]scale={w}:{h}:force_original_aspect_ratio=increase,crop={w}:{h},zoompan=z='{z}':d=1:x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':s={w}x{h}:fps={fps}",
                w=width, h=height, fps=output_fps, z=zoom_expr)
        } else {
            // Beat Zoom only via zoompan
            format!("[1:v]fps={fps},scale={w}:{h}:force_original_aspect_ratio=decrease,pad={w}:{h}:(ow-iw)/2:(oh-ih)/2,setsar=1,zoompan=z='{z}':d=1:x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':s={w}x{h}:fps={fps}",
                fps=output_fps, w=width, h=height, z=zoom_expr)
        }
    } else if settings.ken_burns && has_bg {
        // Ken Burns effect only: scale, crop to aspect ratio, then zoompan.
        format!("[1:v]scale={w}:{h}:force_original_aspect_ratio=increase,crop={w}:{h},zoompan=z='min(pzoom+0.00015,1.2)':d=1:x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':s={w}x{h}:fps={fps}", w=width, h=height, fps=output_fps)
    } else {
        // Ensure background matches output fps before any blending
        format!("[1:v]fps={},scale={w}:{h}:force_original_aspect_ratio=decrease,pad={w}:{h}:(ow-iw)/2:(oh-ih)/2,setsar=1", output_fps, w=width, h=height)
    };
    let mut current_bg = "[bg_scaled]";
    video_filter.push_str(current_bg);

    if has_overlay_image {
        let scale_pct = settings.overlay_image_scale.unwrap_or(100) as f64 / 100.0;
        let opacity_pct = settings.overlay_image_opacity.unwrap_or(100) as f64 / 100.0;
        let pos_x_pct = settings.overlay_image_x.unwrap_or(50) as f64 / 100.0;
        let pos_y_pct = settings.overlay_image_y.unwrap_or(50) as f64 / 100.0;

        video_filter.push_str(&format!(
            ";[{}:v]scale=w='iw*{}':h='ih*{}',format=yuva420p,colorchannelmixer=aa={}[ovl_img_proc];",
            ovl_img_idx, scale_pct, scale_pct, opacity_pct
        ));
        video_filter.push_str(&format!(
            "{}[ovl_img_proc]overlay=x='(main_w-overlay_w)*{}':y='(main_h-overlay_h)*{}':shortest=1[bg_with_ovl_img]",
            current_bg, pos_x_pct, pos_y_pct
        ));
        current_bg = "[bg_with_ovl_img]";
    }

    if has_overlay {
        // Normalize footage: match output fps + reset timestamps at clip boundaries
        video_filter.push_str(&format!(";[{}:v]fps={},setpts=PTS-STARTPTS,scale={}:{}:force_original_aspect_ratio=decrease,pad={}:{}:(ow-iw)/2:(oh-ih)/2,setsar=1[ovl_scaled];", overlay_idx, output_fps, width, height, width, height));
        // Use overlay instead of blend: overlay handles framerate sync properly
        // Footage is placed full-screen on top of background
        video_filter.push_str(&format!("{}[ovl_scaled]overlay=0:0:shortest=1,format=yuv420p[bg_with_overlay]", current_bg));
        current_bg = "[bg_with_overlay]";
    }

    if has_viz {
        let viz_size_pct = settings.visualizer_size.unwrap_or(100);
        let viz_w = (480.0 * viz_size_pct as f64 / 100.0).round() as u32;
        let viz_h = (180.0 * viz_size_pct as f64 / 100.0).round() as u32;

        let viz_color = match settings.visualizer_color.as_deref().unwrap_or("white") {
            "cyan" => "0x06b6d4|0x06b6d4",
            "pink" => "0xec4899|0xec4899",
            "gold" => "0xeab308|0xeab308",
            "purple" => "0xa855f7|0xa855f7",
            "rainbow" => "red|yellow|green|cyan|blue|magenta",
            _ => "white|white",
        };

        let viz_filter = match settings.visualizer.as_str() {
            "waveform" => format!("[a_viz]showwaves=s={}x{}:colors={}:mode=cline,format=yuva420p,colorkey=black:0.3:0.2[viz]", viz_w, viz_h, viz_color.split('|').next().unwrap_or("white")),
            "eq_bars" => format!("[a_viz]showfreqs=s={}x{}:mode=bar:colors={},format=yuva420p,colorkey=black:0.3:0.2[viz]", viz_w, viz_h, viz_color),
            "circular" => format!("[a_viz]showfreqs=s={}x{}:mode=bar:colors={},format=yuva420p,colorkey=black:0.3:0.2[viz]", viz_w, viz_w, viz_color),
            "glowing_orb" => format!("[a_viz]showfreqs=s={}x{}:mode=dot:colors={},format=yuva420p,colorkey=black:0.3:0.2[viz]", viz_w, viz_w, viz_color),
            _ => String::new(),
        };

        let custom_x_pct = settings.visualizer_custom_x.unwrap_or(50);
        let custom_y_pct = settings.visualizer_custom_y.unwrap_or(85);

        video_filter.push_str(";");
        video_filter.push_str(&viz_filter);
        video_filter.push_str(&format!(
            ";{current_bg}[viz]overlay=x='(W-w)*{x}/100':y='(H-h)*{y}/100'[bg_with_viz]",
            current_bg=current_bg,
            x=custom_x_pct,
            y=custom_y_pct
        ));
        current_bg = "[bg_with_viz]";

        if has_center_logo {
            let logo_size = (viz_w as f64 * 0.70).round() as u32;
            let half = logo_size / 2;
            video_filter.push_str(&format!(
                ";[{}:v]scale={w}:{w},geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='if(gt((X-{half})^2+(Y-{half})^2,({half})^2),0,255)'[circle_logo]",
                logo_idx, w=logo_size, half=half
            ));
            video_filter.push_str(&format!(
                ";{current_bg}[circle_logo]overlay=x='(W-{w})*{x}/100':y='(H-{w})*{y}/100':shortest=1[bg_with_logo]",
                current_bg=current_bg,
                w=logo_size,
                x=custom_x_pct,
                y=custom_y_pct
            ));
            current_bg = "[bg_with_logo]";
        }
    }

    // Beat Effect: Flash (brightness pulse)
    if has_beat_flash {
        let be = be_config.unwrap();
        let flash_expr = build_beat_flash_expr(&beats, be.intensity, be.decay);
        video_filter.push_str(&format!(";{}eq=brightness='{}':eval=frame[bg_with_flash]", current_bg, flash_expr));
        current_bg = "[bg_with_flash]";
    }

    // Beat Effect: Shake (camera shake via scale+crop)
    if has_beat_shake {
        let be = be_config.unwrap();
        // Scale slightly larger (105%) then crop with shake offset
        let shake_w = width;
        let shake_h = height;
        let scale_w = (width as f64 * 1.06).round() as u32;
        let scale_h = (height as f64 * 1.06).round() as u32;
        let (x_expr, y_expr) = build_beat_shake_exprs(&beats, be.intensity, be.decay, shake_w, shake_h);
        video_filter.push_str(&format!(";{}scale={}:{}[bg_shake_scaled];", current_bg, scale_w, scale_h));
        video_filter.push_str(&format!("[bg_shake_scaled]crop={}:{}:{}:{}[bg_with_shake]", shake_w, shake_h, x_expr, y_expr));
        current_bg = "[bg_with_shake]";
    }

    // Particle Atmosphere Overlay Effects (Dust, Light Leaks, Noise)
    if let Some(ref fx) = settings.overlay_effect {
        if fx != "none" {
            let fx_filter = match fx.as_str() {
                "dust" | "sparkles" => "noise=alls=12:allf=t+u",
                "light_leak" => "eq=gamma_r=1.2:gamma_g=1.1:brightness=0.04:eval=frame",
                "rain" | "snow" => "noise=alls=20:allf=t+u",
                _ => "",
            };
            if !fx_filter.is_empty() {
                video_filter.push_str(&format!(";{current_bg}{}[bg_with_fx]", fx_filter));
                current_bg = "[bg_with_fx]";
            }
        }
    }

    if settings.progress_bar {
        let total_duration_sec = total_duration_ms / 1000.0;
        video_filter.push_str(&format!(";{current_bg}[{}:v]overlay=x='-W+(W*(t/{}))':y=H-12[bg_with_pb]", pb_idx, total_duration_sec, current_bg=current_bg));
        current_bg = "[bg_with_pb]";
    }

    video_filter.push_str(&format!(";{current_bg}format=yuv420p[vout]", current_bg=current_bg));

    let filter_complex = format!("{};{}", audio_filter, video_filter);

    args.extend_from_slice(&[
        "-filter_complex".to_string(), filter_complex,
        "-map".to_string(), "[vout]".to_string(),
        "-map".to_string(), "[aout]".to_string(),
    ]);

    // Encoder settings
    args.extend_from_slice(&[
        "-c:v".to_string(), settings.encoder.clone(),
    ]);

    // Output framerate: Ultra-Fast mode uses 2fps, otherwise use configured fps
    if settings.fast_mode && !has_viz {
        args.extend_from_slice(&["-r".to_string(), "2".to_string()]);
    } else {
        args.extend_from_slice(&["-r".to_string(), output_fps.to_string()]);
    }
    // Force constant frame rate for smooth playback
    args.extend_from_slice(&["-vsync".to_string(), "cfr".to_string()]);

    // Add encoder-specific presets
    match settings.encoder.as_str() {
        "h264_nvenc" => {
            args.extend_from_slice(&["-preset".to_string(), "p4".to_string()]);
        }
        "h264_qsv" => {
            args.extend_from_slice(&["-preset".to_string(), "medium".to_string()]);
        }
        _ => {
            args.extend_from_slice(&["-preset".to_string(), "medium".to_string()]);
        }
    }

    args.extend_from_slice(&[
        "-c:a".to_string(), "aac".to_string(),
        "-b:a".to_string(), "192k".to_string(),
        "-shortest".to_string(),
        "-progress".to_string(), "pipe:1".to_string(),
        output_path.to_string_lossy().to_string(),
    ]);

    // Spawn FFmpeg process
    let mut command = Command::new("ffmpeg");
    command.args(&args)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
        
    #[cfg(target_os = "windows")]
    command.creation_flags(0x08000000); // CREATE_NO_WINDOW
    
    let mut child = command.spawn()
        .map_err(|e| format!("Failed to start FFmpeg: {}", e))?;

    let pid = child.id();

    // Store PID for cancellation
    {
        let mut processes = render_state.active_processes.lock().unwrap();
        processes.insert(job_id.clone(), pid);
    }

    // Read progress from stdout in a separate thread
    let stdout = child.stdout.take().ok_or("Failed to capture stdout")?;
    let job_id_clone = job_id.clone();
    let app_clone = app.clone();

    std::thread::spawn(move || {
        let reader = BufReader::new(stdout);
        #[allow(unused_assignments)]
        let mut current_time_ms: f64 = 0.0;
        let start_time = std::time::Instant::now();

        for line in reader.lines() {
            let line = match line {
                Ok(l) => l,
                Err(_) => break,
            };

            if line.starts_with("out_time_ms=") {
                if let Ok(time_us) = line.trim_start_matches("out_time_ms=").parse::<f64>() {
                    current_time_ms = time_us / 1000.0; // microseconds to milliseconds
                    let progress = if total_duration_ms > 0.0 {
                        (current_time_ms / total_duration_ms * 100.0).min(100.0)
                    } else {
                        0.0
                    };

                    let elapsed = start_time.elapsed().as_secs_f64();
                    let eta = if progress > 0.0 {
                        (elapsed / progress * 100.0) - elapsed
                    } else {
                        0.0
                    };

                    let _ = app_clone.emit("render-progress", RenderProgress {
                        job_id: job_id_clone.clone(),
                        progress,
                        status: "rendering".to_string(),
                        eta_seconds: eta.max(0.0),
                        current_time_ms,
                        total_duration_ms,
                        message: format!("Rendering... {:.1}%", progress),
                        stage: None,
                    });
                }
            }
        }
    });

    // Wait for process completion in another thread
    let job_id_done = job_id.clone();
    let app_done = app.clone();
    let stderr_stream = child.stderr.take();

    std::thread::spawn(move || {
        let mut stderr_msg = String::new();
        if let Some(mut stream) = stderr_stream {
            use std::io::Read;
            let _ = stream.read_to_string(&mut stderr_msg);
        }
        
        let exit_status = child.wait();

        // Remove from active processes
        {
            let rs = app_done.state::<RenderState>();
            let mut processes = rs.active_processes.lock().unwrap();
            processes.remove(&job_id_done);
        }

        // Cleanup concat files
        let _ = std::fs::remove_file(&concat_file);
        if let Some(ref fc) = footage_concat_file {
            let _ = std::fs::remove_file(fc);
        }

        match exit_status {
            Ok(status) if status.success() => {
                let _ = app_done.emit("render-progress", RenderProgress {
                    job_id: job_id_done,
                    progress: 100.0,
                    status: "done".to_string(),
                    eta_seconds: 0.0,
                    current_time_ms: total_duration_ms,
                    total_duration_ms,
                    message: "Render completed successfully!".to_string(),
                    stage: None,
                });
            }
            Ok(status) => {
                let code = status.code().unwrap_or(-1);
                // Code 1 could mean cancelled
                let (status_str, msg) = if code == 1 {
                    ("cancelled".to_string(), "Render was cancelled.".to_string())
                } else {
                    ("error".to_string(), format!("FFmpeg exited with code {}", code))
                };
                let mut error_context = msg;
                if code != 1 && !stderr_msg.is_empty() {
                    // Extract last few lines of stderr for context
                    let lines: Vec<&str> = stderr_msg.lines().collect();
                    let last_lines = lines.iter().rev().take(5).rev().copied().collect::<Vec<&str>>().join(" | ");
                    error_context = format!("{} - {}", error_context, last_lines);
                }
                
                let _ = app_done.emit("render-progress", RenderProgress {
                    job_id: job_id_done,
                    progress: 0.0,
                    status: status_str,
                    eta_seconds: 0.0,
                    current_time_ms: 0.0,
                    total_duration_ms,
                    message: error_context,
                    stage: None,
                });
            }
            Err(e) => {
                let _ = app_done.emit("render-progress", RenderProgress {
                    job_id: job_id_done,
                    progress: 0.0,
                    status: "error".to_string(),
                    eta_seconds: 0.0,
                    current_time_ms: 0.0,
                    total_duration_ms,
                    message: format!("FFmpeg error: {}", e),
                    stage: None,
                });
            }
        }
    });

    Ok(job_id)
}

#[tauri::command]
pub async fn cancel_render(
    app: AppHandle,
    job_id: String,
) -> Result<(), String> {
    let render_state = app.state::<RenderState>();
    let pid = {
        let processes = render_state.active_processes.lock().unwrap();
        processes.get(&job_id).copied()
    };

    if let Some(pid) = pid {
        // On Windows, use taskkill
        #[cfg(target_os = "windows")]
        {
            let mut cmd = Command::new("taskkill");
            cmd.args(&["/PID", &pid.to_string(), "/F"]);
            cmd.creation_flags(0x08000000);
            cmd.spawn()
                .map_err(|e| format!("Failed to kill process: {}", e))?;
        }

        #[cfg(not(target_os = "windows"))]
        {
            Command::new("kill")
                .args(&["-9", &pid.to_string()])
                .spawn()
                .map_err(|e| format!("Failed to kill process: {}", e))?;
        }

        // Remove from tracking
        let mut processes = render_state.active_processes.lock().unwrap();
        processes.remove(&job_id);

        Ok(())
    } else {
        Err(format!("No active render process found for job {}", job_id))
    }
}

#[tauri::command]
pub async fn check_gpu_available() -> serde_json::Value {
    // Try NVIDIA
    let mut cmd = Command::new("ffmpeg");
    cmd.args(&["-hide_banner", "-encoders"]);
    
    #[cfg(target_os = "windows")]
    cmd.creation_flags(0x08000000);

    let nvidia = cmd.output()
        .map(|output| {
            let stdout = String::from_utf8_lossy(&output.stdout);
            let has_nvenc = stdout.contains("h264_nvenc");
            let has_qsv = stdout.contains("h264_qsv");
            (has_nvenc, has_qsv)
        })
        .unwrap_or((false, false));

    serde_json::json!({
        "nvenc": nvidia.0,
        "qsv": nvidia.1,
        "recommended": if nvidia.0 { "h264_nvenc" } else if nvidia.1 { "h264_qsv" } else { "libx264" }
    })
}

// ==========================================
// 100% 1:1 Canvas Frame Pipe Exporter Commands
// ==========================================

#[tauri::command]
pub async fn start_canvas_render(
    app: AppHandle,
    job_id: String,
    tracks: Vec<RenderTrack>,
    settings: RenderSettings,
) -> Result<String, String> {
    let (_width, _height) = get_resolution(&settings.resolution);
    let output_fps = settings.fps.unwrap_or(30);
    let output_folder = if settings.output_folder.is_empty() {
        PathBuf::from(".")
    } else {
        PathBuf::from(&settings.output_folder)
    };

    std::fs::create_dir_all(&output_folder)
        .map_err(|e| format!("Failed to create output directory: {}", e))?;

    let filename = if settings.output_filename.is_empty() {
        "output.mp4".to_string()
    } else {
        settings.output_filename.clone()
    };
    let output_path = output_folder.join(&filename);

    let temp_dir = std::env::temp_dir().join("music-content-tool");
    std::fs::create_dir_all(&temp_dir)
        .map_err(|e| format!("Failed to create temp directory: {}", e))?;

    // Create audio concat list
    let list_file_path = temp_dir.join(format!("audio_list_{}.txt", job_id));
    let mut list_file_content = String::new();
    for track in &tracks {
        let escaped_path = track.path.replace('\\', "/").replace('\'', "'\\''");
        list_file_content.push_str(&format!("file '{}'\n", escaped_path));
    }
    std::fs::write(&list_file_path, list_file_content)
        .map_err(|e| format!("Failed to write audio list file: {}", e))?;

    // Concatenate & apply EQ to single audio track
    let concat_audio_path = temp_dir.join(format!("concat_audio_{}.wav", job_id));
    let eq_filter = build_eq_filter(&settings.eq_bands);

    let mut audio_cmd = Command::new("ffmpeg");
    audio_cmd.args(&[
        "-y",
        "-f", "concat",
        "-safe", "0",
        "-i", &list_file_path.to_string_lossy(),
        "-af", &eq_filter,
        &concat_audio_path.to_string_lossy(),
    ]);

    #[cfg(target_os = "windows")]
    audio_cmd.creation_flags(0x08000000);

    let audio_output = audio_cmd.output().map_err(|e| format!("Audio concat failed: {}", e))?;
    if !audio_output.status.success() {
        let stderr = String::from_utf8_lossy(&audio_output.stderr);
        return Err(format!("Audio concat FFmpeg error: {}", stderr.chars().take(300).collect::<String>()));
    }

    // Encoder configuration with high-speed performance flags
    let encoder = settings.encoder.as_str();
    let (encoder_param, preset_args, bitrate) = match encoder {
        "h264_nvenc" => ("h264_nvenc", vec!["-preset", "p1"], "10M"),
        "h264_qsv" => ("h264_qsv", vec!["-preset", "veryfast"], "10M"),
        _ => ("libx264", vec!["-preset", "ultrafast", "-tune", "zerolatency"], "8M"),
    };

    // Spawn FFmpeg canvas video pipe listener (using image2pipe for ultra-fast, lightweight JPEG frame input)
    let mut args_list: Vec<String> = vec![
        "-y".to_string(),
        "-f".to_string(), "image2pipe".to_string(),
        "-vcodec".to_string(), "mjpeg".to_string(),
        "-r".to_string(), output_fps.to_string(),
        "-i".to_string(), "-".to_string(),
        "-i".to_string(), concat_audio_path.to_string_lossy().to_string(),
        "-c:v".to_string(), encoder_param.to_string(),
    ];
    for flag in preset_args {
        args_list.push(flag.to_string());
    }
    args_list.extend_from_slice(&[
        "-b:v".to_string(), bitrate.to_string(),
        "-c:a".to_string(), "aac".to_string(),
        "-b:a".to_string(), "192k".to_string(),
        "-shortest".to_string(),
        "-pix_fmt".to_string(), "yuv420p".to_string(),
        output_path.to_string_lossy().to_string(),
    ]);

    let mut ffmpeg_cmd = Command::new("ffmpeg");
    ffmpeg_cmd.args(&args_list);

    ffmpeg_cmd.stdin(Stdio::piped());
    ffmpeg_cmd.stdout(Stdio::null());
    ffmpeg_cmd.stderr(Stdio::piped());

    #[cfg(target_os = "windows")]
    ffmpeg_cmd.creation_flags(0x08000000);

    let mut child = ffmpeg_cmd.spawn().map_err(|e| format!("Failed to spawn FFmpeg pipe: {}", e))?;
    let stdin = child.stdin.take().ok_or_else(|| "Failed to open FFmpeg stdin".to_string())?;

    let render_state = app.state::<RenderState>();
    {
        let mut stdins = render_state.active_stdins.lock().unwrap();
        stdins.insert(job_id.clone(), stdin);
    }
    {
        let mut children = render_state.active_children.lock().unwrap();
        children.insert(job_id.clone(), child);
    }

    Ok(concat_audio_path.to_string_lossy().to_string())
}

#[tauri::command]
pub async fn push_canvas_frame_chunk(
    app: AppHandle,
    job_id: String,
    frame_bytes: Vec<u8>,
) -> Result<(), String> {
    let render_state = app.state::<RenderState>();
    let mut stdins = render_state.active_stdins.lock().unwrap();
    if let Some(stdin) = stdins.get_mut(&job_id) {
        if let Err(e) = stdin.write_all(&frame_bytes) {
            let mut children = render_state.active_children.lock().unwrap();
            if let Some(child) = children.remove(&job_id) {
                let output = child.wait_with_output().ok();
                let stderr_txt = output
                    .map(|o| String::from_utf8_lossy(&o.stderr).to_string())
                    .unwrap_or_default();
                if !stderr_txt.is_empty() {
                    return Err(format!("FFmpeg encoder error: {}", stderr_txt.chars().take(400).collect::<String>()));
                }
            }
            return Err(format!("Failed to write frame to FFmpeg stdin: {}", e));
        }
        let _ = stdin.flush();
        Ok(())
    } else {
        Err(format!("No active stdin found for job {}", job_id))
    }
}

#[tauri::command]
pub async fn finish_canvas_render(
    app: AppHandle,
    job_id: String,
) -> Result<String, String> {
    let render_state = app.state::<RenderState>();

    // Remove stdin to close pipe (EOF)
    {
        let mut stdins = render_state.active_stdins.lock().unwrap();
        stdins.remove(&job_id);
    }

    // Wait for child process to finish encoding MP4
    let child = {
        let mut children = render_state.active_children.lock().unwrap();
        children.remove(&job_id)
    };

    if let Some(child) = child {
        let output = child.wait_with_output().map_err(|e| format!("FFmpeg pipe wait failed: {}", e))?;
        if !output.status.success() {
            let stderr = String::from_utf8_lossy(&output.stderr);
            return Err(format!("FFmpeg encoding error: {}", stderr.chars().take(500).collect::<String>()));
        }

        let _ = app.emit("render-progress", RenderProgress {
            job_id: job_id.clone(),
            progress: 100.0,
            status: "done".to_string(),
            eta_seconds: 0.0,
            current_time_ms: 0.0,
            total_duration_ms: 0.0,
            message: "Canvas Render Completed Successfully!".to_string(),
            stage: None,
        });

        Ok("Render Completed Successfully!".to_string())
    } else {
        Err(format!("No active child process found for job {}", job_id))
    }
}

#[tauri::command]
pub async fn init_encoded_video(app: AppHandle, job_id: String) -> Result<String, String> {
    validate_job_id(&job_id)?;
    let temp_dir = std::env::temp_dir().join("music-content-tool");
    std::fs::create_dir_all(&temp_dir)
        .map_err(|error| format!("Failed to create render temp directory: {error}"))?;
    let path = temp_dir.join(format!("encoded_video_{job_id}.mp4"));
    let file = std::fs::File::create(&path)
        .map_err(|error| format!("Failed to initialize encoded video: {error}"))?;

    let render_state = app.state::<RenderState>();
    render_state
        .active_encoded_video_files
        .lock()
        .map_err(|_| "Encoded-video file state is unavailable".to_string())?
        .insert(job_id.clone(), file);
    render_state
        .encoded_video_paths
        .lock()
        .map_err(|_| "Encoded-video path state is unavailable".to_string())?
        .insert(job_id, path.clone());

    Ok(path.to_string_lossy().to_string())
}

#[tauri::command]
pub async fn write_encoded_video_chunk(
    app: AppHandle,
    job_id: String,
    position: u64,
    bytes: Vec<u8>,
) -> Result<(), String> {
    validate_job_id(&job_id)?;
    checked_write_end(position, bytes.len())?;
    let render_state = app.state::<RenderState>();
    let mut files = render_state
        .active_encoded_video_files
        .lock()
        .map_err(|_| "Encoded-video file state is unavailable".to_string())?;
    let file = files
        .get_mut(&job_id)
        .ok_or_else(|| format!("No encoded-video file found for job {job_id}"))?;
    file.seek(SeekFrom::Start(position))
        .map_err(|error| format!("Failed to seek encoded video: {error}"))?;
    file.write_all(&bytes)
        .map_err(|error| format!("Failed to write encoded-video chunk: {error}"))
}

#[tauri::command]
pub async fn finish_encoded_video(app: AppHandle, job_id: String) -> Result<String, String> {
    validate_job_id(&job_id)?;
    let render_state = app.state::<RenderState>();
    let mut file = render_state
        .active_encoded_video_files
        .lock()
        .map_err(|_| "Encoded-video file state is unavailable".to_string())?
        .remove(&job_id)
        .ok_or_else(|| format!("No encoded-video file found for job {job_id}"))?;
    file.flush()
        .and_then(|_| file.sync_all())
        .map_err(|error| format!("Failed to finalize encoded video: {error}"))?;
    drop(file);
    let path = render_state
        .encoded_video_paths
        .lock()
        .map_err(|_| "Encoded-video path state is unavailable".to_string())?
        .get(&job_id)
        .cloned()
        .ok_or_else(|| format!("No encoded-video path found for job {job_id}"))?;
    Ok(path.to_string_lossy().to_string())
}

#[tauri::command]
pub async fn abort_encoded_video(app: AppHandle, job_id: String) -> Result<(), String> {
    validate_job_id(&job_id)?;
    let render_state = app.state::<RenderState>();
    render_state
        .active_encoded_video_files
        .lock()
        .map_err(|_| "Encoded-video file state is unavailable".to_string())?
        .remove(&job_id);
    let path = render_state
        .encoded_video_paths
        .lock()
        .map_err(|_| "Encoded-video path state is unavailable".to_string())?
        .remove(&job_id);
    if let Some(path) = path {
        if path.exists() {
            std::fs::remove_file(path)
                .map_err(|error| format!("Failed to delete incomplete encoded video: {error}"))?;
        }
    }
    Ok(())
}

fn stderr_tail(stderr: &[u8]) -> String {
    let text = String::from_utf8_lossy(stderr);
    text.lines()
        .rev()
        .take(8)
        .collect::<Vec<_>>()
        .into_iter()
        .rev()
        .collect::<Vec<_>>()
        .join(" | ")
}

fn run_tracked_command(
    app: &AppHandle,
    job_id: &str,
    command: &mut Command,
    label: &str,
) -> Result<std::process::Output, String> {
    command.stdout(Stdio::piped()).stderr(Stdio::piped());
    #[cfg(target_os = "windows")]
    command.creation_flags(0x08000000);
    let child = command
        .spawn()
        .map_err(|error| format!("Failed to start {label}: {error}"))?;
    let pid = child.id();
    app.state::<RenderState>()
        .active_processes
        .lock()
        .map_err(|_| "Render process state is unavailable".to_string())?
        .insert(job_id.to_string(), pid);
    let output = child
        .wait_with_output()
        .map_err(|error| format!("Failed while waiting for {label}: {error}"));
    if let Ok(mut processes) = app.state::<RenderState>().active_processes.lock() {
        processes.remove(job_id);
    }
    output
}

#[tauri::command]
pub async fn prepare_render_audio(
    app: AppHandle,
    job_id: String,
    tracks: Vec<RenderTrack>,
    eq_bands: HashMap<String, f64>,
    duration: f64,
) -> Result<String, String> {
    validate_job_id(&job_id)?;
    if tracks.is_empty() || !duration.is_finite() || duration <= 0.0 {
        return Err("Render audio requires tracks and a positive duration".to_string());
    }
    let temp_dir = std::env::temp_dir().join("music-content-tool");
    std::fs::create_dir_all(&temp_dir)
        .map_err(|error| format!("Failed to create render temp directory: {error}"))?;
    let concat_path = temp_dir.join(format!("audio_concat_{job_id}.txt"));
    let audio_path = temp_dir.join(format!("render_audio_{job_id}.m4a"));
    let mut concat_content = String::new();
    for track in &tracks {
        let path = track.path.replace('\\', "/").replace('\'', "'\\''");
        concat_content.push_str(&format!("file '{path}'\n"));
    }
    std::fs::write(&concat_path, concat_content)
        .map_err(|error| format!("Failed to write audio concat list: {error}"))?;

    let filter = format!(
        "{},apad,atrim=duration={:.6}",
        build_eq_filter(&eq_bands),
        duration,
    );
    let mut command = Command::new("ffmpeg");
    command.args([
        "-y",
        "-f", "concat",
        "-safe", "0",
        "-i", &concat_path.to_string_lossy(),
        "-af", &filter,
        "-vn",
        "-c:a", "aac",
        "-b:a", "192k",
        &audio_path.to_string_lossy(),
    ]);
    let output = run_tracked_command(&app, &job_id, &mut command, "FFmpeg audio preparation")?;
    if !output.status.success() {
        return Err(format!("Audio preparation failed: {}", stderr_tail(&output.stderr)));
    }
    Ok(audio_path.to_string_lossy().to_string())
}

#[tauri::command]
pub async fn mux_render_output(
    app: AppHandle,
    job_id: String,
    audio_path: String,
    output_folder: String,
    output_filename: String,
    width: u32,
    height: u32,
    fps: u32,
    duration: f64,
) -> Result<String, String> {
    validate_job_id(&job_id)?;
    let render_state = app.state::<RenderState>();
    let video_path = render_state
        .encoded_video_paths
        .lock()
        .map_err(|_| "Encoded-video path state is unavailable".to_string())?
        .get(&job_id)
        .cloned()
        .ok_or_else(|| format!("No encoded video found for job {job_id}"))?;
    let output_dir = if output_folder.is_empty() { PathBuf::from(".") } else { PathBuf::from(output_folder) };
    std::fs::create_dir_all(&output_dir)
        .map_err(|error| format!("Failed to create output folder: {error}"))?;
    let filename = if output_filename.is_empty() { "output.mp4" } else { &output_filename };
    let output_path = output_dir.join(filename);

    let mut mux = Command::new("ffmpeg");
    mux.args([
        "-y",
        "-i", &video_path.to_string_lossy(),
        "-i", &audio_path,
        "-map", "0:v:0",
        "-map", "1:a:0",
        "-c:v", "copy",
        "-c:a", "copy",
        "-shortest",
        "-movflags", "+faststart",
        &output_path.to_string_lossy(),
    ]);
    let mux_output = run_tracked_command(&app, &job_id, &mut mux, "FFmpeg stream-copy mux")?;
    if !mux_output.status.success() {
        return Err(format!("Final MP4 mux failed: {}", stderr_tail(&mux_output.stderr)));
    }

    let mut probe = Command::new("ffprobe");
    probe.args([
        "-v", "error",
        "-select_streams", "v:0",
        "-show_entries", "stream=codec_name,width,height,r_frame_rate:format=duration",
        "-of", "default=noprint_wrappers=1",
        &output_path.to_string_lossy(),
    ]);
    let probe_output = probe.output().map_err(|error| format!("FFprobe failed: {error}"))?;
    if !probe_output.status.success() {
        return Err(format!("Final MP4 validation failed: {}", stderr_tail(&probe_output.stderr)));
    }
    let metadata = String::from_utf8_lossy(&probe_output.stdout);
    if !metadata.contains("codec_name=h264")
        || !metadata.contains(&format!("width={width}"))
        || !metadata.contains(&format!("height={height}"))
        || !metadata.contains(&format!("r_frame_rate={fps}/1"))
    {
        return Err(format!("Final MP4 video validation mismatch: {}", metadata.replace('\n', ", ")));
    }
    let probed_duration = metadata
        .lines()
        .find_map(|line| line.strip_prefix("duration="))
        .and_then(|value| value.parse::<f64>().ok())
        .ok_or_else(|| "Final MP4 duration was not reported".to_string())?;
    if (probed_duration - duration).abs() > (1.0 / fps.max(1) as f64 + 0.15) {
        return Err(format!("Final MP4 duration mismatch: expected {duration:.3}s, got {probed_duration:.3}s"));
    }

    let audio_probe = Command::new("ffprobe")
        .args(["-v", "error", "-select_streams", "a:0", "-show_entries", "stream=codec_name", "-of", "csv=p=0", &output_path.to_string_lossy()])
        .output()
        .map_err(|error| format!("Audio validation failed: {error}"))?;
    if String::from_utf8_lossy(&audio_probe.stdout).trim() != "aac" {
        return Err("Final MP4 does not contain AAC audio".to_string());
    }

    let _ = std::fs::remove_file(&video_path);
    let _ = std::fs::remove_file(&audio_path);
    let _ = std::fs::remove_file(std::env::temp_dir().join("music-content-tool").join(format!("audio_concat_{job_id}.txt")));
    if let Ok(mut paths) = render_state.encoded_video_paths.lock() {
        paths.remove(&job_id);
    }
    Ok(output_path.to_string_lossy().to_string())
}

#[tauri::command]
pub async fn init_webm_recording(
    app: AppHandle,
    job_id: String,
) -> Result<String, String> {
    let temp_dir = std::env::temp_dir().join("music-content-tool");
    std::fs::create_dir_all(&temp_dir)
        .map_err(|e| format!("Failed to create temp directory: {}", e))?;

    let temp_webm_path = temp_dir.join(format!("recording_{}.webm", job_id));
    let file = std::fs::File::create(&temp_webm_path)
        .map_err(|e| format!("Failed to create temp WebM file: {}", e))?;

    let render_state = app.state::<RenderState>();
    let mut files = render_state.active_webm_files.lock().unwrap();
    files.insert(job_id.clone(), file);

    Ok(temp_webm_path.to_string_lossy().to_string())
}

#[tauri::command]
pub async fn append_webm_chunk(
    app: AppHandle,
    job_id: String,
    chunk_bytes: Vec<u8>,
) -> Result<(), String> {
    let render_state = app.state::<RenderState>();
    let mut files = render_state.active_webm_files.lock().unwrap();
    if let Some(file) = files.get_mut(&job_id) {
        file.write_all(&chunk_bytes)
            .map_err(|e| format!("Failed to write WebM chunk: {}", e))?;
        let _ = file.flush();
        Ok(())
    } else {
        Err(format!("No active WebM file found for job {}", job_id))
    }
}

#[tauri::command]
pub async fn finish_webm_recording(
    app: AppHandle,
    job_id: String,
    tracks: Vec<RenderTrack>,
    settings: RenderSettings,
) -> Result<String, String> {
    // Drop file handle so file is completely flushed and closed
    {
        let render_state = app.state::<RenderState>();
        let mut files = render_state.active_webm_files.lock().unwrap();
        files.remove(&job_id);
    }

    let temp_dir = std::env::temp_dir().join("music-content-tool");
    let temp_webm_path = temp_dir.join(format!("recording_{}.webm", job_id));

    let output_folder = if settings.output_folder.is_empty() {
        PathBuf::from(".")
    } else {
        PathBuf::from(&settings.output_folder)
    };

    std::fs::create_dir_all(&output_folder)
        .map_err(|e| format!("Failed to create output folder: {}", e))?;

    let filename = if settings.output_filename.is_empty() {
        "output.mp4".to_string()
    } else {
        settings.output_filename.clone()
    };
    let output_path = output_folder.join(&filename);

    let total_duration_ms: f64 = tracks.iter().map(|t| t.duration * 1000.0).sum();

    let _ = app.emit("render-progress", RenderProgress {
        job_id: job_id.clone(),
        progress: 0.0,
        status: "rendering".to_string(),
        eta_seconds: 0.0,
        current_time_ms: 0.0,
        total_duration_ms,
        message: "Tahap 2/2: Memulai Penggabungan Video & Audio (0%)...".to_string(),
        stage: Some(2),
    });

    let concat_file = temp_dir.join(format!("audio_concat_{}.txt", job_id));
    let has_audio = !tracks.is_empty();
    if has_audio {
        let mut concat_content = String::new();
        for track in &tracks {
            let formatted_path = track.path.replace("\\", "/").replace("'", "'\\''");
            concat_content.push_str(&format!("file '{}'\n", formatted_path));
        }
        let _ = std::fs::write(&concat_file, &concat_content);
    }

    let mut cmd = Command::new("ffmpeg");
    cmd.arg("-y");
    cmd.args(&["-i", &temp_webm_path.to_string_lossy()]);
    if has_audio && concat_file.exists() {
        cmd.args(&["-f", "concat", "-safe", "0", "-i", &concat_file.to_string_lossy()]);
        cmd.args(&[
            "-c:v", "libx264",
            "-preset", "ultrafast",
            "-c:a", "aac",
            "-b:a", "192k",
            "-shortest",
            "-pix_fmt", "yuv420p",
            "-progress", "pipe:1",
            &output_path.to_string_lossy(),
        ]);
    } else {
        cmd.args(&[
            "-c:v", "libx264",
            "-preset", "ultrafast",
            "-c:a", "aac",
            "-b:a", "192k",
            "-pix_fmt", "yuv420p",
            "-progress", "pipe:1",
            &output_path.to_string_lossy(),
        ]);
    }

    #[cfg(target_os = "windows")]
    cmd.creation_flags(0x08000000);

    cmd.stdout(Stdio::piped()).stderr(Stdio::piped());

    let mut child = cmd.spawn().map_err(|e| format!("FFmpeg conversion spawn error: {}", e))?;
    let stdout = child.stdout.take().ok_or("Failed to capture FFmpeg stdout")?;

    let job_id_clone = job_id.clone();
    let app_clone = app.clone();

    std::thread::spawn(move || {
        let reader = BufReader::new(stdout);
        #[allow(unused_assignments)]
        let mut current_time_ms: f64 = 0.0;

        for line in reader.lines() {
            let line = match line {
                Ok(l) => l,
                Err(_) => break,
            };

            if line.starts_with("out_time_ms=") {
                if let Ok(time_us) = line.trim_start_matches("out_time_ms=").parse::<f64>() {
                    current_time_ms = time_us / 1000.0;
                    let stage2_pct = if total_duration_ms > 0.0 {
                        (current_time_ms / total_duration_ms * 100.0).min(100.0)
                    } else {
                        50.0
                    };

                    let _ = app_clone.emit("render-progress", RenderProgress {
                        job_id: job_id_clone.clone(),
                        progress: stage2_pct,
                        status: "rendering".to_string(),
                        eta_seconds: 0.0,
                        current_time_ms,
                        total_duration_ms,
                        message: format!("Tahap 2/2: Penggabungan Video & Audio ({:.0}%)...", stage2_pct),
                        stage: Some(2),
                    });
                }
            }
        }
    });

    let exit_status = child.wait().map_err(|e| format!("FFmpeg conversion wait error: {}", e))?;
    if !exit_status.success() {
        return Err("FFmpeg WebM to MP4 conversion failed".to_string());
    }

    let _ = std::fs::remove_file(&temp_webm_path);
    if has_audio {
        let _ = std::fs::remove_file(&concat_file);
    }

    let _ = app.emit("render-progress", RenderProgress {
        job_id: job_id.clone(),
        progress: 100.0,
        status: "done".to_string(),
        eta_seconds: 0.0,
        current_time_ms: total_duration_ms,
        total_duration_ms,
        message: "Tahap 2/2 Selesai! Video MP4 Berhasil Dibuat (100%)".to_string(),
        stage: Some(2),
    });

    Ok("Video Render Completed Successfully!".to_string())
}

#[tauri::command]
pub async fn save_canvas_recording(
    app: AppHandle,
    job_id: String,
    webm_bytes: Vec<u8>,
    tracks: Vec<RenderTrack>,
    settings: RenderSettings,
) -> Result<String, String> {
    init_webm_recording(app.clone(), job_id.clone()).await?;
    append_webm_chunk(app.clone(), job_id.clone(), webm_bytes).await?;
    finish_webm_recording(app, job_id, tracks, settings).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_render_job_id() {
        assert!(validate_job_id("job-123_ab").is_ok());
        assert!(validate_job_id("../escape").is_err());
        assert!(validate_job_id("").is_err());
    }

    #[test]
    fn rejects_offset_overflow() {
        assert!(checked_write_end(u64::MAX, 1).is_err());
        assert_eq!(checked_write_end(99, 2).unwrap(), 101);
    }
}
