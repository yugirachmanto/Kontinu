-- Laporan tambahan: diskon & void per orang, selisih kas per shift, pajak & service per bulan,
-- dan perbandingan outlet. Izin dan akses outlet sama dengan laporan lain (Lihat Ringkasan Lengkap).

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
  if report is null or report not in ('harian', 'menu', 'metode', 'staf', 'kas', 'pajak', 'outlet') then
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

  if report = 'staf' then
    return result || (
      with adj as (
        -- Diskon dan compliment pada struk periode ini, nilai saat diberikan.
        select sa.given_by, sa.kind, sa.amount, sa.approval, sa.approved_by
        from app.dashboard_bills(outlet_ids, from_date, to_date) bl
        join public.bills b on b.id = bl.bill_id
        join public.sale_adjustments sa on sa.order_id = b.order_id
      ),
      vd as (
        -- Void pada hari bisnis periode ini: nilai yang dibatalkan dan uang yang dikembalikan.
        select v.voided_by, v.approval, v.approved_by, v.before_total - v.after_total as value, v.refund
        from public.voids v
        join public.business_days bd on bd.id = v.business_day_id
        where bd.outlet_id = any (outlet_ids) and bd.business_date between from_date and to_date
      ),
      given as (
        select given_by as user_id,
          count(*) filter (where kind = 'discount') as discounts,
          coalesce(sum(amount) filter (where kind = 'discount'), 0) as discount_amount,
          count(*) filter (where kind = 'compliment') as compliments,
          coalesce(sum(amount) filter (where kind = 'compliment'), 0) as compliment_amount,
          0 as voids, 0 as void_amount, 0 as refund
        from adj group by given_by
        union all
        select voided_by, 0, 0, 0, 0, count(*), sum(value), sum(refund) from vd group by voided_by
      ),
      -- Persetujuan PIN dari orang lain (bukan wewenang sendiri).
      approved as (
        select approved_by as user_id, kind, 1 as n from adj where approval = 'pin' and approved_by is not null
        union all
        select approved_by, 'void', 1 from vd where approval = 'pin' and approved_by is not null
      )
      select jsonb_build_object(
        'people', coalesce((
          select jsonb_agg(jsonb_build_object('name', coalesce(p.full_name, 'Tanpa Nama'),
              'discounts', g.discounts, 'discount_amount', g.discount_amount,
              'compliments', g.compliments, 'compliment_amount', g.compliment_amount,
              'voids', g.voids, 'void_amount', g.void_amount, 'refund', g.refund)
            order by g.discount_amount + g.compliment_amount + g.void_amount desc, p.full_name)
          from (
            select user_id, sum(discounts)::bigint as discounts, sum(discount_amount)::bigint as discount_amount,
              sum(compliments)::bigint as compliments, sum(compliment_amount)::bigint as compliment_amount,
              sum(voids)::bigint as voids, sum(void_amount)::bigint as void_amount, sum(refund)::bigint as refund
            from given group by user_id
          ) g left join public.profiles p on p.user_id = g.user_id), '[]'),
        'approvers', coalesce((
          select jsonb_agg(jsonb_build_object('name', coalesce(p.full_name, 'Tanpa Nama'),
              'discounts', a.discounts, 'compliments', a.compliments, 'voids', a.voids)
            order by a.discounts + a.compliments + a.voids desc, p.full_name)
          from (
            select user_id, count(*) filter (where kind = 'discount') as discounts,
              count(*) filter (where kind = 'compliment') as compliments, count(*) filter (where kind = 'void') as voids
            from approved group by user_id
          ) a left join public.profiles p on p.user_id = a.user_id), '[]')
      )
    );
  end if;

  if report = 'kas' then
    -- Satu baris per shift pada hari bisnis periode ini; selisih = dihitung − seharusnya (kosong bila belum ditutup).
    return result || jsonb_build_object('shifts', coalesce((
      select jsonb_agg(jsonb_build_object(
          'date', bd.business_date, 'outlet', o.code, 'device', dv.name, 'number', sh.number,
          'opened_by', po.full_name, 'closed_by', pc.full_name, 'opened_at', sh.opened_at, 'closed_at', sh.closed_at,
          'opening_cash', sh.opening_cash, 'expected_cash', sh.expected_cash, 'counted_cash', sh.counted_cash,
          'difference', sh.counted_cash - sh.expected_cash, 'offline', sh.offline)
        order by bd.business_date, o.code, sh.opened_at, sh.number)
      from public.shifts sh
      join public.business_days bd on bd.id = sh.business_day_id
      join public.outlets o on o.id = sh.outlet_id
      join public.devices dv on dv.id = sh.device_id
      left join public.profiles po on po.user_id = sh.opened_by
      left join public.profiles pc on pc.user_id = sh.closed_by
      where sh.outlet_id = any (outlet_ids) and bd.business_date between from_date and to_date and not sh.conflict), '[]'));
  end if;

  if report = 'pajak' then
    -- Per bulan dan outlet (PB1 dilaporkan per outlet). Angka sesudah void, sama dengan Ringkasan.
    return result || jsonb_build_object('months', coalesce((
      select jsonb_agg(jsonb_build_object('month', month, 'outlet', code, 'receipts', receipts, 'net', net,
          'service', service, 'tax', tax, 'total', total) order by month, code)
      from (
        select to_char(bl.business_date, 'YYYY-MM') as month, o.code,
          count(*) filter (where bl.void_status <> 'full') as receipts,
          sum(bl.net)::bigint as net, sum(bl.service)::bigint as service, sum(bl.tax)::bigint as tax, sum(bl.total)::bigint as total
        from app.dashboard_bills(outlet_ids, from_date, to_date) bl
        join public.outlets o on o.id = bl.outlet_id
        group by 1, 2
      ) m), '[]'));
  end if;

  if report = 'outlet' then
    -- Angka utama per outlet yang bisa diakses, termasuk outlet tanpa penjualan.
    return result || jsonb_build_object('by_outlet', coalesce((
      select jsonb_agg(jsonb_build_object('code', o.code, 'name', o.name)
          || app.dashboard_totals(array[o.id], from_date, to_date) order by o.code)
      from public.outlets o where o.id = any (outlet_ids)), '[]'));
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

