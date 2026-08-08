# Realtime MediaRecorder WebM Export Design

## Goal

Mengganti export offline MediaBunny/WebCodecs sebagai jalur render aplikasi dengan perekaman realtime MediaRecorder langsung ke WebM. Render enam menit ditargetkan mendekati durasi lagu, tanpa tahap FFmpeg, HandBrake, atau konversi MP4.

## Output Contract

- Format akhir hanya WebM.
- Codec preference: VP8 + Opus, fallback VP9 + Opus, lalu generic WebM.
- FPS mengikuti setting project; target utama 30 fps.
- Resolusi yang tersedia hanya 720p (`1280x720`) dan 1080p (`1920x1080`).
- Pilihan 4K dihapus dari UI dan type aplikasi.
- Project tersimpan yang masih memiliki resolusi `4k` dinormalisasi menjadi `1080p` saat hydrate.
- Nama output selalu dinormalisasi ke ekstensi `.webm`.

## Selected Architecture

Gunakan canvas preview yang sudah memanggil shared `renderFrame`. Canvas memiliki physical pixel size sesuai resolusi pilihan, lalu direkam dengan:

```ts
canvas.captureStream(renderSettings.fps)
```

MediaRecorder menerima video track canvas dan audio track dari `MediaStreamAudioDestinationNode` pada graph Web Audio setelah EQ. Dengan demikian file WebM langsung berisi video dan audio Opus; original audio tidak perlu dimux ulang.

Pendekatan temporary WebM melalui Rust ditolak karena menambah state file dan IPC. Pendekatan WebM lalu MP4 ditolak karena membutuhkan video re-encode FFmpeg dan menghilangkan manfaat kecepatan utama.

## Recording Start Sequence

1. Render Settings membuat job dengan nama `.webm`, memilih encoder `mediarecorder`, dan mengaktifkan recording state.
2. Preview menunggu deterministic audio feature timeline siap.
3. Preview memastikan image/overlay assets dan Web Audio graph siap.
4. Final output file dibuka dengan Tauri FS `FileHandle` menggunakan create + truncate + write.
5. Canvas stream dibuat pada FPS setting.
6. Processed audio track ditambahkan ke combined MediaStream.
7. MediaRecorder dimulai.
8. Setelah recorder mengirim event `start`, track pertama di-reset ke waktu nol dan mulai diputar.

Urutan ini mencegah bagian awal lagu hilang dari rekaman.

## Codec and Bitrate

Codec dipilih dengan `MediaRecorder.isTypeSupported` dalam urutan:

1. `video/webm;codecs=vp8,opus`
2. `video/webm;codecs=vp9,opus`
3. `video/webm`

VP8 diprioritaskan karena throughput realtime lebih penting daripada efisiensi kompresi maksimum pada laptop target. Video bitrate:

- 720p/30: 6 Mbps
- 1080p/30: 12 Mbps
- bitrate diskalakan proporsional bila FPS bukan 30

Audio menggunakan 192 kbps.

## Binary Chunk Writer

MediaRecorder menghasilkan Blob melalui `dataavailable` dengan timeslice satu detik. Setiap Blob diubah menjadi `Uint8Array` dan ditulis langsung ke Tauri `FileHandle`.

Write diserialisasi melalui satu Promise chain agar event async tidak mengubah urutan chunk. Tidak ada `Array.from`, JSON byte array, atau pengumpulan seluruh video di RAM.

Event `stop` diproses hanya setelah final `dataavailable` dan seluruh pending writes selesai, kemudian file ditutup.

## Timeline and Effects

- Canvas tetap menggunakan `renderFrame`, visual seed, audio features, assets, overlay, dan effect settings yang sama dengan preview.
- Timeline mengikuti `HTMLAudioElement.currentTime` dan pergantian playlist.
- Progress job dihitung dari accumulated playlist time.
- ETA adalah sisa durasi playback karena export berjalan realtime.
- UI preview tetap responsif dan menunjukkan frame yang sedang direkam.

MediaRecorder tidak menjamin deterministic frame-for-frame. Bila browser tidak dapat mempertahankan FPS, frame dapat dilewatkan. Komposisi dan effect intent tetap sama dengan preview.

## Job Lifecycle

Render Settings hanya membuat job dan memulai recording state; lifecycle berikutnya dimiliki PreviewPlayer.

- Success: tunggu pending writes, tutup file, tandai job done, simpan path output.
- Cancel: hentikan recorder/audio/overlay, tunggu handler berhenti, tutup file, hapus partial WebM, tandai cancelled.
- Recorder error: hentikan playback, tutup file, pertahankan error message, dan hapus partial output.
- File write error: hentikan recorder satu kali dan ubah job menjadi error.

Cancel dari Render Queue harus memicu MediaRecorder cancellation, bukan hanya AbortController exporter offline.

## Cleanup of Old Path

- Tombol render tidak lagi memanggil `exportProjectVideo`.
- Command Rust `init_webm_recording`, `append_webm_chunk`, `finish_webm_recording`, dan `save_canvas_recording` tidak digunakan oleh jalur baru.
- Wrapper frontend untuk command WebM Rust dihapus setelah tidak ada caller.
- Offline MediaBunny modules boleh tetap berada di repository sebagai kode nonaktif sampai cleanup terpisah; tidak boleh ikut berjalan saat render WebM.
- Profiler offline yang tidak relevan tidak ditampilkan pada job MediaRecorder.

## Testing

- Unit test normalisasi nama `.webm`, codec preference, dan bitrate 720p/1080p.
- Unit test serialized chunk writer memastikan urutan write dan partial-write failure.
- Unit test resolution migration memastikan saved `4k` menjadi `1080p`.
- Lifecycle test memastikan playback dimulai setelah recorder start.
- Cancellation test memastikan partial file dihapus dan job cancelled.
- Existing shared renderer math/parity tests tetap lulus.
- Frontend test/build, Rust test, dan `git diff --check` wajib lulus.

## Success Criteria

- User dapat memilih 720p atau 1080p; tidak ada pilihan 4K.
- Lagu enam menit menghasilkan WebM dengan durasi mendekati enam menit plus waktu startup/finalisasi singkat.
- WebM berisi video dan processed audio.
- Tidak ada FFmpeg/HandBrake pada jalur export.
- Penggunaan RAM tidak bertumbuh mengikuti ukuran seluruh video karena chunk langsung ditulis ke disk.
