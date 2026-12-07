-- Izin baru "Terima Pembayaran". Dipisah dari migrasi penjualan karena nilai enum baru
-- tidak boleh dipakai di transaksi yang sama dengan saat ia ditambahkan.
alter type public.permission_code add value 'take_payment';
