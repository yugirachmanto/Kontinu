# Urutan kerja Kontinu POS

Draf, 30 November 2026. Satu tahap selesai bila kriterianya terbukti, baru lanjut. Mockup dilewati atas permintaan; layar dikoreksi langsung di aplikasi.

| Tahap | Isi | Selesai bila |
|---|---|---|
| 1. Fondasi (selesai di komputer lokal, 30 November 2026) | Kerangka aplikasi, token desain, modul hitung, skema inti, uji isolasi | Uji dan build lulus |
| 2. Core (uji isolasi lulus di Supabase sungguhan, 7 Desember 2026) | Proyek Supabase, login, undangan, usaha, outlet, peran, menu, meja, pengaturan, kanal online, perangkat | Pemilik mengisi menu; uji isolasi lulus di Supabase sungguhan |
| 3. Uji cetak | H10 di Android kasir | Cara cetak dipilih (arsitektur bagian 1). Wajib sebelum tahap 4 |
| 4. Jual bayar di depan | Shift, jual, bayar, cetak, riwayat | Satu hari dicoba di perangkat nyata, kas cocok |
| 5. Offline | Antrean, daftar perlu ditangani | Internet diputus; tidak ada yang hilang atau ganda |
| 6. Meja dan pelayan | Pesanan terbuka, pindah, gabung, pisah bill, pesanan dari HP | Kriteria 4 di konsep lulus |
| 7. Koreksi dan tutup hari | Void, refund, PIN, tutup shift, Settlement, laporan | Semua kriteria di konsep lulus |

## Uji isolasi di Supabase sungguhan

Diulang setiap ada tabel atau fungsi baru, sebelum data pelanggan masuk:

- `tests/live/isolation.sql`: jalankan seluruh isinya di SQL editor Supabase. Membuat dua usaha dan enam pengguna uji di dalam transaksi yang dibatalkan, jadi tidak ada yang tersimpan. Semua baris harus `pass = true`, termasuk pemeriksaan bahwa daftar uji mencakup semua tabel.
- `node tests/live/anon-api.mjs`: memanggil API Supabase tanpa login dengan kunci publik dari `.env.local`. Semua tabel dan fungsi harus ditolak.
