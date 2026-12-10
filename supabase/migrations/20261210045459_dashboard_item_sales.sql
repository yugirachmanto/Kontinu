-- Rincian Penjualan di Ringkasan: Item Sales − Diskon − Void = Revenue Gross (bila harga nett);
-- Revenue Gross − Service − Pajak = Revenue Net. Item Sales dan Void memakai harga menu.

-- Angka utama untuk satu periode.
create or replace function app.dashboard_totals(target_outlets uuid[], from_date date, to_date date)
returns jsonb language sql stable security definer set search_path = '' as $$
  with bl as (select * from app.dashboard_bills(target_outlets, from_date, to_date)),
  -- Item Sales dan Void dihitung dengan harga menu (termasuk pajak bila harga nett), tanpa compliment.
  items as (
    select coalesce(sum((oi.unit_price + oi.modifiers_price) * oi.qty), 0)::bigint as item_sales,
      coalesce(sum((oi.unit_price + oi.modifiers_price) * oi.voided_qty), 0)::bigint as void_value
    from public.order_items oi
    join public.bills b on b.order_id = oi.order_id
    join bl on bl.bill_id = b.id
    where not oi.compliment
  ),
  comp as (
    select coalesce(sum((oi.unit_price + oi.modifiers_price) * (oi.qty - oi.voided_qty)), 0)::bigint as value
    from public.order_items oi
    join public.bills b on b.order_id = oi.order_id
    join bl on bl.bill_id = b.id
    where oi.compliment
  ),
  vd as (
    select v.kind, v.refund from public.voids v
    join public.business_days bd on bd.id = v.business_day_id
    where bd.outlet_id = any (target_outlets) and bd.business_date between from_date and to_date
  )
  select jsonb_build_object(
    'receipts', (select count(*) from bl where void_status <> 'full'),
    'gross', (select coalesce(sum(gross), 0) from bl),
    'discount', (select coalesce(sum(discount), 0) from bl),
    'net', (select coalesce(sum(net), 0) from bl),
    'service', (select coalesce(sum(service), 0) from bl),
    'tax', (select coalesce(sum(tax), 0) from bl),
    'total', (select coalesce(sum(total), 0) from bl),
    'item_sales', (select item_sales from items),
    'void_value', (select void_value from items),
    'compliment', (select value from comp),
    'voids', (select count(*) from vd),
    'refund', (select coalesce(sum(refund), 0) from vd)
  )
$$;
