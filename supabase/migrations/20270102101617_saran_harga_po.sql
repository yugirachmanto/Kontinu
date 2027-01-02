-- Saran Harga di form PO: rata-rata pembelian (atau harga awal) per satuan untuk item yang akan dipesan.
-- Untuk pembuat PO, yang belum tentu boleh melihat HPP; hanya harga item, bukan HPP menu.
create function public.purchase_price_hints(target_outlet uuid, item_ids uuid[])
returns table (item_id uuid, uom_id uuid, price numeric, initial boolean)
language plpgsql stable security definer set search_path = '' as $$
declare
  o public.outlets;
  today date;
begin
  select * into o from public.outlets where id = target_outlet;
  if o.id is null or not (app.has_product(o.business_id, 'purchasing_inventory')
      and app.can_access_outlet(o.business_id, o.id) and app.has_permission(o.business_id, 'manage_purchasing')) then
    raise exception 'Anda tidak punya izin melihat saran harga.' using errcode = '42501';
  end if;
  today := (now() at time zone o.timezone)::date;
  return query
    select i.id, u.uom_id, round(c.price * u.factor, 2), c.initial
    from public.items i
    cross join lateral (
      select coalesce(a.avg, app.item_unit_price(i.id, today)) as price, a.avg is null as initial
      from (select app.item_average(o.id, i.id, today) as avg) a
    ) c
    cross join lateral (
      select i.stock_uom_id as uom_id, 1::numeric as factor
      union all
      (select distinct on (p.uom_id) p.uom_id, p.factor from public.item_purchase_uoms p
        where p.item_id = i.id and p.uom_id <> i.stock_uom_id and p.valid_from <= today
        order by p.uom_id, p.valid_from desc)
    ) u
    where i.business_id = o.business_id and i.id = any(item_ids) and c.price > 0;
end
$$;

revoke all on function public.purchase_price_hints(uuid, uuid[]) from public, anon;
grant execute on function public.purchase_price_hints(uuid, uuid[]) to authenticated;
