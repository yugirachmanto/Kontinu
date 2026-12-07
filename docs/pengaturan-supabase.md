# Pengaturan Supabase dan akun pertama

Dilakukan sekali, di dashboard proyek "Kontinu". Migrasi `core` dan `access` sudah diterapkan (30 November 2026).

## 1. Kunci rahasia

Settings → API Keys → salin **secret key**, tempel ke `.env.local` pada `SUPABASE_SECRET_KEY`. Jangan dikirim lewat chat dan jangan masuk git. Tanpa kunci ini undangan tetap tercatat, tetapi emailnya tidak terkirim.

## 2. Alamat aplikasi dan email undangan

- Authentication → URL Configuration → **Site URL**: `http://localhost:3000` selama pengembangan.
- Template email dibiarkan bawaan. Supabase mensyaratkan SMTP sendiri untuk mengubahnya, jadi aplikasi menerima tautan bawaan: menampilkan email tujuan, menunggu **Lanjutkan**, lalu membuka halaman atur sandi.
- Sementara. Sebelum ada pelanggan: pasang SMTP sendiri dengan domain Kontinu, lalu ubah template **Invite user** menjadi tautan ke `{{ .SiteURL }}/auth/konfirmasi?token_hash={{ .TokenHash }}&type=invite`. Pengirim bawaan juga dibatasi dan hanya untuk uji.

## 3. Super admin Kontinu pertama

1. Authentication → Users → **Add user** → isi email dan sandi, centang konfirmasi otomatis.
2. SQL Editor, ganti alamat emailnya:

```sql
insert into app.platform_admins (user_id)
select id from auth.users where email = 'alamat@anda';
```

3. Jalankan `npm run dev`, buka `http://localhost:3000`, masuk, lalu pilih **Admin Kontinu**.
