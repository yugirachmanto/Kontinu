# Alur layar Kontinu POS, versi pertama

Draf, 30 November 2026. Seluruhnya **usulan**, diturunkan dari [konsep-pos.md](konsep-pos.md) dan [arsitektur-pos.md](arsitektur-pos.md). Belum ada layar atau kode. Tampilan (warna, jarak, komponen) dibahas di `design.md`.

## 1. Tombol bawah per peran

Tombol tengah adalah aksi utama. Di layar Jual, navigasi diganti bilah total dan **Bayar**.

| Peran | 1 | 2 | Tengah | 4 | 5 |
|---|---|---|---|---|---|
| Kasir | Beranda | Pesanan | **Jual** | Riwayat | Shift |
| Pelayan | Beranda | Meja | **Pesanan baru** | Pesanan | Menu |
| Manager, pemilik | Beranda | Penjualan | **Settlement** | Riwayat | Kelola |

Beda dari rencana lengkap: **Klaim, Stok, Tugas, dan Persetujuan** tidak dipakai karena fiturnya belum ada di versi pertama. Persetujuan dilakukan dengan PIN di perangkat kasir, bukan dari jauh.

## 2. Selalu terlihat

- Nama outlet, pengguna, dan status shift.
- Status sambungan: **Tersambung** atau **Offline**.
- Di kasir: jumlah antrean belum terkirim dan daftar **Perlu ditangani**.
- Status printer, dan tiket yang belum tercetak.

## 3. Kasir: buka shift sampai struk

| Layar | Isi dan aksi | Berikutnya |
|---|---|---|
| Masuk | Email dan sandi; pilih usaha dan outlet bila lebih dari satu | Buka shift |
| Buka shift | Modal awal | Jual |
| Jual | Jenis pesanan (di tempat, bawa pulang, online), kategori, cari, menu, keranjang | Pilihan, Bayar, atau Simpan ke meja |
| Pilihan menu | Pilihan tambahan, jumlah, catatan | Jual |
| Bayar | Total dan rinciannya, diskon, metode, uang diterima, bayar campur, pisah bill | Selesai |
| Selesai | Kembalian, nomor antrean, cetak ulang, **Pesanan baru** | Jual |

Penjualan tunai satu menu tanpa pilihan: **ketuk menu → Bayar → Uang pas → selesai.**

- Bawa pulang: nomor antrean tampil di layar Selesai.
- Online: pilih kanal, isi nomor pesanan aplikasi, harga menyesuaikan, metode terisi "dibayar lewat kanal".
- Mengganti kanal saat keranjang berisi: harga dihitung ulang dan kasir diberi tahu.

## 4. Meja

| Layar | Isi dan aksi |
|---|---|
| Daftar meja | Tab **Meja** di kasir (muncul bila outlet punya meja), per area: kosong atau terisi, total sementara, lama terbuka, tanda Belum Dikirim. Ketuk meja kosong untuk membukanya |
| Pesanan meja | Item **Terkirim** (terkunci, tidak bisa dihapus) dan **Belum Dikirim**, tambah item, **Kirim ke Dapur**, total sementara, bayar. Bayar baru bisa setelah semua item dikirim. Diskon dan compliment hanya pada item terkirim. **Tutup Meja** hanya untuk meja yang belum pernah dikirim ke dapur. Tanpa internet: kiriman masuk antrean dan tiket tetap dicetak |
| Tiket dapur | Dicetak lewat RawBT saat Kirim ke Dapur, hanya item baru, tanpa harga. Selama printer belum pasti jalan, setiap tiket bertanda **Belum Tercetak** sampai kasir menekan Sudah Tercetak; tombol Cetak untuk mencoba lagi |
| Pindah meja | Pilih meja kosong |
| Gabung meja | Pilih meja terisi, lihat ringkasan, konfirmasi. Ditolak bila sudah ada pembayaran |
| Pisah bill | Pilih cara: per item, bagi rata, nominal bebas |
| Pisah per item | Pindahkan jumlah item ke bill 2, 3, dan seterusnya; total tiap bill langsung terlihat |
| Bagi rata | Jumlah orang; tiap pembayaran mengurangi sisa |
| Nominal bebas | Isi jumlah dan metode; ulangi sampai sisa nol |

## 5. Pesanan masuk dari pelayan (di kasir)

1. Penanda angka dan bunyi di tombol **Pesanan**.
2. Layar menampilkan meja, pelayan, dan item.
3. Kasir menekan **Terima dan cetak**.
4. Bila cetak gagal, pesanan tetap diterima dengan tanda **Belum tercetak** dan tombol coba lagi.

## 6. Pelayan

| Layar | Isi dan aksi |
|---|---|
| Meja | Pilih meja |
| Pesanan baru | Menu, pilihan, catatan, **Kirim** |
| Pesanan | Status: **Draf**, **Mengirim**, **Diterima kasir**, **Tiket dicetak** |
| Menu | Daftar dan ketersediaan |

- Offline atau kasir tidak terhubung: banner **"Bawa pesanan ke kasir"**, tombol Kirim tidak aktif, draf tersimpan.
- Setelah tersambung, draf tidak terkirim sendiri; pelayan memilih kirim atau hapus.
- Pelayan tidak melihat tombol bayar, diskon, atau batal.

## 7. Persetujuan dan koreksi

| Aksi | Alur |
|---|---|
| Diskon | Pilih jenis dan nilai → alasan → PIN manager |
| Batal item sudah ke dapur | Pilih item dan jumlah → alasan → PIN → tiket batal ke dapur |
| Void | Dari Riwayat → alasan → PIN |
| Refund | Dari Riwayat → jumlah dan metode → alasan → PIN → bukti refund |

Manager yang masuk dengan akunnya sendiri tidak diminta PIN. Kasir tanpa hak melihat tombol bertanda gembok.

**Batas void dan refund [Disepakati]:**
- Sebelum Settlement: transaksi bisa di-void; tidak dihitung di total hari itu, tetapi tetap tercatat.
- Sesudah Settlement: hari terkunci, void ditolak. Void tablet yang terkirim susulan tetap diterima dan ditandai.
- Bila perlu koreksi, pemilik (izin Buka Ulang Hari) membuka ulang hari itu dengan alasan, lalu void dari back office dan Settlement lagi. Settlement ulang menjadi versi baru; versi lama tetap tersimpan. [Diputuskan 8 Desember 2026, menggantikan "sesudah Settlement hanya refund"]

## 8. Tutup shift dan Settlement

**Tutup shift:** kasir menghitung uang dan mengisinya → baru sistem menampilkan kas seharusnya dan selisih → catatan → cetak laporan shift.

**Settlement (manager, back office → Operasional → Settlement):**
1. Pilih outlet dan hari bisnis. Bawaan: hari tertua yang belum di-Settlement atau sedang dibuka ulang.
2. Daftar syarat, tiap baris bertanda Beres, Perhatikan, atau Menghalangi:
   - Semua shift ditutup (menghalangi). Shift ditutup dari tablet.
   - Tidak ada meja terbuka (menghalangi). Meja yang terbuka dibayar dulu di tablet.
   - Antrean perangkat terkirim. Tablet yang masih melaporkan kiriman menunggu menghalangi. Tablet yang belum melapor sejak shift terakhirnya ditutup perlu centang konfirmasi.
   - Kas sesuai. Bila ada selisih, catatan selisih wajib diisi.
3. Ringkasan sementara: struk, penjualan bersih, total tagihan (layanan dan pajak), diterima, dikembalikan, selisih kas; per metode bayar; per jenis pesanan dan kanal; shift dan kas; void per alasan; compliment dengan HPP; daftar Perlu Diperiksa (Selisih Harga, persetujuan, Bentrok, void setelah Settlement, kiriman ditolak).
4. Settlement → konfirmasi (catatan selisih dan centang bila perlu). Hari terkunci; shift berikutnya membuka hari bisnis baru.
5. Riwayat Settlement: setiap versi dengan waktu, pelaku, catatan, dan buka ulang beserta alasannya.

**Buka Ulang Hari (pemilik):** tombol di halaman Settlement, hanya untuk hari terakhir yang sudah di-Settlement di outlet itu, paling lama 7 hari ke belakang, alasan wajib. Selama dibuka ulang, void back office boleh di halaman Penjualan; penjualan baru tetap masuk hari berjalan.

**Buka Ulang Hari dari kasir:** bila hari bisnis hari ini sudah di-Settlement (misalnya Settlement lewat tengah malam), layar Buka Shift menampilkan pemberitahuan dan tombol Buka Ulang Hari dengan alasan wajib, untuk pengguna berizin Settlement. Hari itu terbuka lagi, shift baru bisa dibuka, dan Settlement berikutnya menjadi versi baru. Pengguna lain diminta memanggil yang berizin Settlement.

Tablet melaporkan isi antreannya ke server setiap selesai mengirim selama tersambung (saat berubah, atau paling lama tiap 3 menit), sehingga daftar syarat tahu antrean mana yang sudah kosong.

Karena hari berganti pukul 00.00, Settlement boleh dilakukan keesokan harinya.

## 9. Back office (Kelola)

| Bagian | Isi |
|---|---|
| Menu | Kategori, menu, pilihan tambahan, harga per outlet, tersedia atau habis |
| Kanal online | Persentase, pembulatan, harga khusus per menu |
| Meja | Tambah, ubah nama, nonaktifkan |
| Perangkat | Daftarkan, tandai kasir utama, cabut, uji cetak |
| Pengaturan | Pajak, service, pembulatan, jenis pesanan, nomor antrean, metode bayar |
| Pengguna | Undang, peran, outlet, izin, PIN |
| Laporan | Penjualan per hari, menu, metode, jenis pesanan, kanal; shift; void dan refund |

Admin Kontinu (membuat usaha dan mengundang pemilik) dibahas bersama urutan kerja.

## 10. Keadaan gagal

| Keadaan | Yang tampil |
|---|---|
| Internet putus di kasir | Penanda Offline; jual tetap jalan |
| Kiriman ditolak server | Masuk **Perlu ditangani** dengan alasannya; tidak hilang |
| Printer tidak menjawab | Transaksi tetap tersimpan; cetak ulang tersedia |
| Menu tanpa harga | Tidak bisa dipilih, bertanda "Belum ada harga" |
| Login offline | Pengguna yang sudah masuk tetap bisa bekerja; login baru butuh internet |

Karena login baru butuh internet, kasir sebaiknya tidak keluar akun saat offline.

## 11. Pertanyaan terbuka

- Menu "habis" bisa diubah kasir, atau hanya manager?
- Ganti kasir di perangkat yang sama saat offline: perlu PIN pribadi di versi pertama?
