# Arsitektur Kontinu POS, versi pertama

Draf, 30 November 2026. Seluruhnya **usulan** (kecuali yang sudah disepakati di [konsep-pos.md](konsep-pos.md)). Belum ada kode, database, atau deploy. Pasangannya: [model-data-pos.md](model-data-pos.md).

## 1. Risiko yang harus dibuktikan dulu: cetak otomatis

ByteSuite mencetak dengan membuka tautan `rawbt:` dari halaman web. Menurut [dokumentasi Chrome](https://developer.chrome.com/docs/android/intents), Chrome Android tidak membuka aplikasi lain lewat intent bila tidak dipicu sentuhan pengguna. Akibatnya, tiket dapur untuk pesanan yang datang dari HP pelayan **mungkin tidak bisa tercetak sendiri**. Perilaku untuk tautan `rawbt:` pada perangkat dan printer ini belum diuji.

| Jalur | Cetak tanpa sentuhan | Catatan |
|---|---|---|
| A. Tautan `rawbt:` | Kemungkinan tidak | Sudah dipakai ByteSuite. Kasir menekan **Cetak** untuk tiap pesanan masuk |
| B. Server lokal di perangkat (WebSocket ke aplikasi cetak) | Mungkin | Dukungan RawBT di Android dan izin dari halaman HTTPS belum diperiksa |
| C. Web Bluetooth atau WebUSB langsung | Mungkin | Tergantung jenis sambungan H10 |
| D. Pembungkus aplikasi Android | Ya, paling andal | Menambah pekerjaan aplikasi native |

**Uji coba pertama sebelum apa pun dibangun:** halaman kecil di Android kasir dengan H10, mencoba A, B, C. Lulus bila 20 tiket yang dipicu dari perangkat lain tercetak tanpa sentuhan, tanpa hilang atau ganda. Bila tidak ada yang lulus, pilih antara tombol Cetak (A) atau pembungkus Android (D).

H10 adalah HP Android POS dengan printer bawaan (bukan printer Bluetooth/USB terpisah), sehingga jalur C tidak berlaku.

**Halaman uji jalur A (7 Desember 2026):** `/uji-cetak`, dibuka di H10 setelah masuk. Cetakan dibuat oleh `src/lib/printing/escpos.ts` (diadaptasi dari Agranusa: dokumen netral, byte ESC/POS, tautan `rawbt:base64,…` atau bentuk `intent:`). Tiga uji: (1) cetak dengan ketukan, (2) cetak tanpa ketukan setelah jeda 5/15/60 detik, (3) 20 tiket bernomor dari perangkat lain lewat Supabase Realtime. Catatan dari Agranusa: di sana jalur RawBT belum diuji di perangkat, dan peramban bisa menolak tautan aplikasi bila jeda sejak ketukan terlalu lama.

## 2. Susunan

| Bagian | Pilihan |
|---|---|
| Aplikasi | Satu aplikasi Next.js: kasir, pelayan, back office; admin Kontinu terpisah rute |
| Database dan login | Proyek Supabase baru, Postgres dengan RLS, region Singapura |
| Hosting | Vercel |
| Kasir dan pelayan | PWA (bisa dipasang di layar utama) |
| Aturan bisnis | Fungsi database dan server; klien hanya mengirim perintah |

Hitungan total, pajak, service, dan pembagian bill ditulis sebagai satu modul murni yang diuji, dipakai kasir saat offline dan dibandingkan ulang oleh server.

## 3. Kasir offline

- Layar aplikasi disimpan service worker, sehingga bisa dibuka tanpa internet.
- Menu, harga, pengaturan, meja, pesanan terbuka, dan antrean disimpan di IndexedDB.
- Tiap perubahan masuk **antrean** sebagai kejadian berurutan dengan UUID. Server menerima kejadian yang sama hanya sekali.
- Kejadian yang ditolak dipindah ke daftar **Perlu ditangani**, tidak dihapus. (Antrean ByteSuite saat ini membuang penjualan yang ditolak server.)
- Keluar akun atau sesi kedaluwarsa tidak menghapus antrean; kirim dilanjutkan setelah masuk lagi.
- Aplikasi meminta penyimpanan persisten.
- Antrean yang belum terkirim selalu terlihat.

**Batasan yang tersisa:** kalau data browser dihapus atau perangkat rusak sebelum terkirim, penjualan di antrean hilang. SOP outlet harus melarang menghapus data browser, dan layar memperingatkan bila antrean menua.

## 4. Pesanan dari HP pelayan

1. HP mengirim ke server.
2. Server menyimpan lalu memberi tahu kasir (Supabase Realtime), dengan pengecekan berkala sebagai cadangan.
3. Kasir menandai **diterima**, lalu mencetak.
4. HP pelayan menampilkan dua status terpisah: **diterima kasir** dan **tiket dicetak**.

Kasir mengirim tanda hidup berkala. Bila terlambat, HP pelayan menampilkan "Kasir tidak terhubung".

Aplikasi web yang berada di latar belakang atau layarnya mati bisa ditangguhkan Android. Perangkat kasir harus menampilkan aplikasi dengan layar menyala. Ini ikut diuji.

## 5. PIN manager saat offline

- Perangkat kasir menyimpan hash PIN beserta salt, bukan PIN asli.
- Salah berulang mengunci sementara.
- Server memeriksa ulang saat sinkron bahwa penyetuju memang berhak.
- Setiap persetujuan offline ditandai di laporan.

**Batasan:** PIN pendek bisa ditebak oleh orang yang menguasai perangkat dan paham teknis. Diusulkan 6 angka. Pencabutan hak baru berlaku setelah perangkat tersambung.

## 6. Keamanan dan pemisahan data

- RLS di semua tabel usaha; fungsi berhak penuh memeriksa pemanggil, usaha, outlet, dan peran.
- Perangkat kasir didaftarkan oleh manager atau pemilik dan bisa dicabut.
- Pendaftaran mandiri **dimatikan**; akun dibuat lewat undangan.
- Kunci service role hanya di server.
- File privat, path diawali usaha.
- Uji isolasi antar usaha jalan otomatis di setiap perubahan.

## 7. Lingkungan dan alur kerja

| Lingkungan | Dipakai untuk |
|---|---|
| Lokal | Supabase lokal, migrasi, uji otomatis |
| Uji | Proyek Supabase terpisah dan pratinjau Vercel |
| Produksi | Data pelanggan |

- Skema hanya berubah lewat file migrasi di repo.
- Tidak ada data pelanggan, ekspor, atau rahasia di repo.
- Pemulihan ke menit tertentu aktif sebelum data pelanggan pertama masuk (perlu paket berbayar; cek harga saat itu).

## 8. Pertanyaan terbuka

- H10 tersambung lewat Bluetooth atau USB? Merek lengkapnya apa?
- Perangkat kasir: tablet atau HP, versi Android berapa?
- Domain Kontinu belum ada; selama pengembangan cukup alamat Vercel.
- Mode masuk kasir dengan PIN pribadi: versi pertama atau nanti?
