# Konsep Kontinu POS, versi pertama

Draf, 30 November 2026. Belum diperiksa.

Tanda: **[Disepakati]** sudah dikonfirmasi. **[Usulan]** belum dikonfirmasi.

## 1. Sasaran

**[Usulan]** Versi pertama selesai bila satu outlet bisa buka, berjualan seharian termasuk saat internet putus, lalu tutup dengan uang yang cocok.

## 2. Outlet pertama [Disepakati]

- Melayani dua pola: bayar di depan, dan makan dulu bayar belakangan.
- Satu perangkat kasir Android, satu printer. Tiket dapur keluar di printer yang sama dengan struk.
- Pelayan mencatat pesanan dari HP.
- Gabung meja dan pisah bill sering terjadi.
- Printer H10, kertas 58 mm.
- Ada pesanan bawa pulang dan online, dengan nomor antrean.

## 3. Cakupan

### Wajib [Usulan, kecuali gabung meja dan pisah bill yang disepakati]

| Bagian | Isi |
|---|---|
| Buka dan tutup | Shift, modal awal, hitung kas, selisih |
| Jual | Menu per kategori, pilihan tambahan (ukuran, less sugar, topping), catatan, diskon |
| Meja | Daftar dan status meja, pesanan terbuka, tambah item, pindah meja, gabung meja, tagihan sementara |
| Bayar | Tunai, QRIS statis, transfer atau kartu (dicatat manual), bayar campur, pisah bill |
| Perhitungan | Pajak, service charge, diskon, pembulatan, masing-masing disimpan terpisah |
| Cetak | Struk pelanggan dan tiket dapur |
| Koreksi | Batal item yang sudah ke dapur, void, refund; dengan izin dan alasan |
| Offline | Antrean selalu terlihat; penjualan yang gagal terkirim tidak pernah terhapus |
| Settlement | Tutup hari oleh manager; ditolak selama masih ada pesanan terbuka |
| Jenis pesanan | Makan di tempat, bawa pulang, online; nomor antrean |
| Back office | Menu, pilihan tambahan, harga, outlet, meja, pengguna, perangkat, pengaturan (bagian 4a), laporan penjualan |

### Ditunda [Usulan]

Layar dapur (KDS), printer dapur terpisah, layar pelanggan, struk lewat WhatsApp atau email, QRIS dinamis atau payment gateway, potong stok dari resep, promo dan data pelanggan, lebih dari satu kasir per outlet, cetak otomatis dari PC, kasir di iPad, pencatatan uang keluar atau masuk laci di luar penjualan (outlet pertama tidak memerlukannya).

## 4. Pesanan dan pembayaran

**[Usulan]** Pesanan dan pembayaran dicatat terpisah, sehingga kedua pola jual memakai model yang sama.

- Bayar di depan: pesanan dibuat, langsung dibayar, tiket dapur keluar.
- Bayar belakangan: pesanan dibuka di meja, tiket dapur keluar per tambahan, pembayaran menyusul.
- Pola bawaan diatur per outlet.
- Urutan bangun: bayar di depan sampai terbukti, lalu meja.

## 4a. Pengaturan per outlet

**[Disepakati]** Berikut ini diatur lewat pengaturan, bukan ditanam di kode:

- Perangkat (daftar dan pengelolaannya).
- Meja (daftar dan pengelolaannya).
- Tarif pajak dan service charge.
- Jenis pesanan bawa pulang dan online, beserta nomor antrean.

**[Usulan]** rincian pengaturannya:

- Pajak dan service: aktif atau tidak, tarif, harga menu sudah termasuk atau belum, service ikut dikenai pajak atau tidak, pembulatan.
- Perubahan tarif hanya berlaku untuk pesanan baru; transaksi menyimpan tarif saat itu.
- Jenis pesanan: aktif atau tidak, perlu nomor antrean atau tidak, kena service charge atau tidak.
- Nomor antrean mulai dari 1 tiap tanggal bisnis, diberikan oleh perangkat kasir sehingga tetap jalan saat offline, dan tercetak di struk serta tiket dapur.
- Pesanan online dimasukkan manual oleh kasir; belum ada integrasi dengan aplikasi pesan antar.

### Harga per kanal online

- **[Disepakati]** Gabungan: tiap kanal punya persentase kenaikan, tiap menu boleh punya harga khusus per kanal. Harga khusus diisi, pakai itu; kosong, pakai persentase.
- **[Usulan]** Hasil persentase dibulatkan ke atas; kelipatannya (misalnya Rp500) diatur. Harga khusus tidak dibulatkan.
- **[Usulan]** Kasir memilih kanal lalu mengisi nomor pesanan dari aplikasi. Tiket dapur memuat nomor antrean dan nama kanal.
- **[Usulan]** Pembayaran dicatat "dibayar lewat kanal" dan tidak masuk hitungan kas laci.
- **[Usulan]** Komisi platform dan pencairan tidak dihitung di POS; dicocokkan nanti di Accounting.

### Hari bisnis

**[Disepakati]** Hari bisnis berganti pukul 00.00 waktu outlet. Nomor antrean mengikuti pergantian ini.

## 5. Perangkat, cetak, dan offline

### Online [Usulan]

1. Pelayan mengirim pesanan dari HP.
2. Server menyimpan pesanan.
3. Perangkat kasir menerima dan mencetak tiket dapur. Hanya kasir yang mencetak.
4. HP pelayan menampilkan "Sudah diterima kasir".

### Tanpa internet

- **[Disepakati]** Saat offline, cukup perangkat kasir yang dipakai. Tidak ada sinkron lokal antar perangkat.
- **[Usulan]** HP pelayan offline: pesanan menjadi draf bertanda "belum terkirim" dan tidak otomatis masuk dapur belakangan, supaya tidak dimasak dua kali.
- **[Usulan]** HP pelayan online tetapi kasir tidak terhubung: HP diberi tahu, pesanan tidak dianggap masuk.
- **[Usulan]** Kasir selalu menyimpan salinan semua pesanan terbuka, sehingga tetap bisa ditambah, digabung, dipisah, dan ditagih.
- Pesanan pelayan yang belum sampai ke kasir tidak ada di salinan itu.
- Penjualan offline menyimpan waktu dan harga saat transaksi.

## 6. Gabung meja dan pisah bill

### Gabung meja

- **[Disepakati]** Tersedia di versi pertama.
- **[Usulan]** Dua pesanan terbuka menjadi satu bill. Tiket dapur lama tidak dicetak ulang. Meja asal dan pelaku tercatat.

### Pisah bill

**[Disepakati]** Tiga cara tersedia: per item, bagi rata, nominal bebas.

**[Usulan]** aturan hitungnya:

- Jumlah semua bill pecahan sama persis dengan bill asal.
- Pajak, service, dan diskon dibagi mengikuti nilai item. Sisa pembulatan dibebankan ke satu bill.
- Mode per item memisah per baris atau jumlah item; satu porsi tidak dipecah.
- Meja selesai setelah semua bill lunas.

## 7. Peran dan izin [Disepakati]

Bawaan, bisa diubah per usaha.

| Aksi | Pelayan | Kasir | Manager |
|---|---|---|---|
| Buat dan tambah pesanan | Ya | Ya | Ya |
| Pindah atau gabung meja | Ya | Ya | Ya |
| Terima pembayaran, pisah bill | Tidak | Ya | Ya |
| Buka dan tutup shift | Tidak | Ya | Ya |
| Diskon | Tidak | PIN manager | Ya |
| Batalkan item yang sudah ke dapur | Tidak | PIN manager | Ya |
| Void atau refund | Tidak | PIN manager | Ya |
| Settlement | Tidak | Tidak | Ya |
| Ubah menu dan harga | Tidak | Tidak | Ya |

PIN manager harus bisa dipakai saat offline. Cara menyimpan dan memeriksanya masih harus dirancang. Siapa yang menyetujui selalu tercatat.

## 8. Aturan yang tidak boleh dilanggar

- Uang disimpan sebagai bilangan bulat rupiah.
- Tanggal bisnis memakai zona waktu outlet.
- Dokumen terposting tidak diedit; koreksi lewat dokumen pembalik.
- Server memvalidasi jumlah item (positif) dan menolak menu tanpa harga.
- Pengguna tidak bisa mengubah keanggotaan, peran, atau langganannya sendiri.
- Setiap fungsi database berhak penuh memeriksa pemanggil, usaha, dan peran.
- Data antar usaha terpisah, diuji otomatis sejak awal, dan ada jejak audit.
- Data disimpan lengkap untuk Accounting: pajak, service, metode bayar, diskon, void, tanggal operasional, kategori menu.

## 9. Kriteria selesai [Usulan]

Dicoba di perangkat Android dan printer sungguhan:

1. Satu hari penuh: buka shift, jual dengan kedua pola, tutup shift, Settlement; kas dan laporan cocok.
2. Internet diputus di tengah pelayanan: kasir tetap menjual, menagih meja terbuka, dan mencetak.
3. Internet tersambung lagi: semua transaksi terkirim tepat satu kali, tidak ada yang hilang atau ganda.
4. Ketiga cara pisah bill dan gabung meja menghasilkan jumlah yang sama persis dengan bill asal.
5. Aksi yang butuh izin ditolak server untuk peran yang tidak berhak.
6. Usaha lain tidak bisa membaca atau mengubah data outlet ini (uji otomatis).

## 10. Pertanyaan terbuka

- Printer H10: cara sambungnya (Bluetooth atau USB) dan apakah bisa dipakai lewat RawBT. Harus diuji dengan unitnya.
- Pesanan online cukup dimasukkan manual untuk versi pertama? (diusulkan: ya)
