-- Ringkasan back office: angka utama dan grafik penjualan untuk satu outlet atau semua outlet
-- yang boleh dilihat, pada rentang hari bisnis, dibanding periode sebelumnya yang sama panjang.
-- Angka dihitung sesudah void, dengan rumus yang sama seperti Settlement (app.order_state).

-- Penjualan per struk sesudah void, untuk sekumpulan outlet dan rentang hari bisnis.
create function app.dashboard_bills(target_outlets uuid[], from_date date, to_date date)
returns table (bill_id uuid, outlet_id uuid, business_date date, paid_at timestamptz, timezone text, void_status text,
  gross bigint, discount bigint, net bigint, service bigint, tax bigint, total bigint)
language sql stable security definer set search_path = '' as $$
  select b.id, o.outlet_id, bd.business_date, b.paid_at, ot.timezone, b.void_status,
    st.gross, st.discount, st.net, st.service, st.tax, st.total
  from public.business_days bd
  join public.outlets ot on ot.id = bd.outlet_id
  join public.orders o on o.business_day_id = bd.id
  join public.bills b on b.order_id = o.id
  -- Struk tanpa void memakai angka yang tersimpan; yang di-void dihitung ulang.
  cross join lateral (
    select b.gross, b.discount, b.net, b.service, b.tax, b.total where b.void_status = 'none'
    union all
    select s.gross, s.discount, s.net, s.service, s.tax, s.total from app.order_state(o.id, '{}'::jsonb) s where b.void_status <> 'none'
  ) st
  where bd.outlet_id = any (target_outlets) and bd.business_date between from_date and to_date
$$;

-- Angka utama untuk satu periode.
create function app.dashboard_totals(target_outlets uuid[], from_date date, to_date date)
returns jsonb language sql stable security definer set search_path = '' as $$
  with bl as (select * from app.dashboard_bills(target_outlets, from_date, to_date)),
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
    'compliment', (select value from comp),
    'voids', (select count(*) from vd),
    'refund', (select coalesce(sum(refund), 0) from vd)
  )
$$;

-- Ringkasan untuk back office. target_outlet null = semua outlet yang boleh dilihat pemanggil.
create function public.sales_dashboard(target_business uuid, target_outlet uuid, from_date date, to_date date)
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

revoke all on function app.dashboard_bills(uuid[], date, date) from public, anon, authenticated;
revoke all on function app.dashboard_totals(uuid[], date, date) from public, anon, authenticated;
revoke all on function public.sales_dashboard(uuid, uuid, date, date) from public, anon;
grant execute on function public.sales_dashboard(uuid, uuid, date, date) to authenticated;
