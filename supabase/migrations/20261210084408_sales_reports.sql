-- Laporan back office: Penjualan Harian, Penjualan per Menu, dan Pembayaran per Metode.
-- Angkanya dihitung dengan fungsi yang sama dengan Ringkasan, jadi keduanya selalu cocok.
-- Izin dan akses outlet sama dengan Ringkasan (Lihat Penjualan, outlet yang boleh dilihat).

create function public.sales_report(target_business uuid, target_outlet uuid, from_date date, to_date date, report text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  outlet_ids uuid[];
  result jsonb;
begin
  if not app.has_permission(target_business, 'view_sales') then
    raise exception 'Anda tidak punya izin Lihat Penjualan' using errcode = '42501';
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

revoke all on function public.sales_report(uuid, uuid, date, date, text) from public, anon;
grant execute on function public.sales_report(uuid, uuid, date, date, text) to authenticated;
