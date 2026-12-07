# design.md: Kontinu POS

Draf, 30 November 2026. Sumber merek: [Kontinu — Brand Identity](https://claude.ai/artifact/QpVnd4fLvtKvKGWES9byu6) (token, logo, huruf). Bila nilai di sini berbeda dari sumber, sumber yang berlaku. Penerapan pada POS (bagian 3 ke bawah) adalah **usulan**. Alur layar: [alur-layar-pos.md](alur-layar-pos.md).

## 1. Prinsip dari merek

1. **Rapi seperti buku besar:** grid, tabel, garis tipis, ruang kosong, sudut tegas.
2. **Satu node hijau:** satu penekanan hijau per layar, yaitu aksi utama.
3. **Angka itu istimewa:** semua uang dan nomor memakai huruf mono, rata kanan.
4. Tanpa gradien. Bayangan hanya untuk panel melayang; selain itu pakai garis.
5. Pola Langkah tidak dipakai di layar kerja.

## 2. Token

### Warna (tema terang)

| Token | Nilai | Pakai di POS |
|---|---|---|
| `surface-100` | #F7F6F0 | Latar halaman |
| `surface-200` | #FFFFFF | Kartu, panel, tabel |
| `surface-300` | #E6EFDD | Baris terpilih, blok catatan |
| `line` | #D5DBCB | Garis pemisah |
| `ink` | #101A14 | Teks utama |
| `ink-muted` | #4B584E | Teks pendukung |
| `brand` | #2A7A2B | Tombol utama, penanda aktif, lunas |
| `brand-strong` | #1F5F22 | Ditekan, teks hijau kecil |
| `on-brand` | #FFFFFF | Teks di atas `brand` |
| `amber` | #D9981E | Penanda kecil: offline, belum terkirim. Bukan warna teks |
| `error` | #B3261E | Hapus, void, gagal, selisih |

Tema gelap tersedia di sumber. **Versi pertama hanya tema terang.**

### Huruf

- **Inter** untuk teks (diputuskan 7 Desember 2026, disamakan dengan ByteSuite; menggantikan Plus Jakarta Sans), ukuran dasar 14 px; **JetBrains Mono** untuk angka. Keduanya berlisensi SIL OFL dan disimpan bersama aplikasi agar jalan offline.
- Back office: sidebar bergrup yang bisa diciutkan (pola ByteSuite), ikon Lucide. Aksi baris dan bagian berupa tombol ikon dengan tooltip saat diarahkan mouse atau difokus; aksi utama halaman tetap ikon + teks.

| Gaya | Ukuran / tinggi baris | Pakai |
|---|---|---|
| `h1` | 28/34, 700 | Judul layar tablet |
| `h2` | 22/28, 700 | Judul layar ponsel |
| `h3` | 18/26, 600 | Judul kelompok |
| `body` | 15/24, 400 | Isi |
| `small` | 13/20, 500 | Keterangan |
| `label` | 12/16, 600, kapital | Judul kolom |
| `num-lg` | 32/36, mono | Total, kembalian |
| `num` | 15/24, mono | Harga, jumlah |

### Jarak dan sudut

Jarak: 4, 8, 12, 16, 24, 32, 48, 64 px. Sudut: 0 (tabel, blok warna), 2 (tag, kolom isian), 4 (tombol, kartu), 8 (panel besar).

## 3. Sentuhan dan tata letak

- Target sentuh minimal 48 × 48 px; tombol utama tinggi 56 px.
- Jarak minimal 8 px antar target; aksi hapus dijauhkan dari aksi utama.
- Tidak ada aksi yang hanya bisa lewat geser, tahan, atau arahkan kursor.

| Lebar | Tata letak kasir |
|---|---|
| < 600 px | Satu kolom; keranjang jadi lembar bawah; navigasi lima tombol |
| 600–1023 px | Menu di kiri, keranjang di kanan |
| ≥ 1024 px | Navigasi samping, menu, keranjang; back office memakai tabel |

Di layar Jual, navigasi bawah diganti bilah total dan **Bayar**.

## 4. Komponen

| Komponen | Aturan |
|---|---|
| Tombol utama | Isi `brand`, satu per layar |
| Tombol kedua | Garis `line`, teks `ink` |
| Tombol berbahaya | Teks atau garis `error`; isi `error` hanya di konfirmasi |
| Kartu menu | Nama dan harga; tanpa foto di versi pertama; "Belum ada harga" atau "Habis" tidak bisa diketuk |
| Baris keranjang | Nama, pilihan, catatan, tombol − jumlah +, subtotal rata kanan |
| Meja | Nomor besar, status dalam kata, total, lama terbuka |
| Papan angka | Tombol angka besar; **Uang pas** dan pecahan umum |
| PIN | 6 angka, menyebut aksi yang sedang disetujui |
| Lembar bawah | Pilihan menu dan keranjang di ponsel |
| Konfirmasi | Menyebut akibatnya, misalnya "Void transaksi Rp 45.000" |

## 5. Status

Status selalu memakai **kata dan ikon**, tidak warna saja.

| Status | Tampilan |
|---|---|
| Tersambung | Teks kecil `ink-muted` |
| Offline, antrean n | Pita `amber` dengan teks `ink` |
| Draf, belum terkirim | Tag bergaris `amber`, teks `ink` |
| Diterima kasir, tiket dicetak, lunas | Tag `brand` |
| Gagal, perlu ditangani | Tag atau pita `error` |

## 6. Bahasa

- Bahasa Indonesia, sapaan **Anda**, kalimat pendek dan spesifik.
- Uang: `Rp 12.480.000`. Tanggal: `15 Desember 2026`. Jam: `00.30`.
- Pesan gagal menyebut apa yang terjadi dan langkah berikutnya: "Tiket belum tercetak. Periksa printer, lalu coba lagi."
- **Huruf besar tiap kata** (Title Case) untuk judul halaman, judul bagian, tab, menu sidebar, tombol, tooltip, judul panel, label isian, judul kolom tabel, dan tag: "Pajak & Service", "Contoh Hitungan", "Tambah Menu". Kata depan dan kata sambung tetap kecil kecuali di awal: *di, ke, dari, dan, yang, untuk, atau, per, dengan, pada, sampai* ("Harga di Outlet Ini", "Pengecualian per Orang").
- Kalimat (petunjuk, penjelasan, pesan, isi tabel) tetap huruf besar hanya di awal kalimat.

## 7. Logo

- Aplikasi memakai `kontinu-logo-short.svg` (tanpa deskriptor) dan `kontinu-mark.svg` untuk ikon.
- Logo hanya di halaman masuk, ikon aplikasi, dan back office; tidak di layar Jual.
- Struk memakai identitas outlet pelanggan, bukan logo Kontinu.

## 8. Belum diputuskan

- Sudah diputuskan: Kontinu satu merek untuk jasa akuntansi dan produk software. Usulan penerapan: produk bernama **Kontinu POS** atau **Kontinu ERP** tanpa deskriptor; deskriptor "Financial, Accounting & Tax Agency" tetap untuk jasa.
- Arah logo B direkomendasikan di sumber, belum disepakati.
- Kode warna hijau diperkirakan dari gambar, belum dari berkas resmi.
- Ketersediaan nama dan merek belum diperiksa.
- Mockup layar belum dibuat; menurut prinsip kerja, mockup disetujui sebelum layar dibangun.
