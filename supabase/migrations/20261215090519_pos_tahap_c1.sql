-- Tahap C1: pax, identitas pelanggan, MDR perkiraan dan Sales Collect, foto serah terima uang.
-- Lihat docs/keputusan-alur.md.
--
-- record_sale, day_summary, dan settle_day tidak disalin ulang: fungsi lama dipindah ke skema app
-- (tidak bisa dipanggil langsung) dan dibungkus fungsi baru dengan nama yang sama. Perilaku lama
-- tidak berubah; tambahannya berjalan sesudah fungsi lama selesai. Perangkat lama yang belum
-- mengirim field baru tetap diterima.

-- ---------------------------------------------------------------------------
-- Kolom baru
-- ---------------------------------------------------------------------------

alter table public.orders
  add column pax smallint check (pax between 1 and 999),
  add column pic_name text check (char_length(pic_name) between 1 and 60),
  add column customer_phone text check (customer_phone ~ '^62[0-9]{7,13}$'),
  add column identity_refused boolean not null default false;

alter table public.businesses
  add column customer_identity_mode text not null default 'off' check (customer_identity_mode in ('off', 'optional', 'required'));

alter table public.outlets
  add column handover_photo text not null default 'optional' check (handover_photo in ('off', 'optional', 'required'));
grant update (handover_photo) on public.outlets to authenticated;

alter table public.payment_methods
  add column mdr_estimate_pct numeric(5,2) not null default 0 check (mdr_estimate_pct between 0 and 100),
  add constraint payment_methods_cash_no_mdr check (kind <> 'cash' or mdr_estimate_pct = 0);
grant update (mdr_estimate_pct) on public.payment_methods to authenticated;

alter table public.settlements
  add column handover_photo_path text check (char_length(handover_photo_path) <= 200),
  add column sales_collect_status text not null default 'sementara' check (sales_collect_status in ('sementara', 'final'));

-- ---------------------------------------------------------------------------
-- Pelanggan (Core): dikenali dari nomor HP per usaha. Diisi server saat pesanan dibayar.
-- ---------------------------------------------------------------------------

create table public.customers (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  phone text not null check (phone ~ '^62[0-9]{7,13}$'),
  name text check (char_length(name) between 1 and 60),
  first_order_id uuid not null references public.orders (id),
  first_seen_at timestamptz not null,
  last_seen_at timestamptz not null,
  unique (business_id, phone)
);
alter table public.customers enable row level security;
revoke all on public.customers from anon, authenticated;
grant select on public.customers to authenticated;
-- Nomor HP data pribadi: hanya yang boleh melihat Ringkasan lengkap (pemilik dan manager).
create policy read on public.customers for select to authenticated
  using (app.has_permission(business_id, 'view_revenue'));

-- Nomor HP ke bentuk 62...: buang selain angka, 0 atau 8 di depan diganti 62. Null bila tidak sah.
create function app.normalize_phone(raw text)
returns text language plpgsql immutable set search_path = '' as $$
declare
  digits text := regexp_replace(coalesce(raw, ''), '[^0-9]', '', 'g');
begin
  if digits like '0%' then
    digits := '62' || substr(digits, 2);
  elsif digits like '8%' then
    digits := '62' || digits;
  end if;
  if digits ~ '^62[0-9]{7,13}$' then
    return digits;
  end if;
  return null;
end
$$;

-- Pax dan identitas dari kiriman penjualan; hanya mengisi yang masih kosong (kiriman ulang aman).
create function app.apply_sale_extras(target_business uuid, target_order uuid, sale jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare
  o record;
  pax_in int;
  name_in text;
  phone_raw text;
  phone_in text;
  refused boolean;
  paid timestamptz;
begin
  select id, order_type into o from public.orders where id = target_order and business_id = target_business;
  if o.id is null then
    return;
  end if;
  -- Bawa pulang dan online selalu 1. Makan di tempat dari kiriman; angka tidak sah diabaikan
  -- (penjualan tidak ditolak karena pax).
  if o.order_type <> 'dine_in' then
    pax_in := 1;
  elsif jsonb_typeof(sale -> 'pax') = 'number' and (sale ->> 'pax')::numeric between 1 and 999
      and (sale ->> 'pax')::numeric = trunc((sale ->> 'pax')::numeric) then
    pax_in := (sale ->> 'pax')::int;
  end if;
  name_in := left(nullif(btrim(coalesce(sale ->> 'pic_name', '')), ''), 60);
  phone_raw := btrim(coalesce(sale ->> 'customer_phone', ''));
  refused := phone_raw = '0' or coalesce(sale ->> 'identity_refused', '') = 'true';
  phone_in := case when refused then null else app.normalize_phone(phone_raw) end;

  update public.orders
    set pax = coalesce(pax, pax_in),
      pic_name = coalesce(pic_name, name_in),
      customer_phone = coalesce(customer_phone, phone_in),
      identity_refused = identity_refused or (refused and customer_phone is null)
    where id = o.id
    -- Pelanggan dicatat dari isi pesanan, bukan dari kiriman ulang yang mungkin berbeda.
    returning customer_phone, pic_name into phone_in, name_in;

  if phone_in is null then
    return;
  end if;
  select min(b.paid_at) into paid from public.bills b where b.order_id = o.id;
  paid := coalesce(paid, now());
  insert into public.customers as c (business_id, phone, name, first_order_id, first_seen_at, last_seen_at)
    values (target_business, phone_in, name_in, o.id, paid, paid)
    on conflict (business_id, phone) do update set
      -- Penjualan offline bisa datang terlambat: kunjungan pertama dan terakhir tetap urut waktu.
      first_order_id = case when excluded.first_seen_at < c.first_seen_at then excluded.first_order_id else c.first_order_id end,
      first_seen_at = least(c.first_seen_at, excluded.first_seen_at),
      name = case when excluded.last_seen_at >= c.last_seen_at then coalesce(excluded.name, c.name) else coalesce(c.name, excluded.name) end,
      last_seen_at = greatest(c.last_seen_at, excluded.last_seen_at);
end
$$;

-- ---------------------------------------------------------------------------
-- Penjualan: fungsi lama dibungkus.
-- ---------------------------------------------------------------------------

alter function public.record_sale(text, jsonb) set schema app;
alter function app.record_sale(text, jsonb) rename to record_sale_core;

create function public.record_sale(device_token text, sale jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  r jsonb;
  d public.devices;
begin
  -- Semua pemeriksaan (perangkat, izin, harga, kiriman ulang) di fungsi lama.
  r := app.record_sale_core(device_token, sale);
  d := app.device_by_token(device_token);
  perform app.apply_sale_extras(d.business_id, (sale ->> 'id')::uuid, sale);
  return r;
end
$$;

-- ---------------------------------------------------------------------------
-- Sales Collect: rumus di docs/keputusan-alur.md.
-- ---------------------------------------------------------------------------

create function app.sales_collect(target_outlets uuid[], from_date date, to_date date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  t jsonb := app.dashboard_totals(target_outlets, from_date, to_date);
  added bigint;
  gross_sales bigint;
  mdr bigint;
  collect bigint;
  pax_total bigint;
  pax_tx bigint;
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
  select coalesce(sum(o.pax), 0), count(o.pax) into pax_total, pax_tx
  from app.dashboard_bills(target_outlets, from_date, to_date) bl
  join public.bills b on b.id = bl.bill_id
  join public.orders o on o.id = b.order_id
  where bl.void_status <> 'full';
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
    'pax_transactions', pax_tx
  );
end
$$;

-- Ringkasan Settlement: ringkasan lama ditambah Sales Collect. Kuncinya dikelompokkan di
-- sales_collect karena ringkasan lama sudah memakai nama voids, tax, dan service.
alter function app.day_summary(uuid) rename to day_summary_base;

create function app.day_summary(target_day uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select app.day_summary_base(bd.id) || jsonb_build_object(
      'sales_collect', app.sales_collect(array[bd.outlet_id], bd.business_date, bd.business_date),
      'sales_collect_status', 'sementara')
  from public.business_days bd where bd.id = target_day
$$;

-- ---------------------------------------------------------------------------
-- Foto serah terima uang: Storage privat, path business_id/outlet_id/business_day_id/versi.jpg.
-- ---------------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('settlement-handover', 'settlement-handover', false, 2097152, array['image/jpeg'])
  on conflict (id) do nothing;

-- Akses ke satu foto: path harus cocok dengan hari bisnis yang ada. Unggah untuk yang boleh
-- Settlement di outlet itu; lihat juga untuk yang boleh membaca Ringkasan lengkap.
create function app.handover_access(path text, for_write boolean)
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare
  parts text[] := string_to_array(path, '/');
  uuid_re constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
  bd record;
begin
  if auth.uid() is null or cardinality(parts) <> 4 or parts[1] !~ uuid_re or parts[2] !~ uuid_re or parts[3] !~ uuid_re
      or parts[4] !~ '^[1-9][0-9]{0,2}\.jpg$' then
    return false;
  end if;
  select business_id, outlet_id into bd from public.business_days
    where id = parts[3]::uuid and business_id = parts[1]::uuid and outlet_id = parts[2]::uuid;
  if bd.business_id is null then
    return false;
  end if;
  return app.can_close_day(bd.business_id, bd.outlet_id)
    or (not for_write and app.has_permission(bd.business_id, 'view_revenue') and app.can_access_outlet(bd.business_id, bd.outlet_id));
end
$$;
revoke all on function app.handover_access(text, boolean) from public, anon;
grant execute on function app.handover_access(text, boolean) to authenticated;

create policy handover_read on storage.objects for select to authenticated
  using (bucket_id = 'settlement-handover' and app.handover_access(name, false));
create policy handover_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'settlement-handover' and app.handover_access(name, true));
create policy handover_update on storage.objects for update to authenticated
  using (bucket_id = 'settlement-handover' and app.handover_access(name, true))
  with check (bucket_id = 'settlement-handover' and app.handover_access(name, true));

-- Settlement: fungsi lama dibungkus. Mode Wajib menahan Settlement sampai foto versi ini terunggah.
alter function public.settle_day(uuid, text, boolean) set schema app;
alter function app.settle_day(uuid, text, boolean) rename to settle_day_core;

create function public.settle_day(target_day uuid, cash_note text, confirm_unknown boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  bd record;
  mode text;
  ver int;
  photo text;
  r jsonb;
begin
  select d.id, d.business_id, d.outlet_id, o.handover_photo into bd
    from public.business_days d join public.outlets o on o.id = d.outlet_id where d.id = target_day;
  if bd.id is null or auth.uid() is null or not app.can_close_day(bd.business_id, bd.outlet_id) then
    -- Pesan dan pemeriksaan lengkap ada di fungsi lama.
    return app.settle_day_core(target_day, cash_note, confirm_unknown);
  end if;
  select coalesce(max(version), 0) + 1 into ver from public.settlements where business_day_id = bd.id;
  photo := bd.business_id || '/' || bd.outlet_id || '/' || bd.id || '/' || ver || '.jpg';
  if not exists (select 1 from storage.objects where bucket_id = 'settlement-handover' and name = photo) then
    if bd.handover_photo = 'required' then
      raise exception 'Unggah foto serah terima uang dulu sebelum Settlement.';
    end if;
    photo := null;
  end if;
  r := app.settle_day_core(target_day, cash_note, confirm_unknown);
  update public.settlements set handover_photo_path = photo where id = (r ->> 'settlement_id')::uuid;
  return r || jsonb_build_object('handover_photo_path', photo);
end
$$;

-- ---------------------------------------------------------------------------
-- Aturan identitas pelanggan per usaha.
-- ---------------------------------------------------------------------------

create function public.set_customer_identity_mode(target_business uuid, mode text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not app.has_permission(target_business, 'manage_charges') then
    raise exception 'Anda tidak punya izin Atur Pajak & Service' using errcode = '42501';
  end if;
  if mode is null or mode not in ('off', 'optional', 'required') then
    raise exception 'Aturan identitas pelanggan tidak dikenal' using errcode = '22023';
  end if;
  update public.businesses set customer_identity_mode = mode where id = target_business;
end
$$;

-- ---------------------------------------------------------------------------
-- Hak fungsi
-- ---------------------------------------------------------------------------

revoke all on function app.record_sale_core(text, jsonb) from public, anon, authenticated;
revoke all on function app.settle_day_core(uuid, text, boolean) from public, anon, authenticated;
revoke all on function app.day_summary_base(uuid) from public, anon, authenticated;
revoke all on function app.day_summary(uuid) from public, anon, authenticated;
revoke all on function app.normalize_phone(text) from public, anon, authenticated;
revoke all on function app.apply_sale_extras(uuid, uuid, jsonb) from public, anon, authenticated;
revoke all on function app.sales_collect(uuid[], date, date) from public, anon, authenticated;
revoke all on function public.record_sale(text, jsonb) from public, anon;
revoke all on function public.settle_day(uuid, text, boolean) from public, anon;
revoke all on function public.set_customer_identity_mode(uuid, text) from public, anon;
grant execute on function public.record_sale(text, jsonb) to authenticated;
grant execute on function public.settle_day(uuid, text, boolean) to authenticated;
grant execute on function public.set_customer_identity_mode(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Laporan Sales Collect: per tanggal operasional dan outlet. Jenis laporan lain tetap di fungsi lama.
-- ---------------------------------------------------------------------------

alter function public.sales_report(uuid, uuid, date, date, text) set schema app;
alter function app.sales_report(uuid, uuid, date, date, text) rename to sales_report_core;

create function public.sales_report(target_business uuid, target_outlet uuid, from_date date, to_date date, report text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  outlet_ids uuid[];
  base jsonb;
begin
  if report is distinct from 'collect' then
    return app.sales_report_core(target_business, target_outlet, from_date, to_date, report);
  end if;
  -- Izin, rentang tanggal, dan akses outlet diperiksa fungsi lama; kerangka hasilnya dipakai ulang.
  base := app.sales_report_core(target_business, target_outlet, from_date, to_date, 'metode') - 'methods';
  select coalesce(array_agg(o.id), '{}') into outlet_ids
  from public.outlets o
  where o.business_id = target_business
    and (target_outlet is null or o.id = target_outlet)
    and app.can_access_outlet(target_business, o.id);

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
revoke all on function app.sales_report_core(uuid, uuid, date, date, text) from public, anon, authenticated;
revoke all on function public.sales_report(uuid, uuid, date, date, text) from public, anon;
grant execute on function public.sales_report(uuid, uuid, date, date, text) to authenticated;
