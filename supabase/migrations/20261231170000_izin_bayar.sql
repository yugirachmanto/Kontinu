-- Tahap P2c-1: izin Bayar Vendor. Nilai enum harus dibuat di migrasi tersendiri.

alter type public.permission_code add value 'pay_vendor';
