# Instruksi untuk Claude Code: POS dua mode, cetak CO per stall, onboarding Inventory, dan CoA

Dibuat 16 Desember 2026, diperbarui hari yang sama dengan jawaban pemilik. Repo: yugirachmanto/Kontinu, dibaca di `main` 8cf7642.

Sumber:
- Dokumen "Master Module Map v0.3" (dulu bernama AGRANUSA; anggap semuanya Kontinu). Sebagian besar isinya sudah masuk `docs/keputusan-alur.md` pada 15 Desember. Instruksi ini hanya berisi yang belum.
- Hasil meeting pemilik dengan rekan dan jawaban pemilik atas tujuh pertanyaan, 16 Desember 2026 (bagian "Keputusan 16 Desember" di bawah).

Semua tahap sudah diputuskan pemilik. Bila menemukan hal yang mengubah alur bisnis dan belum tertulis, berhenti dan tanyakan.

## Aturan kerja

- Baca dulu `docs/keputusan-alur.md`, `docs/arsitektur-pos.md`, `docs/alur-layar-pos.md`, `docs/model-data-pos.md`, dan migrasi terakhir di `supabase/migrations/`.
- Satu tahap = satu branch dan satu pull request. **Jangan merge ke `main` dan jangan menerapkan migrasi ke database live tanpa izin pemilik.**
- Migrasi selalu file baru. Jangan mengubah migrasi lama.
- Tabel baru memakai RLS, pola grant kolom yang sama seperti `20261211114650_tahap_a_column_grants.sql`, dan masuk `tests/live/isolation.sql` serta `tests/live/anon-api.mjs`.
- Jangan merusak antrean offline kasir. Field baru ikut antrean yang sama dan tetap diterima dari tablet yang belum memuat ulang aplikasi (field baru boleh kosong).
- Jangan mengubah angka laporan yang sudah ada.
- Teks layar dalam Bahasa Indonesia, gaya sama dengan layar yang ada.
- Jalankan tes di `tests/`, tambah tes untuk tiap perubahan, tulis di deskripsi PR apa yang sudah dicek dan apa yang belum dicoba di perangkat.
- Keputusan desain kecil yang tidak tertulis: pilih yang paling sederhana, tulis di deskripsi PR, lanjutkan. Keputusan yang mengubah alur bisnis: berhenti dan tanyakan ke pemilik.
- Langkah pertama tahap pertama: salin bagian "Keputusan 16 Desember" ke `docs/keputusan-alur.md`.

## Keputusan 16 Desember

Disalin ke `docs/keputusan-alur.md` bagian "Keputusan 16 Desember"; isi lengkapnya di sana.

## Urutan tahap

| Tahap | Isi | Status |
|---|---|---|
| S1 | Sidebar per produk sesuai blueprint, halaman super admin untuk menambah produk, HPP disembunyikan tanpa Inventory | Siap |
| K1 | Stall: tiket CO dipisah per stall (masih RawBT) | Siap |
| M1 | POS dua mode per outlet, ditetapkan super admin | Siap |
| K2 | Aplikasi Android dan cetak CO otomatis ke printer LAN tiap stall | Siap |
| I1 | Item Master dan UoM | Siap, sesudah S1 |
| I2 | BoM berversi dan HPP | Siap, sesudah I1 |
| I3 | Onboarding Inventory dan hitung belakangan | Siap, sesudah I2 |
| I4 | Menu Engineering | Siap, sesudah I3 |
| H1 | Harga jual menu dengan tanggal mulai berlaku | Dibangun (PR terbuka) |
| A2 | CoA bawaan level 1 dan 2, akun sistem di level 3, saldo per outlet dan laporan semua outlet | Siap |
| O1 | Pendaftaran usaha 5 langkah oleh super admin Kontinu, dan aturan outlet baru | Dibangun (PR terbuka) |

---

## Tahap S1: sidebar per produk, tambah produk dari super admin, HPP tanpa Inventory

Keputusan pemilik (12 Desember): setiap produk (POS, Inventory, Accounting, CRM, HRIS) bisa jalan sendiri. Mengaktifkan produk cukup dengan menambahkannya di halaman super admin Kontinu. Tabel `subscriptions` dan `app.has_product` sudah ada, tetapi sidebar belum membacanya dan belum ada halaman untuk menambah produk.

### 1. Halaman super admin
- Di `/admin`, tiap usaha menampilkan produk aktifnya dan tombol **Tambah Produk** (pos, purchasing_inventory, accounting, crm, hris) beserta tanggal berlaku (`active_until`, boleh kosong).
- Hanya platform admin (`app.platform_admins`). Lewat fungsi database, tercatat di `audit_log`.
- Menonaktifkan produk tidak menghapus data. Layar produk itu hilang, datanya tetap.
- Menambah Inventory membuka onboarding Inventory (tahap I3) untuk pemilik usaha.
- Kolom mode POS per outlet (Sederhana atau Lengkap) ditambahkan di halaman ini pada tahap M1.

### 2. Susunan sidebar (mengikuti blueprint pemilik, 16 Desember)
Blueprint pemilik: **Master** (kode induk dan konfigurasi) dipakai oleh produk per fungsi (**Outlet Operation**, **Procurement & Supply Chain**, **Finance & Accounting**, **People & Execution**, **Marketing & CRM**), lalu semuanya diringkas di **Dashboard** (KPI dan laporan dari modul sumber). Nama grup di sidebar memakai nama blueprint itu.

Produk dimuat di sidebar sebagai grup yang bisa dibuka-tutup, bukan halaman produk terpisah. Urutan dari atas:

| Grup | Isi | Tampil bila |
|---|---|---|
| Dashboard | Outlet Sales, Procurement & Supply Chain, Finance & Accounting, People & Execution, Marketing & CRM, lalu Laporan | tiap dashboard tampil bila produknya aktif dan dashboard-nya sudah dibangun; Laporan selalu (sesuai izin) |
| Outlet Operation | POS, Meja, Pesanan dari HP, Penjualan, Shift, Settlement | POS aktif. Meja dan Pesanan dari HP hanya untuk outlet Mode Lengkap |
| Procurement & Supply Chain | Stok (dengan Bin Card), Opname, Onboarding Inventory, lalu Store Request dan Penerimaan saat dibangun | Inventory aktif |
| Finance & Accounting | Jurnal, Trial Balance, Laba Rugi, Neraca (saat dibangun) | Accounting aktif |
| People & Execution | (belum dibangun) | HRIS aktif dan halamannya sudah ada |
| Marketing & CRM | (belum dibangun) | CRM aktif dan halamannya sudah ada |
| Master | Daftar Menu, Pilihan Tambahan, Kanal Online, Stall, Item Master, Satuan, BoM, Bagan Akun | Menu, Stall, dan Bagan Akun selalu; Item Master, Satuan, BoM bila Inventory aktif |
| Pengaturan | Pengaturan Usaha (sesudah tahap O1, menggantikan Profil Keuangan), Outlet, Perangkat, Metode Bayar, Jenis Compliment, Anggota, Izin, PIN Persetujuan | selalu (sesuai izin) |

Perilaku grup:
- Grup produk (Outlet Operation sampai Marketing & CRM) dan Master bisa dibuka-tutup. Dashboard dan Pengaturan boleh tetap terbuka.
- Grup yang berisi halaman yang sedang dibuka terbuka otomatis. Grup lain tertutup.
- Pilihan buka-tutup diingat per pengguna (cukup di perangkat, `localStorage`).
- Sidebar saat diciutkan (ikon saja) menampilkan satu ikon per grup; mengetuknya membuka daftar halaman grup itu.
- Beranda tetap menampilkan kotak modul sebagai gambaran semua produk, dengan nama grup yang sama. Produk yang belum aktif tidak tampil.
- Navigasi bawah HP memakai nama yang sama.

Aturan lain:
- Bagan Akun pindah dari Pengaturan ke Master. Alamat halaman tidak berubah.
- Kelompok tanpa isi tidak tampil. Izin per peran tetap seperti sekarang.
- Nama grup ditulis dalam bahasa Inggris sesuai blueprint; nama halaman di dalamnya tetap Bahasa Indonesia.

### 2a. Dashboard per fungsi (keputusan pemilik 16 Desember: semua di grup Dashboard)
Blueprint (bab 02 Dashboard) memberi tiap fungsi satu dashboard. Semua dashboard dikumpulkan di grup **Dashboard** paling atas, bukan di grup produknya.

- **Outlet Sales:** halaman Ringkasan yang sekarang (`/usaha/[id]`) berganti nama menjadi Outlet Sales. Alamatnya tetap. Halaman ini juga tetap halaman pertama setelah masuk.
- Di tahap S1 Outlet Sales mendapat empat angka dari definisi blueprint:
  - Gross Sales.
  - Sales Collect = Gross Sales dikurangi diskon, void, dan MDR.
  - Rata-rata per Pax. Datanya sudah ada di `20261215095849_sales_collect_pax.sql`, tetapi baru tampil di Laporan.
  - TPP = Transaksi dibagi Pax.
- Label "Revenue Net" diganti **Revenue**. Pastikan hitungannya Sales Collect dikurangi pajak dan service. Bila hitungan sekarang berbeda (contoh MDR belum dikurangi), ikuti definisi ini dan tulis bedanya di deskripsi PR. Ganti label yang sama di Laporan.
- Pakai fungsi yang sudah ada. Takeaway dan online dihitung 1 pax. Transaksi tanpa pax tercatat tidak ikut di Rata-rata per Pax dan TPP.
- Perbandingan dengan periode sebelumnya sudah ada, jadi tidak perlu dibangun ulang. Menu Engineering dibuat di tahap I4 dan tampil di Outlet Sales bila Inventory aktif.
- Dashboard lain dibangun bersama produknya. Di S1 cukup siapkan tempatnya di sidebar dan aturan tampilnya. Isinya menurut blueprint:
  - **Procurement & Supply Chain** (Inventory): progres SR, PO, dan penerimaan, stok, pemakaian bahan, opname, transfer, rating vendor, riwayat harga.
  - **Finance & Accounting** (Accounting): Budget vs Actual, Forecast, Actual vs Actual, proyeksi kas 13 minggu, AR Aging, AP dan pembayaran, progres closing.
  - **People & Execution** (HRIS): kehadiran, SOP, Workspace, kinerja karyawan.
  - **Marketing & CRM** (CRM): pelanggan baru dan langganan, sumber akuisisi, RCR, CAC per outlet, CSAT, NPS, feedback, Google Review.
- Setiap dashboard memakai filter yang sama dengan Outlet Sales: outlet (termasuk Semua outlet) dan periode. Filter brand menunggu fitur brand (lihat daftar di akhir).
- Izin: Outlet Sales memakai izin Ringkasan yang sekarang. Dashboard lain memakai izin melihat halaman produknya.

### 3. HPP disembunyikan tanpa Inventory
Keputusan 4: pelanggan POS saja tidak punya HPP.
- Bila Inventory tidak aktif: field harga modal di form menu, peringatan HPP di daftar menu, dan cek HPP di Settlement (`day_cost_gaps`) tidak tampil dan tidak menahan apa pun.
- `order_items.unit_cost` tetap kosong untuk usaha tanpa Inventory. `record_sale` tidak membaca `menu_costs` lagi.
- Jangan hapus tabel atau data `menu_costs`. Tandai tidak dipakai di `docs/model-data-pos.md`.
- Laporan dan Outlet Sales yang menampilkan HPP atau margin hanya menampilkannya bila Inventory aktif.

### 4. Tes
- Usaha tanpa Inventory tidak melihat kelompok Inventory, field HPP, dan cek HPP di Settlement. Fungsi database Inventory menolak (pakai `app.has_product`).
- Hanya platform admin yang bisa menambah atau menonaktifkan produk.
- Grup Dashboard hanya menampilkan dashboard yang produknya aktif dan sudah dibangun. Alamat Ringkasan lama tetap membuka Outlet Sales.
- Rata-rata per Pax dan TPP tidak menghitung transaksi tanpa pax; takeaway dan online dihitung 1 pax.

## Tahap K1: stall dan tiket CO per stall

Hasil meeting: kertas CO dikirim ke stall masing-masing berdasarkan kategori. Pesan makanan saja, CO keluar di Dapur. Pesan makanan dan minuman, CO keluar di Dapur dan di Bar, masing-masing hanya berisi itemnya. Usaha dengan banyak stall (ramen, matcha, yakiniku) sama.

Stall hanya tempat cetak. Tidak ada laporan penjualan per stall.

Di tahap ini cetak masih lewat RawBT di perangkat kasir. Cetak otomatis ada di tahap K2.

### 1. Data
- Tabel baru `stations` per outlet: nama (Dapur, Bar, Ramen, ...), urutan, aktif. Outlet baru dan outlet lama otomatis punya satu stall "Dapur".
- Stall bawaan per kategori per outlet (`outlet_category_stations`, karena stall berbeda antar outlet).
- Pengecualian per menu per outlet: `outlet_menu_items.station_id`, kosong berarti ikut kategori.
- Menu tanpa stall masuk stall pertama outlet, dan layar menu menandainya.

### 2. Tiket
- Saat Kirim ke Dapur, saat Terima pesanan pelayan, dan saat Bayar di depan (bawa pulang, online, Mode Sederhana), item dikelompokkan per stall. Satu kiriman menghasilkan satu tiket per stall yang punya item.
- Tiket memuat nama stall di kepala, meja atau nomor antrean, jumlah tamu, nama kasir atau pelayan, waktu, item, pilihan tambahan, catatan. Tanpa harga.
- `kitchen_tickets.items` tetap; tambahkan `station_id` dan `station_name` per item supaya cetak ulang memakai stall yang sama.
- Status Belum Tercetak dan Sudah Tercetak berlaku per tiket stall.
- Gabung meja tidak mencetak ulang tiket lama (aturan yang sudah ada).

### 3. Layar
- Halaman Outlet: bagian **Stall**, tambah, ubah nama, urutkan, nonaktifkan (ditolak bila masih dipakai kategori aktif).
- Form kategori dan form menu: pilihan stall per outlet.
- Kasir: setelah Kirim ke Dapur, daftar tiket per stall dengan tombol Cetak masing-masing, dan satu tombol cetak semua bila RawBT menerima beberapa dokumen sekaligus (seperti `printDocs` sekarang).

---

## Tahap M1: POS dua mode

### 1. Cara menetapkan mode
- Mode disimpan per outlet: `outlets.pos_mode` (`simple` atau `full`), wajib diisi.
- Ditetapkan oleh super admin Kontinu di halaman `/admin` saat registrasi usaha dan saat outlet baru dibuat. Usaha satu outlet cukup diisi sekali.
- Pengguna usaha (pemilik, manager, kasir) hanya bisa melihat mode outletnya, tidak bisa mengubahnya. Ubah lewat fungsi database yang hanya bisa dipanggil platform admin, tercatat di `audit_log`.
- Outlet yang sudah ada diisi `full` lewat migrasi, supaya perilakunya tidak berubah.
- Lebar layar dan rotasi tidak mengubah mode. Layar tetap responsif, tetapi isinya mengikuti mode outlet.
- Mengganti mode outlet adalah keputusan Kontinu bersama pihak bisnis (perangkat dan printer ikut berubah). Saat diganti dari Lengkap ke Sederhana, ditolak bila masih ada meja terbuka atau pesanan pelayan yang belum diterima.

### 2. Mode Sederhana (HP)
- Bayar di depan saja: pilih menu, keranjang, Bayar, struk. Jenis pesanan bawa pulang, online, dan makan di tempat tanpa meja (nomor antrean).
- Tidak ada: tab Meja, buka, pindah, atau gabung meja, pesanan dari HP pelayan, pisah bill, tagihan sementara.
- Tetap ada: shift, diskon dan compliment dengan PIN, void dan refund, antrean offline, pax (bawaan 1, bisa diubah), identitas pelanggan sesuai pengaturan, tiket CO per stall.
- Cetak: struk dan CO lewat RawBT seperti sekarang. Printer LAN tidak dipakai di mode ini (keputusan 30 Desember 2026).
- Satu kolom, muat di layar 360 px.

### 3. Mode Lengkap (tablet)
Semua yang ada sekarang, ditambah cetak otomatis tahap K2.

### 4. Aturan
- Outlet Mode Sederhana tidak menampilkan menu Meja dan Pesanan dari HP di sidebar dan navigasi bawah.
- Server ikut menjaga: fungsi buka meja, pesanan pelayan, pisah bill, dan tagihan sementara menolak bila outlet memakai Mode Sederhana. Fungsi lain tetap memeriksa izin seperti sekarang.
- Antrean offline: bila mode outlet berubah saat ada antrean dari mode lama, transaksi bayar di depan tetap diterima; transaksi meja yang ditolak tampil di daftar gagal kirim seperti sekarang.

---

## Tahap I1: Item Master dan UoM

Hanya untuk usaha dengan Inventory aktif. Tabel di Core supaya produk lain (Accounting, Purchasing) memakai data yang sama.

- `uoms`: satuan dasar per usaha (gram, ml, pcs, ...), bawaan terisi.
- `items`: kode item (unik per usaha), nama, kategori, subkategori, satuan stok (Inventory UoM), akun persediaan CoA, aktif.
- `item_purchase_uoms`: satuan beli (Purchase UoM), isi dalam satuan stok, berlaku mulai. Contoh: Beras, satuan stok gram, satuan beli sak = 5.000 gram. Kemasan berbeda dari vendor merujuk ke item yang sama.
- Konversi berubah: buat baris baru dengan tanggal berlaku. Dokumen menyimpan konversi yang dipakai.
- Item nonaktif keluar dari pilihan transaksi baru, tetap ada di histori.
- `item_outlets`: item diaktifkan per outlet. Hanya item yang aktif di sebuah outlet yang bisa dipakai di stok, opname, dan BoM yang dijual di outlet itu. Bawaan saat item dibuat: aktif di semua outlet; pemilik bisa mematikan per outlet.
- Layar: Item Master (daftar, cari, tambah, impor dari Excel dengan templat), Satuan.

### Keputusan pemilik saat I1 dikerjakan (18 Desember)
- Kategori item dua tingkat (kategori dan subkategori), terpisah dari kategori menu. Akun persediaan dipasang di kategori; item mewarisinya, boleh diganti per item. Subkategori ikut akun induknya. Kategori bawaan dipetakan ke akun persediaan template CoA (1.3.01.xxx).
- Akun persediaan boleh kosong dulu; dipetakan saat tahap A2.
- Satuan bawaan: gram, kg, ml, liter, pcs, butir, ikat, bungkus. Pilihan "Tambah Satuan" ada di baris paling bawah daftar satuan.
- Satu item boleh punya banyak satuan beli (contoh Mie: dus = 40 pcs, pack = 5 pcs). Satuan stok selalu bisa dipakai membeli dengan isi 1. Satu satuan beli ditandai bawaan. Kemasan baru di lapangan ditambah saat verifikasi penerimaan (tahap Purchasing).
- Impor Excel dengan templat Kontinu; setelah diunggah, nama satuan dan kategori yang belum ada dipetakan di layar (ke yang ada atau dibuat baru), kode yang sudah ada ditimpa atau dilewati, lalu disimpan sekaligus.

---

## Tahap I2: BoM berversi dan HPP

Hanya untuk usaha dengan Inventory aktif.

- `boms`: versi per menu atau per pilihan tambahan, status Draf atau Disetujui, tanggal mulai berlaku. Hanya versi Disetujui yang dipakai; versi yang berlaku di sebuah tanggal adalah versi Disetujui dengan tanggal mulai paling akhir sampai tanggal itu.
- `bom_lines`: tambah item (takaran dalam satuan stok), tambah menu komponen (Paket), atau ganti item (pilihan tambahan).
- Jenis menu: **Produksi** (beberapa bahan), **Siap Jual (RTD)** (tepat satu item stok, misalnya air mineral botol), **Paket** (menu komponen dan item; bahan diambil dari BoM tiap menu komponen, Paket tidak boleh berisi Paket).
- Pilihan tambahan boleh punya BoM sendiri: menambah item (Extra Shot = 18 g kopi) atau mengganti bahan menu dengan rasio (Oat Milk menggantikan Susu Segar, rasio 1; Tanpa Gula = gula dihilangkan).
- `item_prices`: harga awal per item per usaha dengan tanggal mulai berlaku, diketik per satuan beli atau satuan stok, disimpan juga per satuan stok.
- HPP dihitung saat Settlement untuk setiap baris penjualan hari itu: takaran BoM yang berlaku di tanggal bisnis x harga awal bahan di tanggal itu = biaya bahan langsung (`order_items.unit_direct_cost`), ditambah biaya tidak langsung per usaha (`businesses.indirect_cost_bps`, bawaan 10 persen, boleh 0) = `order_items.unit_cost`. Compliment ikut dihitung. Settlement ulang setelah dibuka ulang menghitung ulang.
- Baris tanpa BoM atau dengan bahan tanpa harga tetap tanpa HPP. Cek HPP di Settlement menyebut alasannya (belum ada BoM, ada bahan tanpa harga awal). Settlement tidak dihalangi.
- Layar: BoM (tab Menu dan Pilihan Tambahan; editor dengan pratinjau biaya; simpan draf, setujui, hapus draf; riwayat versi; biaya tidak langsung untuk pemilik), Harga Awal di panel item Item Master. Daftar Menu menampilkan status BoM dan HPP hari ini; isian HPP manual dihapus dari layar (tabel `menu_costs` tetap ada, tidak dipakai).

### Keputusan pemilik saat I2 dikerjakan (18 Desember)
- Harga awal satu per item per usaha, diisi manual (nanti juga lewat onboarding I3). Bila Procurement aktif, HPP memakai Moving Average per outlet dari penerimaan (harga sementara, dikoreksi saat verifikasi; lihat Tahap P); harga awal tidak dipakai lagi.
- WIP berarti bahan setengah jadi (sambal, kaldu) yang dibuat per batch; dibangun belakangan. Baris BoM nanti bisa memakai item WIP karena WIP adalah item.
- Versi BoM disetujui pemilik atau manager, mulai berlaku hari ini atau nanti. Tanggal mundur menyusul di I3, hanya untuk penjualan yang belum punya HPP.
- "Hitung Ulang HPP" menyusul di I3: hanya periode terbuka, oleh pemilik, dengan konfirmasi dan audit, memakai Moving Average hari itu.
- Periode yang sudah dikunci tidak pernah diubah: tanpa tombol darurat dan tanpa jurnal koreksi. Selisihnya sudah tercermin di selisih opname; koreksi akan menghitung dua kali.

### Belum di I2
- Penggunaan `item_outlets` belum ditegakkan di BoM (item nonaktif di sebuah outlet tetap terhitung bila ada di BoM).
- Moving Average, harga rata-rata pembelian bulanan, dan harga beli terakhir menunggu tahap Purchasing.

## Tahap I2b: Item yang langsung dibebankan

Hanya untuk usaha dengan Inventory aktif. Disusun di atas I2.

- Kategori item punya **Perlakuan Biaya**: Persediaan (bawaan; akun persediaan) atau **Langsung Dibebankan** (akun HPP atau beban, bukan akun judul). Subkategori ikut kategorinya. Contoh: Buah & Sayur ke Cost of Food - Fruit & Vegetable, air ke Production Supplies, kemasan ke Packaging & Disposables Cost, guest supplies ke Guest Supplies.
- Item yang langsung dibebankan tetap boleh masuk BoM. Barisnya tampil beda (Langsung Dibebankan), biayanya Rp0 dan tidak bisa diubah; takarannya untuk dokumentasi resep. Item ini tidak perlu harga awal; harga awal yang diisi hanya acuan.
- Menu tetap wajib punya BoM. Menu yang semua bahannya langsung dibebankan punya HPP 0 dan dianggap lengkap (tidak masuk cek HPP di Settlement).
- Perlakuan dibaca saat Settlement; hari yang sudah Settlement tidak berubah. Pembebanan saat beli (jurnal ke akun beban) berjalan bersama Procurement.
- Biaya Tidak Langsung tetap; layar BoM mengingatkan untuk menurunkan persennya bila kemasan sudah dibebankan langsung.
- Perbaikan I1 dan I2: "hari ini" untuk harga awal, persetujuan BoM, ringkasan BoM, dan satuan beli hasil impor kini mengikuti **hari bisnis** outlet (jam ganti hari, bawaan 04.00), bukan tanggal kalender WIB. Dengan beberapa outlet dipakai hari bisnis paling awal. Sebelumnya BoM atau harga yang disetujui lewat tengah malam tidak dipakai untuk penjualan malam itu.

### Keputusan pemilik saat I2b dikerjakan (19 Desember)
- Tanda di kategori, bukan per item.
- Item langsung dibebankan tetap di BoM dengan nilai 0, takaran untuk dokumentasi.
- Menu tetap perlu BoM; HPP 0 bila semua bahannya langsung dibebankan.
- Biaya Tidak Langsung tetap, dengan catatan di layar.

## Tahap I3a: Onboarding Inventory, tanggal mundur, impor Excel, Hitung Ulang HPP

Hanya untuk usaha dengan Inventory aktif. I3 dipecah dua: I3a (ini) dan I3b (stok masuk manual, pemakaian dari BoM saat Settlement, opname; opname pertama menjadi **Stock Awal**, izin baru Kelola Stok dan Setujui Opname).

- **Onboarding Inventory** (`/inventory/onboarding`): daftar langkah dengan kemajuan (Satuan dan Kategori, Item Master, Harga Awal, BoM Menu, Biaya Tidak Langsung, Hitung Ulang HPP). Datanya dari `inventory_onboarding`. Langkah boleh dikerjakan tidak berurutan.
- **Tanggal mundur** untuk Harga Awal dan BoM: paling awal hari pertama data penjualan usaha, dan tidak masuk periode terkunci. Kunci sementara (sampai Bulan Final di tahap A2): bulan sebelumnya terkunci tanggal 4 bulan berikutnya (`app.cost_lock_from`, `app.cost_floor`). Versi mundur mengisi masa lalu lewat pemilihan versi biasa (`bom_at`, `item_unit_price`); tidak mengubah HPP yang sudah tercatat. Harga dalam satuan beli yang baru tercatat memakai isi pertama yang ada.
- **Impor Excel** Harga Awal (`import_prices`) dan BoM (`import_boms`, satu baris satu bahan per menu, hasilnya draf). Semua atau tidak sama sekali; pesan kesalahan menyebut baris atau menunya. `approve_all_boms` menyetujui semua draf (pemilik atau manager); yang gagal dilaporkan dengan alasannya.
- **Hitung Ulang HPP** (`recalc_cost`, hanya pemilik, `/inventory/hitung-ulang`): hari yang sudah di-Settlement dan belum dibuka kembali, rentang paling lama 93 hari, tidak sebelum batas terendah. Bawaan hanya mengisi baris yang HPP-nya kosong. **Timpa Semua** menghitung ulang semua baris (biaya tidak langsung sekarang), dengan konfirmasi; baris yang tetap tidak bisa dihitung tidak diubah. Ringkasan Settlement hari itu dan HPP komplimen disegarkan. Tiap penerapan dicatat di `cost_recalcs` (dengan audit) dan tampil sebagai riwayat. Pratinjau tidak mengubah apa pun.

### Keputusan pemilik saat I3 dibahas (19 Desember)
- Mundur boleh sampai awal data usaha, hanya untuk penjualan tanpa HPP; kunci sementara tanggal 4 bulan berikutnya.
- Hitung Ulang HPP: isi yang kosong sebagai bawaan; timpa semua hanya pemilik, dengan konfirmasi dan catatan.
- Impor Excel untuk Harga Awal dan BoM.

### Belum di I3a
- Stok masuk manual, pemakaian BoM saat Settlement, dan opname ada di I3b. Kartu stok menunggu Purchasing.
- Kunci resmi per bulan (Bulan Final) di tahap A2; sampai itu aturan tanggal 4 di atas.

## Tahap I3b: Stok Masuk, pemakaian dari BoM, Opname dan Stock Awal

Hanya untuk usaha dengan Inventory aktif. Stok per outlet = jumlah pergerakan stok (`stock_movements`, satuan stok item): `opening` (selisih Stock Awal), `in` (stok masuk manual), `usage` (pemakaian BoM, negatif), `count` (selisih opname). Pergerakan hanya ditulis lewat fungsi; tidak ada ubah atau hapus langsung.

- **Izin baru** (bawaan pemilik dan manager, bisa diatur di halaman Izin): **Kelola Stok** (`manage_stock`: stok masuk, menghitung, mengajukan) dan **Setujui Opname** (`approve_count`).
- **Stok Masuk** (`record_stock_in`): beberapa baris sekaligus (semua atau tidak sama sekali); jumlah boleh dalam satuan beli, disimpan dalam satuan stok. Dipakai sampai Purchasing ada.
- **Pemakaian dari BoM** (`app.post_usage`, dipanggil `settle_day` bersama HPP): jumlah porsi terjual (tanpa yang di-void) dikalikan BoM yang berlaku hari itu, termasuk pilihan tambahan dan sub-menu. Menu tanpa BoM tidak mengurangi stok. Buka ulang hari membuang pemakaian hari itu; Settlement lagi mencatatnya sekali saja.
- **Opname** (`save_stock_count`, `submit_stock_count`, `approve_stock_count`, `reject_stock_count`, `cancel_stock_count`): satu opname terbuka per outlet. Penghitung mengisi tanpa melihat stok sistem, mengajukan, lalu **orang lain** dengan izin Setujui Opname menyetujui atau menolak (alasan wajib); pemilik pun tidak bisa menyetujui hitungannya sendiri (aturan di database, juga `check` di tabel). Tiap baris punya jam hitung (`counted_at`, OP-2: terisi saat diisi menurut jam server, bisa dikoreksi paling lama 24 jam ke belakang). Saat disetujui, selisih dihitung terhadap stok pada jam hitung (OP-3): semua pergerakan dengan jam kejadian (`effective_at`) sampai jam itu, dikurangi bahan semua penjualan sampai jam itu, sudah di-Settlement atau belum (meja memakai jam kirim ke dapur). Penjualan yang baru tiba sesudah persetujuan diimbangi baris Koreksi Opname saat Settlement. GR boleh diisi jam diterima; bila sebelum jam hitung opname yang sudah disetujui, menjadi GR Susulan. **Opname pertama yang disetujui di sebuah outlet menjadi Stock Awal** (label di layar dan riwayat); tidak ada form Stock Awal terpisah. Item yang tidak diisi tidak berubah.
- **Void dan stok** (OP-V1 sampai OP-V4): tiap void menjawab "Sudah Dibuat?" (bawaan Belum untuk Salah Input, Sudah untuk Komplain, selain itu dipilih kasir; tablet versi lama: hanya Komplain dianggap sudah). Yang sudah dibuat tetap memakai bahan: saat Settlement menjadi baris Waste dan dijurnal ke akun Spoilage & Waste. Yang belum dibuat tidak memakai bahan; bila opname yang menghitungnya sudah disetujui, Settlement mencatat Koreksi Opname keluar supaya saldo pada jam hitung tidak berubah. Buka Ulang Hari menghapus lalu menulis ulang baris-baris ini. Resep per baris penjualan (OP-V5) ditunda.
- **Stok boleh negatif** dan ditandai di layar. Nilai stok memakai harga awal yang berlaku; hanya yang boleh melihat biaya melihat nilainya. Item langsung dibebankan tidak distok dan tidak bisa dihitung.
- Layar: `Stok dan Opname` di grup Inventory (`/stok`, `/stok/[outlet]`, `/masuk`, `/opname`).

### Keputusan pemilik saat I3b dikerjakan (19 Desember)
- Penyetuju opname harus orang yang berbeda dari penghitung.
- Keputusan kecil (dicatat): hanya penghitung yang bisa mengubah dan mengajukan drafnya. Membatalkan boleh penghitung, atau orang berizin Setujui Opname bila opname ditinggalkan (stok tidak berubah, tercatat siapa yang membatalkan); menyetujui dan menolak tetap harus orang lain.

### Belum di I3b
- Kartu stok (Bin Card) dan stok masuk dari Penerimaan menunggu Purchasing. Pemakaian untuk menu yang di-Settlement sebelum tahap ini tidak dihitung mundur.

---

Tahap berikutnya (K2, I1–I4, H1, A2, O1; sisa K2) dan daftar "Dicatat dari dokumen, belum dikerjakan" ada di instruksi asli dari pemilik (16 Desember 2026). Bagian tahap itu ditambahkan ke file ini saat tahapnya mulai dikerjakan.

---

## Tahap I4: Menu Engineering

Keputusan pemilik (22 Desember):
- Margin = harga nyata per porsi (sesudah diskon item dan diskon pesanan) dikurangi HPP penuh (`order_items.unit_cost`, sudah memuat biaya tidak langsung).
- Rumus mengikuti blueprint Agranusa: popularitas = porsi menu ÷ porsi kategori, populer bila minimal 70% dari pangsa merata; margin tinggi bila minimal rata-rata margin kategori (ditimbang porsi, hanya menu ber-HPP lengkap). Kuadran Star, Plowhorse, Puzzle, Dog dihitung dalam kategori. Tanpa batas minimal porsi.
- Menu dengan HPP tidak lengkap tampil dengan popularitasnya, tanpa kelompok, bertanda "Belum Bisa Dihitung".
- Kartu tampil di Outlet Sales untuk satu outlet, hanya bila Inventory aktif, pemegang Lihat Ringkasan Lengkap, dan ada minimal satu menu ber-HPP lengkap. Outlet Mode Sederhana tidak punya HPP, jadi tidak melihatnya.

Yang dibangun:
- `public.menu_engineering(usaha, outlet, dari, sampai)`: per menu porsi, nilai bersih, HPP total, dan kelengkapan HPP. Hanya untuk `app.can_view_costs` dan outlet yang bisa diakses; rentang paling lama satu tahun. Compliment dan porsi yang di-void tidak dihitung. Diskon pesanan dibagi menurut nilai baris.
- `src/lib/menu-engineering.ts` (rumus murni) dan `src/components/menu-engineering-card.tsx`.

Belum di I4: harga rata-rata pembelian bulanan per item (menunggu Purchasing), kuadran lintas kategori, dan ekspor.

---

## Tahap A2a: CoA bawaan baru (level 1 dan 2) dan akun sistem level 3

A2 dipecah empat PR: A2a CoA baru, A2b jurnal dan outlet Pusat, A2d alokasi biaya Pusat, A2c tutup periode. Keputusan pemilik (22 Desember):
- Kontinu, Elearn3, dan Y Coffee tetap memakai CoA lama (257 akun, 4 level). CoA baru hanya untuk usaha yang didaftarkan sesudah A2a. Kolom `businesses.coa_layout` ('legacy' atau 'compact') menentukannya; pemilik tidak bisa mengubahnya.
- Usaha baru mendapat 34 akun template: 9 level 1 (judul) dan 25 level 2 (akun rinci selama belum punya anak).
- Akun yang dipakai jurnal otomatis dibuat sebagai level 3 untuk produk yang aktif (`app.coa_template.system_product`), memakai nama dan kode template dengan induk level 2 dari template. Rekening bank, e-wallet, dan piutang kanal juga level 3 di bawah level 2 yang sama. Akun sistem bisa diganti namanya, tetapi tidak bisa dinonaktifkan selama perannya dipakai.
- Akun rinci yang mendapat anak pertama menjadi judul. Sistem membuat anak "<nama> - Umum" dan memindahkan peran akun, pemetaan metode bayar, dan akun persediaan (kategori item dan item) ke anak itu. Level bertambah sampai 4.

Yang dibangun:
- `coa_accounts.level` (1 sampai 4) dan `app.coa_make_header`, `app.ensure_system_accounts` (dipicu saat langganan produk bertambah), `app.next_coa_code` (kode level 1 dan 2 dan 3 mengikuti induk; nomor template dicadangkan supaya akun sistem tidak bentrok), serta `seed_coa`, `guard_coa_account`, `ensure_channel_account`, dan `set_business_profile` yang paham kedua tata letak.
- Halaman Bagan Akun: tombol Tambah Akun di setiap akun aktif sampai level 3 (kecuali rekening dan piutang kanal), penanda "Dipakai Otomatis".

Keputusan kecil yang dicatat: kode akun sistem tetap kode template (G.S.CC.NNN) dengan induk level 2; hierarki dibaca dari `parent_id` dan `level`, bukan dari kode. Anak akun sistem memakai awalan G.S.CC dan nomor berikutnya. Akun sistem hanya dibuat untuk produk yang aktif.

Jurnal reklasifikasi saldo ke anak "- Umum" dibangun di A2b (di bawah).

---

## Tahap A2b: jurnal dengan unit buku, Pusat, dan Neraca Saldo per outlet

Keputusan pemilik (22 Desember): A2b hanya tabel jurnal dan outlet Pusat. Pembuat jurnal otomatis penjualan dan HPP dari `day_settled` adalah tahap terpisah sesudah A2b (blueprint: sistem Accounting membuatnya sendiri, satu per hari per outlet; Finance hanya memverifikasi draf jurnal AI).

Yang dibangun:
- **Unit buku** (`ledger_units`): satu per outlet dan satu **Pusat** per usaha, dibuat otomatis (usaha dan outlet lama diisi migrasi). Setiap baris jurnal wajib punya `unit_id` (outlet atau Pusat).
- **Jurnal** (`journals`, `journal_lines`): tidak pernah diubah atau dihapus (pemicu menolak, termasuk dari sistem); koreksi dengan jurnal baru. Penulisan hanya lewat `post_journal(usaha, tanggal, keterangan, baris)`. Syarat: pemilik usaha dengan Accounting aktif; akun aktif dan bukan judul; unit milik usaha; debit atau kredit saja; jurnal seimbang; tanggal tidak lewat hari ini.
- **Hutang dan Piutang antar outlet otomatis**: unit yang tidak seimbang sendiri (rekening Pusat membayar sewa outlet A) ditutup sistem. Unit dengan debit lebih mendapat kredit Hutang antar outlet, unit dengan kredit lebih mendapat debit Piutang antar outlet, dengan `counterpart_unit_id`. Beberapa unit dipasangkan berurutan. Memakai peran `ic_payable` dan `ic_receivable`.
- **Akun dibatasi ke unit** (`coa_account_outlets`, kosong = semua unit), diatur lewat `set_account_units`. Ditolak bila akun sudah punya jurnal di unit di luar pilihan.
- **Reklasifikasi**: saat akun berjurnal mendapat anak pertama, saldo per unit pindah ke anak "- Umum" lewat jurnal bersumber `reclass`, bertanggal hari itu; batasan unit akun induk dilepas. Jurnal lama tidak diubah.
- **Neraca Saldo** (tab di Bagan Akun, hanya pemilik): `trial_balance(usaha, unit, dari, sampai)`. Satu outlet: kolom Debit dan Kredit. Semua outlet: satu kolom per outlet termasuk Pusat, kolom Total di kanan (tetap terlihat saat digulir), baris Total Debit dan Total Kredit. Pilihan Ringkas (sampai level 2) atau Rinci, rentang tanggal, dan unduh Excel. Kredit ditulis dalam kurung.

Keputusan kecil yang dicatat:
- Pusat tidak disimpan sebagai baris `outlets`. Sekitar 40 fungsi dan 7 pemicu POS menganggap setiap baris `outlets` adalah outlet kasir (stall, struk, metode bayar, stok, Settlement, laporan), jadi Pusat di sana ikut terhitung dan perlu disembunyikan di puluhan tempat. Unit buku memisahkannya. Kolom di jurnal bernama `unit_id`, bukan `outlet_id`.
- Hanya pemilik yang membaca dan menjurnal. Izin khusus Accounting (mis. manager) menyusul bersama Adjusting Journal (A2c).
- Satu kolom Total Debit dan Total Kredit per unit dipakai sebagai penanda jurnal seimbang.

Belum di A2b:
- Kunci bulan Final pada jurnal dan reklasifikasi (A2c, `period_closings`). Sekarang jurnal bertanggal bebas sampai hari ini.
- Layar untuk membuat jurnal manual dan layar untuk membatasi akun ke outlet: fungsinya ada dan diuji, layarnya belum.
- Pembuat jurnal otomatis penjualan dan HPP dari Settlement (tahap sesudah A2b), pembagian biaya Pusat dan tampilan Sebelum/Sesudah pembagian (dibangun di A2d, di bawah).
- Laba Rugi dan Neraca per outlet; hanya Neraca Saldo.

---

## Tahap A2e: draf jurnal penjualan dan HPP dari Settlement

Diurutkan sebelum A2c (kunci periode) atas permintaan pemilik (22 Desember). Keputusan pemilik: draf diperiksa pemilik sebelum masuk Neraca Saldo; satu draf berisi penjualan dan HPP; buka ulang hari mengganti draf dan membalik yang sudah diposting; yang boleh memposting hanya pemilik.

Yang dibangun:
- **Draf per Settlement** (`journal_drafts`, `journal_draft_lines`): untuk usaha dengan Accounting aktif, `settle_day` membuat satu draf untuk outlet dan hari itu, untuk versi Settlement itu. Draf belum masuk Neraca Saldo. Hanya pemilik yang membacanya; ditulis fungsi server saja.
- **Isi draf** (dihitung dari data sesudah void, memakai akun menurut peran di Bagan Akun):
  - Debit: uang diterima per metode bayar sesudah refund, ke akun metode bayar (Tunai ke kas laci, QRIS ke piutang QRIS, dan seterusnya).
  - Kredit: penjualan menurut kelompok pendapatan (makanan, minuman, lainnya) pada harga menu sebelum diskon, tanpa compliment, dan sudah dikurangi pajak dan service yang termasuk di harga menu; PB1 dan PPN keluaran; service charge (hutang atau pendapatan menurut pengaturan usaha).
  - Debit diskon: diskon baris ke Item Discount, sisanya ke Bill Discount.
  - Pembulatan tunai menutup selisih penjualan (akun Rounding Difference).
  - HPP, bila Inventory aktif: biaya langsung per kelompok ke akun HPP makanan, minuman, atau merchandise; compliment ke Complimentary & Staff Meal Cost; biaya tidak langsung ke Indirect Cost Allocated dengan lawan Overhead Applied; persediaan keluar sebesar pemakaian bahan hari itu menurut harga awal, ke akun persediaan item; selisih nilai ke Stock Opname Variance. Kedua selisih (pembulatan dan nilai pemakaian) disimpan di draf dan ditampilkan.
  - Draf harus seimbang; bila tidak, draf dicatat gagal. Hari tanpa penjualan tidak membuat draf.
- **Posting dan tolak** (`post_journal_draft`, `reject_journal_draft`): pemilik dengan Accounting aktif. Posting memakai `post_journal_core` yang sama dengan jurnal manual (sumber `settlement`), jadi semua aturan akun berlaku. Tolak wajib beralasan.
- **Buka ulang hari** (`reopen_day`): draf yang belum diposting menjadi Diganti; jurnal yang sudah diposting dibalik dengan jurnal pembalik (sumber `reversal`, tanggal operasional yang sama), lalu Settlement berikutnya membuat draf versi baru.
- **Layar**: tab Draf Jurnal di Bagan Akun (pemilik): daftar draf menurut status, baris jurnal, selisih yang ditutup otomatis, tombol Posting Jurnal dan Tolak Draf.

Keputusan kecil yang dicatat:
- Draf disimpan di tabel sendiri, bukan di `journals`, karena jurnal tidak boleh diubah dan draf punya status.
- Kegagalan membuat draf (misalnya peran akun hilang) tidak menggagalkan Settlement: drafnya dicatat Gagal Dibuat dengan alasannya, dan terganti saat hari dibuka ulang dan di-Settlement lagi.
- MDR perkiraan tidak dijurnal; biaya MDR masuk saat rekonsiliasi payout (Accounting, tahap berikutnya).
- Pembulatan tunai dan selisih nilai pemakaian ditutup ke akun Rounding Difference dan Stock Opname Variance, supaya draf selalu seimbang dan selisihnya terlihat.

Belum di A2e:
- Void dan refund yang dicatat sesudah Settlement tanpa buka ulang hari (belum masuk draf; ikut saat hari dibuka ulang dan di-Settlement lagi).
- Kunci bulan Final (A2c): memposting dan membalik belum memeriksa bulan terkunci.
- Pembayaran piutang kanal dan QRIS (payout), MDR aktual, dan jurnal pembelian.
- Izin Accounting selain pemilik.

---

## Tahap A2c: Bulan Final, Tutup Bulan, Adjusting Journal, dan izin Kelola Accounting

Keputusan pemilik (23 Desember): bulan menjadi Final otomatis tanggal 4 bulan berikutnya; kunci hanya untuk jurnal (Settlement dan Buka Ulang Hari POS tidak dikunci); koreksi bulan Final lewat Adjusting Journal yang menaikkan versi bulan itu (blueprint: "Revisi sesudahnya hanya lewat Adjusting Journal yang membuat versi baru"); manager bisa mendapat izin Accounting baru.

Yang dibangun:
- **Aturan kunci** (`app.open_from`, `app.period_locked`): tanggal 4 atau sesudahnya, semua bulan sebelum bulan ini terkunci; sebelum tanggal 4, bulan lalu masih terbuka (waktu Jakarta). Tanpa pekerjaan terjadwal: kunci dihitung dari tanggal hari ini. Pemilik bisa menutup lebih awal lewat Tutup Bulan.
- **Tutup Bulan** (`close_period`, tabel `period_closings`): hanya bulan yang sudah lewat dan belum Final; ditolak bila bulan itu masih punya draf jurnal yang belum diposting atau ditolak (termasuk yang gagal dibuat). Tidak ada fungsi untuk membuka kunci.
- **Jurnal di bulan Final**: jurnal biasa (`post_journal`) dan reklasifikasi ditolak. `post_adjusting_journal(usaha, tanggal, keterangan, baris, alasan)` menerimanya: tanggal harus di bulan Final, alasan wajib, jurnal dicatat sebagai sumber `adjusting` dengan `period_version` dan `adjust_reason`, dan versi bulan naik satu (`period_closings.version`, mulai 1; baris dibuat saat koreksi pertama bila bulan terkunci otomatis).
- **Draf dan pembalik di bulan Final**: memposting draf Settlement (sumber `settlement`) atau jurnal pembalik Buka Ulang Hari (sumber `reversal`) bertanggal bulan Final tidak ditolak, tetapi otomatis menjadi koreksi (naik versi, alasan baku). Dengan begitu Buka Ulang Hari tidak pernah tersangkut kunci.
- **Neraca Saldo per versi**: `trial_balance(..., as_version)`. Tanpa versi = semua jurnal (terbaru). Versi N menyembunyikan koreksi yang menaikkan bulan itu di atas N. Layarnya belum punya pilihan versi.
- **Izin Kelola Accounting** (`manage_accounting`): bawaan hanya pemilik; pemilik bisa memberikannya ke manager atau kasir, per peran atau per orang di halaman Izin (tampil bila Accounting aktif). `app.can_view_ledger` kini memeriksa izin ini, sehingga yang berizin juga membaca jurnal, draf, dan Neraca Saldo, memposting dan menolak draf, menutup bulan, dan membuat Adjusting Journal.
- **Layar**: tab Tutup Bulan di Bagan Akun (daftar bulan, status Final, versi, tombol Tutup Bulan, dan Buat Adjusting Journal dengan formulir baris debit dan kredit).

Keputusan kecil yang dicatat:
- Izin Kelola Accounting berlaku untuk semua outlet usaha, bukan per outlet, karena buku besar satu untuk seluruh usaha (Pusat ikut). Berikan hanya ke orang yang boleh melihat semua outlet.
- Tidak ada pembukaan kunci: bulan Final hanya berubah lewat Adjusting Journal (jejaknya selalu ada). Kalau ini terlalu kaku, pembukaan kunci dengan alasan bisa ditambah.
- Layar jurnal manual biasa (bulan terbuka) belum ada; formulir Adjusting memakai bentuk yang sama dan bisa dipakai ulang.
- `app.cost_lock_from` (kunci harga awal dan BoM) memakai aturan tanggal 4 yang sama dan tidak diubah; Tutup Bulan manual belum memajukannya.

Belum di A2c:
- Pemilihan versi di layar Neraca Saldo dan daftar jurnal per bulan.
- Laporan Movement dan Laba Rugi per bulan (yang dikunci "jadi Final" menurut blueprint).
- Daftar Adjusting Journal dan pembatalannya; koreksi hanya bisa dengan Adjusting baru.

---

## Tahap A2d: pembagian biaya Pusat ke outlet

Keputusan pemilik (23 Desember): dasar bagi persen dari Revenue outlet; tiap bulan sistem menyiapkan draf dan pemilik (atau pemegang izin Kelola Accounting) yang memposting; sumber biaya adalah akun beban yang ditandai pemilik; jurnalnya memindahkan beban Pusat ke outlet.

Yang dibangun:
- **Aturan** (`allocation_rules`, satu per akun beban; diatur lewat `set_allocation_rule` dan `remove_allocation_rule`): cara **Persen dari Revenue** (tiap outlet dibebani persen tertentu dari Revenue-nya bulan itu, sesuai keputusan 13) atau **Bagi Saldo Pusat** (saldo beban akun itu di Pusat bulan itu dibagi menurut porsi Revenue tiap outlet; sisa sen jatuh ke outlet terakhir supaya jumlahnya pas).
- **Revenue** = kredit bersih akun bertipe pendapatan di unit outlet itu, pada bulan itu, dari buku. Draf pembagian ditolak bila bulan itu masih punya Draf Jurnal penjualan yang belum diposting atau ditolak, dan bila Revenue bulan itu nol.
- **Draf** (`generate_allocation`, tabel `allocation_runs` dan `allocation_run_lines`): hanya bulan yang sudah lewat. Membuat draf lagi mengganti draf lama yang belum diposting. Satu draf atau satu posting aktif per bulan.
- **Posting** (`post_allocation_run`): satu jurnal bersumber `allocation`, bertanggal akhir bulan: debit akun beban di tiap outlet, kredit akun yang sama di Pusat. Hutang dan Piutang antar outlet otomatis menutup selisih per unit. Bila bulannya sudah Final, jurnal menjadi koreksi (versi bulan naik), sama seperti Draf Settlement. `reject_allocation_run` menolak dengan alasan.
- **Neraca Saldo** punya pilihan Sebelum Pembagian (tanpa jurnal alokasi) dan Sesudah Pembagian (semua jurnal): `trial_balance(..., before_allocation)`. Berlaku juga di unduhan Excel.
- **Layar**: tab Alokasi Pusat di Bagan Akun (aturan, buat draf per bulan, daftar draf dengan posting dan tolak).
- Izin sama dengan A2c: pemilik dan pemegang Kelola Accounting.

Keputusan kecil yang dicatat:
- Tidak ada pekerjaan terjadwal: draf dibuat saat pemilik menekan Buat Draf, bukan otomatis tiap bulan.
- Aturan Persen dari Revenue tidak dibatasi saldo Pusat: bila total yang dibebankan lebih besar dari saldo beban Pusat, saldo akun itu di Pusat menjadi kredit. Pemilik yang menentukan persennya.
- Semua outlet yang punya Revenue bulan itu ikut dibebani; belum ada pengecualian per outlet.
- Akun beban yang dibatasi ke outlet tertentu (Bagan Akun) bisa membuat posting ditolak; pesan database menyebut akunnya.

Belum di A2d: pengecualian outlet per aturan, dasar bagi selain Revenue (tetap, jumlah karyawan), tampilan Laba Rugi per outlet sebelum dan sesudah pembagian (baru Neraca Saldo), dan pembalikan alokasi yang sudah diposting (lewat Adjusting Journal).

---

## Tahap H1: harga jual dengan tanggal mulai berlaku

Keputusan pemilik (23 Desember): ketiga lapis harga berjadwal (harga dasar menu, harga outlet, harga khusus kanal); harga baru berlaku menurut tanggal **hari bisnis** outlet; penjualan susulan dari tablet yang offline memakai harga pada tanggal penjualannya.

Yang dibangun:
- **Tabel** `menu_price_changes`: satu baris per perubahan (menu, lapis `base`/`outlet`/`channel`, outlet atau kanal, harga, tanggal mulai). Satu perubahan per lapis per tanggal. Harga kosong berarti harga outlet ikut harga dasar, atau harga kanal ikut hitungan outlet dan markup. Terbaca semua anggota usaha (kasir membutuhkannya); tulis hanya lewat fungsi.
- **Harga awal.** Kolom lama (`menu_items.price`, `outlet_menu_items.price`, `channel_item_prices.price`) tetap, dan menjadi harga awal: dipakai sampai jadwal pertama sebuah lapis berlaku. Sesudah itu harga di sebuah tanggal adalah baris jadwal terbaru yang tanggal mulainya sudah lewat (`app.base_price_on`, `app.outlet_price_on`, `app.special_price_on`; cerminnya di `src/lib/prices.ts`).
- **Mengatur**: `set_menu_price` (izin ubah menu, langganan POS aktif, akses outlet untuk lapis outlet; tanggal mulai hari ini sampai satu tahun; menyimpan lagi di tanggal yang sama mengganti) dan `cancel_menu_price` (hanya yang belum berlaku; yang sudah berlaku menjadi riwayat). Dicatat di audit.
- **Server**: `record_sale` (inti), `send_to_kitchen` (inti) dan `app.waiter_order_items` menghitung harga pada tanggal hari bisnis shift (pesanan HP pelayan: hari ini). Salinan fungsi lama; yang berubah hanya pencarian harga. Penjualan susulan dengan harga tablet yang berbeda dari harga pada tanggalnya tetap diterima dan ditandai, seperti sebelumnya.
- **Tablet kasir** menyimpan jadwal di salinan offline dan menghitung harga menurut tanggal hari bisnis shift.
- **Layar**: form Ubah Menu, tab Menu outlet, dan Harga Khusus kanal punya kolom Berlaku Mulai (kosong atau hari ini = langsung); halaman Jadwal Harga di Daftar Menu menampilkan yang akan berlaku (bisa dibatalkan) dan riwayat. Daftar menampilkan harga hari ini dan, bila ada, harga yang akan berlaku.
- Penjualan lama tidak berubah: harga tiap baris pesanan sudah tersimpan. Laporan, HPP, dan Menu Engineering tidak disentuh.

Keputusan kecil yang dicatat:
- Kolom harga lama tidak lagi ditimpa oleh layar; semua perubahan harga lewat jadwal, termasuk yang berlaku hari ini.
- Tanggal mulai tidak boleh sebelum hari ini (zona Asia/Jakarta); sejarah tidak bisa ditulis ulang.
- Pilihan tambahan (`modifiers.extra_price`) belum berjadwal.
- Jadwal kanal ikut terhapus bila kanalnya dihapus.
- Tablet yang terus menyala melewati pergantian hari memakai harga hari bisnis shift yang sedang terbuka; harga baru terpakai di shift berikutnya atau saat data dimuat ulang.

Belum di H1: jadwal untuk pilihan tambahan, menjadwalkan ketersediaan menu, mengubah banyak menu sekaligus dengan satu tanggal dari Excel, dan tanggal mulai berbeda per baris di tab Menu outlet (satu tanggal per simpan).

## Tahap O1: pendaftaran usaha 5 langkah dan aturan outlet baru

Keputusan pemilik (23 Desember): lima langkah usulan diterima; outlet baru hanya dibuat super admin Kontinu; Profil Keuangan dipindah menjadi Pengaturan Usaha.

Yang dibangun:
- **Pendaftaran usaha** di `/admin/baru` menjadi lima langkah dalam satu form: (1) Usaha dan Pemilik, (2) Outlet Pertama (kode, zona waktu, Mode POS), (3) Produk yang Dibeli (POS selalu ikut; Inventory, Accounting, CRM, HRIS), (4) Profil Keuangan (boleh dilewati), (5) Tinjau dan Kirim. Tiap langkah diperiksa sebelum lanjut; langkah terakhir menampilkan ringkasan.
- **Satu transaksi**: fungsi `admin_register_business` membuat usaha, outlet pertama dengan Mode POS-nya, langganan POS dan produk pilihan, profil keuangan, dan undangan pemilik; gagal di satu langkah berarti tidak ada yang jadi. Sebelumnya usaha dibuat dulu lalu mode dan profil dipasang terpisah (bisa setengah jadi). Email undangan dikirim sesudahnya.
- **Outlet baru hanya super admin**: `admin_add_outlet` (usaha, nama, kode 2–8 huruf atau angka, zona waktu, Mode POS) dan panel "Tambah Outlet" di Daftar Usaha. Hak insert dan kebijakan `add` pada `outlets` dicabut, jadi pemilik tidak bisa menambah outlet lewat form maupun langsung ke tabel. Tombol Tambah Outlet di halaman Outlet pemilik dihapus; halaman itu menjelaskan bahwa outlet baru ditambahkan tim Kontinu. Pemilik tetap mengubah nama, zona waktu, jam ganti hari, dan menonaktifkan outlet.
- **Pengaturan Usaha**: halaman Profil Keuangan pindah ke `/usaha/[id]/pengaturan-usaha` (menu Pengaturan), ditambah isian Nama Usaha lewat `rename_business` (pemilik dengan langganan aktif, atau super admin). Alamat lama `/profil-keuangan` mengarahkan ke alamat baru. Isi profil keuangan tidak berubah.

Keputusan kecil yang dicatat:
- Mengganti nama usaha belum masuk jejak audit (tabel businesses belum punya pemicu audit).
- Pemilik meminta outlet baru di luar aplikasi (menghubungi Kontinu); belum ada formulir permintaan.
- Mode POS outlet baru dari panel Daftar Usaha dipilih saat dibuat; tidak ada lagi jalur outlet baru yang otomatis Mode Lengkap.
- Peringatan penerapan: migrasi harus diterapkan ke database sebelum kodenya tayang, karena kode baru memanggil fungsi baru dan kode lama memakai insert outlet yang dicabut.

---

## Tahap K2: aplikasi Android dan printer LAN

Keputusan pemilik 30 Desember 2026: hanya untuk outlet **Mode Lengkap** (tablet). Mode Sederhana tetap RawBT dan tidak melihat pengaturan printer.

- Aplikasi `android/` (**Kontinu Kasir**) menampilkan kasir web dan menyediakan `window.KontinuPrinter` untuk mengirim ESC/POS ke IP jaringan lokal, port 9100.
- Tab **Printer** di Outlet (izin Kelola Perangkat): satu printer struk per outlet, satu per stall. Disimpan lewat `set_outlet_printers`, yang menolak Mode Sederhana. Kosong berarti RawBT.
- Cetak otomatis: Kirim ke Dapur, Terima pesanan pelayan, dan Bayar. Tiket meja yang sampai di printer ditandai Sudah Tercetak (artinya byte diterima printer, bukan jaminan kertas keluar).
- Printer tidak menjawab: tiket tetap Belum Tercetak, ada pesan, dan tombol **Cetak lewat RawBT**.
- Lebar kertas (1 Januari 2027): 58 atau 80 mm per printer di tab Printer, bawaan 58; struk, tiket dapur, tes cetak, dan pratinjau struk mengikutinya.
- Aplikasi Windows (1 Januari 2027, folder `windows/`): pembungkus Electron untuk device kasir ber-OS Windows. Semua cetakan lewat aplikasi (tidak ada RawBT); menu Printer memilih per peran antara printer Windows (USB/bawaan), port COM, atau alamat LAN, tersimpan di device, termasuk untuk Mode Sederhana. Belum diuji di device kasir dan printer sungguhan.
- Belum ada: tautan unduh APK (perlu APK rilis bertanda tangan), uji di tablet dan printer sungguhan.

---

## Tahap P: Purchasing (P1 dan P2a sudah dibangun; sisanya rancangan)

Rancangan 30 Desember 2026. Bila berbeda dengan bagian lain dokumen ini atau dengan diagram `alur/03-inventory-purchasing.mmd` (yang masih menyebut FIFO), bagian ini yang berlaku.

**Alur:** SR → PO → GR → Invoice → Pembayaran (bank paling sering, atau petty cash). Di luar barang stok (printing, materai, dan lain-lain) → Disbursement.

### Keputusan umum

1. SR hanya memilih dari Item Master (nama standar sejak awal). Variasi nama vendor hanya muncul di invoice.
2. Invoice diunggah (foto atau PDF) dan wajib sebelum verifikasi. P2a diisi manual; P2b: ekstraksi AI → form dicek user → Simpan Draf atau Submit. Foto bukti saat GR diatur di butir 36.
3. Penerima dan verifikator boleh orang yang sama bila berizin.
4. Item baru hanya dibuat oleh pemegang izin Item Master, dengan pop-up konfirmasi.
5. Satu stok per outlet. SO dihitung per area (Storage, Bar, Kitchen) lalu dijumlahkan; pengambilan harian tidak dicatat.
6. PO dikirim lewat tombol WhatsApp (teks terisi) dan unduh PDF. Belum memakai WhatsApp API.
7. Satu invoice boleh untuk beberapa GR. Jumlah tertagih dicatat per baris barang GR; sisanya bisa ditagih invoice berikutnya sampai habis, dan tidak boleh ditagih dua kali.
8. GR boleh tanpa PO untuk kasus mendadak.
9. Kategori Langsung Dibebankan: tidak distok; jurnal ke akun HPP atau beban saat dibeli. Boleh tetap ada di BoM sebagai catatan dengan nilai 0 (seperti sekarang): takaran tercatat, tidak menambah HPP menu, dan tidak mengurangi stok.

### Harga, pajak, dan Moving Average

10. Diskon nota, ongkir, dan biaya lain dibagi ke barang menurut nilai. Bonus = jumlah masuk dengan harga Rp0. Jaminan kemasan tidak masuk harga.
11. PPN ikut outlet: memungut PPN dan usaha PKP → PPN masukan dipisah; PB1 atau non-PKP → masuk harga barang.
12. GR langsung masuk Moving Average dengan harga sementara: harga PO; GR tanpa PO = harga beli terakhir item di outlet itu; item yang belum pernah dibeli di outlet itu = total harga sesuai nota, wajib diisi penerima. Dasarnya sama dengan harga final: dikonversi ke satuan stok memakai konversi di Item Master, dan tanpa PPN masukan bila butir 11 memisahkannya. PO punya pilihan **Harga Termasuk PPN**. Barang bonus masuk stok dengan harga Rp0. Bila stok nol atau negatif saat GR, Moving Average langsung memakai harga GR itu.
13. PO, GR, dan invoice dicocokkan per baris. Toleransi selisih harga diatur per usaha (bawaan 10%), dihitung per baris barang, ke dua arah. Di atas toleransi: peringatan di layar verifikasi dan perlu persetujuan pemegang izin. Yang ditahan hanya verifikasi dan pembayaran; stok dari GR tetap sudah naik.
14. Saat invoice diverifikasi, selisih dengan harga sementara (naik maupun turun) dibagi: bagian ke persediaan dan Moving Average = min(stok saat verifikasi, qty GR) ÷ qty GR, tidak kurang dari nol; sisanya ke akun Selisih Harga Beli. Contoh: GR 10 kg @Rp40.000, invoice @Rp42.000 (selisih Rp20.000), stok saat verifikasi 4 kg → Rp8.000 ke persediaan, Rp12.000 ke Selisih Harga Beli. Penjualan yang sudah tercatat tidak dihitung ulang. Semua ini di belakang layar.
15. Hitung Ulang HPP tidak menghitung dua kali selisih harga.

### Jurnal

16. Jurnal GR: Persediaan / Barang Diterima Belum Ditagih. Saat invoice diverifikasi: dipindah ke Hutang Usaha.
17. Usaha tanpa Accounting: jurnal tetap dibuat tetapi tidak ditampilkan, supaya Accounting bisa diaktifkan kapan saja tanpa setup ulang. Akun yang belum ada di Bagan Akun usaha lama dibuat otomatis (P2c).

### Koreksi dan pembatalan

18. Salah verifikasi: dibatalkan dengan alasan (tidak dihapus), lalu dicatat ulang.
19. Bulan yang sudah ditutup: harga atau hutang yang salah dikoreksi lewat Adjusting Journal; jumlah dikoreksi lewat opname.
20. Penerimaan yang sudah dibayar tidak bisa dibatalkan sebelum pembayarannya dibatalkan.

### AI dan data vendor

21. Pasangan nama barang vendor ke Item Master disimpan per vendor dan dipakai AI di invoice berikutnya.
22. Invoice ganda (vendor + nomor + total) dicek sebelum Submit.
23. Riwayat harga: tombol ikon di samping kolom harga (verifikasi invoice, PO, Item Master), tooltip "Riwayat Harga". Panel grafik: harga beli 6–12 pembelian terakhir di outlet itu ditandai per vendor, garis Moving Average, dan titik harga nota ini disorot.

Sebelum P2b: penyedia AI dan biaya per dokumen dicek dan disetujui pemilik, karena foto invoice dikirim ke layanan di luar.

### Belanja mendadak dan pengeluaran uang

24. Satu layar **Terima dan Bayar**: alasan wajib, tanpa persetujuan di depan, ditinjau Manager sesudahnya. Batas nominal per transaksi dan per hari per outlet, diatur per usaha. Di atas batas: stok tetap masuk, pembayarannya menunggu persetujuan. Diperinci dan diperbarui di butir 61–63.
25. Petty cash: saldo per outlet, isi ulang, pengeluaran, hitung fisik (rinci di butir 53–58).
26. Pembayaran dan Disbursement digabung dalam satu menu **Pengeluaran Uang**. Disbursement tidak boleh memakai akun persediaan.
27. Uang muka ke vendor dicatat sebagai uang muka, dipotong saat invoice diverifikasi.

### Retur dan transfer

28. Di GR, jumlah ditolak bisa dicatat beserta alasan dan foto; jumlah ditolak tidak masuk stok.
29. Retur setelah invoice diverifikasi: nota kredit yang mengurangi stok dan hutang. Bila invoice sudah dibayar, nota kredit menjadi piutang ke vendor yang dipotong di tagihan berikutnya.
30. Transfer antar outlet sederhana: outlet pengirim mencatat keluar dengan nilai Moving Average, outlet penerima mengonfirmasi jumlah yang diterima. Bukan penjualan. Dijurnal antar unit outlet.

### R&D dan selisih SO

31. Barang tetap masuk stok, ditandai **Untuk R&D** saat beli, dan menjadi kuota per item per outlet.
32. Saat SO, selisih kurang boleh dialokasikan ke R&D paling banyak sisa kuota. Sisanya menjadi selisih dengan alasan (rusak, staff meal, tidak diketahui). Manager mengonfirmasi.

### Catatan P1 (Vendor, SR, PO)

Keputusan kecil saat membangun, bisa diubah:

- PO hanya dibuat dari baris SR yang disetujui. Satu baris SR bisa dipesan bertahap; sesudah penuh tidak bisa dipesan lagi (pesanan terakhir boleh melebihi karena isi kemasan). Purchasing bisa menutup sisa SR dengan alasan.
- PO di atas batas nilai disetujui oleh pemilik.
- Status Terkirim ditandai manual. PDF memakai dialog cetak peramban.
- Antrean **Ajukan Item Baru** belum dibuat: barang baru ditambahkan pemegang izin lewat Item Master.
- Peringatan butir 34 dan pop-up item baru dari GR atau invoice menyusul di P2a.

### Urutan bangun

| Tahap | Isi |
|---|---|
| P1 | Vendor, SR, PO |
| P2a | GR (termasuk jumlah ditolak), invoice manual, Moving Average dengan harga sementara, Saldo Awal, kartu stok (butir 40–47) |
| P2b | Ekstraksi AI invoice, pasangan nama vendor, cek invoice ganda, riwayat harga |
| P2c-1 | Jurnal GR, invoice, dan selisih harga (termasuk susulan sejak P2a); butir 64–67; pemeriksaan otomatis saldo Persediaan di buku = jumlah × Moving Average per outlet; bayar invoice dari bank; butir 49–52 |
| P2c-2 | Petty cash (butir 53–58), petty cash sebagai sumber pembayaran invoice (butir 48), biaya tambahan dari petty cash (butir 59–60), Terima dan Bayar (butir 61–63) |
| P3 | Disbursement, uang muka vendor, nota kredit retur, transfer antar outlet |
| P4 | Laporan hutang dan biaya pembelian |

**Ditunda, jangan dibangun dulu:** central kitchen (produksi barang setengah jadi, SR ke dapur pusat), budget per akun per outlet per bulan, penilaian vendor otomatis dari data GR.

### Persetujuan SR dan PO (dikonfirmasi pemilik)

33. SR dibuat Store Keeper dan disetujui Outlet Manager. Satu orang boleh membuat dan menyetujui sendiri bila punya kedua izin.
34. SR baru diberi **peringatan, bukan diblokir**, bila outlet punya draf GR lebih dari 7 hari (arti "belum lengkap": butir 37). Invoice yang belum datang tidak dihitung, karena vendor bisa menagih bulanan atau dengan tempo. Outlet Manager bisa meloloskan dengan alasan wajib. Aktif mulai P2a, saat GR ada.
35. Tidak ada batas nilai persetujuan PO secara bawaan. Disediakan pengaturan batas per usaha, bawaan mati.

Menggantikan `keputusan-alur.md` soal SR yang ditahan.

### Kelengkapan GR (dikonfirmasi pemilik)

36. Saat GR wajib **minimal satu foto bukti**: nota, invoice, surat jalan, atau foto barang yang diterima bila vendor tidak memberi dokumen. GR yang hanya punya foto barang ditandai **Tanpa Dokumen**, tanpa persetujuan.
37. **GR belum lengkap** = GR yang masih Draf (misalnya belum ada foto apa pun, atau jumlah belum selesai dicek). Draf GR belum menambah stok.
38. Invoice wajib diunggah untuk setiap GR. GR yang belum punya invoice tampil di daftar **GR Belum Ditagih** dan tidak bisa dibayar sampai invoicenya diunggah dan diverifikasi.
39. Draf GR lebih dari 1 hari muncul sebagai pengingat di dashboard outlet. Peringatan saat membuat SR berlaku untuk draf GR lebih dari 7 hari.

### Rincian P2a (dikonfirmasi pemilik, 31 Desember 2026)

40. **Dua langkah.** GR oleh Penerima (izin Terima Barang): jumlah diterima, jumlah ditolak dengan alasan dan foto, dan foto bukti; tanpa harga kecuali untuk kasus di butir 12. Invoice oleh Verifikator (izin Verifikasi Invoice): nomor, tanggal, harga, diskon, ongkir, PPN.
41. **GR tanpa PO:** penerima biasa, tanpa persetujuan di depan; wajib vendor, alasan, barang dari Item Master, jumlah, foto bukti. Ditandai **Tanpa PO**.
42. **Datang sebagian:** PO tetap terbuka dan sisa jumlah tampil di PO; Purchasing bisa menutup sisanya dengan alasan. **Datang lebih:** boleh diterima dengan peringatan dan alasan; kelebihannya memakai harga PO.
43. **Jumlah invoice beda dengan GR:** yang diakui dan dibayar adalah yang lebih kecil. Tagihan di atas jumlah GR dicatat sebagai selisih jumlah pada invoice untuk dikoreksi ke vendor (nota kredit di P3). Tagihan di bawah jumlah GR: sisanya tetap di **GR Belum Ditagih**.
44. **Batal GR** (tidak dihapus, alasan wajib): dicatat sebagai baris keluar di kartu stok pada tanggal pembatalan dengan nilai GR itu; Moving Average sesudahnya menyesuaikan, sejarah sebelumnya tidak diubah. Ditolak bila stok saat itu kurang dari jumlah GR; koreksi lewat opname. Draf: penerima, bebas. Sudah Submit, belum diverifikasi: penerima itu sebelum tutup hari di outlet itu, atau verifikator kapan saja. Sudah diverifikasi: verifikator saja, sesudah invoicenya dibatalkan. Bulan yang sudah ditutup: tidak bisa, koreksi lewat opname.
45. **Kartu stok** per barang: masuk, keluar, saldo, harga rata-rata; tiap baris bisa dibuka ke asalnya.
46. **Stok Masuk manual dihilangkan.** Barang beli lewat GR, koreksi jumlah lewat opname. Stok awal outlet diisi lewat opname pertama dengan jumlah dan harga per barang, ditandai **Saldo Awal**; harganya menjadi Moving Average awal. Hanya sekali per outlet, sebelum ada GR atau pemakaian.
47. **Outlet yang sudah punya stok atau pemakaian** tidak bisa mengisi Saldo Awal: Moving Average dimulai dari Harga Awal yang sudah ada. Di P2a, HPP, nilai stok, dan draf jurnal beralih ke Moving Average.

### Rincian P2c (dibahas pemilik, 31 Desember 2026; belum dibangun)

#### Pembayaran

48. Satu pembayaran bisa dari beberapa sumber (misalnya Rp500.000 dari BCA dan Rp500.000 dari Petty Cash). Sumber petty cash tersedia mulai P2c-2.
49. Pembayaran vendor hanya dibuat dari invoice yang tercatat dan belum lunas (untuk Terima dan Bayar lihat butir 61). Ada peringatan bila ke vendor yang sama sudah ada pembayaran bernominal sama dalam 30 hari terakhir.
50. **Lebih Bayar Vendor:** transfer yang terlanjur dobel atau melebihi tagihan dicatat Dr Lebih Bayar Vendor / Cr Bank, dengan bukti transfer dan alasan wajib. Saldonya tampil per vendor dan bisa dipakai sebagai sumber pembayaran invoice vendor itu berikutnya.
51. **Terima Pengembalian Vendor:** pilih vendor yang punya saldo Lebih Bayar, rekening penerima (bawaan: rekening sumber pembayaran yang lebih, bisa diganti), nominal (boleh sebagian, paling banyak sebesar saldo), bukti wajib. Jurnal: Dr rekening penerima / Cr Lebih Bayar Vendor.
52. Invoice yang sudah dibayar, sebagian atau penuh, tidak bisa dibatalkan selama pembayarannya masih ada. Batal pembayaran hanya untuk salah catat: alasan wajib, jurnal dibalik, tidak dihapus. Urutan batal: pembayaran, invoice, GR. Retur barang yang sudah dibayar menunggu nota kredit (P3); sebelum itu sistem menolak dengan pesan bahwa retur belum tersedia.

Dikonfirmasi pemilik sesudahnya:

- Satu pembayaran bisa untuk beberapa invoice satu vendor, boleh sebagian.
- Izin **Bayar Vendor** terpisah (bawaan hanya pemilik); porsi bank wajib bukti transfer.

Rekening vendor dan jatuh tempo (dikonfirmasi pemilik 1 Januari 2027):

- Cara Bayar vendor hanya Bank atau Petty Cash. Tempo isian terpisah, berlaku untuk keduanya; kosong berarti langsung dibayar.
- Vendor ber-Cara Bayar Bank wajib punya Nama Bank, Nomor Rekening, dan Atas Nama. Vendor lama baru diminta saat datanya diubah.
- Nama Bank dipilih dari daftar bank di Indonesia (`src/lib/banks.ts`), dengan pilihan Bank Lain untuk diketik sendiri.
- Jatuh tempo invoice mengikuti yang tertulis di invoice vendor; kalau tidak ada, tanggal invoice ditambah tempo vendor. Ditetapkan saat verifikasi, tidak ikut berubah bila tempo vendor diganti.
- Keputusan teknis (boleh diubah pemilik): rekening tujuan disimpan di tiap pembayaran bank; di layar pembayaran nomor rekening hanya tampil bagi pemegang Bayar Vendor; kewajiban isi rekening diperiksa aplikasi, bukan database.

Catatan P2c-1 (keputusan teknis, boleh diubah pemilik):

- Pembayaran dicatat per outlet; satu transfer untuk beberapa outlet dicatat satu per outlet.
- GR bertanggal hari ini tidak pernah dianggap Susulan, juga bila opname sudah disetujui lebih dulu di hari itu.
- Kategori yang langsung dibebankan tetapi belum punya akun beban dijurnal ke HPP Makanan.
- Stock Awal, opname, dan pemakaian belum otomatis dijurnal oleh tahap ini, sehingga laporan Cek Buku Pembelian menampilkan selisihnya dan tidak memblokir apa pun.

#### Petty cash

53. Satu akun Petty Cash per outlet, mencakup uang tunai dan rekening digital khusus petty cash. Sumbernya tidak perlu dipilih saat mencatat pengeluaran.
54. Pengeluaran melebihi saldo: Petty Cash dikredit sampai nol, sisanya ke **AP - PC** (reimbursement). Saldo Petty Cash di buku tidak pernah minus. Layar menampilkan saldo Petty Cash, saldo AP - PC, dan saldo bersih (Petty Cash − AP - PC) yang boleh minus. Nama penalang tidak dicatat.
55. **Batas AP - PC** per outlet, diatur per usaha (bawaan: sama dengan modal petty cash outlet itu). Pengeluaran yang melewatinya tetap dicatat dengan status **Menunggu Persetujuan** finance atau pemilik. Status itu hanya untuk pembayarannya; barang stok tetap masuk persediaan dan Moving Average saat dicatat. Pengeluaran yang masih menunggu ikut diganti saat isi ulang (uangnya sudah keluar) dan ditandai di layar persetujuan isi ulang.
56. **Isi ulang** berupa pengajuan dan mengembalikan saldo ke modal tetap. Nominal = saldo AP - PC + (modal − saldo Petty Cash di buku), dikunci saat diajukan. Jurnal otomatis: Dr AP - PC (sebesar saldo saat diajukan), Dr Petty Cash (modal − saldo saat diajukan) / Cr Bank. Pengeluaran sesudah pengajuan ikut pengajuan berikutnya. Hitung fisik tidak wajib saat pengajuan.
57. **Hitung fisik** minimal sebulan sekali per outlet: uang tunai di laci + saldo rekening digital (foto saldo wajib). Selisih dijurnal ke **Selisih Kas** (kurang: Dr Selisih Kas / Cr Petty Cash; lebih: sebaliknya). Tidak menahan penguncian bulan, karena bulan lalu terkunci otomatis tanggal 4; sebagai gantinya ada pengingat dan daftar outlet yang belum hitung fisik bulan itu.
58. **Riwayat Petty Cash** per outlet, seperti mutasi rekening: tanggal, jenis (pengeluaran, isi ulang, hitung fisik, selisih kas), keterangan, keluar, masuk, saldo Petty Cash berjalan, saldo AP - PC berjalan. Baris bisa dibuka untuk foto nota, status persetujuan, dan pencatat. Pemegang petty cash melihat outletnya; finance dan pemilik melihat semua outlet dengan filter outlet dan periode. Bisa diunduh ke Excel.

#### Biaya tambahan (parkir, ongkir)

59. Masuk harga barang (lihat butir 10). Bisa dibayar dari Petty Cash walau tagihan vendornya masuk hutang.
60. Batal GR yang biaya tambahannya sudah dibayar: stok keluar senilai GR termasuk biaya tambahan (butir 44). Jurnal: Dr Barang Diterima Belum Ditagih (nilai barang), Dr Beban Ongkir Pembelian (biaya tambahan) / Cr Persediaan (total). Pembayaran biaya tambahan tidak dibatalkan.

#### Terima dan Bayar (beli langsung)

61. Satu layar, alasan wajib, batas per transaksi dan per hari per outlet. Dua jalur: **Sudah Dibayar** (invoice dibuat otomatis dari penerimaan itu, lalu tercatat lunas) dan **Belum Dibayar** (menjadi hutang, mengikuti jalur invoice dan pembayaran biasa).
62. Sudah dibayar di atas batas: tetap dicatat dengan status **Menunggu Persetujuan**. Bila ditolak: jurnal dan stok tidak berubah, ditandai **Ditolak** dengan alasan wajib dari yang menolak, tidak menjadi piutang staf.
63. **Laporan Pengecualian Pembelian** untuk pemilik, per bulan, per outlet, dan per staf: jumlah dan nilai transaksi di atas batas, berapa disetujui, berapa ditolak.

#### Tanggal jurnal dan bulan Final

64. Setiap jurnal punya tanggal dokumen dan tanggal posting. Bulan tanggal dokumen masih terbuka: tanggal posting = tanggal dokumen. Sudah Final: tanggal posting = tanggal 1 bulan terbuka berikutnya, ditandai **Susulan**. Jurnal susulan tidak mengubah bulan Final; koreksi bulan Final tetap lewat Adjusting Journal (butir 19). Ada laporan Jurnal Susulan per bulan per outlet.
65. Tanggal GR bawaan = hari dicatat. "Opname terakhir" di butir ini dan butir 66 berarti opname terakhir outlet itu **yang menghitung item tersebut**, karena opname bisa hanya sebagian item; dinilai per baris GR. Tanggal dokumen setelahnya: stok masuk pada tanggal dicatat, sejarah tidak diubah; bila stok sedang minus, Moving Average = harga GR.
66. Tanggal dokumen sebelum atau sama dengan opname terakhir hanya lewat **GR Susulan** (alasan wajib). Di kartu stok, pada tanggal dicatat, dua baris: masuk sejumlah GR dengan harga GR, lalu **Koreksi GR Susulan** keluar dengan jumlah dan harga yang sama, merujuk opname yang menyerapnya. Saldo dan Moving Average tidak berubah. Jurnal: Dr Persediaan / Cr Barang Diterima Belum Ditagih, lalu Dr Selisih Persediaan / Cr Persediaan. Saat invoicenya diverifikasi, seluruh selisih harga ke Selisih Persediaan. GR tetap bisa ditagih dan dibayar seperti biasa. Laporan pembelian dan food cost menghitung baris GR Susulan sebagai pembelian.
67. Akun **Selisih Persediaan** berada di kelompok HPP pada Bagan Akun bawaan.

#### Dikonfirmasi pemilik (1 Januari 2027)

68. **Pengaju dan penyetuju isi ulang:** pemegang petty cash mengajukan, finance atau pemilik menyetujui. Pengaju tidak boleh menyetujui pengajuannya sendiri, kecuali diberi izin terpisah yang diatur pemilik (bawaan mati); pemilik selalu boleh. Riwayat menandai pengajuan yang pengaju dan penyetujunya orang yang sama.
69. **Pengeluaran petty cash non-stok** memakai kategori awam dan "Lain-lain" (keterangan wajib), tanpa persetujuan per transaksi; Batas AP - PC (butir 55) tetap berlaku. Kategori dipetakan ke akun oleh finance, bukan dipilih staf. Foto nota boleh kosong asal keterangan diisi, hanya sampai batas nominal per usaha; di atas itu foto wajib.
70. **Ongkos yang notanya menyusul:** porsi stok tersisa ke Persediaan (ikut Moving Average), porsi terpakai ke Selisih Harga Beli (rumus butir 14). Bila satu penerimaan berisi beberapa barang, ongkos dibagi dulu menurut nilai (butir 10). Penjualan yang sudah tercatat tidak dihitung ulang.

Penegasan butir 56: yang dilunasi saat dana ditransfer hanya AP - PC sebesar yang diajukan, sehingga saldo Petty Cash kembali ke modal utuh. AP - PC dari pengeluaran sesudah pengajuan tetap tercatat dan dibayar di pengajuan berikutnya.

Catatan P2c-2 bagian petty cash (keputusan teknis, boleh diubah pemilik):

- Izin: **Pegang Petty Cash** (bawaan pemilik dan manager), **Setujui Petty Cash** (bawaan pemilik), **Setujui Petty Cash Sendiri** (bawaan pemilik). Aturan menyetujui sendiri juga berlaku untuk pengeluaran di atas batas.
- Modal, batas, dan saldo awal diisi pemilik; pemetaan kategori ke akun oleh pemegang Kelola Accounting.
- Batas tanpa foto nota bawaan Rp50.000 per usaha. Foto saldo digital wajib bila saldo digitalnya lebih dari nol.
- AP - PC memakai akun AP - Employee Reimbursement; Selisih Kas memakai Cash Over / Short.
- Satu outlet hanya boleh punya satu pengajuan isi ulang yang menunggu. Transfer yang salah catat bisa dibatalkan selama uangnya masih ada di Petty Cash.

Dikonfirmasi pemilik (1 Januari 2027): biaya tambahan dicatat dari Petty Cash dan dibayar dari Petty Cash saja.

Catatan P2c-2 bagian biaya tambahan (keputusan teknis, boleh diubah pemilik):

- Di Catat Pengeluaran dipilih penerimaan barang (90 hari terakhir); kategori tidak diisi. Aturan foto nota dan Batas AP - PC sama dengan pengeluaran biasa.
- Dibagi menurut nilai barang (butir 10). Porsi stok yang masih ada ke Persediaan, sisanya ke Selisih Harga Beli; yang langsung dibebankan ke bebannya; baris GR Susulan ke Selisih Persediaan.
- Batal GR: hanya porsi yang masuk persediaan yang pindah ke akun baru **Beban Ongkir Pembelian**; porsi yang sudah di Selisih Harga Beli tetap di sana.
- Salah catat bisa dibatalkan selama GR-nya belum dibatalkan.

Dikonfirmasi pemilik (1 Januari 2027) untuk Terima dan Bayar: sumber dana Petty Cash atau Bank (bank perlu izin Bayar Vendor); ada izin baru Terima dan Bayar; tinjauan butir 24 lewat tombol Sudah Ditinjau; selama batas belum diisi, tanpa batas.

Catatan P2c-2 bagian Terima dan Bayar (keputusan teknis, boleh diubah pemilik):

- Izin bawaan: pemilik dan manager. Izin ini sendiri cukup untuk menerima barang dan membayar dari Petty Cash, hanya lewat layar ini.
- Harga stok memakai total harga di nota, juga untuk barang yang sudah pernah dibeli. Tanpa PPN dan diskon; vendor dipilih dari daftar vendor; satu foto nota sekaligus menjadi berkas invoice.
- Belum Dibayar menjadi penerimaan biasa; invoice dan pembayarannya lewat jalur biasa.
- Batas per transaksi dan per hari diatur pemilik, berlaku untuk semua outlet, dihitung per outlet, hanya untuk yang sudah dibayar. Penerimaan yang dibatalkan tidak dihitung.
- Persetujuan di atas batas oleh pemegang Setujui Petty Cash (milik sendiri perlu Setujui Petty Cash Sendiri). Tinjauan oleh Manager atau pemilik, bukan oleh pencatatnya kecuali pemilik.
- Disetujui atau ditolak hanya tanda. Pembatalan tetap berurutan: pembayaran, invoice, lalu penerimaan (butir 52).

Di luar P2c: retur, nota kredit, uang muka vendor, transfer antar outlet, Disbursement (P3).

## HPP per Outlet di Layar BoM dan Menu (2 Januari 2027)

Hanya tampilan; HPP penjualan dan Settlement tidak berubah.

- HPP-1. Daftar BoM, editor BoM, dan daftar Menu mengikuti pilihan outlet di header. Semua Outlet berarti semua outlet aktif yang boleh diakses. Pengguna dengan satu outlet selalu melihat outlet itu.
- HPP-2. Satu outlet: harga bahan sama dengan Settlement. Semua Outlet: total nilai stok dibagi total qty, tanpa outlet yang stoknya nol atau minus. Stok habis di semua outlet: rata-rata harga terakhir tiap outlet yang pernah membeli. Belum pernah dibeli: harga awal. Rentang HPP antar outlet tampil di bawah angka.
- HPP-3. Penanda bila ada bahan masih harga awal atau langsung dibebankan (Rp0), dengan nama bahannya saat ditekan.
- HPP-4. Editor BoM: tiap baris bahan menampilkan harga yang dipakai, sumbernya, dan harga awal sebagai pembanding.
- HPP-5. Label "per hari ini", rincian bahan dan biaya tidak langsung, dan food cost di daftar Menu (harga outlet terpilih, atau harga dasar bila Semua Outlet). Disembunyikan untuk pelanggan POS saja.
