-- Tahap I3b: izin baru "Kelola Stok" (stok masuk dan opname) dan "Setujui Opname". Nilai enum harus
-- dibuat di migrasi tersendiri.

alter type public.permission_code add value 'manage_stock';
alter type public.permission_code add value 'approve_count';
