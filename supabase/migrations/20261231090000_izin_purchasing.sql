-- Tahap P1: izin Purchasing. Nilai enum harus dibuat di migrasi tersendiri.

alter type public.permission_code add value 'create_request';
alter type public.permission_code add value 'approve_request';
alter type public.permission_code add value 'manage_purchasing';
