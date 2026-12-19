-- Tahap I3b (lanjutan): opname yang ditinggalkan penghitungnya bisa dibatalkan orang berizin Setujui Opname,
-- supaya outlet tidak buntu. Membatalkan tidak mengubah stok; keputusan tercatat (decided_by) dan diaudit.
-- Menyetujui dan menolak tetap harus orang lain, bukan penghitung.

create or replace function public.cancel_stock_count(target_count uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  c public.stock_counts;
begin
  select * into c from public.stock_counts where id = target_count for update;
  if c.id is null then
    raise exception 'Opname tidak ditemukan.';
  end if;
  if c.created_by = auth.uid() then
    perform app.stock_outlet_business(c.outlet_id, 'manage_stock');
  else
    perform app.stock_outlet_business(c.outlet_id, 'approve_count');
  end if;
  if c.status not in ('draft', 'submitted') then
    raise exception 'Opname ini sudah selesai.';
  end if;
  update public.stock_counts set status = 'cancelled', decided_by = auth.uid(), decided_at = now() where id = c.id;
end
$$;
