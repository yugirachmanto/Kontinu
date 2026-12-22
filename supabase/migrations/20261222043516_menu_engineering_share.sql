-- Tahap I4 (perbaikan): nilai bersih menu memakai pembagian diskon pesanan yang sudah disimpan sistem
-- (order_items.order_discount_share, sebanding nilai sesudah diskon baris), supaya sama dengan pembukuan.
-- Sebelumnya dibagi menurut nilai sebelum diskon baris dan bisa berbeda beberapa rupiah.
-- Diskon baris dan bagian diskon pesanan diperkecil sebanding porsi yang di-void.

create or replace function public.menu_engineering(target_business uuid, target_outlet uuid, from_date date, to_date date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or not app.can_view_costs(target_business) then
    raise exception 'Anda tidak punya izin untuk melihat biaya menu.';
  end if;
  if target_outlet is null or not exists (select 1 from public.outlets o where o.id = target_outlet and o.business_id = target_business)
     or not app.can_access_outlet(target_business, target_outlet) then
    raise exception 'Outlet tidak ditemukan atau tidak bisa Anda akses.';
  end if;
  if from_date is null or to_date is null or to_date < from_date or to_date - from_date > 366 then
    raise exception 'Rentang tanggal tidak valid (paling lama satu tahun).';
  end if;

  return jsonb_build_object('menus', coalesce((
    select jsonb_agg(jsonb_build_object(
      'menu_id', m.menu_id, 'category', m.category, 'name', m.name, 'qty', m.qty,
      'net_value', m.net_value, 'cost_total', m.cost_total, 'complete', m.complete
    ) order by m.category, m.qty desc, m.name)
    from (
      select l.menu_item_id as menu_id, coalesce(c.name, 'Tanpa Kategori') as category, mi.name,
        sum(l.sold)::bigint as qty,
        round(sum(l.line_net))::bigint as net_value,
        round(sum(coalesce(l.unit_cost, 0) * l.sold))::bigint as cost_total,
        bool_and(l.unit_cost is not null) as complete
      from (
        select oi.menu_item_id, oi.unit_cost, (oi.qty - oi.voided_qty) as sold,
          (oi.unit_price + oi.modifiers_price) * (oi.qty - oi.voided_qty)
            - (oi.discount + oi.order_discount_share)::numeric * (oi.qty - oi.voided_qty) / oi.qty as line_net
        from app.dashboard_bills(array[target_outlet], from_date, to_date) bl
        join public.bills b on b.id = bl.bill_id
        join public.order_items oi on oi.order_id = b.order_id
        where oi.qty > oi.voided_qty and not oi.compliment
      ) l
      join public.menu_items mi on mi.id = l.menu_item_id
      left join public.menu_categories c on c.id = mi.category_id
      group by l.menu_item_id, mi.name, c.name
    ) m), '[]'::jsonb));
end
$$;
