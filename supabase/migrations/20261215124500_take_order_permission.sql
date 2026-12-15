-- Izin baru "Kirim Pesanan dari HP": pelayan (dan peran lain) mengirim pesanan meja dari HP
-- ke tablet kasir. Nilai enum harus dibuat di migrasi tersendiri.

alter type public.permission_code add value 'take_order';
