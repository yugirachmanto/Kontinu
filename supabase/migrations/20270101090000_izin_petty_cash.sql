-- Tahap P2c-2: izin petty cash. Nilai enum harus dibuat di migrasi tersendiri.

alter type public.permission_code add value 'petty_cash';
alter type public.permission_code add value 'approve_petty_cash';
alter type public.permission_code add value 'approve_own_petty_cash';
