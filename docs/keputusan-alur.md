# Keputusan alur Kontinu v2

Dicatat 15 Desember 2026. Sumber: flowchart "Alur kerja Kontinu" versi 2, yang sudah memasukkan jawaban dari dokumen AGRANUSA ERP Master Module Map v0.3. Diagramnya ada di [alur/](alur/):

| Berkas | Isi |
|---|---|
| [00-alur-besar.mmd](alur/00-alur-besar.mmd) | Alur besar antar produk |
| [01-onboarding.mmd](alur/01-onboarding.mmd) | Onboarding usaha baru |
| [02-pos.mmd](alur/02-pos.mmd) | Satu hari bisnis di POS |
| [03-inventory-purchasing.mmd](alur/03-inventory-purchasing.mmd) | Purchasing dan Inventory |
| [04-accounting.mmd](alur/04-accounting.mmd) | Accounting dan Finance |
| [05-crm.mmd](alur/05-crm.mmd) | CRM dan Marketing |
| [06-hris.mmd](alur/06-hris.mmd) | HRIS dan Payroll |

Arti warna di diagram: hijau sudah ada di kode, kuning sebagian, abu-abu putus-putus sudah diputuskan tetapi belum dibangun, ungu diambil dari dokumen alur AGRANUSA, merah muda masih tebakan.

## Definisi angka penjualan

Dipakai di kode mulai Tahap C1. Angka laporan yang sudah ada tidak berubah; definisi ini ditambahkan sebagai kolom atau laporan baru.

| Angka | Definisi |
|---|---|
| Gross Sales | Penjualan sebelum diskon, sesuai definisi yang sudah ada di laporan |
| Sales Collect | Gross Sales minus diskon, minus void, minus MDR perkiraan |
| Revenue | Sales Collect minus pajak (PB1 atau PPN) dan service charge |
| Transaksi | Bill unik yang sudah dibayar |

Sales Collect berstatus **Sementara** saat Settlement, karena MDR masih perkiraan per metode bayar. Status menjadi **Final** setelah rekonsiliasi payout di Accounting mencatat MDR aktual. Buka Ulang Hari membuat Settlement versi baru dengan angka yang dihitung ulang.

## Tahap C1: tambahan POS (dikerjakan sekarang)

- **Pax.** Jumlah tamu per pesanan, 1 sampai 999. Makan di tempat diisi saat buka meja oleh kasir atau pelayan dan bisa diubah sebelum dibayar; pindah atau gabung meja menjumlahkan pax. Bawa pulang dan online otomatis 1. Pax tercatat di pesanan asal; pisah bill tidak menggandakan pax.
- **Identitas pelanggan.** Pengaturan per usaha: Mati (bawaan), Opsional, Wajib. Nama PIC dan nomor HP atau WA diisi setelah pesanan dikonfirmasi, sebelum Bayar; kasir mengetik 0 bila pelanggan menolak. Mode Wajib menahan Bayar sampai nomor valid atau 0 diisi. Pelanggan dicatat di tabel Core `customers` per usaha, dari server saat pesanan dibayar, supaya penjualan offline tetap tercatat.
- **MDR perkiraan.** Persentase per metode bayar, diatur pemilik. Tunai selalu 0.
- **Foto serah terima uang.** Pengaturan per outlet: Mati, Opsional (bawaan), Wajib. Satu foto per versi Settlement di Storage privat; mode Wajib menahan kunci hari sampai foto terunggah.
- **Laporan.** Gross Sales, Sales Collect (Sementara atau Final), Revenue, transaksi, pax, rata-rata per transaksi, rata-rata per pax; per outlet dan per tanggal operasional.

## Tahap P1: pesanan dari HP pelayan

- **Akun pribadi.** Pelayan masuk dengan akunnya sendiri di HP (bukan perangkat terpasang). Izin baru **Kirim Pesanan dari HP** (bawaan: semua peran) bisa dicabut per orang di menu Izin.
- **Alur.** Pelayan memilih meja, mengisi jumlah tamu bila meja belum punya tagihan terbuka, memilih menu, pilihan, dan catatan, lalu menekan Kirim ke Kasir. Server mencatatnya sebagai Menunggu Kasir dengan nama dan harga menu saat itu. Pelayan tidak punya tombol bayar, diskon, atau batal.
- **Kasir menerima.** Tablet kasir yang membuka shift menanyakan pesanan baru tiap 10 detik dan berbunyi bila ada yang masuk. Tombol Pesanan Pelayan menampilkan jumlahnya. Kasir menekan **Terima dan Cetak**, atau **Tolak** dengan alasan opsional.
- **Terima = Kirim ke Dapur biasa.** Tablet membuka meja bila perlu (jumlah tamu dari pelayan), lalu mengirim isinya lewat `send_to_kitchen` dengan penanda pesanan pelayan. Harga yang tercatat dihitung server saat itu, seperti kiriman dapur lain. Pesanan untuk meja yang tagihannya sudah terbuka menjadi kiriman tambahan; jumlah tamu dari pelayan diabaikan.
- **Hanya saat tersambung.** Terima hanya bisa bila tablet tersambung dan antrean tablet kosong, supaya satu pesanan tidak diterima dua kali dari dua tablet. Tagihan meja yang terbuka di tablet lain diterima dari tablet itu.
- **Kasir tersambung.** Artinya ada shift terbuka di outlet dan tabletnya melapor dalam satu menit terakhir. Tanpa itu, Kirim di HP pelayan nonaktif, muncul "Bawa pesanan ke kasir", dan pesanan tetap sebagai draf di HP. Draf tidak pernah terkirim sendiri.
- **Status di HP pelayan.** Draf, Mengirim, Menunggu Kasir, Diterima Kasir, Tiket Dicetak, Ditolak Kasir. Tiket Dicetak muncul saat kasir menandai Sudah Tercetak di tiket meja; cetak lewat RawBT tidak bisa diketahui berhasil atau tidak, jadi tiket tetap Belum Tercetak sampai ditandai.
- **Harga di HP pelayan.** Harga menu dan subtotal, belum pajak dan service. Tagihan sementara menyusul di Tahap P2.
- **Belum di P1.** Ubah pax, pindah atau gabung meja dari HP pelayan, tagihan sementara, dan layar daftar menu dengan ketersediaannya. Pelayan tetap bisa memakai menu Meja untuk status meja, Pelanggan Pulang, dan Meja Siap.

## Tahap P2: aksi meja dan tagihan sementara dari HP pelayan

- **Aksi dari HP.** Di panel meja, pelayan bisa **Dudukkan Tamu** di meja kosong (dengan jumlah tamu, tanpa pesanan), **ubah jumlah tamu**, dan **Pindah atau Gabung Meja**. Saat memilih meja tujuan: meja kosong berarti pindah, meja yang tagihannya terbuka di kasir berarti gabung. Buat Pesanan tetap seperti P1.
- **Diterapkan otomatis oleh tablet kasir.** Pax, pindah, dan gabung dipegang tablet (supaya tetap jalan offline), jadi HP hanya mengirim permintaan. Tablet yang memegang meja mengambilnya tiap 10 detik dan menerapkannya sendiri dengan fungsi meja yang sudah ada, tanpa ketukan kasir. Kasir melihat pemberitahuan, misalnya "Sinta memindahkan Meja A1 ke Meja A3." Status di HP pelayan: Menunggu Kasir, Diterapkan Kasir, atau Ditolak Kasir dengan alasannya.
- **Ditolak otomatis bila:** antrean tablet belum terkirim; meja sedang di layar Bayar; meja tujuan tidak sesuai (pindah ke meja bertagihan, gabung ke meja tanpa tagihan, meja masih terisi atau belum dibersihkan); atau, khusus gabung, salah satu tagihannya sedang dibuka di layar kasir (isi keranjang kasir bisa tertimpa). Ubah pax dan pindah tetap diterapkan walau meja sedang dibuka di layar kasir.
- **Hanya saat kasir tersambung**, sama seperti P1. Karena satu outlet hanya boleh punya satu shift terbuka, selalu ada paling banyak satu tablet yang memegang meja. Dudukkan Tamu ditujukan ke tablet itu.
- **Tablet melapor mejanya.** Bersama pertanyaan tiap 10 detik, tablet melapor meja yang terbuka di tablet itu beserta pax. HP pelayan jadi melihat meja yang dibuka di kasir walau belum dikirim ke dapur (tampil Belum Bayar) dan jumlah tamunya. Laporan dari tablet yang tidak tersambung (lebih dari satu menit) tidak dipakai.
- **Tagihan Sementara.** Isinya item yang sudah dikirim ke dapur untuk tagihan meja itu (termasuk meja yang digabung), ditambah pajak, service, dan pembulatan yang dikunci saat meja dibuka. Diskon dan item yang belum dikirim tidak termasuk. Hanya dilihat, tidak dicetak. Hitungannya di HP memakai modul yang sama dengan kasir.
- **Tablet lama.** Tablet yang belum memuat ulang tetap menerima pesanan pelayan lewat `waiter_inbox`, tetapi tidak melapor meja dan tidak menerapkan aksi meja. Muat ulang halaman kasir sekali setelah pembaruan.

## Keputusan 16 Desember

Hasil meeting pemilik dan jawaban pemilik, 16 Desember 2026. Urutan tahapnya di `docs/instruksi-pos-v3.md`. Keputusan di sini menggantikan keputusan lama yang bertentangan (ditandai di bawah).

1. **POS dua mode.** Mode Sederhana memakai HP, Mode Lengkap memakai tablet. Mode diputuskan Kontinu bersama pihak bisnis di awal (saat registrasi), karena setupnya berbeda, termasuk perangkat dan printer. Mode bukan pilihan per perangkat dan tidak bisa diganti sendiri oleh pengguna. Mode disimpan per outlet dan hanya super admin Kontinu yang bisa mengubahnya. Mode Sederhana hanya bayar di depan: tanpa meja, tanpa pesanan dari HP pelayan, tanpa pisah bill.
2. **Stall** adalah tempat CO dicetak di dalam satu outlet dan satu bill. Tidak ada laporan penjualan per stall.
3. **Cetak CO otomatis** ke printer LAN atau WiFi di tiap stall, lewat aplikasi Android di tablet kasir. Mode Sederhana (HP) tetap punya RawBT sebagai cadangan bila printer LAN bermasalah.
4. **Pelanggan POS saja tidak punya HPP sama sekali.** HPP hanya ada bila produk Inventory aktif, dihitung dari BoM dan Moving Average (lihat keputusan 9). Ini menggantikan keputusan 11 Desember (harga modal manual per menu dan BoM di POS).
5. **Item Master, UoM, BoM, dan Menu Engineering** hanya terbuka untuk pelanggan Inventory. Saat Inventory diaktifkan, pelanggan wajib membuat BoM untuk menu yang ada.
6. **Penjualan sebelum BoM selesai tetap ditampung** dan dihitung belakangan ("sync later"), dengan aturan di tahap I3.
7. **Pemakaian bahan** dipotong dari BoM saat Settlement. Produksi per order dan batch WIP dengan pemakaian aktual menyusul.
8. **CoA bawaan hanya level 1 dan 2.** Bila satu cabang akun hanya punya 2 level, akun level 2 itu yang dipakai untuk mencatat. Bila pengguna menambah level 3, level 1 dan 2 menjadi header dan level 3 yang dipakai, begitu seterusnya sampai level 4. Pengecualian: akun yang dipakai penjurnalan otomatis (contoh Kas Kasir, Penjualan Makanan, Hutang PB1) dibuat otomatis di level 3. Dua usaha yang sudah ada tetap memakai CoA lamanya.
9. **Nilai persediaan memakai Moving Average per item per outlet**, sesuai blueprint. Ini menggantikan keputusan 11 Desember (HPP FIFO). Ada juga **harga rata-rata pembelian bulanan** per item per outlet untuk Menu Engineering (tahap I2 dan I4).
10. **Stok per outlet:** item didaftarkan sekali per usaha lalu diaktifkan per outlet. Tiap item di tiap outlet punya Bin Card. Opname dilakukan tiap akhir minggu; opname bertanggal hari terakhir bulan adalah opname akhir bulan untuk tutup buku. Tidak ada formulir opname bulanan terpisah (tahap I3).
11. **Harga jual punya tanggal mulai berlaku** (tahap H1).
12. **Bulan Final:** laporan bulan lalu dikunci tanggal 4 bulan berikutnya. Revisi sesudahnya hanya lewat Adjusting Journal yang membuat versi baru (tahap A2).
13. **Beban terpusat dari Revenue:** selain pembagian biaya Pusat, usaha bisa membebankan biaya seperti SST, Marketing, dan gaji HQ ke outlet sebesar persen dari Revenue outlet (tahap A2).
14. **Istilah penjualan mengikuti blueprint:** Gross Sales, Sales Collect (Gross dikurangi diskon, void, MDR), dan Revenue (Sales Collect dikurangi pajak dan service). Kata "Revenue Net" di layar diganti Revenue.

Keputusan lama yang tetap berlaku: biaya tidak langsung opsional 10 persen masuk jurnal HPP, transfer dinilai dari Moving Average pengirim saat dikirim untuk jumlah yang diterima, harga jual, konversi satuan, dan BoM berversi dengan tanggal berlaku, jurnal penjualan satu per hari per outlet, PB1 dan PPN.

## Keputusan yang sudah dikunci (belum dibangun)

Untuk produk berikutnya. Poin HPP FIFO di bawah digantikan keputusan 16 Desember nomor 9 (Moving Average).

- **Peran proses**: Purchasing, AP Officer, Approver. Bawaannya dipegang pemilik; usaha besar bisa memisahkannya ke anggota lain.
- **Purchasing**: Store Keeper membuat Store Request, Outlet Manager menyetujui. SR baru ditahan bila outlet punya penerimaan lebih dari 7 hari yang GR atau invoicenya belum lengkap. Purchasing membuat PO per vendor; satu SR bisa jadi beberapa PO. Bila budget dipakai, PO diuji ke budget disetujui minus aktual minus PO terbuka. Tidak ada batas nilai persetujuan PO.
- **Penerimaan**: Store Keeper membuat GR dan mengunggah invoice. Qty langsung bertambah, harga berstatus Menunggu Verifikasi. Purchasing memverifikasi PO, GR, invoice, dan termin bayar, lalu memetakan baris ke Item Master dan satuan beli. Setelah itu nilai lapisan FIFO terisi dan jurnal pembelian serta hutang dibuat.
- **HPP tetap FIFO per outlet.** Transfer antar outlet divalidasi penerima dan dinilai dari lapisan FIFO pengirim. (AGRANUSA memakai harga rata-rata; Kontinu tidak.)
- **Opname**: akhir minggu dan akhir bulan. PIC memverifikasi selisih, lalu Stock Adjustment dengan draf jurnal AI.
- **Vendor**: skor 50 persen dari outlet penerima, 50 persen dari Purchasing.
- **Hutang**: status To Pay H-3 sebelum jatuh tempo. Payment Voucher mingguan, hari bayar bisa diatur per usaha. Approver memilih invoice yang dibayar (notifikasi H-1). AP Officer membayar, mengunggah bukti, AI menyiapkan jurnal pembayaran, invoice jadi Done.
- **Penjualan non-POS**: pesanan dengan DP, Finance memverifikasi DP dari mutasi bank, Sales Invoice memakai DP, sisa jadi piutang.
- **Bank**: impor mutasi, sistem mengusulkan pencocokan dari tanggal, jumlah, referensi; Finance mengonfirmasi. Payout non-tunai bisa mencakup beberapa Settlement; MDR aktual mengubah Sales Collect jadi Final.
- **Tutup bulan**: laporan Movement, dikunci jadi Final tanggal 4. Draf jurnal AI selalu diverifikasi sebelum posting.
- **Budget**: per outlet dan pusat, budget vs aktual, sisa setelah PO terbuka.
- **Master data**: harga jual, konversi satuan, dan BoM berversi dengan tanggal berlaku; dokumen menyimpan versi yang dipakai.
- **CRM**: pelanggan dikenali dari nomor HP; pertama kali New, berikutnya Regular. Pertanyaan "tahu dari mana" di transaksi pertama per brand. QR feedback pada struk acak, target 100 respons per outlet per bulan, CSAT 1 sampai 5 dan NPS 0 sampai 10, hadiah Special Menu ditukar di outlet asal sebelum hari ditutup. RCR dan CAC per outlet. Nomor 0 dibersihkan bulanan.
- **HRIS v1**: satu ID karyawan, penempatan dengan tanggal berlaku, roster, absensi dengan cek roster dan lokasi (gagal = Pending Verification, koreksi dengan bukti), Payroll Register 26 sampai 25 dikunci tanggal 25, Approver menyetujui, bayar tanggal 28, AI menyiapkan jurnal gaji. Tugas, SOP, KPI, dan penilaian kinerja masuk tahap lanjut.

## Masih terbuka

- ~~Kapan halaman super admin untuk menambah produk dibangun.~~ Dibangun di Tahap S1.
