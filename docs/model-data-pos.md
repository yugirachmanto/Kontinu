# Model data Kontinu POS, versi pertama

Draf, 30 November 2026. Seluruhnya **usulan**, diturunkan dari [konsep-pos.md](konsep-pos.md). Belum ada database atau kode. Nama tabel dalam bahasa Inggris.

## 1. Gambaran

```mermaid
erDiagram
    businesses ||--o{ outlets : punya
    businesses ||--o{ memberships : anggota
    outlets ||--o{ devices : perangkat
    outlets ||--o{ dining_tables : meja
    outlets ||--o{ business_days : hari
    business_days ||--o{ shifts : shift
    business_days ||--o{ orders : pesanan
    orders ||--o{ order_items : isi
    orders ||--o{ bills : tagihan
    bills ||--o{ bill_lines : baris
    order_items ||--o{ bill_lines : dialokasikan
    bills ||--o{ payments : dibayar
    payments ||--o{ refunds : dikembalikan
```

Inti rancangan: **pesanan** (apa yang diminta) terpisah dari **bill** (apa yang ditagih) dan **pembayaran** (uang yang diterima).

## 2. Usaha, orang, dan izin

| Tabel | Isi |
|---|---|
| `businesses` | Usaha (pelanggan Kontinu) |
| `outlets` | Outlet, zona waktu, jam ganti hari, kode outlet, mode POS (`pos_mode`: `full` Mode Lengkap atau `simple` Mode Sederhana; hanya super admin lewat `admin_set_pos_mode`, tahap M1; outlet baru hanya lewat `admin_add_outlet` atau `admin_register_business`, tahap O1, hak insert pengguna dicabut; `receipt_printer_ip` dan `stations.printer_ip`: printer LAN Mode Lengkap, tahap K2, hanya diubah lewat `set_outlet_printers`) |
| `profiles` | Satu orang satu akun |
| `memberships` | Orang, usaha, peran (pemilik, manager, kasir, pelayan) |
| `membership_outlets` | Outlet yang boleh diakses |
| `role_permissions` | Perubahan izin bawaan per peran, per usaha |
| `member_permissions` | Pengecualian izin per orang; mengalahkan aturan peran |
| `approver_pins` | PIN persetujuan 6 angka per orang per usaha, diatur sendiri di back office (PIN Persetujuan). Hanya hash PBKDF2-SHA256 dengan garam; hash tidak terbaca lewat tabel. Tablet kasir mengambilnya lewat `device_approvers` (hanya penyetuju yang berizin Beri Diskon, Beri Compliment, atau Void Penjualan dan boleh mengakses outlet itu) untuk memeriksa PIN tanpa internet. Salah 5 kali mengunci 5 menit di tablet. Server memeriksa ulang izin penyetuju saat transaksi terkirim |
| `devices` | Perangkat kasir per outlet (HP pelayan tidak didaftarkan): nomor K1, K2, … yang tidak dipakai ulang, nama, satu kasir utama per outlet, hash token, waktu dipasang dan dicabut. Dicabut, bukan dihapus, setelah pernah dipasang |
| `device_pair_codes` | Kode pasang 6 karakter per perangkat yang belum dipasang, berlaku 15 menit; hanya terbaca oleh pemegang izin Kelola Perangkat |
| `subscriptions` | Produk yang aktif per usaha |

Peran **pemilik** diusulkan memiliki semua izin manager.

## 3. Menu, harga, dan pengaturan

| Tabel | Isi |
|---|---|
| `menu_categories`, `menu_items` | Menu per usaha; tiap menu wajib berkategori dan punya harga dasar. Kategori hanya bisa dihapus selama kosong; menu hanya dinonaktifkan |
| `modifier_groups`, `modifiers` | Pilihan tambahan: wajib atau tidak, minimal dan maksimal pilih, tambahan harga |
| `item_modifier_groups` | Menu mana memakai pilihan mana |
| `menu_costs` | **Tidak dipakai sejak Tahap S1** (keputusan 16 Desember nomor 4: HPP hanya dari BoM dan Moving Average bila Inventory aktif). Dulu HPP manual per menu. Tabel dan datanya dibiarkan untuk riwayat; `record_sale` tidak lagi menyalinnya ke `order_items.unit_cost` atau compliment, dan mengubahnya hanya bisa bila Inventory aktif |
| `compliment_types` | Jenis compliment per usaha; bawaan Officer Compliment dan Marketing Compliment. Nama unik, hanya dinonaktifkan. Diatur dengan izin Atur Pajak & Service |
| `outlet_menu_items` | Harga khusus (kosong = ikut harga dasar) dan dijual atau tidak, per outlet |
| `sales_channels` | Kanal online per usaha (GoFood, GrabFood, ShopeeFood disiapkan), persentase kenaikan dari harga outlet, kelipatan pembulatan ke atas. Tidak bisa dihapus selama aktif di outlet |
| `outlet_sales_channels` | Kanal mana yang aktif di outlet mana |
| `channel_item_prices` | Harga khusus per menu per kanal (opsional) |
| `table_areas` | Area meja per outlet; bawaan Indoor dan Outdoor; tidak bisa dihapus selama berisi meja |
| `dining_tables` | Meja per outlet, wajib di satu area outlet yang sama |
| `order_type_settings` | Tiga baris per outlet, dibuat otomatis: makan di tempat, bawa pulang, online; aktif, nomor antrean, kena service. Minimal satu aktif. Diatur dengan izin atur pajak & service |
| `charge_settings` | Satu baris per outlet, dibuat otomatis: pajak, service, termasuk harga atau belum, service dipajaki atau tidak, pembulatan tunai (selalu ke bawah, hanya untuk bayar tunai; total struk tidak dibulatkan), batas diskon tanpa persetujuan dalam persen (`discount_free_bps`, bawaan 0) |
| `receipt_settings` | Satu baris per outlet, dibuat otomatis: kepala dan kaki struk pelanggan. Alamat (paling banyak 160 karakter, boleh beberapa baris), telepon, NPWP (`tax_id`), teks penutup (kosong berarti "Terima kasih"), dan logo. Logo disimpan sudah jadi raster hitam-putih siap cetak (base64, 1 bit per titik, sama dengan data ESC/POS GS v 0; lebar kelipatan 8 sampai 384 titik, tinggi sampai 240), diubah dari gambar asli di browser saat diunggah. Dibaca semua yang boleh mengakses outlet; diubah dengan izin Atur Struk (`manage_receipt`; bawaan pemilik dan manager). Tablet menyimpannya di salinan offline |
| `seatings` | Tempat duduk: status meja terpisah dari tagihan. Satu tempat duduk aktif per meja; status Terisi (`occupied`), Perlu Dibersihkan (`cleaning`), atau selesai (`done`, meja Kosong). Pesanan meja membuat atau bergabung ke tempat duduk saat dibuka di server dan tetap Terisi setelah dibayar sampai Pelanggan Pulang. Pesanan langsung Makan di Tempat dipasangkan lewat `orders.seating_id` saat bayar (meja pilihan kasir) atau sesudahnya (`seat_order`); yang belum punya meja tampil di daftar Belum Dapat Meja selama hari bisnisnya terbuka. Hanya dibaca langsung; diubah lewat `seat_order`, `leave_table`, `table_ready` dengan izin Atur Tempat Duduk (`manage_seating`; bawaan pemilik, manager, kasir, pelayan). Kiriman tablet tidak pernah ditolak karena status meja. Meja yang digabung menunjuk tempat duduk meja utamanya (`linked_to`): satu rombongan, dikosongkan bersama saat Pelanggan Pulang |
| `payment_methods` | Metode bayar per usaha: nama dan jenis (tunai, QRIS, transfer, kartu, lainnya, lewat kanal). Tunai dan Lewat Kanal dibuat otomatis, satu per usaha, tidak bisa dihapus; hanya tunai yang masuk kas laci. Jenis tidak bisa diubah. Diatur dengan izin Atur Pajak & Service |
| `outlet_payment_methods` | Metode non-sistem yang aktif di outlet. Outlet baru langsung mengaktifkan semuanya. Metode yang masih aktif di outlet mana pun tidak bisa dihapus |

## 4. Transaksi

| Tabel | Isi penting |
|---|---|
| `business_days` | Hari bisnis per outlet. Tanggalnya ditetapkan saat shift pertama dibuka (tanggal di zona waktu outlet dikurangi jam ganti hari) dan berlaku sampai Settlement, jadi penjualan lewat tengah malam tetap masuk hari itu. Satu hari terbuka per outlet. Tiga keadaan (`app.day_state`): **Belum Settlement** (`closed_at` kosong), **Sudah Settlement** (`closed_at` terisi), **Dibuka Ulang** (`reopened_at`, `reopened_by`, `reopen_reason` terisi sampai Settlement berikutnya). Tanda **Ada Data Susulan** (`late_data`) bila shift, penjualan, atau void offline masuk setelah Settlement; dihapus saat Settlement ulang |
| `settlements` | Satu baris per Settlement, bernomor versi per hari bisnis (1, 2, …). Waktu dan pelaku, catatan selisih kas (wajib bila ada selisih, paling banyak 280 karakter), tanda dikonfirmasi walau ada perangkat yang belum melapor (`unknown_confirmed`), salinan daftar syarat (`checklist`) dan ringkasan hari (`summary`) saat itu. Versi yang dibatalkan karena hari dibuka ulang menyimpan waktu, pelaku, dan alasan buka ulang; versi lama tidak dihapus. Terbaca dengan izin Lihat Penjualan atau Settlement di outlet itu |
| `device_queue_status` | Laporan terakhir isi antrean tiap tablet: jumlah menunggu dikirim (`pending`) dan perlu tindakan (`failed`), dengan jam server. Ditulis hanya lewat `report_queue`; tablet melapor setelah antrean dikirim selama tetap tersambung, saat isinya berubah atau paling lama tiap 3 menit |
| (Settlement) | Lewat `settlement_preview` (daftar syarat dan ringkasan sementara), `settle_day`, dan `reopen_day`. Settlement (izin `close_day`, label Settlement; bawaan pemilik, manager, dan kasir) ditolak bila masih ada shift terbuka atau perangkat yang laporan terakhirnya masih punya kiriman menunggu. Perangkat yang belum melapor sejak shift terakhirnya ditutup cukup dikonfirmasi dengan centang. Kiriman Perlu Tindakan hanya peringatan. Ringkasan dihitung server dari keadaan sesudah void: struk, kotor, diskon, bersih, service, pajak, total, diterima dan dikembalikan per metode, per jenis pesanan dan kanal, void per alasan, compliment (nilai jual dan HPP), shift dan selisih kas, serta tanda yang perlu diperiksa (Selisih Harga, persetujuan, Bentrok, void setelah Settlement). Buka Ulang Hari (izin `reopen_day`; bawaan pemilik saja) wajib alasan, hanya untuk hari terakhir yang sudah di-Settlement di outlet itu dan paling lama 7 hari ke belakang. Selama dibuka ulang hanya koreksi lewat void back office; shift dan penjualan baru tetap masuk hari berjalan. `close_business_day` lama sekarang memanggil Settlement tanpa catatan dan dengan konfirmasi. **Buka Ulang Hari dari kasir** (`resume_day`, izin `close_day` atau `reopen_day`, alasan wajib) hanya untuk hari bisnis hari ini yang sudah di-Settlement, misalnya Settlement lewat tengah malam: hari itu terbuka lagi seperti belum Settlement (shift baru boleh), versi Settlement-nya ditandai dibuka ulang, dan Settlement berikutnya menjadi versi baru [13 Desember 2026] |
| (Ringkasan) | Lewat `sales_dashboard(usaha, outlet atau null, dari, sampai)`: izin Lihat Penjualan, hanya outlet yang boleh diakses, rentang paling lama satu tahun. Mengembalikan angka utama periode itu dan periode sebelumnya yang sama panjang (struk, kotor, diskon, bersih, service, pajak, total, compliment, void, refund) serta penjualan bersih per hari bisnis dan per jam (zona waktu outlet). Angka sesudah void, sama dengan Settlement. Pemilik dan manager memilih periode dan outlet; peran lain hanya hari ini di outletnya |
| `shifts` | Satu shift terbuka per outlet. Dibuka dan ditutup dari perangkat kasir terpasang (token perangkat) oleh yang berizin `run_shift`. Modal awal (bawaan dari `charge_settings.opening_cash`), kas dihitung, kas seharusnya. Hitung kas buta: kas seharusnya baru disimpan dan ditampilkan setelah hasil hitung dikirim. Ditutup dari perangkat yang membukanya, kecuali perangkat itu sudah dicabut. ID dibuat perangkat; buka dan tutup bisa dikirim susulan (`offline`). Shift offline yang bertabrakan dengan shift lain tetap diterima dan ditandai **Bentrok** (`conflict`); satu shift terbuka per perangkat |
| `orders` | ID dibuat perangkat (kiriman ulang diterima sekali). Jenis, kanal dan nomor pesanan kanal, nomor antrean (dari perangkat, unik per hari bisnis), shift, perangkat, waktu di perangkat, salinan pajak, service, dan pembulatan tunai, diskon pesanan (`order_discount`). Tanda `offline`, **Selisih Harga** (`price_mismatch`), dan **Persetujuan Perlu Dicek** (`approval_issue`); `created_by` kasir yang melayani, `sent_by` pengirim. Pesanan meja menyimpan meja dan salinan namanya (`table_id`, `table_name`), waktu pesanan = meja dibuka, tanpa nomor antrean. Pesanan langsung boleh membawa nama pelanggan atau nomor meja (`customer_label`, paling banyak 40 karakter) yang dicetak di struk dan tiket dapur |
| `order_items` | Menu, **salinan nama, kategori, dan harga** (harga kanal untuk online), harga pilihan tambahan per porsi, jumlah 1–999, catatan, diskon baris, tanda compliment, salinan HPP per porsi (`unit_cost`, compliment saja; kosong bila HPP belum diisi). Satu baris tidak bisa diskon dan compliment sekaligus |
| `order_item_modifiers` | Salinan nama grup, nama pilihan, dan harganya |
| `table_orders` | Pesanan meja yang terbuka (Tahap 6a). ID dibuat tablet. Meja dan salinan namanya, hari bisnis saat dibuka, perangkat, waktu buka di perangkat, pembuka, salinan pajak, service, pembulatan, dan batas diskon saat dibuka (`charges`), tanda **Selisih Harga** dan `offline`. Status `open` atau `paid` (menunjuk `order_id`). Satu pesanan terbuka per meja. Baru tercatat di server saat kiriman pertama ke dapur; item yang belum dikirim hanya ada di tablet. Pindah meja mengganti meja dan salinan namanya. Gabung meja (Tahap 6c) menandai tagihan asal `merged` dengan `merged_into`; tiketnya ikut dicocokkan saat tagihan tujuan dibayar. Lewat `change_table_order` dari antrean tablet |
| `kitchen_tickets` | Satu baris per Kirim ke Dapur: nomor urut per meja (1, 2, …), perangkat, shift, waktu di perangkat, pengirim, tanda `offline`, dan salinan item (menu, nama, kategori, jumlah, harga terkunci, pilihan tambahan dengan harganya, catatan). Status cetak disimpan di tablet, bukan di server |
| (meja) | Lewat `send_to_kitchen` (izin Terima Pembayaran, sementara sampai izin pelayan di 6d). Kiriman pertama membuka meja. Harga diambil dari server saat dikirim (susulan: harga tablet, ditandai bila beda), lalu terkunci walau menu berubah. Bayar lewat `record_sale` dengan `table_order_id`: isi tagihan (menu, harga, pilihan tambahan, catatan, jumlah) harus sama dengan gabungan semua tiket meja itu; baris boleh dipecah atau digabung. Meja boleh tetap terbuka saat shift ditutup; uangnya masuk shift yang menerima pembayaran, pesanan tetap milik hari bisnis saat meja dibuka. Settlement ditolak selama masih ada meja terbuka di hari itu. Terbaca dengan izin Lihat Penjualan |
| `bills` | Satu per pesanan untuk bayar di depan. Nomor struk `KODE-K1-YYMMDD-0001` (urutan per perangkat per hari bisnis), subtotal, nilai bersih, service, pajak, total, diskon (baris + pesanan), pembulatan tunai (ke bawah, nol atau negatif). Total boleh 0 bila semuanya compliment atau diskon; tanpa pembayaran |
| `bill_lines` | Item mana dan berapa jumlahnya masuk bill mana |
| `payments` | Metode (dan salinan jenis serta namanya), jumlah, uang diterima dan kembalian (tunai saja), shift. Non-tunai dibayar persis; sisa tunai dibulatkan ke bawah. Online otomatis Lewat Kanal. Kas seharusnya shift = modal awal + jumlah tunai |
| (catat) | Semua penjualan lewat fungsi `record_sale` dengan izin Terima Pembayaran (`take_payment`): server memeriksa menu, pilihan tambahan, jenis pesanan, kanal, dan metode, lalu menghitung ulang total dengan rumus `src/domain/bill.ts`; total perangkat yang berbeda ditolak |
| (lihat) | Tabel penjualan hanya terbaca dengan izin Lihat Penjualan (`view_sales`; bawaan pemilik, manager, kasir) di outlet yang boleh diakses. Kasir mengambil nomor struk dan antrean berikutnya lewat `next_sale_numbers`, jadi berjualan tidak butuh izin lihat. Riwayat ada di kasir (shift berjalan) dan di menu Penjualan back office |
| `voids` | Satu baris per void: struk, utuh atau sebagian, alasan (Salah Input, Pelanggan Batal, Komplain, Lainnya + catatan wajib), dari tablet atau back office, pelaku dan pengirim, cara persetujuan (`own` izin Void Penjualan sendiri, `pin` PIN penyetuju), sah tidaknya saat terkirim, waktu di perangkat, tanda susulan dan setelah Settlement (`after_settlement`), total sebelum, hitungan sesudah, uang dikembalikan dan pembulatannya. Rinciannya di `void_lines` (item, jumlah, nilai, HPP compliment yang batal). `order_items.voided_qty` dan `bills.void_status` (`none`, `partial`, `full`) ikut berubah |
| `refunds` | Uang yang dikembalikan per void: metode (salinan jenis dan nama), jumlah, dan shift bila tunai keluar dari laci tablet. Kas seharusnya shift dikurangi tunai ini |
| (void) | Lewat `void_sale` (tablet; izin Void Penjualan atau PIN) dan `void_sale_office` (back office; izin sendiri, tunai tidak dari laci shift). Server menghitung ulang total sisa dengan rumus yang sama (`app.order_state`): diskon persen dihitung dari sisa, diskon rupiah dipotong bila melebihi sisa, compliment tidak dikembalikan. Yang dikembalikan = selisih total, atau semua sisa bayaran bila void utuh; perangkat mengirim angkanya dan yang berbeda ditolak. Satu metode per void di layar: tunai (dibulatkan ke bawah) atau metode non-tunai yang dipakai struk itu bila sisanya cukup; online lewat kanal. Tablet hanya mem-void struk shift yang sedang buka, juga tanpa internet: struk menunjuk ID pesanan dan item menunjuk nomor baris, jadi penjualan yang belum terkirim pun bisa di-void lewat antrean. Hari yang Sudah Settlement: void langsung ditolak, void susulan diterima dan ditandai. Hari yang Dibuka Ulang menerima void dari back office seperti hari biasa |
| `sale_adjustments` | Satu baris per diskon atau compliment: baris (atau seluruh pesanan untuk diskon pesanan), jenis, persen atau rupiah yang diisi kasir, rupiah potongan, HPP x jumlah (compliment), jenis compliment, alasan wajib, pemberi, cara persetujuan (`limit` dalam batas outlet, `own` izin sendiri, `pin` PIN penyetuju beserta nama dan waktunya), dan sah tidaknya saat terkirim. Terbaca dengan izin Lihat Penjualan |
| (diskon) | Bebas persen (dibulatkan ke bawah ke rupiah) atau rupiah, per baris dan per pesanan, sebelum service dan pajak. Diskon pesanan dihitung dari nilai setelah diskon baris. Compliment per baris (seluruh pesanan = semua baris), tidak ditagih, tidak kena service dan pajak. Diskon dalam batas outlet tanpa persetujuan; di atasnya izin Beri Diskon (`give_discount`) atau PIN. Compliment selalu izin Beri Compliment (`give_compliment`) atau PIN. Pesanan online tidak bisa diberi diskon atau compliment. Penjualan susulan yang persetujuannya tidak lagi sah tetap diterima dan ditandai Persetujuan Perlu Dicek; penjualan langsung ditolak |

### Status pesanan

Meja: `open` → `paid` (6a). `dibatalkan` dan `digabung` menyusul di 6b dan 6e.

### Gabung meja

Item pindah ke pesanan tujuan. Pesanan asal berstatus `digabung` dan menunjuk tujuannya. Diusulkan hanya boleh bila belum ada pembayaran di keduanya.

### Pisah bill

| Cara | Disimpan sebagai |
|---|---|
| Per item | Beberapa bill, `bill_lines` membagi item |
| Bagi rata | Satu bill, beberapa pembayaran |
| Nominal bebas | Satu bill, beberapa pembayaran |

Total dihitung sekali di tingkat pesanan, lalu dibagikan ke bill, sehingga jumlahnya selalu sama persis. Item yang ditambahkan setelah ada bill lunas masuk ke bill baru.

## 5. Aturan data

**Uang dan angka**
- Uang bilangan bulat rupiah. Tarif disimpan sebagai basis poin (11% = 1100).
- Server menghitung ulang total dari salinan harga dan tarif, lalu membandingkan.

**Sejarah tidak berubah**
- Nama, harga, dan tarif disalin ke transaksi saat terjadi.
- Bill lunas tidak diedit. Koreksi lewat `voids` dan `refunds`.
- Data induk yang sudah dipakai dinonaktifkan, bukan dihapus.

**Offline**
- Nomor identitas (UUID) dibuat di perangkat, sehingga kiriman ulang tidak menggandakan.
- Tiap data menyimpan waktu kejadian di perangkat dan waktu diterima server.
- Nomor struk berurutan per perangkat per hari bisnis (`KODE-K1-YYMMDD-0001`), supaya unik tanpa internet. Tablet memakai nomor terbesar dari antreannya dan dari server.
- Nomor antrean diberikan perangkat kasir.
- Pelayan hanya menambah item, tidak mengubah yang sudah diterima; ini mencegah tabrakan dengan kasir.
- Kiriman yang ditolak server tetap tersimpan dan terlihat sampai ditangani. Tidak pernah dihapus otomatis.
- Settlement ditolak selama ada shift terbuka atau tablet yang melaporkan antrean belum terkirim. Tablet yang belum melapor tidak menghalangi, tetapi perlu konfirmasi; data yang datang kemudian ditandai Ada Data Susulan.
- Antrean kasir di IndexedDB tablet, dikirim berurutan (FIFO). Kiriman langsung bila antrean kosong; gagal jaringan masuk antrean. Pesan fungsi database (P0001) berarti ditolak: masuk **Perlu Tindakan**, antrean lanjut. Selain itu dicoba lagi (5 detik berlipat, paling lama 1 menit).
- Buka shift offline hanya dari Perangkat Utama. Tanggal bisnis offline dihitung tablet; server menerima bila dalam −2 s.d. +1 hari dari tanggal alami.
- Waktu kejadian offline paling lambat 5 menit ke depan dan paling lama 7 hari ke belakang.
- Penjualan offline memakai harga, pajak, dan service yang tersimpan di tablet. Server tetap memeriksa bahwa menu, pilihan, metode, dan kanal milik usaha itu dan totalnya cocok; bila berbeda dengan pengaturan server, ditandai Selisih Harga.
- Kas seharusnya saat tutup offline dihitung tablet; server menghitung ulang saat terkirim dan nilainya yang dipakai.
- Service worker `/sw.js` (cakupan `/kasir`) menyimpan halaman kasir; data menu disimpan di tablet dan disegarkan saat online.

**Keamanan**
- Semua tabel usaha memuat `business_id`; database menolak akses lintas usaha (RLS).
- Relasi antar tabel menyertakan `business_id`, sehingga data satu usaha tidak bisa menunjuk milik usaha lain.
- `memberships`, `role_permissions`, dan `subscriptions` tidak bisa ditulis langsung oleh pengguna.
- Pembayaran, void, refund, diskon, dan Settlement hanya lewat fungsi server yang memeriksa pemanggil, usaha, outlet, dan peran.
- `audit_log` hanya bisa ditambah.

**Untuk Accounting nanti**
- `outbox_events` mencatat kejadian untuk modul lain. Sekarang terisi `day_settled` (per versi Settlement) dan `day_reopened` (beserta alasan); bill lunas, refund, dan void menyusul. Tidak terbaca pengguna mana pun. Accounting membaca kejadian ini, tidak menulis tabel POS.

## 5a. Data untuk Accounting (Tahap A)

Disiapkan supaya jurnal penjualan harian per outlet bisa dibuat tanpa mengubah alur kasir. Semua kolom baru diisi database (trigger), jadi `record_sale` dan perangkat kasir tidak berubah.

- **Kelompok pendapatan.** `menu_categories.revenue_group` (food, beverage, other) dipilih di Kelola Kategori; kategori baru ditebak dari namanya. Disalin ke `order_items.revenue_group` saat terjual, jadi penjualan lama tidak ikut berubah bila kategorinya diganti.
- **Diskon pesanan per baris.** `order_items.order_discount_share` adalah bagian diskon pesanan untuk baris itu, sebanding nilai baris setelah diskon baris, sisa pembulatan ke pecahan terbesar. Baris compliment tidak ikut. Jumlahnya selalu sama dengan `orders.order_discount`.
- **Jenis pajak.** `charge_settings.tax_type` (pb1, ppn) per outlet, ikut salinan pajak di tablet (penjualan susulan) dan di meja (saat meja dibuka), lalu disalin ke `orders.tax_type`; tablet dan meja lama tanpa salinan ini memakai pengaturan server. Pajak struk dipecah ke `bills.tax_pb1` dan `bills.tax_ppn`; `bills.tax` tetap totalnya. Pajak campuran dalam satu outlet (beda per kelompok) belum dibuat karena perlu mengubah hitungan di kasir.
- **Service charge.** `businesses.service_charge_treatment` (payable = titipan karyawan, revenue = pendapatan usaha), diubah pemilik di Profil Keuangan (`set_business_profile`, kunci `service_charge_treatment`; `set_service_charge_treatment` juga hanya pemilik), disalin ke `orders.service_treatment`. Halaman Pajak outlet hanya menampilkannya.
- **Peringatan HPP.** `menu_cost_gaps(usaha)` untuk Daftar Menu, `day_cost_gaps(hari)` untuk Settlement. Hanya peringatan, tidak menghalangi Settlement.

## 5b. Profil keuangan dan Bagan Akun (Core)

Milik Core, bukan produk POS atau Accounting, supaya setiap produk berjalan sendiri dan Accounting tinggal dinyalakan tanpa setup. Disiapkan sejak usaha dibuat; usaha lama diisi saat migrasi.

- **Profil keuangan.** `businesses.legal_form` (perorangan, cv, pt; bawaan perorangan), `businesses.pkp`, `businesses.finance_profile_at` (kosong = masih bawaan). Diubah hanya lewat `set_business_profile(usaha, profil)`: super admin di halaman Usaha Baru, pemilik di Pengaturan, Profil Keuangan. Profil berisi bentuk usaha, PKP, daftar rekening bank dan e-wallet (nama saja, tanpa nomor rekening; bank dan e-wallet umum dipilih dari daftar di `src/lib/coa.ts`, yang lain diketik, dengan keterangan opsional seperti "BCA - Operasional"), kanal online yang dipakai, dan kanal baru (`new_channels`, dibuat di `sales_channels` dan langsung dipakai). Semua kunci boleh tidak ada.
- **Bagan Akun.** `coa_accounts`, satu bagan per usaha; outlet tidak punya akun sendiri. Disalin dari template 257 akun (`app.coa_template`, kode G.S.CC.NNN, kelompok berakhiran .000). Pemilik boleh mengganti nama, menambah akun di kelompok rinci (kode berikutnya otomatis, jenis dari kelompok), dan menonaktifkan; akun tidak bisa dihapus. Manager hanya melihat.
- **Peran akun.** `coa_roles(usaha, peran, akun)`: jurnal otomatis mencari akun lewat peran (misalnya `cash_drawer`, `sales_food`, `pb1_payable`), bukan lewat kode. Peran bisa dipindah ke akun aktif berjenis sama. Akun yang berperan tidak bisa dinonaktifkan sebelum perannya dipindah. Untuk database: `app.coa_account(usaha, peran)`; peran semu `service_charge` mengikuti `service_charge_treatment`.
- **Metode bayar.** `payment_method_accounts` memetakan satu metode ke akun aset. Tanpa baris: Tunai ke kas laci, Transfer Bank ke rekening bank utama, QRIS dan kartu ke piutang QRIS dan EDC, Lewat Kanal ke piutang kanal online, Lainnya ke piutang lainnya (`app.payment_method_account`).
- **Rekening dan kanal.** Tiap rekening dari profil menjadi akun di 1.1.02 (bank) atau 1.1.03 (e-wallet); bank pertama memegang peran `bank_default`. Tiap kanal online punya akun piutang sendiri di 1.2.01, aktif bila dicentang di profil atau aktif di outlet (`app.sales_channel_account`).
- **Mengikuti profil.** Nama akun modal mengikuti bentuk usaha selama belum diganti pemilik; Modal Dasar hanya aktif untuk PT. PPN masukan aktif bila PKP; PPN keluaran aktif bila PKP atau ada outlet yang memungut PPN.

- **Jurnal dan unit buku (tahap A2b).** `ledger_units` (satu per outlet dan satu Pusat per usaha, Pusat tidak ada di `outlets`), `journals` dan `journal_lines` (wajib `unit_id`, tak pernah diubah atau dihapus), `coa_account_outlets` (akun dibatasi ke unit). Hanya terbaca pemilik dengan Accounting aktif; tulis lewat `post_journal`, `set_account_units`; baca lewat `trial_balance`.
- **Draf jurnal dari Settlement (tahap A2e).** `journal_drafts` (satu per versi Settlement dengan Accounting aktif; status draft, posted, rejected, superseded, failed) dan `journal_draft_lines`. Hanya terbaca pemilik; diisi `settle_day`, diganti `reopen_day`, diposting lewat `post_journal_draft`. Jurnal hasil posting bersumber `settlement`; pembaliknya `reversal`.
- **Bulan Final (tahap A2c).** `period_closings` (satu baris per bulan yang ditutup atau pernah dikoreksi: `version`, `how` auto atau manual). `journals.period_version` dan `adjust_reason` terisi pada jurnal koreksi (sumber `adjusting`, atau `settlement` dan `reversal` di bulan Final). `app.period_locked` menghitung kunci dari tanggal; tulis hanya lewat `close_period` dan `post_adjusting_journal`. Izin `manage_accounting` menentukan siapa yang membaca dan menjurnal (`app.can_view_ledger`).
- **Pembagian biaya Pusat (tahap A2d).** `allocation_rules` (satu per akun beban: mode percent atau share), `allocation_runs` (satu draf atau posting aktif per bulan) dan `allocation_run_lines` (tak bisa diubah). Hanya terbaca yang berizin Kelola Accounting; tulis lewat `set_allocation_rule`, `generate_allocation`, `post_allocation_run`. Jurnal hasil posting bersumber `allocation`.
- **Harga jual berjadwal (tahap H1).** `menu_price_changes`: perubahan harga dasar, outlet, atau kanal dengan tanggal mulai berlaku; kolom harga lama menjadi harga awal. Terbaca semua anggota; tulis lewat `set_menu_price` dan `cancel_menu_price`. Server memakai harga pada tanggal hari bisnis penjualan.

## 5c. Item Master (Core, tahap I1)

Milik Core supaya Inventory, Purchasing, dan Accounting memakai data yang sama; hanya terbaca bila produk Inventory aktif. Diubah dengan izin Kelola Item Master (`manage_items`, bawaan pemilik dan manager).

- **Satuan.** `uoms(usaha, nama, posisi, aktif)`, nama unik per usaha tanpa beda huruf. Bawaan: gram, kg, ml, liter, pcs, butir, ikat, bungkus. Satuan yang masih jadi satuan stok item aktif tidak bisa dinonaktifkan.
- **Kategori item.** `item_categories(usaha, induk, nama, akun persediaan)`, dua tingkat. Akun persediaan (akun aset bukan judul) hanya di kategori; subkategori ikut induknya. Sembilan kategori bawaan dipetakan ke akun persediaan template 1.3.01.001–009.
- **Item.** `items(usaha, kode, nama, kategori, subkategori, satuan stok, satuan beli bawaan, akun persediaan, aktif)`. Kode unik per usaha tanpa beda huruf. Akun persediaan item kosong = ikut kategori. Satuan stok terkunci setelah item punya satuan beli.
- **Satuan beli.** `item_purchase_uoms(item, satuan, isi, berlaku mulai)`: isi satu satuan beli dalam satuan stok. Konversi berubah = baris baru; baris tidak diubah, hanya boleh dihapus bila salah input. Satuan stok selalu berisi 1 tanpa didaftarkan. Untuk database: `app.purchase_factor(item, satuan, tanggal)`.
- **Item per outlet.** `item_outlets(item, outlet, aktif)`, dibuat otomatis untuk setiap item dan outlet (bawaan aktif).
- **Impor.** `import_items(usaha, payload)` membuat satuan, kategori, dan item sekaligus dalam satu transaksi; kode yang sudah ada ditimpa atau dilewati. Berkas Excel dibaca di browser (`src/lib/xlsx-read.ts`), dipetakan di layar (`src/lib/items.ts`), lalu dikirim.

## 5d. BoM dan HPP (Core, tahap I2)

Hanya terbaca bila Inventory aktif, oleh pemegang Kelola Item Master atau Lihat Omzet (`app.can_view_costs`). Diubah lewat fungsi saja; tabel hanya bisa dibaca.

- **Harga awal.** `item_prices(item, berlaku mulai, satuan, harga per satuan itu, isi, harga per satuan stok)`, satu per item per tanggal. `set_item_price` menolak tanggal mundur; tanggal yang sama menimpa. `app.item_unit_price(item, tanggal)`.
- **Versi BoM.** `boms(menu atau pilihan tambahan, jenis, versi, status, berlaku mulai, disetujui oleh)`. Satu draf per menu. `save_bom_draft`, `discard_bom_draft`, `approve_bom` (pemilik atau manager). `app.bom_at(menu, pilihan, tanggal)`.
- **Baris BoM.** `bom_lines(bom, aksi tambah atau ganti, item, menu komponen, takaran, item asal, rasio)`.
- **Hitungan.** `app.menu_usage` (pemakaian item satu porsi, Paket diurai satu tingkat), `app.apply_modifier_usage` (tambah dan ganti dari pilihan tambahan), `app.line_direct_cost` (biaya bahan langsung, atau alasan kosong). `app.cost_day` mengisi `order_items.unit_direct_cost` dan `unit_cost` serta biaya compliment saat `settle_day`.
- **Biaya tidak langsung.** `businesses.indirect_cost_bps` (basis poin, bawaan 1000 = 10 persen), diubah pemilik lewat `set_indirect_cost`.
- **Ringkasan layar.** `bom_overview(usaha)`; angka biaya hanya untuk yang boleh melihat harga.
- **Langsung dibebankan (I2b).** `item_categories.cost_treatment` (`inventory` bawaan, atau `expense`) dan `expense_account_id` (akun `cogs` atau `expense`, bukan judul; `app.check_expense_account`). Hanya di kategori; akun persediaan hanya untuk `inventory`, akun beban hanya untuk `expense`. `app.item_expensed(item)`; `app.line_direct_cost` melewati item ini (biaya 0, tanpa harga awal).
- **Hari bisnis usaha.** `app.business_today(usaha)` = hari bisnis paling awal dari outlet aktif (cadangan tanggal WIB). Dipakai `set_item_price`, `approve_bom`, `bom_overview`, dan `import_items`; di layar `businessToday` (`src/lib/bom.ts`).

## 5e. Hitung Ulang HPP dan tanggal mundur (Core, tahap I3a)

- `cost_recalcs`: satu baris per penerapan Hitung Ulang HPP (outlet atau semua, rentang, mode, jumlah baris, HPP sebelum dan sesudah, rincian per hari). Hanya pemilik yang melihat; ditulis lewat `recalc_cost`; diaudit.
- `app.cost_lock_from(usaha)` dan `app.cost_floor(usaha)`: batas tanggal terendah untuk harga awal, BoM, dan hitung ulang. Sementara sampai Bulan Final (A2).
- Fungsi baru: `import_prices`, `import_boms`, `approve_all_boms`, `recalc_cost`, `inventory_onboarding`, `cost_earliest`. `set_item_price` dan `approve_bom` memakai batas itu.

## 5f. Stok dan opname (Core, tahap I3b)

- `stock_movements`: satu baris per pergerakan stok per outlet dan item (`opening`, `in`, `usage`, `count`), jumlah bertanda dalam satuan stok. Stok = jumlahnya (`app.stock_balance`). Pemakaian (`usage`) diacu ke hari bisnis (`ref_id`) dan unik per hari dan item.
- `stock_counts` (status `draft`, `submitted`, `approved`, `rejected`, `cancelled`; `is_opening` untuk Stock Awal; satu yang terbuka per outlet; yang disetujui harus diputuskan orang selain pembuatnya) dan `stock_count_lines` (hasil hitung, dan stok sistem saat disetujui).
- Hanya yang berizin (Kelola Stok, Setujui Opname, Kelola Item Master, atau melihat pendapatan) dan punya akses outlet yang bisa membaca (`app.can_view_stock`); semua tulis lewat fungsi. Opname dan pergerakan diaudit lewat tabelnya.
- Fungsi: `record_stock_in`, `save_stock_count`, `submit_stock_count`, `cancel_stock_count`, `reject_stock_count`, `approve_stock_count`, `stock_overview`. `settle_day` dan `reopen_day` membungkus fungsi sebelumnya untuk mencatat dan membuang pemakaian.

## 5g. Purchasing (tahap P1)

- `vendors`: per usaha; nomor WhatsApp berupa angka dengan kode negara; cara bayar bawaan dipakai mulai P2c.
- `store_requests` dan `store_request_lines`: per outlet, hanya item dari Item Master; `factor` = isi satuan dalam satuan stok saat disimpan.
- `purchase_orders` dan `purchase_order_lines`: per vendor dan outlet, setiap baris mengacu ke satu baris SR. Sisa pesanan = jumlah SR dikurangi PO yang tidak dibatalkan (dalam satuan stok). Harga per satuan beli menjadi harga sementara saat GR (P2a).
- `purchase_settings.po_limit`: kosong berarti tanpa batas.
- SR dan PO hanya ditulis lewat fungsi; harga PO hanya terbaca oleh Purchasing dan pemegang Lihat Ringkasan Lengkap.

## 6. Belum dibuat di versi pertama

Stok dan resep, pelanggan, promo, komisi platform. `menu_items` punya identitas tetap sehingga resep bisa ditempelkan belakangan.

## 7. Pertanyaan terbuka

- Sudah dijawab: hari bisnis berganti pukul 00.00 waktu outlet. Kolom jam ganti hari tetap ada per outlet. Sejak 13 Desember 2026 bawaan outlet baru 04.00, supaya Settlement lewat tengah malam tetap masuk hari yang sama; outlet lama tidak diubah.
- Sudah dijawab: outlet pertama tidak punya uang keluar atau masuk laci di luar penjualan, jadi `cash_movements` tidak dibuat di versi pertama.
- Satu hari bisa lebih dari satu shift? Model ini sudah memungkinkan.
- Apakah harga menu bisa berbeda antar outlet? Model ini sudah memungkinkan.
- Cara memeriksa PIN manager saat offline dengan aman: dirancang di tahap arsitektur.
