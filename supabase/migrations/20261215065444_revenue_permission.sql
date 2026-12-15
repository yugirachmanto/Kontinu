-- Izin baru "Lihat Ringkasan Lengkap": pendapatan, rincian rupiah, periode lain, dan Laporan.
-- Nilai enum harus dibuat di migrasi tersendiri.

alter type public.permission_code add value 'view_revenue';
