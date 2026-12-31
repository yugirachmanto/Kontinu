-- Tahap P2a: izin Terima Barang dan Verifikasi Invoice. Nilai enum harus dibuat di migrasi tersendiri.

alter type public.permission_code add value 'receive_goods';
alter type public.permission_code add value 'verify_invoice';
