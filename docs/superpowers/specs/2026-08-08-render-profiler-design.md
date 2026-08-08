# Live Render Profiler Design

## Goal

Menentukan bottleneck render 1080p/30 fps secara terukur tanpa mengubah frame, effect, warna, bitrate, codec, atau kualitas video. Profil harus tetap tersedia saat render selesai, gagal, maupun dibatalkan sehingga pengujian cukup dijalankan 10-20 detik.

## Selected Approach

Gunakan profiler live terstruktur di pipeline yang sudah ada, tampilkan ringkasannya di Render Queue, dan simpan snapshot terakhir sebagai JSON di folder output.

Pendekatan console-only ditolak karena data mudah hilang. Profiler GPU eksternal tidak dijadikan jalur utama karena tidak dapat menghubungkan aktivitas GPU dengan frame dan fase pipeline aplikasi.

## Metrics

Render worker mengirim cumulative metrics pada interval progress yang sudah ada:

- completed frame count dan elapsed render time;
- effective encoded FPS;
- overlay decode milliseconds;
- Canvas draw milliseconds;
- `CanvasSource.add()` wait milliseconds;
- positional writer wait milliseconds;
- encoder hardware preference yang diminta (`prefer-hardware` atau `no-preference`).

`prefer-hardware` selalu ditampilkan sebagai preference/request, bukan bukti encoder GPU benar-benar dipilih oleh WebView2.

Main thread menghitung nilai per-frame dan persentase waktu untuk menentukan label bottleneck terbesar. Pengukuran bersifat kumulatif agar hasil tetap stabil dan tidak tergantung pada satu frame.

## Data Flow

1. Worker memperbarui telemetry di sekitar overlay decode, `renderFrame`, `CanvasSource.add`, dan writer acknowledgement.
2. Setiap progress event membawa snapshot telemetry bersama frame count dan FPS.
3. `exportProjectVideo` meneruskan data sebagai bagian terstruktur dari `ExportProgress`.
4. `RenderSettings` menyimpan snapshot terbaru pada `RenderJob`, terpisah dari pesan status.
5. `RenderQueue` menampilkan satu ringkasan yang tidak terpotong: FPS, bottleneck, dan millisecond per frame untuk setiap fase.
6. Saat done, error, atau cancel, snapshot terbaru ditulis ke `<output-name>.render-profile.json` di output folder.

## Profile JSON

JSON berisi:

- schema version dan timestamp;
- status akhir;
- resolution, FPS, duration, dan total/completed frames;
- elapsed render time dan effective FPS;
- cumulative dan per-frame phase timings;
- hardware acceleration preference;
- bottleneck classification;
- error message bila ada.

JSON tidak menyimpan path sumber audio/video, isi media, atau data PCM.

## UI

Render Queue tetap memakai layout sekarang. Di bawah progress message ditambahkan baris monospace ringkas, misalnya:

```text
6.1 fps | bottleneck: encode 118 ms/f | draw 31 ms/f | overlay 12 ms/f | write 3 ms/f
```

Ringkasan tetap terlihat pada status done, error, dan cancelled sampai job dihapus atau queue dibersihkan.

## Performance Impact

Tidak ada frame tambahan dan tidak ada pembacaan pixel. Profiler hanya memanggil `performance.now()` pada batas fase yang sudah dieksekusi dan mengirim beberapa angka pada cadence progress yang sudah ada. Penulisan JSON terjadi sekali pada akhir/cancel/error dan berukuran beberapa kilobyte.

## Error Handling

- Kegagalan menulis JSON tidak boleh menggagalkan atau membatalkan video.
- Kesalahan persistence dicatat di console dan ringkasan UI tetap dipertahankan.
- Cancel memakai telemetry terakhir yang sudah diterima sebelum worker dihentikan.
- Jika belum ada frame selesai, profil tetap valid dengan nilai per-frame nol.

## Testing

- Protocol test memastikan progress worker membawa telemetry snapshot.
- Unit test memastikan klasifikasi bottleneck dan per-frame math benar, termasuk nol frame.
- Store/UI test atau pure formatter test memastikan diagnostics tidak tertimpa final status.
- Persistence test memastikan JSON tidak berisi media path dan nama file profile benar.
- Existing renderer parity tests tetap lulus.
- Production build, Rust tests, dan `git diff --check` wajib lulus.

## Success Criteria

Setelah render 10-20 detik lalu dibatalkan, Render Queue dan JSON menunjukkan effective FPS serta fase dominan. Data tersebut cukup untuk memilih satu optimasi berikutnya tanpa perlu menunggu render enam menit selesai.
