-- Ringkasan back office: rincian per metode bayar, kategori menu, jenis pesanan, dan kanal
-- untuk periode yang dipilih. Struk yang belum di-Settlement ikut dihitung (sama seperti angka utama).

create function app.dashboard_breakdowns(target_outlets uuid[], from_date date, to_date date)
returns jsonb language sql stable security definer set search_path = '' as $$
  with bl as (
    select d.*, o.id as order_id, o.order_type, o.channel_id
    from app.dashboard_bills(target_outlets, from_date, to_date) d
    join public.bills b on b.id = d.bill_id
    join public.orders o on o.id = b.order_id
  ),
  -- Uang diterima per metode, dikurangi refund dari void (rumus sama seperti Settlement).
  pay as (
    select p.method_id, p.method_name, p.kind, sum(p.amount)::bigint as amount
    from public.payments p join bl on bl.bill_id = p.bill_id
    group by p.method_id, p.method_name, p.kind
  ),
  ref as (
    select r.method_id, r.method_name, r.kind, sum(r.amount)::bigint as amount
    from public.refunds r join bl on bl.bill_id = r.bill_id
    group by r.method_id, r.method_name, r.kind
  ),
  methods as (
    select coalesce(pay.method_id, ref.method_id) as method_id,
      coalesce(pay.method_name, ref.method_name) as name,
      coalesce(pay.kind, ref.kind) as kind,
      coalesce(pay.amount, 0) - coalesce(ref.amount, 0) as amount
    from pay full join ref on ref.method_id = pay.method_id
  ),
  -- Nilai menu per kategori sesudah void, sebelum diskon pesanan; compliment bernilai nol.
  cat as (
    select oi.category_name as name,
      sum(oi.qty - oi.voided_qty)::bigint as qty,
      sum(case when oi.compliment then 0 else (oi.unit_price + oi.modifiers_price) * (oi.qty - oi.voided_qty) end)::bigint as value
    from public.order_items oi join bl on bl.order_id = oi.order_id
    where oi.qty > oi.voided_qty
    group by oi.category_name
  )
  select jsonb_build_object(
    'by_method', coalesce((
      select jsonb_agg(jsonb_build_object('name', name, 'kind', kind, 'amount', amount) order by amount desc, name)
      from methods where amount <> 0), '[]'),
    'by_category', coalesce((
      select jsonb_agg(jsonb_build_object('name', name, 'qty', qty, 'value', value) order by value desc, name)
      from cat), '[]'),
    'by_order_type', coalesce((
      select jsonb_agg(jsonb_build_object('order_type', order_type, 'receipts', receipts, 'net', net) order by net desc)
      from (
        select order_type, count(*) filter (where void_status <> 'full') as receipts, sum(net)::bigint as net
        from bl group by order_type
      ) t where receipts > 0 or net <> 0), '[]'),
    'by_channel', coalesce((
      select jsonb_agg(jsonb_build_object('name', sc.name, 'logo', sc.logo, 'receipts', t.receipts, 'net', t.net) order by t.net desc, sc.name)
      from (
        select channel_id, count(*) filter (where void_status <> 'full') as receipts, sum(net)::bigint as net
        from bl where channel_id is not null group by channel_id
      ) t join public.sales_channels sc on sc.id = t.channel_id
      where t.receipts > 0 or t.net <> 0), '[]'),
    -- Kanal dipakai bila pesanan Online aktif dan ada kanal terpasang di salah satu outlet.
    'channels_active', exists (
      select 1 from public.order_type_settings ots
      where ots.outlet_id = any (target_outlets) and ots.order_type = 'online' and ots.enabled
        and exists (select 1 from public.outlet_sales_channels osc where osc.outlet_id = ots.outlet_id)
    )
  )
$$;

revoke all on function app.dashboard_breakdowns(uuid[], date, date) from public, anon, authenticated;

-- Ringkasan untuk back office. target_outlet null = semua outlet yang boleh dilihat pemanggil.
create or replace function public.sales_dashboard(target_business uuid, target_outlet uuid, from_date date, to_date date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  outlet_ids uuid[];
  days int;
begin
  if not app.has_permission(target_business, 'view_sales') then
    raise exception 'Anda tidak punya izin Lihat Penjualan' using errcode = '42501';
  end if;
  if from_date is null or to_date is null or to_date < from_date then
    raise exception 'Rentang tanggal tidak valid' using errcode = '22023';
  end if;
  days := to_date - from_date + 1;
  if days > 366 then
    raise exception 'Rentang paling lama satu tahun' using errcode = '22023';
  end if;

  select coalesce(array_agg(o.id), '{}') into outlet_ids
  from public.outlets o
  where o.business_id = target_business
    and (target_outlet is null or o.id = target_outlet)
    and app.can_access_outlet(target_business, o.id);
  if target_outlet is not null and cardinality(outlet_ids) = 0 then
    raise exception 'Anda tidak punya akses ke outlet ini' using errcode = '42501';
  end if;

  return jsonb_build_object(
    'from', from_date,
    'to', to_date,
    'outlets', cardinality(outlet_ids),
    'current', app.dashboard_totals(outlet_ids, from_date, to_date),
    'previous', app.dashboard_totals(outlet_ids, from_date - days, from_date - 1),
    'breakdown', app.dashboard_breakdowns(outlet_ids, from_date, to_date),
    'by_day', coalesce((
      select jsonb_agg(jsonb_build_object('date', d.day, 'net', coalesce(s.net, 0), 'receipts', coalesce(s.receipts, 0)) order by d.day)
      from generate_series(from_date, to_date, interval '1 day') as d(day)
      left join (
        select business_date, sum(net)::bigint as net, count(*) filter (where void_status <> 'full') as receipts
        from app.dashboard_bills(outlet_ids, from_date, to_date) group by business_date
      ) s on s.business_date = d.day::date), '[]'),
    'by_hour', coalesce((
      select jsonb_agg(jsonb_build_object('hour', h.hour, 'net', coalesce(s.net, 0), 'receipts', coalesce(s.receipts, 0)) order by h.hour)
      from generate_series(0, 23) as h(hour)
      left join (
        select extract(hour from paid_at at time zone timezone)::int as hour, sum(net)::bigint as net,
          count(*) filter (where void_status <> 'full') as receipts
        from app.dashboard_bills(outlet_ids, from_date, to_date) group by 1
      ) s on s.hour = h.hour), '[]')
  );
end
$$;
