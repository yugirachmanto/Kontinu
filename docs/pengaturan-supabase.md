# Pengaturan Supabase dan akun pertama

Dilakukan sekali, di dashboard proyek "Kontinu". Migrasi `core` dan `access` sudah diterapkan (30 November 2026).

## 1. Kunci rahasia

Settings → API Keys → salin **secret key**, tempel ke `.env.local` pada `SUPABASE_SECRET_KEY`. Jangan dikirim lewat chat dan jangan masuk git. Tanpa kunci ini undangan tetap tercatat, tetapi emailnya tidak terkirim.

## 2. Alamat aplikasi dan email undangan

- Authentication → URL Configuration → **Site URL**: `http://localhost:3000` selama pengembangan.
- Authentication → Emails → **Invite user**, ganti isinya:

```html
<p>Anda diundang ke Kontinu.</p>
<p><a href="{{ .SiteURL }}/auth/konfirmasi?token_hash={{ .TokenHash }}&type=invite">Terima undangan</a></p>
```

Email bawaan Supabase dibatasi jumlahnya dan hanya untuk uji. Sebelum ada pelanggan, pasang SMTP sendiri.

## 3. Super admin Kontinu pertama

1. Authentication → Users → **Add user** → isi email dan sandi, centang konfirmasi otomatis.
2. SQL Editor, ganti alamat emailnya:

```sql
insert into app.platform_admins (user_id)
select id from auth.users where email = 'alamat@anda';
```

3. Jalankan `npm run dev`, buka `http://localhost:3000`, masuk, lalu pilih **Admin Kontinu**.
