-- Ringkasan lengkap (rupiah, periode, Laporan) hanya untuk pemegang izin Lihat Ringkasan Lengkap:
-- bawaan pemilik dan manager. Pemegang Lihat Penjualan saja mendapat ringkasan jumlah hari ini
-- (sales_count_summary) tanpa angka rupiah. Struk per transaksi tetap mengikuti Lihat Penjualan.

create or replace function app.default_permission(target_role public.member_role, target_permission public.permission_code)
returns boolean language sql immutable set search_path = '' as $$
  select case target_permission
    when 'manage_tables' then target_role = any (array['owner', 'manager']::public.member_role[])
    when 'manage_menu' then target_role = any (array['owner', 'manager']::public.member_role[])
    when 'manage_charges' then target_role = 'owner'
    when 'manage_devices' then target_role = any (array['owner', 'manager']::public.member_role[])
    when 'run_shift' then target_role = any (array['owner', 'manager', 'cashier']::public.member_role[])
    when 'close_day' then target_role = any (array['owner', 'manager', 'cashier']::public.member_role[])
    when 'take_payment' then target_role = any (array['owner', 'manager', 'cashier']::public.member_role[])
    when 'view_sales' then target_role = any (array['owner', 'manager', 'cashier']::public.member_role[])
    when 'view_revenue' then target_role = any (array['owner', 'manager']::public.member_role[])
    when 'give_discount' then target_role = any (array['owner', 'manager']::public.member_role[])
    when 'give_compliment' then target_role = any (array['owner', 'manager']::public.member_role[])
    when 'void_sale' then target_role = any (array['owner', 'manager']::public.member_role[])
    when 'reopen_day' then target_role = 'owner'
    when 'manage_receipt' then target_role = any (array['owner', 'manager']::public.member_role[])
    when 'manage_seating' then target_role = any (array['owner', 'manager', 'cashier', 'waiter']::public.member_role[])
    else false
  end
$$;

create or replace function public.sales_dashboard(target_business uuid, target_outlet uuid, from_date date, to_date date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  outlet_ids uuid[];
  days int;
  until_ts timestamptz;
begin
  if not app.has_permission(target_business, 'view_revenue') then
    raise exception 'Anda tidak punya izin Lihat Ringkasan Lengkap' using errcode = '42501';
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

  -- Hari Ini yang masih berjalan dibanding kemarin sampai jam yang sama, bukan kemarin seharian.
  if days = 1 and exists (
    select 1 from public.outlets o
    where o.id = any (outlet_ids) and to_date >= (now() at time zone o.timezone)::date
  ) then
    until_ts := now() - interval '1 day';
  end if;

  return jsonb_build_object(
    'from', from_date,
    'to', to_date,
    'outlets', cardinality(outlet_ids),
    'current', app.dashboard_totals(outlet_ids, from_date, to_date),
    'previous', app.dashboard_totals(outlet_ids, from_date - days, from_date - 1, until_ts),
    'previous_until', until_ts,
    -- Struk pada hari bisnis yang belum di-Settlement: angkanya masih bisa berubah.
    'unsettled', (
      select jsonb_build_object('days', count(distinct bd.id), 'receipts', count(b.id) filter (where b.void_status <> 'full'))
      from public.business_days bd
      join public.bills b on b.business_day_id = bd.id
      where bd.outlet_id = any (outlet_ids) and bd.business_date between from_date and to_date and bd.closed_at is null
    ),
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

create or replace function public.sales_report(target_business uuid, target_outlet uuid, from_date date, to_date date, report text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  outlet_ids uuid[];
  result jsonb;
begin
  if not app.has_permission(target_business, 'view_revenue') then
    raise exception 'Anda tidak punya izin Lihat Ringkasan Lengkap' using errcode = '42501';
  end if;
  if from_date is null or to_date is null or to_date < from_date then
    raise exception 'Rentang tanggal tidak valid' using errcode = '22023';
  end if;
  if to_date - from_date + 1 > 366 then
    raise exception 'Rentang paling lama satu tahun' using errcode = '22023';
  end if;
  if report is null or report not in ('harian', 'menu', 'metode') then
    raise exception 'Jenis laporan tidak dikenal' using errcode = '22023';
  end if;

  select coalesce(array_agg(o.id), '{}') into outlet_ids
  from public.outlets o
  where o.business_id = target_business
    and (target_outlet is null or o.id = target_outlet)
    and app.can_access_outlet(target_business, o.id);
  if target_outlet is not null and cardinality(outlet_ids) = 0 then
    raise exception 'Anda tidak punya akses ke outlet ini' using errcode = '42501';
  end if;

  result := jsonb_build_object(
    'from', from_date,
    'to', to_date,
    'outlets', cardinality(outlet_ids),
    'unsettled', (
      select jsonb_build_object('days', count(distinct bd.id), 'receipts', count(b.id) filter (where b.void_status <> 'full'))
      from public.business_days bd
      join public.bills b on b.business_day_id = bd.id
      where bd.outlet_id = any (outlet_ids) and bd.business_date between from_date and to_date and bd.closed_at is null
    )
  );

  if report = 'harian' then
    -- Satu baris per tanggal bisnis yang ada transaksinya; settled = semua hari bisnis tanggal itu sudah ditutup.
    return result || jsonb_build_object('days', coalesce((
      select jsonb_agg(jsonb_build_object('date', d.business_date, 'settled', d.settled)
        || app.dashboard_totals(outlet_ids, d.business_date, d.business_date) order by d.business_date)
      from (
        select bd.business_date, bool_and(bd.closed_at is not null) as settled
        from public.business_days bd
        where bd.outlet_id = any (outlet_ids) and bd.business_date between from_date and to_date
          and exists (select 1 from public.bills b where b.business_day_id = bd.id)
        group by bd.business_date
      ) d), '[]'));
  end if;

  if report = 'menu' then
    return result || jsonb_build_object(
      -- Porsi terjual sesudah void; compliment dihitung terpisah dan bernilai nol.
      'menu', coalesce((
        select jsonb_agg(jsonb_build_object('category', category, 'name', name, 'qty', qty, 'compliment_qty', compliment_qty, 'value', value)
          order by value desc, qty desc, name)
        from (
          select coalesce(c.name, max(oi.category_name)) as category, mi.name,
            sum(case when oi.compliment then 0 else oi.qty - oi.voided_qty end)::bigint as qty,
            sum(case when oi.compliment then oi.qty - oi.voided_qty else 0 end)::bigint as compliment_qty,
            sum(case when oi.compliment then 0 else (oi.unit_price + oi.modifiers_price) * (oi.qty - oi.voided_qty) end)::bigint as value
          from app.dashboard_bills(outlet_ids, from_date, to_date) bl
          join public.bills b on b.id = bl.bill_id
          join public.order_items oi on oi.order_id = b.order_id
          join public.menu_items mi on mi.id = oi.menu_item_id
          left join public.menu_categories c on c.id = mi.category_id
          where oi.qty > oi.voided_qty
          group by oi.menu_item_id, mi.name, c.name
        ) m), '[]'),
      -- Pilihan tambahan: berapa kali dipilih dan tambahan harganya (tanpa compliment).
      'modifiers', coalesce((
        select jsonb_agg(jsonb_build_object('group', group_name, 'name', name, 'qty', qty, 'value', value) order by qty desc, group_name, name)
        from (
          select om.group_name, om.name,
            sum(oi.qty - oi.voided_qty)::bigint as qty,
            sum(case when oi.compliment then 0 else om.extra_price * (oi.qty - oi.voided_qty) end)::bigint as value
          from app.dashboard_bills(outlet_ids, from_date, to_date) bl
          join public.bills b on b.id = bl.bill_id
          join public.order_items oi on oi.order_id = b.order_id
          join public.order_item_modifiers om on om.order_item_id = oi.id
          where oi.qty > oi.voided_qty
          group by om.group_name, om.name
        ) x), '[]')
    );
  end if;

  -- metode: uang diterima per tanggal bisnis dan metode, dikurangi refund (rumus sama seperti Settlement).
  return result || jsonb_build_object('methods', coalesce((
    select jsonb_agg(jsonb_build_object('date', business_date, 'name', name, 'kind', kind, 'amount', amount) order by business_date, name)
    from (
      select bl.business_date, x.method_name as name, x.kind, sum(x.amount)::bigint as amount
      from app.dashboard_bills(outlet_ids, from_date, to_date) bl
      join (
        select p.bill_id, p.method_name, p.kind, p.amount from public.payments p
        union all
        select r.bill_id, r.method_name, r.kind, -r.amount from public.refunds r
      ) x on x.bill_id = bl.bill_id
      group by bl.business_date, x.method_name, x.kind
      having sum(x.amount) <> 0
    ) t), '[]'));
end
$$;

-- Ringkasan jumlah hari ini untuk satu outlet: tanpa rupiah, tanggal ditentukan server (hari bisnis
-- yang sedang berjalan menurut zona waktu dan batas hari outlet), jadi tidak bisa meminta hari lain.
create function public.sales_count_summary(target_business uuid, target_outlet uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  outlet_ids uuid[];
  today date;
begin
  if not app.has_permission(target_business, 'view_sales') then
    raise exception 'Anda tidak punya izin Lihat Penjualan' using errcode = '42501';
  end if;
  if target_outlet is null or not exists (
    select 1 from public.outlets o
    where o.id = target_outlet and o.business_id = target_business and app.can_access_outlet(target_business, o.id)
  ) then
    raise exception 'Anda tidak punya akses ke outlet ini' using errcode = '42501';
  end if;
  outlet_ids := array[target_outlet];
  today := app.business_date_now(target_outlet);

  return (
    with bl as (
      select d.*, b.order_id
      from app.dashboard_bills(outlet_ids, today, today) d
      join public.bills b on b.id = d.bill_id
    ),
    menu as (
      select mi.name, sum(oi.qty - oi.voided_qty)::bigint as qty
      from public.order_items oi
      join bl on bl.order_id = oi.order_id
      join public.menu_items mi on mi.id = oi.menu_item_id
      where oi.qty > oi.voided_qty
      group by oi.menu_item_id, mi.name
    )
    select jsonb_build_object(
      'date', today,
      'receipts', (select count(*) from bl where void_status <> 'full'),
      'items', (select coalesce(sum(qty), 0) from menu),
      'voids', (
        select count(*) from public.voids v
        join public.business_days bd on bd.id = v.business_day_id
        where bd.outlet_id = target_outlet and bd.business_date = today),
      'top_menu', coalesce((
        select jsonb_agg(jsonb_build_object('name', name, 'qty', qty) order by qty desc, name)
        from (select * from menu order by qty desc, name limit 5) m), '[]')
    )
  );
end
$$;

revoke all on function public.sales_count_summary(uuid, uuid) from public, anon;
grant execute on function public.sales_count_summary(uuid, uuid) to authenticated;
