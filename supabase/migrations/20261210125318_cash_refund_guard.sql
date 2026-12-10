-- Outlet yang menonaktifkan Tunai: pengembalian tunai hanya untuk struk yang memang dibayar tunai
-- (misalnya sebelum Tunai dinonaktifkan). Void dari antrean offline tetap diterima.

create function app.guard_cash_refund()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.kind = 'cash'
    and exists (
      select 1 from public.voids v
      join public.charge_settings cs on cs.outlet_id = new.outlet_id
      where v.id = new.void_id and not cs.cash_enabled and not v.offline
    )
    and not exists (select 1 from public.payments p where p.bill_id = new.bill_id and p.kind = 'cash')
  then
    raise exception 'Tunai tidak aktif di outlet ini. Kembalikan lewat metode non-tunai yang dipakai struk ini.';
  end if;
  return new;
end
$$;

create trigger guard_cash before insert on public.refunds
  for each row execute function app.guard_cash_refund();

revoke all on function app.guard_cash_refund() from public, anon, authenticated;
