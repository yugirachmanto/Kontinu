-- Izin yang bisa disetujui dengan PIN di kasir. Nilai enum harus dibuat di migrasi tersendiri.

alter type public.permission_code add value 'give_discount';
alter type public.permission_code add value 'give_compliment';
alter type public.permission_code add value 'void_sale';
