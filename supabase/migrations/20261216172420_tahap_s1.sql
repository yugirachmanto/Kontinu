-- Tahap S1 (docs/instruksi-pos-v3.md):
-- 1) Super admin Kontinu melihat semua usaha dan menambah atau menonaktifkan produk.
-- 2) Outlet Sales: MDR perkiraan dan pax di angka utama, Revenue = Sales Collect − pajak − service.
-- 3) HPP manual (menu_costs) tidak dipakai lagi: record_sale tidak menyalinnya, HPP hanya bila
--    Inventory aktif (keputusan 16 Desember nomor 4).

-- ---------------------------------------------------------------------------
-- 1) Produk per usaha dari halaman super admin.
-- ---------------------------------------------------------------------------

-- Super admin bukan anggota usaha, jadi RLS menyembunyikan usaha dan langganan darinya.
create function public.admin_businesses()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not app.is_platform_admin() then
    raise exception 'Hanya super admin Kontinu' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
        'id', b.id,
        'name', b.name,
        'created_at', b.created_at,
        'outlets', (select count(*) from public.outlets o where o.business_id = b.id),
        'products', coalesce((
          select jsonb_agg(jsonb_build_object('product', s.product, 'active_until', s.active_until,
              'active', s.active_until is null or s.active_until >= app.today()) order by s.product)
          from public.subscriptions s where s.business_id = b.id), '[]'))
      order by b.name)
    from public.businesses b), '[]');
end
$$;

-- Tambah atau perpanjang (active true; until kosong = tanpa batas waktu) atau nonaktifkan
-- (active false: berlaku sampai kemarin). Data produk tidak dihapus. Perubahan tercatat di
-- audit_log lewat pemicu audit tabel subscriptions.
create function public.admin_set_product(target_business uuid, target_product public.product_code, active boolean, until date)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not app.is_platform_admin() then
    raise exception 'Hanya super admin Kontinu' using errcode = '42501';
  end if;
  if not exists (select 1 from public.businesses where id = target_business) then
    raise exception 'Usaha tidak ditemukan' using errcode = '22023';
  end if;
  if active is null then
    raise exception 'Pilih tambah atau nonaktifkan' using errcode = '22023';
  end if;
  if active then
    if until is not null and until < app.today() then
      raise exception 'Tanggal berlaku tidak boleh sebelum hari ini' using errcode = '22023';
    end if;
    insert into public.subscriptions (business_id, product, active_until)
      values (target_business, target_product, until)
      on conflict (business_id, product) do update set active_until = excluded.active_until;
  else
    update public.subscriptions set active_until = app.today() - 1
    where business_id = target_business and product = target_product
      and (active_until is null or active_until >= app.today());
  end if;
end
$$;

revoke all on function public.admin_businesses() from public, anon;
revoke all on function public.admin_set_product(uuid, public.product_code, boolean, date) from public, anon;
grant execute on function public.admin_businesses() to authenticated;
grant execute on function public.admin_set_product(uuid, public.product_code, boolean, date) to authenticated;

-- ---------------------------------------------------------------------------
-- 2) Angka utama: tambah MDR perkiraan dan pax. Kunci lama tidak berubah, jadi Laporan
--    Harian, Per Outlet, dan Sales Collect yang memakai fungsi ini tetap sama.
--    mdr: rumus sama dengan app.sales_collect (uang diterima per metode dikurangi refund,
--    dikali persentase metode). pax_sales_collect: sama dengan app.sales_collect.
-- ---------------------------------------------------------------------------

create or replace function app.dashboard_totals(target_outlets uuid[], from_date date, to_date date, until_ts timestamptz default null)
returns jsonb language sql stable security definer set search_path = '' as $$
  -- until_ts: hanya struk yang dibayar sampai saat itu (pembanding Hari Ini: kemarin sampai jam yang sama).
  with bl as (
    select * from app.dashboard_bills(target_outlets, from_date, to_date)
    where until_ts is null or paid_at <= until_ts
  ),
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
      and (until_ts is null or v.voided_at <= until_ts)
  ),
  money as (
    select x.bill_id, x.amount * pm.mdr_estimate_pct / 100 as mdr
    from (
      select p.bill_id, p.method_id, p.amount from public.payments p join bl on bl.bill_id = p.bill_id
      union all
      select r.bill_id, r.method_id, -r.amount from public.refunds r join bl on bl.bill_id = r.bill_id
    ) x join public.payment_methods pm on pm.id = x.method_id
  ),
  -- Struk yang pax-nya tercatat (struk void penuh tidak dihitung). Bawa pulang dan online selalu 1.
  pb as (
    select bl.bill_id, b.order_id, o.pax, bl.gross, bl.discount, bl.total
    from bl
    join public.bills b on b.id = bl.bill_id
    join public.orders o on o.id = b.order_id
    where bl.void_status <> 'full' and o.pax is not null
  ),
  pb_items as (
    select pb.bill_id,
      coalesce(sum((oi.unit_price + oi.modifiers_price) * (oi.qty - oi.voided_qty)) filter (where not oi.compliment), 0)::bigint as value
    from pb left join public.order_items oi on oi.order_id = pb.order_id
    group by pb.bill_id
  ),
  pb_mdr as (
    select m.bill_id, round(sum(m.mdr))::bigint as mdr from money m join pb on pb.bill_id = m.bill_id group by m.bill_id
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
    'refund', (select coalesce(sum(refund), 0) from vd),
    'mdr', (select coalesce(round(sum(mdr)), 0)::bigint from money),
    'pax', (select coalesce(sum(pax), 0) from pb),
    'pax_transactions', (select count(*) from pb),
    'pax_sales_collect', (
      select coalesce(sum(i.value + (pb.total - (pb.gross - pb.discount)) - pb.discount - coalesce(m.mdr, 0)), 0)::bigint
      from pb join pb_items i on i.bill_id = pb.bill_id left join pb_mdr m on m.bill_id = pb.bill_id)
  )
$$;
revoke all on function app.dashboard_totals(uuid[], date, date, timestamptz) from public, anon, authenticated;

-- Grafik Outlet Sales: Revenue per hari dan per jam (net struk dikurangi MDR perkiraannya).
-- Kunci net tetap ada untuk aplikasi lama; revenue ditambahkan. Selain itu sama dengan
-- 20261215065526_revenue_summary.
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
      select jsonb_agg(jsonb_build_object('date', d.day, 'net', coalesce(s.net, 0), 'revenue', coalesce(s.revenue, 0),
          'receipts', coalesce(s.receipts, 0)) order by d.day)
      from generate_series(from_date, to_date, interval '1 day') as d(day)
      left join (
        select bl.business_date, sum(bl.net)::bigint as net, (sum(bl.net) - coalesce(round(sum(m.mdr)), 0))::bigint as revenue,
          count(*) filter (where bl.void_status <> 'full') as receipts
        from app.dashboard_bills(outlet_ids, from_date, to_date) bl
        left join app.bill_mdr(outlet_ids, from_date, to_date) m on m.bill_id = bl.bill_id
        group by bl.business_date
      ) s on s.business_date = d.day::date), '[]'),
    'by_hour', coalesce((
      select jsonb_agg(jsonb_build_object('hour', h.hour, 'net', coalesce(s.net, 0), 'revenue', coalesce(s.revenue, 0),
          'receipts', coalesce(s.receipts, 0)) order by h.hour)
      from generate_series(0, 23) as h(hour)
      left join (
        select extract(hour from bl.paid_at at time zone bl.timezone)::int as hour, sum(bl.net)::bigint as net,
          (sum(bl.net) - coalesce(round(sum(m.mdr)), 0))::bigint as revenue,
          count(*) filter (where bl.void_status <> 'full') as receipts
        from app.dashboard_bills(outlet_ids, from_date, to_date) bl
        left join app.bill_mdr(outlet_ids, from_date, to_date) m on m.bill_id = bl.bill_id
        group by 1
      ) s on s.hour = h.hour), '[]')
  );
end
$$;

-- MDR perkiraan per struk (belum dibulatkan), untuk grafik.
create function app.bill_mdr(target_outlets uuid[], from_date date, to_date date)
returns table (bill_id uuid, mdr numeric) language sql stable security definer set search_path = '' as $$
  select x.bill_id, sum(x.amount * pm.mdr_estimate_pct / 100)
  from app.dashboard_bills(target_outlets, from_date, to_date) bl
  join (
    select p.bill_id, p.method_id, p.amount from public.payments p
    union all
    select r.bill_id, r.method_id, -r.amount from public.refunds r
  ) x on x.bill_id = bl.bill_id
  join public.payment_methods pm on pm.id = x.method_id
  group by x.bill_id
$$;
revoke all on function app.bill_mdr(uuid[], date, date) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3) HPP hanya bila Inventory aktif.
-- ---------------------------------------------------------------------------

-- menu_costs tidak dipakai lagi. Tabel dan datanya dibiarkan; dibaca dan diubah hanya bila
-- Inventory aktif (kebijakan pembatas, ditambahkan ke kebijakan yang sudah ada).
create policy inventory_read on public.menu_costs as restrictive for select to authenticated
  using (app.has_product(business_id, 'purchasing_inventory'));
create policy inventory_add on public.menu_costs as restrictive for insert to authenticated
  with check (app.has_product(business_id, 'purchasing_inventory'));
create policy inventory_change on public.menu_costs as restrictive for update to authenticated
  using (app.has_product(business_id, 'purchasing_inventory'))
  with check (app.has_product(business_id, 'purchasing_inventory'));
create policy inventory_remove on public.menu_costs as restrictive for delete to authenticated
  using (app.has_product(business_id, 'purchasing_inventory'));

-- Peringatan menu tanpa HPP: kosong bila Inventory tidak aktif. Selain itu sama.
create or replace function public.menu_cost_gaps(target_business uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not app.has_permission(target_business, 'manage_menu') then
    raise exception 'Anda tidak punya izin mengatur menu.';
  end if;
  if not app.has_product(target_business, 'purchasing_inventory') then
    return '[]'::jsonb;
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('menu_item_id', m.id, 'name', m.name, 'category_name', c.name)
        order by c.position, c.name, m.name)
    from public.menu_items m
    join public.menu_categories c on c.id = m.category_id
    where m.business_id = target_business and m.active and c.active
      and not exists (select 1 from public.menu_costs mc where mc.menu_item_id = m.id)
  ), '[]'::jsonb);
end $$;

-- Cek HPP Settlement: kosong bila Inventory tidak aktif, jadi tidak menahan apa pun.
create or replace function public.day_cost_gaps(target_day uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  bd record;
begin
  select id, business_id, outlet_id into bd from public.business_days where id = target_day;
  if bd.id is null or not app.can_close_day(bd.business_id, bd.outlet_id) then
    raise exception 'Anda tidak punya izin Settlement di outlet ini, atau langganan POS tidak aktif.';
  end if;
  if not app.has_product(bd.business_id, 'purchasing_inventory') then
    return jsonb_build_object('lines', 0, 'lines_without_cost', 0, 'items', '[]'::jsonb);
  end if;
  return (
    with l as (
      select oi.menu_item_id, oi.name, oi.qty - oi.voided_qty as qty,
        (oi.unit_price + oi.modifiers_price) * (oi.qty - oi.voided_qty) as amount, oi.unit_cost
      from public.order_items oi join public.orders o on o.id = oi.order_id
      join public.bills b on b.order_id = o.id
      where o.business_day_id = target_day and oi.qty > oi.voided_qty
    )
    select jsonb_build_object(
      'lines', (select count(*) from l),
      'lines_without_cost', (select count(*) from l where unit_cost is null),
      'items', coalesce((
        select jsonb_agg(jsonb_build_object('menu_item_id', menu_item_id, 'name', name, 'qty', qty, 'amount', amount)
            order by amount desc, name)
        from (select menu_item_id, min(name) as name, sum(qty) as qty, sum(amount) as amount
              from l where unit_cost is null group by menu_item_id) g
      ), '[]'::jsonb)
    )
  );
end $$;

-- record_sale tidak lagi menyimpan HPP dari menu_costs. Fungsi inti (app.record_sale_core,
-- ±600 baris) masih menggabung menu_costs; daripada menyalinnya, hasil HPP penjualan yang baru
-- tercatat dikosongkan di sini. Kiriman ulang penjualan lama (struk sudah ada) tidak disentuh,
-- jadi angka lama tidak berubah. Dihapus tuntas saat fungsi inti ditulis ulang (tahap I2: HPP dari BoM).
create or replace function public.record_sale(device_token text, sale jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  r jsonb;
  d public.devices;
  sale_id uuid;
  recorded boolean;
begin
  -- Id rusak ditolak fungsi inti dengan pesan yang sudah ada.
  begin
    sale_id := (sale ->> 'id')::uuid;
  exception when others then
    sale_id := null;
  end;
  recorded := sale_id is not null and exists (select 1 from public.bills b where b.order_id = sale_id);
  -- Semua pemeriksaan (perangkat, izin, harga, kiriman ulang) di fungsi lama.
  r := app.record_sale_core(device_token, sale);
  d := app.device_by_token(device_token);
  perform app.apply_sale_extras(d.business_id, sale_id, sale);
  if not recorded then
    update public.order_items set unit_cost = null where order_id = sale_id and unit_cost is not null;
    update public.sale_adjustments set cost = null where order_id = sale_id and cost is not null;
  end if;
  return r;
end
$$;
