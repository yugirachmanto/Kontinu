-- Izin baru "Atur Struk" untuk kepala dan kaki struk per outlet.
-- Nilai enum harus dibuat di migrasi tersendiri.

alter type public.permission_code add value 'manage_receipt';
