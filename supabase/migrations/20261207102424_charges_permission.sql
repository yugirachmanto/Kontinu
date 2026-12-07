-- Izin baru "Atur pajak & service". Dipisah dari migrasi pengaturannya karena nilai
-- enum baru tidak boleh dipakai di transaksi yang sama dengan saat ia ditambahkan.
alter type public.permission_code add value 'manage_charges';
