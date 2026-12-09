-- Izin baru "Buka Ulang Hari" untuk membuka lagi hari yang sudah di-Settlement.
-- Nilai enum harus dibuat di migrasi tersendiri.

alter type public.permission_code add value 'reopen_day';
