-- Izin baru "Kelola perangkat". Dipisah dari migrasi perangkatnya karena nilai
-- enum baru tidak boleh dipakai di transaksi yang sama dengan saat ia ditambahkan.
alter type public.permission_code add value 'manage_devices';
