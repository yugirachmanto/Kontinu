-- Kasir offline: buka shift, jual, dan tutup shift bisa dicatat di tablet tanpa internet,
-- lalu dikirim berurutan saat tersambung. Semua kiriman membawa ID dan jam dari tablet,
-- dan kiriman ulang diterima sekali.
--
-- - Buka shift offline hanya dari Perangkat Utama (dijaga aplikasi). Bila ternyata sudah ada
--   shift lain terbuka di outlet, shift susulan tetap diterima dan ditandai bentrok.
-- - Tanggal bisnis shift susulan mengikuti tablet. Bila hari itu sudah ditutup, shift tetap
--   masuk ke hari itu dan harinya ditandai ada data susulan.
-- - Penjualan susulan dicatat dengan harga dan pengaturan pajak/service di tablet saat
--   transaksi (itu yang dibayar pelanggan). Bila berbeda dengan server, ditandai selisih harga.
-- - Penjualan dan shift tercatat atas nama kasir yang melayani (bila memang anggota outlet itu);
--   akun yang mengirim dicatat terpisah.

alter table public.shifts
  add column offline boolean not null default false,
  add column conflict boolean not null default false;
drop index public.shifts_one_open;
create unique index shifts_one_open on public.shifts (outlet_id) where closed_at is null and not conflict;
create unique index shifts_one_open_per_device on public.shifts (device_id) where closed_at is null;

alter table public.business_days add column late_data boolean not null default false;

alter table public.orders
  add column offline boolean not null default false,
  add column price_mismatch boolean not null default false,
  add column sent_by uuid references auth.users (id);
-- Nomor antrean kembar hanya mungkin dari shift bentrok; dijaga fungsi untuk penjualan biasa.
drop index public.orders_queue_per_day;
create index orders_queue_per_day on public.orders (business_day_id, queue_number) where queue_number is not null;

-- ---------------------------------------------------------------------------
-- Fungsi bantu.
-- ---------------------------------------------------------------------------

create function app.business_date_at(target_outlet uuid, at timestamptz)
returns date language sql stable security definer set search_path = '' as $$
  select ((at at time zone o.timezone) - make_interval(mins => o.day_cutoff_minutes))::date
  from public.outlets o where o.id = target_outlet
$$;

-- Kasir yang melayani: dipakai bila memang anggota aktif yang boleh mengakses outlet itu;
-- selain itu akun pengirim.
create function app.acting_user(target_business uuid, target_outlet uuid, actor uuid)
returns uuid language sql stable security definer set search_path = '' as $$
  select case when actor is not null and exists (
    select 1 from public.memberships m
    where m.business_id = target_business and m.user_id = actor and m.active
      and (m.role = 'owner' or exists (
        select 1 from public.membership_outlets mo
        where mo.business_id = target_business and mo.user_id = actor and mo.outlet_id = target_outlet)))
  then actor else auth.uid() end
$$;

create function app.shift_result(target_shift uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'shift_id', s.id,
    'number', s.number,
    'business_day_id', s.business_day_id,
    'business_date', bd.business_date,
    'opening_cash', s.opening_cash,
    'opened_at', s.opened_at,
    'conflict', s.conflict,
    'closed_at', s.closed_at,
    'expected_cash', s.expected_cash,
    'counted_cash', s.counted_cash,
    'difference', s.counted_cash - s.expected_cash
  )
  from public.shifts s join public.business_days bd on bd.id = s.business_day_id
  where s.id = target_shift
$$;

-- ---------------------------------------------------------------------------
-- Buka dan tutup shift dengan ID dan jam dari tablet.
-- ---------------------------------------------------------------------------

drop function public.open_shift(text, bigint);
drop function public.close_shift(text, bigint);

-- shift: { id, opening_cash, opened_at, business_date?, opened_by?, offline? }
create function public.open_shift(device_token text, shift jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  d public.devices;
  o record;
  sid uuid;
  cash bigint;
  opened timestamptz;
  wanted date;
  natural_date date;
  late boolean;
  actor uuid;
  day_id uuid;
  day_date date;
  found_id uuid;
  found_closed boolean;
  next_number int;
  clash boolean := false;
begin
  if auth.uid() is null then
    raise exception 'Masuk dulu sebelum membuka shift.';
  end if;
  d := app.device_by_token(device_token);
  if not app.can_run_shift(d.business_id, d.outlet_id) then
    raise exception 'Anda tidak punya izin buka dan tutup shift di outlet ini, atau langganan POS tidak aktif.';
  end if;
  begin
    sid := (shift ->> 'id')::uuid;
    cash := (shift ->> 'opening_cash')::bigint;
    opened := coalesce((shift ->> 'opened_at')::timestamptz, now());
    wanted := (shift ->> 'business_date')::date;
    late := coalesce((shift ->> 'offline')::boolean, false);
    actor := (shift ->> 'opened_by')::uuid;
  exception when others then
    raise exception 'Data shift tidak sah.';
  end;
  if sid is null then
    raise exception 'Data shift tidak lengkap.';
  end if;
  if cash is null or cash not between 0 and 100000000 then
    raise exception 'Modal awal harus antara Rp0 dan Rp100.000.000.';
  end if;
  if opened > now() + interval '5 minutes' or opened < now() - interval '7 days' then
    raise exception 'Jam buka shift tidak cocok dengan jam server. Periksa pengaturan jam perangkat.';
  end if;
  late := late or opened < now() - interval '2 minutes';

  -- Kunci outlet: buka shift, buka hari, dan tutup hari tidak boleh berbarengan.
  select id, active into o from public.outlets where id = d.outlet_id for update;

  -- Kiriman ulang: shift yang sama sudah tersimpan.
  if exists (select 1 from public.shifts where id = sid) then
    if not exists (select 1 from public.shifts where id = sid and device_id = d.id) then
      raise exception 'ID shift sudah dipakai.';
    end if;
    return app.shift_result(sid) || jsonb_build_object('repeated', true);
  end if;

  if not o.active then
    raise exception 'Outlet ini nonaktif.';
  end if;
  if exists (select 1 from public.shifts where device_id = d.id and closed_at is null) then
    raise exception 'Perangkat ini masih punya shift terbuka. Tutup dulu sebelum membuka shift baru.';
  end if;
  if exists (select 1 from public.shifts where outlet_id = d.outlet_id and closed_at is null and not conflict) then
    if not late then
      raise exception 'Masih ada shift terbuka di outlet ini. Tutup dulu sebelum membuka shift baru.';
    end if;
    clash := true;
  end if;

  select id, business_date into day_id, day_date from public.business_days
    where outlet_id = d.outlet_id and closed_at is null;
  if late then
    natural_date := app.business_date_at(d.outlet_id, opened);
    wanted := coalesce(wanted, natural_date);
    if wanted not between natural_date - 2 and natural_date + 1 then
      raise exception 'Tanggal bisnis shift tidak cocok dengan jam bukanya.';
    end if;
    if day_id is null or day_date <> wanted then
      select id, closed_at is not null into found_id, found_closed from public.business_days
        where outlet_id = d.outlet_id and business_date = wanted;
      if found_id is not null then
        -- Hari yang dimaksud tablet sudah ada (biasanya sudah ditutup): masukkan ke sana.
        day_id := found_id;
        day_date := wanted;
        if found_closed then
          update public.business_days set late_data = true where id = found_id;
        end if;
      elsif day_id is null then
        insert into public.business_days (business_id, outlet_id, business_date, opened_at, opened_by)
          values (d.business_id, d.outlet_id, wanted, opened, app.acting_user(d.business_id, d.outlet_id, actor))
          returning id, business_date into day_id, day_date;
      end if;
      -- Selain itu: ada hari terbuka dengan tanggal lain; hari di server yang dipakai.
    end if;
  elsif day_id is null then
    day_date := app.business_date_at(d.outlet_id, now());
    if exists (select 1 from public.business_days where outlet_id = d.outlet_id and business_date = day_date) then
      raise exception 'Hari bisnis % sudah ditutup. Shift baru bisa dibuka setelah jam ganti hari.', to_char(day_date, 'DD-MM-YYYY');
    end if;
    insert into public.business_days (business_id, outlet_id, business_date, opened_by)
      values (d.business_id, d.outlet_id, day_date, app.acting_user(d.business_id, d.outlet_id, actor))
      returning id into day_id;
  end if;

  select coalesce(max(number), 0) + 1 into next_number from public.shifts where business_day_id = day_id;
  if next_number > 99 then
    raise exception 'Sudah 99 shift di hari bisnis ini. Tutup hari dulu.';
  end if;

  insert into public.shifts (id, business_id, outlet_id, business_day_id, device_id, number, opened_at, opened_by,
      opening_cash, offline, conflict)
    values (sid, d.business_id, d.outlet_id, day_id, d.id, next_number, opened,
      app.acting_user(d.business_id, d.outlet_id, actor), cash, late, clash);
  update public.devices set last_seen_at = now() where id = d.id;

  return app.shift_result(sid) || jsonb_build_object('repeated', false);
end
$$;

-- shift: { id, counted_cash, closed_at?, closed_by? }. Tanpa id: shift terbuka di outlet ini
-- (untuk menutup shift dari perangkat lain bila perangkat pembukanya sudah dicabut).
create function public.close_shift(device_token text, shift jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  d public.devices;
  sid uuid;
  counted bigint;
  closed timestamptz;
  actor uuid;
  s record;
  expected bigint;
begin
  if auth.uid() is null then
    raise exception 'Masuk dulu sebelum menutup shift.';
  end if;
  d := app.device_by_token(device_token);
  if not app.can_run_shift(d.business_id, d.outlet_id) then
    raise exception 'Anda tidak punya izin buka dan tutup shift di outlet ini, atau langganan POS tidak aktif.';
  end if;
  begin
    sid := (shift ->> 'id')::uuid;
    counted := (shift ->> 'counted_cash')::bigint;
    closed := coalesce((shift ->> 'closed_at')::timestamptz, now());
    actor := (shift ->> 'closed_by')::uuid;
  exception when others then
    raise exception 'Data tutup shift tidak sah.';
  end;
  if counted is null or counted not between 0 and 1000000000 then
    raise exception 'Isi hasil hitung kas antara Rp0 dan Rp1.000.000.000.';
  end if;
  if closed > now() + interval '5 minutes' then
    raise exception 'Jam tutup shift tidak cocok dengan jam server. Periksa pengaturan jam perangkat.';
  end if;

  perform 1 from public.outlets where id = d.outlet_id for update;
  select sh.id, sh.number, sh.device_id, sh.opened_at, sh.closed_at, sh.business_day_id, dv.number as device_number into s
    from public.shifts sh join public.devices dv on dv.id = sh.device_id
    where sh.outlet_id = d.outlet_id
      and (sh.id = sid or (sid is null and sh.closed_at is null))
    order by sh.conflict
    limit 1;
  if s.id is null then
    raise exception 'Tidak ada shift terbuka di outlet ini.';
  end if;
  -- Kiriman ulang: shift ini sudah ditutup.
  if s.closed_at is not null then
    return app.shift_result(s.id) || jsonb_build_object('repeated', true);
  end if;
  -- Perangkat yang membuka shift sudah dicabut: boleh ditutup dari perangkat lain di outlet ini.
  if s.device_id <> d.id and exists (select 1 from public.devices where id = s.device_id and revoked_at is null) then
    raise exception 'Shift ini dibuka di perangkat K%. Tutup dari perangkat itu.', s.device_number;
  end if;
  if closed < s.opened_at then
    raise exception 'Jam tutup shift lebih awal dari jam bukanya. Periksa pengaturan jam perangkat.';
  end if;

  expected := app.shift_expected_cash(s.id);
  update public.shifts
    set closed_at = closed, closed_by = app.acting_user(d.business_id, d.outlet_id, actor),
      counted_cash = counted, expected_cash = expected
    where id = s.id;
  update public.business_days set late_data = true where id = s.business_day_id and closed_at is not null;
  update public.devices set last_seen_at = now() where id = d.id;

  return app.shift_result(s.id) || jsonb_build_object('repeated', false);
end
$$;

-- Nomor struk dan antrean berikutnya untuk shift terbuka di perangkat ini.
create or replace function public.next_sale_numbers(device_token text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  d public.devices;
  day_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Masuk dulu sebelum berjualan.';
  end if;
  d := app.device_by_token(device_token);
  if not (app.has_permission(d.business_id, 'take_payment') and app.can_access_outlet(d.business_id, d.outlet_id)
      and app.has_product(d.business_id, 'pos')) then
    raise exception 'Anda tidak punya izin terima pembayaran di outlet ini, atau langganan POS tidak aktif.';
  end if;
  select business_day_id into day_id from public.shifts where device_id = d.id and closed_at is null;
  if day_id is null then
    raise exception 'Belum ada shift terbuka di perangkat ini.';
  end if;
  return jsonb_build_object(
    'business_day_id', day_id,
    'next_seq', coalesce((select max(seq) from public.bills where device_id = d.id and business_day_id = day_id), 0) + 1,
    'next_queue', coalesce((select max(queue_number) from public.orders where business_day_id = day_id), 0) + 1);
end
$$;

-- ---------------------------------------------------------------------------
-- Catat penjualan, termasuk penjualan susulan dari antrean offline.
--
-- sale: { id, shift_id, ordered_at, order_type, receipt_seq, queue_number?, channel_id?,
--   channel_order_ref?, items: [{ menu_item_id, qty, modifiers: [id], note?, unit_price?,
--   modifier_prices?: { id: harga } }], payments, expected_total, offline?, cashier_id?,
--   charges?: { tax_bps, tax_included, service_bps, service_included, service_taxable,
--   cash_rounding_step } }
--
-- Penjualan biasa: harga, aturan, dan pengaturan dari server; total tablet harus sama.
-- Penjualan susulan (offline, atau jamnya lebih dari 2 menit lalu): harga dan pengaturan dari
-- tablet, menu dan metode cukup milik usaha ini; bila berbeda dengan server, ditandai selisih harga.
-- ---------------------------------------------------------------------------

create or replace function public.record_sale(device_token text, sale jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  d public.devices;
  sale_id uuid;
  shift_id uuid;
  sh record;
  outlet record;
  settings public.charge_settings;
  ot public.order_type_settings;
  otype public.order_type;
  chan_id uuid;
  chan_markup int;
  chan_step int;
  ordered timestamptz;
  late boolean;
  mismatch boolean := false;
  cashier uuid;
  queue int;
  ref text;
  rseq int;
  item jsonb;
  mi record;
  line int := 0;
  line_qty int;
  note text;
  unit bigint;
  srv_unit bigint;
  mods_price bigint;
  srv_mods_price bigint;
  mod_ids uuid[];
  mod_prices jsonb;
  gross bigint := 0;
  srv_gross bigint := 0;
  t record;
  srv_t record;
  charges jsonb;
  srv_tax_bps int;
  srv_service_bps int;
  srv_tax_included boolean;
  srv_service_included boolean;
  eff_tax_bps int;
  eff_service_bps int;
  eff_tax_included boolean;
  eff_service_included boolean;
  eff_service_taxable boolean;
  eff_step int;
  item_id uuid;
  bill_id uuid;
  pay jsonb;
  pm record;
  non_cash bigint := 0;
  cash_entry jsonb;
  remainder bigint;
  cash_due bigint;
  tendered bigint;
  amount bigint;
  seen uuid[] := '{}';
begin
  if auth.uid() is null then
    raise exception 'Masuk dulu sebelum mencatat penjualan.';
  end if;
  d := app.device_by_token(device_token);
  if not (app.has_permission(d.business_id, 'take_payment') and app.can_access_outlet(d.business_id, d.outlet_id)
      and app.has_product(d.business_id, 'pos')) then
    raise exception 'Anda tidak punya izin terima pembayaran di outlet ini, atau langganan POS tidak aktif.';
  end if;

  begin
    sale_id := (sale ->> 'id')::uuid;
    shift_id := (sale ->> 'shift_id')::uuid;
    ordered := (sale ->> 'ordered_at')::timestamptz;
    otype := (sale ->> 'order_type')::public.order_type;
    rseq := (sale ->> 'receipt_seq')::int;
    queue := (sale ->> 'queue_number')::int;
    late := coalesce((sale ->> 'offline')::boolean, false);
    cashier := (sale ->> 'cashier_id')::uuid;
  exception when others then
    raise exception 'Data penjualan tidak sah.';
  end;
  if sale_id is null or ordered is null or otype is null or rseq is null then
    raise exception 'Data penjualan tidak lengkap.';
  end if;
  late := late or ordered < now() - interval '2 minutes';

  -- Kunci outlet: penjualan, tutup shift, dan tutup hari tidak boleh berbarengan.
  select id, code, active into outlet from public.outlets where id = d.outlet_id for update;

  -- Kiriman ulang: penjualan yang sama sudah tersimpan.
  if exists (select 1 from public.orders where id = sale_id) then
    if not exists (select 1 from public.orders where id = sale_id and device_id = d.id) then
      raise exception 'ID penjualan sudah dipakai.';
    end if;
    return app.sale_result(sale_id) || jsonb_build_object('repeated', true);
  end if;

  if not outlet.active and not late then
    raise exception 'Outlet ini nonaktif.';
  end if;
  select s.id, s.device_id, s.opened_at, s.business_day_id, bd.business_date into sh
    from public.shifts s join public.business_days bd on bd.id = s.business_day_id
    where s.outlet_id = d.outlet_id and s.closed_at is null
      and (s.id = shift_id or (shift_id is null and s.device_id = d.id));
  if sh.id is null then
    raise exception 'Shift penjualan ini tidak terbuka. Buka shift dulu.';
  end if;
  if sh.device_id <> d.id then
    raise exception 'Shift terbuka di perangkat lain. Penjualan dicatat dari perangkat yang membuka shift.';
  end if;
  if ordered > now() + interval '5 minutes' or ordered < sh.opened_at - interval '5 minutes' then
    raise exception 'Jam perangkat tidak cocok dengan jam server. Periksa pengaturan jam perangkat.';
  end if;
  if rseq not between 1 and 9999 then
    raise exception 'Nomor urut struk tidak sah.';
  end if;
  if exists (select 1 from public.bills where device_id = d.id and business_day_id = sh.business_day_id and seq = rseq) then
    raise exception 'Nomor struk % sudah dipakai. Muat ulang kasir.', rseq;
  end if;

  -- Jenis pesanan, nomor antrean, dan kanal.
  select * into ot from public.order_type_settings where outlet_id = d.outlet_id and order_type = otype;
  if ot.order_type is null or (ot.enabled is not true and not late) then
    raise exception 'Jenis pesanan ini tidak aktif di outlet.';
  end if;
  if late then
    if queue is not null and queue not between 1 and 9999 then
      raise exception 'Nomor antrean tidak sah.';
    end if;
  elsif ot.queue_number then
    if queue is null or queue not between 1 and 9999 then
      raise exception 'Nomor antrean wajib untuk jenis pesanan ini.';
    end if;
    if exists (select 1 from public.orders where business_day_id = sh.business_day_id and queue_number = queue) then
      raise exception 'Nomor antrean % sudah dipakai hari ini. Muat ulang kasir.', queue;
    end if;
  else
    queue := null;
  end if;
  if otype = 'online' then
    select c.id, c.markup_bps, c.rounding_step into chan_id, chan_markup, chan_step
      from public.sales_channels c
      where c.id = (sale ->> 'channel_id')::uuid and c.business_id = d.business_id
        and (late or exists (select 1 from public.outlet_sales_channels oc where oc.channel_id = c.id and oc.outlet_id = d.outlet_id));
    if chan_id is null then
      raise exception 'Pilih kanal online yang aktif di outlet ini.';
    end if;
    ref := nullif(btrim(coalesce(sale ->> 'channel_order_ref', '')), '');
    if ref is null or char_length(ref) > 40 then
      raise exception 'Isi nomor pesanan dari aplikasi kanal (paling banyak 40 karakter).';
    end if;
  end if;

  -- Pengaturan pajak dan service server saat ini, disesuaikan jenis pesanan.
  select * into settings from public.charge_settings where outlet_id = d.outlet_id;
  srv_tax_bps := case when settings.tax_enabled then settings.tax_bps else 0 end;
  srv_service_bps := case when settings.service_enabled and ot.service_charge then settings.service_bps else 0 end;
  srv_tax_included := settings.tax_enabled and settings.tax_included;
  srv_service_included := settings.service_enabled and ot.service_charge and settings.service_included;
  eff_tax_bps := srv_tax_bps;
  eff_service_bps := srv_service_bps;
  eff_tax_included := srv_tax_included;
  eff_service_included := srv_service_included;
  eff_service_taxable := settings.service_taxable;
  eff_step := settings.cash_rounding_step;
  -- Penjualan susulan: pengaturan yang berlaku di tablet saat transaksi.
  charges := sale -> 'charges';
  if late and jsonb_typeof(charges) = 'object' then
    begin
      eff_tax_bps := (charges ->> 'tax_bps')::int;
      eff_service_bps := (charges ->> 'service_bps')::int;
      eff_tax_included := (charges ->> 'tax_included')::boolean;
      eff_service_included := (charges ->> 'service_included')::boolean;
      eff_service_taxable := (charges ->> 'service_taxable')::boolean;
      eff_step := (charges ->> 'cash_rounding_step')::int;
    exception when others then
      raise exception 'Data pajak dan service penjualan tidak sah.';
    end;
    if eff_tax_bps not between 0 and 10000 or eff_service_bps not between 0 and 10000 or eff_step not between 1 and 100000
        or eff_tax_included is null or eff_service_included is null or eff_service_taxable is null then
      raise exception 'Data pajak dan service penjualan tidak sah.';
    end if;
    mismatch := eff_tax_bps <> srv_tax_bps or eff_service_bps <> srv_service_bps
      or eff_tax_included <> srv_tax_included or eff_service_included <> srv_service_included
      or eff_service_taxable <> settings.service_taxable or eff_step <> settings.cash_rounding_step;
  end if;

  insert into public.orders (id, business_id, outlet_id, business_day_id, shift_id, device_id, order_type, channel_id,
      channel_order_ref, queue_number, tax_bps, tax_included, service_bps, service_included, service_taxable,
      cash_rounding_step, ordered_at, created_by, sent_by, offline)
    values (sale_id, d.business_id, d.outlet_id, sh.business_day_id, sh.id, d.id, otype, chan_id,
      ref, queue, eff_tax_bps, eff_tax_included, eff_service_bps, eff_service_included, eff_service_taxable,
      eff_step, ordered, app.acting_user(d.business_id, d.outlet_id, cashier), auth.uid(), late);

  -- Item: penjualan biasa hanya menu aktif yang dijual di outlet ini, harga dari server.
  if jsonb_typeof(sale -> 'items') <> 'array' or jsonb_array_length(sale -> 'items') = 0 then
    raise exception 'Pesanan masih kosong.';
  end if;
  if jsonb_array_length(sale -> 'items') > 100 then
    raise exception 'Paling banyak 100 baris per pesanan.';
  end if;
  for item in select value from jsonb_array_elements(sale -> 'items') loop
    line := line + 1;
    begin
      line_qty := (item ->> 'qty')::int;
      mod_ids := coalesce(array(select (jsonb_array_elements_text(coalesce(item -> 'modifiers', '[]'::jsonb)))::uuid), '{}');
      mod_prices := coalesce(item -> 'modifier_prices', '{}'::jsonb);
      unit := (item ->> 'unit_price')::bigint;
    exception when others then
      raise exception 'Data item baris % tidak sah.', line;
    end;
    if line_qty is null or line_qty not between 1 and 999 then
      raise exception 'Jumlah item baris % harus 1 sampai 999.', line;
    end if;
    note := nullif(btrim(coalesce(item ->> 'note', '')), '');
    if char_length(note) > 140 then
      raise exception 'Catatan baris % paling banyak 140 karakter.', line;
    end if;

    select m.id, m.name, m.price, c.name as category_name, om.price as outlet_price, cp.price as special,
        (m.active and c.active and coalesce(om.available, true)) as sellable into mi
      from public.menu_items m
      join public.menu_categories c on c.id = m.category_id
      left join public.outlet_menu_items om on om.menu_item_id = m.id and om.outlet_id = d.outlet_id
      left join public.channel_item_prices cp on cp.menu_item_id = m.id and cp.channel_id = chan_id
      where m.id = (item ->> 'menu_item_id')::uuid and m.business_id = d.business_id;
    if mi.id is null or (not mi.sellable and not late) then
      raise exception 'Menu di baris % tidak dijual di outlet ini. Muat ulang menu.', line;
    end if;
    srv_unit := case when otype = 'online'
      then app.channel_price(coalesce(mi.outlet_price, mi.price), chan_markup, chan_step, mi.special)
      else coalesce(mi.outlet_price, mi.price) end;
    if not late or unit is null then
      unit := srv_unit;
    elsif unit not between 1 and 100000000 then
      raise exception 'Harga item baris % tidak sah.', line;
    end if;
    if not mi.sellable or unit <> srv_unit then
      mismatch := true;
    end if;

    if cardinality(mod_ids) <> (select count(distinct x) from unnest(mod_ids) x) then
      raise exception 'Pilihan tambahan baris % kembar.', line;
    end if;
    if late then
      -- Susulan: cukup milik usaha ini; aturan grup bisa sudah berubah sejak transaksi.
      if exists (select 1 from unnest(mod_ids) x
          where not exists (select 1 from public.modifiers md where md.id = x and md.business_id = d.business_id)) then
        raise exception 'Pilihan tambahan baris % tidak dikenal.', line;
      end if;
    else
      -- Pilihan tambahan: milik grup yang terpasang di menu ini, aktif, jumlah per grup sesuai aturan.
      if exists (
        select 1 from unnest(mod_ids) x
        where not exists (
          select 1 from public.modifiers md
            join public.modifier_groups g on g.id = md.group_id and g.active
            join public.item_modifier_groups ig on ig.group_id = g.id and ig.menu_item_id = mi.id
          where md.id = x and md.active)
      ) then
        raise exception 'Pilihan tambahan baris % tidak berlaku untuk menu ini. Muat ulang menu.', line;
      end if;
      if exists (
        select 1 from public.item_modifier_groups ig
          join public.modifier_groups g on g.id = ig.group_id and g.active
        where ig.menu_item_id = mi.id
          and (select count(*) from public.modifiers md where md.group_id = g.id and md.id = any (mod_ids))
            not between g.min_select and g.max_select
      ) then
        raise exception 'Pilihan tambahan baris % belum sesuai aturan grupnya.', line;
      end if;
    end if;
    select coalesce(sum(md.extra_price), 0) into srv_mods_price from public.modifiers md where md.id = any (mod_ids);

    insert into public.order_items (business_id, order_id, line_no, menu_item_id, name, category_name, qty,
        unit_price, modifiers_price, line_total, note)
      values (d.business_id, sale_id, line, mi.id, mi.name, mi.category_name, line_qty, unit, 0, unit * line_qty, note)
      returning id into item_id;
    begin
      insert into public.order_item_modifiers (business_id, order_item_id, modifier_id, group_name, name, extra_price)
        select d.business_id, item_id, md.id, g.name, md.name,
          case when late and mod_prices ? md.id::text then (mod_prices ->> md.id::text)::bigint else md.extra_price end
        from public.modifiers md join public.modifier_groups g on g.id = md.group_id
        where md.id = any (mod_ids);
    exception when check_violation or invalid_text_representation or numeric_value_out_of_range then
      raise exception 'Harga pilihan tambahan baris % tidak sah.', line;
    end;
    select coalesce(sum(extra_price), 0) into mods_price from public.order_item_modifiers where order_item_id = item_id;
    if mods_price <> srv_mods_price then
      mismatch := true;
    end if;
    update public.order_items set modifiers_price = mods_price, line_total = (unit + mods_price) * line_qty where id = item_id;
    gross := gross + (unit + mods_price) * line_qty;
    srv_gross := srv_gross + (srv_unit + srv_mods_price) * line_qty;
  end loop;

  select * into t from app.calc_totals(gross, eff_tax_bps, eff_service_bps, eff_tax_included, eff_service_included, eff_service_taxable);
  if (sale ->> 'expected_total') is distinct from t.total::text then
    raise exception 'Total di perangkat (%) berbeda dengan server (Rp%). Muat ulang menu dan pengaturan.',
      coalesce('Rp' || (sale ->> 'expected_total'), 'kosong'), t.total;
  end if;
  if late then
    select * into srv_t from app.calc_totals(srv_gross, srv_tax_bps, srv_service_bps, srv_tax_included, srv_service_included, settings.service_taxable);
    mismatch := mismatch or srv_t.total <> t.total;
  end if;

  -- Pembayaran.
  if otype = 'online' then
    if jsonb_array_length(coalesce(sale -> 'payments', '[]'::jsonb)) > 0 then
      raise exception 'Pesanan online dibayar lewat kanal; jangan isi pembayaran.';
    end if;
    remainder := 0;
    cash_due := 0;
  else
    if jsonb_typeof(sale -> 'payments') <> 'array' or jsonb_array_length(sale -> 'payments') = 0 then
      raise exception 'Pilih metode pembayaran.';
    end if;
    for pay in select value from jsonb_array_elements(sale -> 'payments') loop
      select m.id, m.kind into pm from public.payment_methods m
        where m.id = (pay ->> 'method_id')::uuid and m.business_id = d.business_id
          and (late or m.kind = 'cash'
            or exists (select 1 from public.outlet_payment_methods o where o.method_id = m.id and o.outlet_id = d.outlet_id));
      if pm.id is null or pm.kind = 'channel' then
        raise exception 'Metode pembayaran tidak aktif di outlet ini. Muat ulang kasir.';
      end if;
      if pm.id = any (seen) then
        raise exception 'Satu metode hanya boleh dipakai sekali per pembayaran.';
      end if;
      seen := seen || pm.id;
      if pm.kind = 'cash' then
        cash_entry := pay;
      else
        amount := (pay ->> 'amount')::bigint;
        if amount is null or amount <= 0 then
          raise exception 'Isi jumlah untuk setiap metode non-tunai.';
        end if;
        non_cash := non_cash + amount;
      end if;
    end loop;
    if non_cash > t.total then
      raise exception 'Pembayaran non-tunai melebihi total. Non-tunai dibayar persis, tanpa kembalian.';
    end if;
    remainder := t.total - non_cash;
    cash_due := remainder - remainder % eff_step;
    if remainder = 0 and cash_entry is not null then
      raise exception 'Total sudah lunas tanpa tunai; hapus pembayaran tunai.';
    end if;
    if cash_due > 0 then
      tendered := (cash_entry ->> 'tendered')::bigint;
      if cash_entry is null or tendered is null then
        raise exception 'Kurang bayar Rp%. Tambahkan pembayaran tunai.', cash_due;
      end if;
      if tendered < cash_due then
        raise exception 'Uang tunai kurang dari Rp%.', cash_due;
      end if;
      if tendered > cash_due + 10000000 then
        raise exception 'Uang tunai yang diterima terlalu besar. Periksa lagi angkanya.';
      end if;
    end if;
  end if;

  insert into public.bills (business_id, order_id, business_day_id, device_id, seq, number,
      gross, net, service, tax, total, cash_rounding, paid_at)
    values (d.business_id, sale_id, sh.business_day_id, d.id, rseq,
      outlet.code || '-K' || d.number || '-' || to_char(sh.business_date, 'YYMMDD') || '-' || lpad(rseq::text, 4, '0'),
      gross, t.net, t.service, t.tax, t.total, cash_due - remainder, ordered)
    returning id into bill_id;

  if otype = 'online' then
    insert into public.payments (business_id, bill_id, shift_id, method_id, kind, method_name, amount)
      select d.business_id, bill_id, sh.id, m.id, m.kind, m.name, t.total
      from public.payment_methods m where m.business_id = d.business_id and m.kind = 'channel';
  else
    insert into public.payments (business_id, bill_id, shift_id, method_id, kind, method_name, amount, tendered, change)
      select d.business_id, bill_id, sh.id, m.id, m.kind, m.name,
        case when m.kind = 'cash' then cash_due else (p.value ->> 'amount')::bigint end,
        case when m.kind = 'cash' then (p.value ->> 'tendered')::bigint end,
        case when m.kind = 'cash' then (p.value ->> 'tendered')::bigint - cash_due end
      from jsonb_array_elements(sale -> 'payments') p
      join public.payment_methods m on m.id = (p.value ->> 'method_id')::uuid
      where m.kind <> 'cash' or cash_due > 0 or coalesce((p.value ->> 'tendered')::bigint, 0) > 0;
  end if;

  if mismatch then
    update public.orders set price_mismatch = true where id = sale_id;
  end if;
  update public.devices set last_seen_at = now() where id = d.id;
  return app.sale_result(sale_id) || jsonb_build_object('repeated', false, 'price_mismatch', mismatch);
end
$$;

-- ---------------------------------------------------------------------------
-- Hak jalankan: cabut semua, lalu beri satu per satu.
-- ---------------------------------------------------------------------------

revoke execute on all functions in schema app from public, anon, authenticated;
grant execute on function
  app.has_role(uuid, public.member_role[]), app.is_member(uuid), app.can_access_outlet(uuid, uuid),
  app.can_manage_outlet(uuid, uuid), app.shares_business(uuid),
  app.has_product(uuid, public.product_code), app.has_any_product(uuid),
  app.has_permission(uuid, public.permission_code), app.default_permission(public.member_role, public.permission_code),
  app.can_manage_devices(uuid, uuid), app.can_view_sales(uuid, uuid)
  to authenticated;

revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on function
  public.invite_member(uuid, text, public.member_role, uuid[]), public.revoke_invitation(uuid),
  public.my_invitations(), public.accept_invitation(uuid), public.set_member_active(uuid, uuid, boolean),
  public.create_business(text, text, text, text, text), public.am_i_platform_admin(),
  public.can_i(uuid, public.permission_code),
  public.set_role_permission(uuid, public.member_role, public.permission_code, boolean),
  public.set_member_permission(uuid, uuid, public.permission_code, boolean),
  public.add_device(uuid, text), public.renew_pair_code(uuid), public.set_primary_device(uuid),
  public.revoke_device(uuid), public.claim_device(text),
  public.open_shift(text, jsonb), public.close_shift(text, jsonb), public.close_business_day(uuid),
  public.record_sale(text, jsonb), public.next_sale_numbers(text)
  to authenticated;
