-- Tahap A: kolom baru yang diubah langsung dari back office (izin baris tetap lewat RLS yang sudah ada).
grant insert (revenue_group), update (revenue_group) on public.menu_categories to authenticated;
grant update (tax_type) on public.charge_settings to authenticated;
