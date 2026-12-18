-- Tahap I1: izin baru "Kelola Item Master" (item, satuan, kategori item). Nilai enum harus dibuat
-- di migrasi tersendiri.

alter type public.permission_code add value 'manage_items';
