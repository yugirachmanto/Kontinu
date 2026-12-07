-- Izin baru "Lihat Penjualan". Dipisah dari migrasi yang memakainya karena nilai enum baru
-- tidak boleh dipakai di transaksi yang sama dengan saat ia ditambahkan.
alter type public.permission_code add value 'view_sales';
