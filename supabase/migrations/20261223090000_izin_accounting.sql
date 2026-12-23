-- Tahap A2c: izin baru "Kelola Accounting" (membaca buku besar, memposting draf, menutup bulan,
-- membuat Adjusting Journal). Nilai enum harus dibuat di migrasi tersendiri.

alter type public.permission_code add value 'manage_accounting';
