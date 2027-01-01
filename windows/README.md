# Kontinu Kasir untuk Windows

Pembungkus halaman kasir (`/kasir`) dengan cetak langsung ke printer. Penjualan, mode offline, dan
pengaturan lain sama dengan di peramban.

## Membuat aplikasinya

Butuh Node.js dan internet (mengunduh Electron sekitar 100 MB pada pemasangan pertama).

```powershell
cd windows; npm install
```

```powershell
cd windows; npm run dist
```

Hasilnya di `windows/dist/`: berkas pemasang dan versi portabel. Aplikasi belum ditandatangani, jadi
Windows SmartScreen akan memperingatkan; pilih **More info**, lalu **Run anyway**.

Untuk mencoba tanpa membuat berkas `.exe`: `npm start`. Server lain bisa dipilih lewat variabel
lingkungan `KONTINU_URL`.

## Mengatur printer di device

Menu **Printer**. Tiap peran (struk, tiket dapur, stall) bisa memakai:

| Pilihan | Untuk |
| --- | --- |
| Printer Windows | Printer USB atau bawaan yang sudah terpasang di Windows. Byte dikirim mentah (ESC/POS). |
| Port COM | Printer serial, USB-serial, atau Bluetooth yang muncul sebagai COM. |
| Alamat LAN | Printer jaringan, port 9100. |

Tanpa pilihan, dipakai alamat LAN yang diisi di Kontinu (Outlet, tab Printer). Tiket stall tanpa
pilihan dan tanpa alamat keluar di printer Tiket Dapur, atau printer Struk. Stall muncul di daftar
sesudah pernah mencetak sekali.

Lebar kertas (58 atau 80 mm) diatur di Kontinu, tab Printer, khusus outlet Mode Lengkap.
