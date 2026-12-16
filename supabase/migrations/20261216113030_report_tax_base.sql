-- Laporan Pajak & Service: tambah DPP (Dasar Pengenaan Pajak) per bulan dan outlet.
-- DPP = Revenue Net, ditambah Service bila service kena pajak, untuk struk yang dikenai pajak.
-- Struk tanpa pajak (tarif 0) tidak masuk DPP. Angka lain laporan ini tidak berubah.

create or replace function public.sales_report(target_business uuid, target_outlet uuid, from_date date, to_date date, report text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  outlet_ids uuid[];
  base jsonb;
begin
  if report is distinct from 'collect' and report is distinct from 'pajak' then
    return app.sales_report_core(target_business, target_outlet, from_date, to_date, report);
  end if;

  -- Izin, rentang tanggal, dan akses outlet diperiksa fungsi lama; kerangka hasilnya dipakai ulang.
  if report = 'pajak' then
    base := app.sales_report_core(target_business, target_outlet, from_date, to_date, 'pajak');
  else
    base := app.sales_report_core(target_business, target_outlet, from_date, to_date, 'metode') - 'methods';
  end if;
  select coalesce(array_agg(o.id), '{}') into outlet_ids
  from public.outlets o
  where o.business_id = target_business
    and (target_outlet is null or o.id = target_outlet)
    and app.can_access_outlet(target_business, o.id);

  if report = 'pajak' then
    return base || jsonb_build_object('months', coalesce((
      select jsonb_agg(m.value || jsonb_build_object('dpp', coalesce(d.dpp, 0)) order by m.value ->> 'month', m.value ->> 'outlet')
      from jsonb_array_elements(base -> 'months') m
      left join (
        select to_char(bl.business_date, 'YYYY-MM') as month, o.code,
          sum(case when od.tax_bps > 0 then bl.net + case when od.service_taxable then bl.service else 0 end else 0 end)::bigint as dpp
        from app.dashboard_bills(outlet_ids, from_date, to_date) bl
        join public.outlets o on o.id = bl.outlet_id
        join public.bills b on b.id = bl.bill_id
        join public.orders od on od.id = b.order_id
        group by 1, 2
      ) d on d.month = m.value ->> 'month' and d.code = m.value ->> 'outlet'), '[]'));
  end if;

  return base || jsonb_build_object('collect', coalesce((
      select jsonb_agg(jsonb_build_object('date', bd.business_date, 'outlet', o.code,
          -- Status: belum Settlement, Sementara (MDR perkiraan), atau Final (MDR aktual dari Accounting).
          'status', case when bd.closed_at is null then 'belum' else coalesce((
            select s.sales_collect_status from public.settlements s where s.business_day_id = bd.id order by s.version desc limit 1), 'sementara') end)
          || app.sales_collect(array[bd.outlet_id], bd.business_date, bd.business_date)
        order by bd.business_date, o.code)
      from public.business_days bd
      join public.outlets o on o.id = bd.outlet_id
      where bd.outlet_id = any (outlet_ids) and bd.business_date between from_date and to_date
        and exists (select 1 from public.bills b where b.business_day_id = bd.id)), '[]'));
end
$$;
revoke all on function public.sales_report(uuid, uuid, date, date, text) from public, anon;
grant execute on function public.sales_report(uuid, uuid, date, date, text) to authenticated;
