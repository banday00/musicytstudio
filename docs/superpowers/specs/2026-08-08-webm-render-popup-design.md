# WebM Realtime Render Popup

## Goal

Menyesuaikan popup lock saat render dengan jalur MediaRecorder WebM realtime yang sekarang aktif.

## Design

Popup di `src/App.tsx` menjadi satu alur progress, tanpa konsep Tahap 1/Tahap 2. Judul dan badge menyebut `MediaRecorder WebM realtime`, bukan MediaBunny H.264/MP4. Satu progress bar memakai `activeJob.progress`, sedangkan durasi memakai `currentTimeMs` dan `totalDurationMs`.

Pesan job menjadi sumber status detail: persiapan WebM, perekaman realtime, penyimpanan WebM, selesai, error, atau dibatalkan. Popup tetap mengunci workspace selama recording dan mempertahankan tombol cancel yang memicu jalur cancel MediaRecorder.

Tidak ada perubahan pada format job, renderer, atau lifecycle recorder. Field `stage` lama boleh tetap dipertahankan untuk kompatibilitas queue, tetapi tidak dirender oleh popup WebM.

## Acceptance Criteria

- Tidak ada teks `Tahap 1`, `Tahap 2`, `MP4`, `AAC`, atau `mux` pada popup render aktif.
- Popup menampilkan satu progress bar dengan persentase realtime.
- Durasi berjalan dan total durasi tetap terlihat.
- Tombol cancel tetap bekerja.
- Build dan seluruh test frontend tetap lulus.
