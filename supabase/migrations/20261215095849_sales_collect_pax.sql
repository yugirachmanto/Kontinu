-- Rata-rata per Pax memakai Sales Collect dari struk yang pax-nya tercatat saja.
-- Penjualan dari perangkat lama (sebelum Tahap C1) dan makan di tempat dengan pax tidak sah
-- tidak punya pax; kalau uangnya ikut dibagi dengan pax, rata-rata per tamu terlalu tinggi.
-- (Bawa pulang dan online selalu tercatat 1 pax.)
--
-- Sama dengan app.sales_collect di 20261215090519_pos_tahap_c1 selain kunci baru
-- pax_sales_collect. Angka lain tidak berubah.
--
-- Sales Collect satu struk = nilai menu sesudah void (tanpa compliment) + pajak/service yang
-- ditagihkan di luar harga − diskon − MDR perkiraan struk itu. Dijumlahkan untuk semua struk,
-- hasilnya sama dengan rumus harian (Gross Sales − diskon − void − MDR).

create or replace function app.sales_collect(target_outlets uuid[], from_date date, to_date date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  t jsonb := app.dashboard_totals(target_outlets, from_date, to_date);
  added bigint;
  gross_sales bigint;
  mdr bigint;
  collect bigint;
  pax_total bigint;
  pax_tx bigint;
  pax_collect bigint;
begin
  -- Pajak dan service yang ditagihkan di luar harga menu (nol bila harga sudah termasuk).
  added := (t ->> 'total')::bigint - ((t ->> 'gross')::bigint - (t ->> 'discount')::bigint);
  gross_sales := (t ->> 'item_sales')::bigint + added;
  -- MDR perkiraan: uang diterima per metode dikurangi refund, dikali persentase metode saat ini.
  select coalesce(round(sum(x.amount * pm.mdr_estimate_pct / 100)), 0)::bigint into mdr
  from app.dashboard_bills(target_outlets, from_date, to_date) bl
  join (
    select p.bill_id, p.method_id, p.amount from public.payments p
    union all
    select r.bill_id, r.method_id, -r.amount from public.refunds r
  ) x on x.bill_id = bl.bill_id
  join public.payment_methods pm on pm.id = x.method_id;

  -- Pax dan Sales Collect dari struk yang pax-nya tercatat (struk void penuh tidak dihitung).
  with pb as (
    select bl.bill_id, b.order_id, o.pax, bl.gross, bl.discount, bl.total
    from app.dashboard_bills(target_outlets, from_date, to_date) bl
    join public.bills b on b.id = bl.bill_id
    join public.orders o on o.id = b.order_id
    where bl.void_status <> 'full' and o.pax is not null
  ),
  items as (
    select pb.bill_id,
      coalesce(sum((oi.unit_price + oi.modifiers_price) * (oi.qty - oi.voided_qty)) filter (where not oi.compliment), 0)::bigint as value
    from pb left join public.order_items oi on oi.order_id = pb.order_id
    group by pb.bill_id
  ),
  bill_mdr as (
    select x.bill_id, round(sum(x.amount * pm.mdr_estimate_pct / 100))::bigint as mdr
    from (
      select p.bill_id, p.method_id, p.amount from public.payments p join pb on pb.bill_id = p.bill_id
      union all
      select r.bill_id, r.method_id, -r.amount from public.refunds r join pb on pb.bill_id = r.bill_id
    ) x join public.payment_methods pm on pm.id = x.method_id
    group by x.bill_id
  )
  select coalesce(sum(pb.pax), 0), count(*),
    coalesce(sum(i.value + (pb.total - (pb.gross - pb.discount)) - pb.discount - coalesce(m.mdr, 0)), 0)::bigint
  into pax_total, pax_tx, pax_collect
  from pb
  join items i on i.bill_id = pb.bill_id
  left join bill_mdr m on m.bill_id = pb.bill_id;

  collect := gross_sales - (t ->> 'discount')::bigint - (t ->> 'void_value')::bigint - mdr;
  return jsonb_build_object(
    'gross_sales', gross_sales,
    'discounts', (t ->> 'discount')::bigint,
    'voids', (t ->> 'void_value')::bigint,
    'mdr_estimate', mdr,
    'sales_collect', collect,
    'tax', (t ->> 'tax')::bigint,
    'service', (t ->> 'service')::bigint,
    'revenue', collect - (t ->> 'tax')::bigint - (t ->> 'service')::bigint,
    'transactions', (t ->> 'receipts')::bigint,
    'pax', pax_total,
    -- Transaksi yang pax-nya tercatat (penjualan dari perangkat lama bisa tanpa pax).
    'pax_transactions', pax_tx,
    -- Sales Collect dari transaksi itu saja: pembagi Rata-rata per Pax.
    'pax_sales_collect', pax_collect
  );
end
$$;
revoke all on function app.sales_collect(uuid[], date, date) from public, anon, authenticated;
