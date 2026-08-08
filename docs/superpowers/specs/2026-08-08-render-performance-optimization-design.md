# Render Performance Optimization Design

## Goal

Mempercepat analisis audio dan render Canvas tanpa mengubah komposisi visual, frame timeline, warna/effect intent, FPS, atau format akhir H.264 + AAC MP4.

## Constraints

- Preview dan export tetap memakai `renderFrame` yang sama.
- Export tidak boleh membuang frame; `latencyMode: "quality"` tetap digunakan.
- FFmpeg hanya menyiapkan AAC dan melakukan stream-copy mux.
- Optimasi tidak boleh bergantung pada GPU tertentu.
- Project lama dan cancel flow tetap kompatibel.

## Considered Approaches

### 1. Hanya mengecilkan chunk IPC

Mengurangi ukuran 8 MiB akan mengurangi freeze per write, tetapi total data masih diubah menjadi `number[]` dan JSON. Ini tidak menyelesaikan sumber bottleneck.

### 2. File writer biner saja

Menulis `Uint8Array` melalui Tauri FS `FileHandle` menghilangkan `Array.from` dan pembesaran JSON. Ini menyelesaikan bottleneck terbesar, tetapi FFT, Canvas, decode overlay, dan WebCodecs masih bersaing dengan React di main thread.

### 3. Hybrid worker + binary file bridge (selected)

Worker memiliki OffscreenCanvas, renderer, decoder overlay, dan MediaBunny encoder. Main thread memiliki Tauri `FileHandle`, menulis chunk biner berdasarkan posisi, lalu mengirim acknowledgement untuk backpressure. Audio FFT memakai worker terpisah dan cache bersama preview/export.

Pendekatan ini dipilih karena mempertahankan parity sekaligus menghilangkan serialisasi JSON, redundant overlay decode, dan pekerjaan CPU utama dari UI thread.

## Architecture

### Main-thread orchestrator

`exportProjectVideo` membekukan snapshot, memuat/mentransfer `ImageBitmap`, mendapatkan cached audio features, membuka file temp dengan Tauri FS, menjalankan render worker, menulis chunk berdasarkan posisi, menyiapkan AAC, dan meminta Rust melakukan mux/validasi.

Main thread tidak menjalankan loop frame atau FFT.

### Binary positional writer

Rust hanya membuat dan mencatat path file temp. Frontend membuka path tersebut dengan:

```ts
open(path, { write: true, truncate: false })
```

Untuk setiap chunk MediaBunny:

```ts
await file.seek(position, SeekMode.Start);
await file.write(data);
```

Chunk dikirim worker ke main thread sebagai transferable `ArrayBuffer`; tidak ada `Array.from`, JSON byte array, atau `Vec<u8>` command.

### Render worker

Worker menerima snapshot, OffscreenCanvas, image bitmaps, serialized feature timeline, dan resolved asset URLs. Worker:

1. Mem-probe AVC dengan `prefer-hardware`.
2. Fallback ke `no-preference` bila probe gagal.
3. Membuat `CanvasSource` dengan `latencyMode: "quality"`.
4. Mengambil overlay frames secara sequential.
5. Memanggil `renderFrame` tepat sekali per frame.
6. Menunggu `source.add()` dan writer acknowledgement.
7. Mengirim telemetry terpisah untuk decode, draw, encode wait, dan writer wait.

### Sequential overlay decode

Preview tetap boleh memakai sparse `getSample()` karena seek interaktif. Export menggunakan `samplesAtTimestamps()` dengan timestamp monotonik per segment sehingga packet/GOP tidak didekode berulang.

Saat segment/path berganti, iterator lama ditutup dan Input baru dibuat. Setiap `VideoSample` ditutup segera setelah `renderFrame` selesai.

### Audio analysis worker and cache

Audio decode tetap memakai `AudioContext` pada main thread. PCM mono ditransfer ke worker untuk FFT. Cache key terdiri dari ordered track path, duration, dan FPS.

Preview dan export memanggil cache API yang sama. In-flight Promise juga dibagi agar dua pemanggil bersamaan tidak menganalisis dua kali. Perubahan track, duration, atau FPS menghasilkan key baru.

### Telemetry

Progress menyertakan:

- `analysisMs`
- `overlayDecodeMs`
- `canvasDrawMs`
- `encodeWaitMs`
- `writerWaitMs`
- effective encoded FPS
- selected hardware acceleration hint

Telemetry ditampilkan ringkas di job message dan tersedia untuk diagnosis tanpa mengubah hasil render.

## Error Handling and Cancellation

- Worker error membatalkan MediaBunny output dan menutup semua samples/inputs.
- Main thread selalu menutup `FileHandle` pada success, error, dan cancel.
- Incomplete temp file dihapus melalui `abortEncodedVideo`.
- Worker cancellation menunggu acknowledgement terakhir agar tidak menulis setelah file ditutup.
- Probe hardware failure bukan fatal; renderer fallback ke `no-preference`.
- Kegagalan binary file write menyertakan position, chunk size, dan bytes written.

## Testing

- Unit test positional writer memastikan `seek(position)` lalu `write(Uint8Array)` tanpa `Array.from`.
- Unit test cache memastikan preview/export berbagi satu analysis Promise.
- Unit test overlay iterator memastikan timestamp monotonik dan tidak memanggil sparse `getSample` selama export.
- Worker protocol test memastikan progress, cancellation, error, dan chunk acknowledgement.
- Existing parity/render math tests tetap lulus.
- Frontend build, Rust tests/check, dan `git diff --check` wajib lulus.
- Benchmark membandingkan analysis time, render FPS, writer time, dan total export sebelum/sesudah pada fixture yang sama.

## Expected Outcome

Perbaikan terbesar berasal dari hilangnya konversi 8 MiB chunk ke JSON dan decode overlay berulang. UI tetap responsif karena FFT dan loop Canvas berpindah ke worker. Kecepatan akhir masih bergantung pada resolusi, FPS, efek, decoder, dan encoder hardware, tetapi pipeline tidak lagi menambahkan stall multi-detik per chunk.
