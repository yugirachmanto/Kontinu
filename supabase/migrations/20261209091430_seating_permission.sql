-- Izin baru "Atur Tempat Duduk": memasang pesanan ke meja, Pelanggan Pulang, dan Meja Siap.
-- Nilai enum harus dibuat di migrasi tersendiri.

alter type public.permission_code add value 'manage_seating';
