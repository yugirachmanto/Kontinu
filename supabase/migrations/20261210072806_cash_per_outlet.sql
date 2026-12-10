-- Tunai bisa dinonaktifkan per outlet (misalnya outlet tanpa uang tunai). Disimpan di pengaturan
-- outlet; bawaan aktif, jadi kasir yang memakai data lama tetap menganggap tunai aktif.
-- Penjualan offline tetap diterima, karena sudah terjadi sebelum pengaturan sampai ke tablet.

alter table public.charge_settings add column cash_enabled boolean not null default true;
grant update (cash_enabled) on public.charge_settings to authenticated;

create function app.guard_cash_payment()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.kind = 'cash' and exists (
    select 1 from public.bills b
    join public.orders o on o.id = b.order_id
    join public.charge_settings cs on cs.outlet_id = o.outlet_id
    where b.id = new.bill_id and not cs.cash_enabled and not o.offline
  ) then
    raise exception 'Tunai tidak aktif di outlet ini. Muat ulang kasir.';
  end if;
  return new;
end
$$;

create trigger guard_cash before insert on public.payments
  for each row execute function app.guard_cash_payment();

revoke all on function app.guard_cash_payment() from public, anon, authenticated;
