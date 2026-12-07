-- Izin baru "Buka dan Tutup Shift" dan "Tutup Hari". Dipisah dari migrasi shift karena
-- nilai enum baru tidak boleh dipakai di transaksi yang sama dengan saat ia ditambahkan.
alter type public.permission_code add value 'run_shift';
alter type public.permission_code add value 'close_day';
