-- Tempat duduk: status meja terpisah dari tagihan (Tahap 6b).
--
-- - Meja punya status: Kosong (tidak ada tempat duduk aktif), Terisi (occupied), atau Perlu
--   Dibersihkan (cleaning). Satu tempat duduk aktif per meja. Pelanggan Pulang mengubah Terisi
--   menjadi Perlu Dibersihkan; Meja Siap mengubahnya menjadi selesai (meja Kosong lagi).
-- - Pesanan meja (bayar di akhir) otomatis membuat atau bergabung ke tempat duduk mejanya saat
--   dibuka di server. Setelah dibayar meja tetap Terisi sampai Pelanggan Pulang.
-- - Pesanan langsung Makan di Tempat (bayar di depan) dipasang ke meja saat bayar (lewat
--   record_sale) atau sesudahnya (seat_order), misalnya saat makanan diantar. Yang belum punya
--   meja tampil di daftar Belum Dapat Meja selama hari bisnisnya belum ditutup.
-- - Bergabung ke meja yang sedang Terisi boleh bila diminta (rombongan yang sama pesan lagi).
-- - Semua lewat fungsi dengan izin Atur Tempat Duduk (bawaan: pemilik, manager, kasir, pelayan).
--   Kiriman dari tablet (kirim ke dapur, penjualan) tidak pernah ditolak karena status meja.
-- - Settlement hanya memberi peringatan bila masih ada meja Terisi atau Perlu Dibersihkan.

create or replace function app.default_permission(target_role public.member_role, target_permission public.permission_code)
returns boolean language sql immutable set search_path = '' as $$
  select case target_permission
    when 'manage_tables' then target_role = any (array['owner', 'manager']::public.member_role[])
    when 'manage_menu' then target_role = any (array['owner', 'manager']::public.member_role[])
    when 'manage_charges' then target_role = 'owner'
    when 'manage_devices' then target_role = any (array['owner', 'manager']::public.member_role[])
    when 'run_shift' then target_role = any (array['owner', 'manager', 'cashier']::public.member_role[])
    when 'close_day' then target_role = any (array['owner', 'manager']::public.member_role[])
    when 'take_payment' then target_role = any (array['owner', 'manager', 'cashier']::public.member_role[])
    when 'view_sales' then target_role = any (array['owner', 'manager', 'cashier']::public.member_role[])
    when 'give_discount' then target_role = any (array['owner', 'manager']::public.member_role[])
    when 'give_compliment' then target_role = any (array['owner', 'manager']::public.member_role[])
    when 'void_sale' then target_role = any (array['owner', 'manager']::public.member_role[])
    when 'reopen_day' then target_role = 'owner'
    when 'manage_receipt' then target_role = any (array['owner', 'manager']::public.member_role[])
    when 'manage_seating' then target_role = any (array['owner', 'manager', 'cashier', 'waiter']::public.member_role[])
    else false
  end
$$;

-- ---------------------------------------------------------------------------
-- Tabel.
-- ---------------------------------------------------------------------------

create table public.seatings (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null,
  outlet_id uuid not null,
  table_id uuid not null,
  -- Salinan nama meja saat diduduki.
  table_name text not null,
  status text not null default 'occupied' check (status in ('occupied', 'cleaning', 'done')),
  seated_at timestamptz not null default now(),
  seated_by uuid references auth.users (id),
  left_at timestamptz,
  left_by uuid references auth.users (id),
  cleared_at timestamptz,
  cleared_by uuid references auth.users (id),
  unique (business_id, id),
  foreign key (business_id, outlet_id) references public.outlets (business_id, id),
  foreign key (business_id, table_id) references public.dining_tables (business_id, id)
);
create unique index seatings_active_per_table on public.seatings (table_id) where status <> 'done';
create index on public.seatings (outlet_id) where status <> 'done';

alter table public.orders add column seating_id uuid references public.seatings (id);
alter table public.table_orders add column seating_id uuid references public.seatings (id);
create index on public.orders (seating_id) where seating_id is not null;

alter table public.seatings enable row level security;
grant select on public.seatings to authenticated;
create policy read on public.seatings for select to authenticated
  using (app.can_access_outlet(business_id, outlet_id));

create trigger audit after insert or update or delete on public.seatings
  for each row execute function app.write_audit();

-- ---------------------------------------------------------------------------
-- Pesanan meja: dibuka di server = meja Terisi. Meja yang belum ditandai siap dianggap sudah
-- dibersihkan, karena pelanggan sudah duduk di sana.
-- ---------------------------------------------------------------------------

create function app.seat_table_order()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  s public.seatings;
begin
  select * into s from public.seatings where table_id = new.table_id and status <> 'done' for update;
  if s.id is not null and s.status = 'cleaning' then
    update public.seatings set status = 'done', cleared_at = now(), cleared_by = new.opened_by where id = s.id;
    s := null;
  end if;
  if s.id is null then
    insert into public.seatings (business_id, outlet_id, table_id, table_name, seated_by)
      values (new.business_id, new.outlet_id, new.table_id, new.table_name, new.opened_by)
      returning * into s;
  end if;
  new.seating_id := s.id;
  return new;
end
$$;

create trigger seat before insert on public.table_orders
  for each row execute function app.seat_table_order();

-- ---------------------------------------------------------------------------
-- Pasang pesanan langsung ke meja. Tanpa pemeriksaan izin (pemanggil yang memeriksa) dan tanpa
-- melempar kesalahan; hasil: seated, joined, occupied, cleaning, invalid.
-- ---------------------------------------------------------------------------

create function app.seat_order(target_order uuid, target_table uuid, join_occupied boolean, actor uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare
  o record;
  t record;
  s public.seatings;
  joined boolean := false;
begin
  select id, business_id, outlet_id, order_type, table_id, seating_id into o
    from public.orders where id = target_order for update;
  if o.id is null or o.order_type <> 'dine_in' or o.table_id is not null then
    return 'invalid';
  end if;
  select id, name into t from public.dining_tables
    where id = target_table and outlet_id = o.outlet_id and active;
  if t.id is null then
    return 'invalid';
  end if;
  select * into s from public.seatings where table_id = t.id and status <> 'done' for update;
  if s.id is not null then
    if s.id = o.seating_id then
      return 'seated';
    end if;
    if s.status = 'cleaning' then
      return 'cleaning';
    end if;
    if not join_occupied then
      return 'occupied';
    end if;
    joined := true;
  else
    begin
      insert into public.seatings (business_id, outlet_id, table_id, table_name, seated_by)
        values (o.business_id, o.outlet_id, t.id, t.name, actor)
        returning * into s;
    exception when unique_violation then
      -- Meja baru saja diisi dari perangkat lain.
      return 'occupied';
    end;
  end if;
  update public.orders set seating_id = s.id where id = o.id;
  -- Pindah meja: tempat duduk lama yang jadi kosong ditutup.
  if o.seating_id is not null then
    update public.seatings x set status = 'done', cleared_at = now(), cleared_by = actor
      where x.id = o.seating_id and x.status = 'occupied'
        and not exists (select 1 from public.orders y where y.seating_id = x.id)
        and not exists (select 1 from public.table_orders y where y.seating_id = x.id);
  end if;
  return case when joined then 'joined' else 'seated' end;
end
$$;

-- Izin Atur Tempat Duduk di outlet ini, dengan langganan POS.
create function app.can_seat(target_business uuid, target_outlet uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select auth.uid() is not null and app.has_permission(target_business, 'manage_seating')
    and app.can_access_outlet(target_business, target_outlet) and app.has_product(target_business, 'pos')
$$;

create function public.seat_order(target_order uuid, target_table uuid, join_occupied boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  o record;
  t_name text;
  result text;
begin
  select business_id, outlet_id into o from public.orders where id = target_order;
  if o.business_id is null or not app.can_seat(o.business_id, o.outlet_id) then
    raise exception 'Anda tidak punya izin atur tempat duduk di outlet ini.';
  end if;
  select name into t_name from public.dining_tables where id = target_table and outlet_id = o.outlet_id;
  result := app.seat_order(target_order, target_table, coalesce(join_occupied, false), auth.uid());
  if result = 'occupied' then
    raise exception 'Meja % sedang terisi. Pilih meja lain, atau gabungkan bila rombongannya sama.', t_name;
  elsif result = 'cleaning' then
    raise exception 'Meja % belum dibersihkan. Tandai Meja Siap dulu.', t_name;
  elsif result = 'invalid' then
    raise exception 'Pesanan atau meja ini tidak bisa dipasangkan. Muat ulang daftar meja.';
  end if;
  return jsonb_build_object('result', result, 'table_name', t_name);
end
$$;

-- Pelanggan Pulang: Terisi menjadi Perlu Dibersihkan. Tagihan meja harus sudah dibayar.
create function public.leave_table(target_table uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  t record;
  s public.seatings;
begin
  select id, business_id, outlet_id, name into t from public.dining_tables where id = target_table;
  if t.id is null or not app.can_seat(t.business_id, t.outlet_id) then
    raise exception 'Anda tidak punya izin atur tempat duduk di outlet ini.';
  end if;
  select * into s from public.seatings where table_id = t.id and status <> 'done' for update;
  if s.id is null then
    raise exception 'Meja % sudah kosong.', t.name;
  end if;
  if s.status = 'cleaning' then
    return jsonb_build_object('status', 'cleaning', 'repeated', true);
  end if;
  if exists (select 1 from public.table_orders x where x.seating_id = s.id and x.status = 'open') then
    raise exception 'Tagihan meja % belum dibayar. Bayar dulu di kasir.', t.name;
  end if;
  update public.seatings set status = 'cleaning', left_at = now(), left_by = auth.uid() where id = s.id;
  return jsonb_build_object('status', 'cleaning', 'repeated', false);
end
$$;

-- Meja Siap: Perlu Dibersihkan menjadi Kosong.
create function public.table_ready(target_table uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  t record;
  s public.seatings;
begin
  select id, business_id, outlet_id, name into t from public.dining_tables where id = target_table;
  if t.id is null or not app.can_seat(t.business_id, t.outlet_id) then
    raise exception 'Anda tidak punya izin atur tempat duduk di outlet ini.';
  end if;
  select * into s from public.seatings where table_id = t.id and status <> 'done' for update;
  if s.id is null then
    return jsonb_build_object('status', 'free', 'repeated', true);
  end if;
  if s.status = 'occupied' then
    raise exception 'Meja % masih terisi. Tandai Pelanggan Pulang dulu.', t.name;
  end if;
  update public.seatings set status = 'done', cleared_at = now(), cleared_by = auth.uid() where id = s.id;
  return jsonb_build_object('status', 'free', 'repeated', false);
end
$$;

-- Papan meja: tempat duduk aktif dan pesanan Makan di Tempat yang belum dapat meja.
create function public.seating_board(target_outlet uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  b uuid;
begin
  select business_id into b from public.outlets where id = target_outlet;
  if b is null or not app.can_seat(b, target_outlet) then
    raise exception 'Anda tidak punya izin atur tempat duduk di outlet ini.';
  end if;
  return jsonb_build_object(
    'seatings', coalesce((
      select jsonb_agg(jsonb_build_object(
          'seating_id', s.id, 'table_id', s.table_id, 'table_name', s.table_name, 'status', s.status,
          'seated_at', s.seated_at, 'left_at', s.left_at,
          'open_table_order_id', (select x.id from public.table_orders x where x.seating_id = s.id and x.status = 'open' limit 1),
          'orders', coalesce((
            select jsonb_agg(jsonb_build_object('order_id', o.id, 'bill_number', bl.number, 'queue_number', o.queue_number,
                'customer_label', o.customer_label) order by bl.paid_at)
            from public.orders o join public.bills bl on bl.order_id = o.id where o.seating_id = s.id), '[]'))
        order by s.table_name)
      from public.seatings s where s.outlet_id = target_outlet and s.status <> 'done'), '[]'),
    'unseated', coalesce((
      select jsonb_agg(jsonb_build_object('order_id', o.id, 'bill_number', bl.number, 'queue_number', o.queue_number,
          'customer_label', o.customer_label, 'paid_at', bl.paid_at,
          'items', (select string_agg(oi.qty || 'x ' || oi.name, ', ' order by oi.line_no) from public.order_items oi where oi.order_id = o.id))
        order by bl.paid_at)
      from public.orders o
        join public.bills bl on bl.order_id = o.id
        join public.business_days bd on bd.id = o.business_day_id
      where o.outlet_id = target_outlet and o.order_type = 'dine_in' and o.table_id is null and o.seating_id is null
        and bd.closed_at is null
        and not exists (select 1 from public.voids v where v.order_id = o.id and v.kind = 'full')), '[]')
  );
end
$$;

-- ---------------------------------------------------------------------------
-- Penjualan: sama dengan 20261209073805_customer_label, ditambah pilih meja saat bayar
-- (seat_table_id, seat_join).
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
  issue boolean := false;
  cashier uuid;
  acting uuid;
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
  line_value bigint;
  line_discount bigint;
  adj jsonb;
  comp jsonb;
  ap record;
  reason text;
  ctype record;
  gross bigint := 0;
  discount_total bigint := 0;
  od_amount bigint := 0;
  t record;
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
  eff_free_bps int;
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
  -- Meja: penjualan yang menutup pesanan meja terbuka.
  tor_id uuid;
  tor public.table_orders;
  is_table boolean := false;
  relaxed boolean;
  paid timestamptz;
  tbl_diff boolean;
  -- Nama pelanggan atau nomor meja untuk pesanan langsung.
  customer text;
  -- Meja yang dipilih kasir saat bayar (pesanan langsung Makan di Tempat).
  seat_table uuid;
  seat_join boolean;
  seat_result text;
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
    tor_id := (sale ->> 'table_order_id')::uuid;
    paid := (sale ->> 'paid_at')::timestamptz;
    seat_table := (sale ->> 'seat_table_id')::uuid;
    seat_join := coalesce((sale ->> 'seat_join')::boolean, false);
  exception when others then
    raise exception 'Data penjualan tidak sah.';
  end;
  if sale_id is null or ordered is null or otype is null or rseq is null then
    raise exception 'Data penjualan tidak lengkap.';
  end if;
  is_table := tor_id is not null;
  customer := case when is_table then null else nullif(btrim(coalesce(sale ->> 'customer_label', '')), '') end;
  if char_length(customer) > 40 then
    raise exception 'Nama pelanggan atau nomor meja paling banyak 40 karakter.';
  end if;
  -- Pesanan meja: waktu pesanan = meja dibuka; susulan dinilai dari waktu bayar.
  paid := case when is_table then coalesce(paid, ordered) else ordered end;
  late := late or paid < now() - interval '2 minutes';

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
  if is_table then
    select * into tor from public.table_orders where id = tor_id and outlet_id = d.outlet_id for update;
    if tor.id is null then
      raise exception 'Pesanan meja tidak ditemukan di outlet ini. Kirim dulu pesanannya ke dapur.';
    end if;
    if tor.status <> 'open' then
      raise exception 'Meja % sudah dibayar.', tor.table_name;
    end if;
    ordered := tor.opened_at;
  end if;
  relaxed := late or is_table;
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
  if paid > now() + interval '5 minutes' or paid < sh.opened_at - interval '5 minutes' then
    raise exception 'Jam perangkat tidak cocok dengan jam server. Periksa pengaturan jam perangkat.';
  end if;
  if rseq not between 1 and 9999 then
    raise exception 'Nomor urut struk tidak sah.';
  end if;
  if exists (select 1 from public.bills where device_id = d.id and business_day_id = sh.business_day_id and seq = rseq) then
    raise exception 'Nomor struk % sudah dipakai. Muat ulang kasir.', rseq;
  end if;
  acting := app.acting_user(d.business_id, d.outlet_id, cashier);
  if is_table then
    if tor.business_day_id <> sh.business_day_id then
      raise exception 'Meja % dibuka di hari bisnis lain.', tor.table_name;
    end if;
    if otype <> 'dine_in' then
      raise exception 'Pesanan meja selalu Makan di Tempat.';
    end if;
  end if;

  -- Jenis pesanan, nomor antrean, dan kanal.
  select * into ot from public.order_type_settings where outlet_id = d.outlet_id and order_type = otype;
  if ot.order_type is null or (ot.enabled is not true and not relaxed) then
    raise exception 'Jenis pesanan ini tidak aktif di outlet.';
  end if;
  if is_table then
    queue := null;
  elsif late then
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
    if jsonb_typeof(sale -> 'order_discount') = 'object' or exists (
        select 1 from jsonb_array_elements(coalesce(sale -> 'items', '[]'::jsonb)) x
        where jsonb_typeof(x.value -> 'discount') = 'object' or jsonb_typeof(x.value -> 'compliment') = 'object') then
      raise exception 'Pesanan online tidak bisa diberi diskon atau compliment di kasir.';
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
  eff_free_bps := settings.discount_free_bps;
  -- Penjualan susulan: pengaturan yang berlaku di tablet saat transaksi.
  -- Pesanan meja: pengaturan yang dikunci saat meja dibuka.
  charges := case when is_table then tor.charges else sale -> 'charges' end;
  if (late or is_table) and jsonb_typeof(charges) = 'object' then
    begin
      eff_tax_bps := (charges ->> 'tax_bps')::int;
      eff_service_bps := (charges ->> 'service_bps')::int;
      eff_tax_included := (charges ->> 'tax_included')::boolean;
      eff_service_included := (charges ->> 'service_included')::boolean;
      eff_service_taxable := (charges ->> 'service_taxable')::boolean;
      eff_step := (charges ->> 'cash_rounding_step')::int;
      eff_free_bps := coalesce((charges ->> 'discount_free_bps')::int, settings.discount_free_bps);
    exception when others then
      raise exception 'Data pajak dan service penjualan tidak sah.';
    end;
    if eff_tax_bps not between 0 and 10000 or eff_service_bps not between 0 and 10000 or eff_step not between 1 and 100000
        or eff_free_bps not between 0 and 10000
        or eff_tax_included is null or eff_service_included is null or eff_service_taxable is null then
      raise exception 'Data pajak dan service penjualan tidak sah.';
    end if;
    mismatch := eff_tax_bps <> srv_tax_bps or eff_service_bps <> srv_service_bps
      or eff_tax_included <> srv_tax_included or eff_service_included <> srv_service_included
      or eff_service_taxable <> settings.service_taxable or eff_step <> settings.cash_rounding_step
      or eff_free_bps <> settings.discount_free_bps;
    if is_table then
      mismatch := tor.price_mismatch;
    end if;
  end if;

  insert into public.orders (id, business_id, outlet_id, business_day_id, shift_id, device_id, order_type, channel_id,
      channel_order_ref, queue_number, tax_bps, tax_included, service_bps, service_included, service_taxable,
      cash_rounding_step, ordered_at, created_by, sent_by, offline, table_id, table_name, customer_label)
    values (sale_id, d.business_id, d.outlet_id, sh.business_day_id, sh.id, d.id, otype, chan_id,
      ref, queue, eff_tax_bps, eff_tax_included, eff_service_bps, eff_service_included, eff_service_taxable,
      eff_step, ordered, acting, auth.uid(), late, tor.table_id, tor.table_name, customer);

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

    select m.id, m.name, m.price, c.name as category_name, om.price as outlet_price, cp.price as special, mc.cost,
        (m.active and c.active and coalesce(om.available, true)) as sellable into mi
      from public.menu_items m
      join public.menu_categories c on c.id = m.category_id
      left join public.outlet_menu_items om on om.menu_item_id = m.id and om.outlet_id = d.outlet_id
      left join public.channel_item_prices cp on cp.menu_item_id = m.id and cp.channel_id = chan_id
      left join public.menu_costs mc on mc.menu_item_id = m.id
      where m.id = (item ->> 'menu_item_id')::uuid and m.business_id = d.business_id;
    if mi.id is null or (not mi.sellable and not relaxed) then
      raise exception 'Menu di baris % tidak dijual di outlet ini. Muat ulang menu.', line;
    end if;
    srv_unit := case when otype = 'online'
      then app.channel_price(coalesce(mi.outlet_price, mi.price), chan_markup, chan_step, mi.special)
      else coalesce(mi.outlet_price, mi.price) end;
    if is_table then
      -- Harga meja dikunci saat dikirim ke dapur; dicocokkan dengan tiket di bawah.
      if unit is null or unit not between 1 and 100000000 then
        raise exception 'Harga item baris % tidak sah.', line;
      end if;
    elsif not late or unit is null then
      unit := srv_unit;
    elsif unit not between 1 and 100000000 then
      raise exception 'Harga item baris % tidak sah.', line;
    end if;
    if not is_table and (not mi.sellable or unit <> srv_unit) then
      mismatch := true;
    end if;

    if cardinality(mod_ids) <> (select count(distinct x) from unnest(mod_ids) x) then
      raise exception 'Pilihan tambahan baris % kembar.', line;
    end if;
    if relaxed then
      -- Susulan dan meja: cukup milik usaha ini; aturan grup bisa sudah berubah sejak transaksi
      -- atau sejak dikirim ke dapur.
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
        unit_price, modifiers_price, line_total, note, unit_cost)
      values (d.business_id, sale_id, line, mi.id, mi.name, mi.category_name, line_qty, unit, 0, unit * line_qty, note, mi.cost)
      returning id into item_id;
    begin
      insert into public.order_item_modifiers (business_id, order_item_id, modifier_id, group_name, name, extra_price)
        select d.business_id, item_id, md.id, g.name, md.name,
          case when relaxed and mod_prices ? md.id::text then (mod_prices ->> md.id::text)::bigint else md.extra_price end
        from public.modifiers md join public.modifier_groups g on g.id = md.group_id
        where md.id = any (mod_ids);
    exception when check_violation or invalid_text_representation or numeric_value_out_of_range then
      raise exception 'Harga pilihan tambahan baris % tidak sah.', line;
    end;
    select coalesce(sum(extra_price), 0) into mods_price from public.order_item_modifiers where order_item_id = item_id;
    if mods_price <> srv_mods_price and not is_table then
      mismatch := true;
    end if;
    line_value := (unit + mods_price) * line_qty;
    update public.order_items set modifiers_price = mods_price, line_total = line_value where id = item_id;

    adj := item -> 'discount';
    comp := item -> 'compliment';
    if jsonb_typeof(adj) = 'object' and jsonb_typeof(comp) = 'object' then
      raise exception 'Baris % tidak bisa diberi diskon dan compliment sekaligus.', line;
    end if;

    if jsonb_typeof(comp) = 'object' then
      -- Compliment: baris gratis, tidak masuk nilai tagihan.
      reason := nullif(btrim(coalesce(comp ->> 'reason', '')), '');
      if reason is null or char_length(reason) > 140 then
        raise exception 'Isi alasan compliment baris % (paling banyak 140 karakter).', line;
      end if;
      select id, name into ctype from public.compliment_types
        where id = (case when comp ->> 'type_id' ~ '^[0-9a-f-]{36}$' then (comp ->> 'type_id')::uuid end)
          and business_id = d.business_id and (active or late);
      if ctype.id is null then
        raise exception 'Pilih jenis compliment yang aktif untuk baris %.', line;
      end if;
      select * into ap from app.check_approval(d.business_id, d.outlet_id, acting, 'give_compliment', comp -> 'approval', false, ordered);
      if ap.via is null or (ap.via = 'limit') then
        raise exception 'Compliment baris % perlu izin Beri Compliment atau PIN penyetuju.', line;
      end if;
      if not ap.ok then
        if not late then
          raise exception 'Persetujuan compliment baris % tidak sah: penyetuju tidak berizin Beri Compliment di outlet ini.', line;
        end if;
        issue := true;
      end if;
      update public.order_items set compliment = true where id = item_id;
      insert into public.sale_adjustments (business_id, outlet_id, order_id, order_item_id, kind, amount, cost,
          compliment_type_id, compliment_type_name, reason, given_by, approval, approved_by, approved_by_name, approved_at, approval_valid)
        values (d.business_id, d.outlet_id, sale_id, item_id, 'compliment', line_value, mi.cost * line_qty,
          ctype.id, ctype.name, reason, acting, ap.via, case when ap.via = 'pin' then ap.approver end,
          case when ap.via = 'pin' then app.user_label(ap.approver) end, ap.approved_at, ap.ok);
      continue;
    end if;

    line_discount := 0;
    if jsonb_typeof(adj) = 'object' then
      line_discount := app.discount_amount(line_value, adj);
      if line_discount is null or line_discount <= 0 or line_discount > line_value then
        raise exception 'Diskon baris % tidak sah: isi persen 0,01–100 atau rupiah sampai nilai barisnya.', line;
      end if;
      reason := nullif(btrim(coalesce(adj ->> 'reason', '')), '');
      if reason is null or char_length(reason) > 140 then
        raise exception 'Isi alasan diskon baris % (paling banyak 140 karakter).', line;
      end if;
      select * into ap from app.check_approval(d.business_id, d.outlet_id, acting, 'give_discount', adj -> 'approval',
        line_discount::numeric * 10000 <= eff_free_bps::numeric * line_value, ordered);
      if ap.via is null then
        raise exception 'Diskon baris % perlu persetujuan.', line;
      end if;
      if not ap.ok then
        if not late then
          raise exception 'Persetujuan diskon baris % tidak sah: perlu izin Beri Diskon atau PIN penyetuju.', line;
        end if;
        issue := true;
      end if;
      update public.order_items set discount = line_discount where id = item_id;
      insert into public.sale_adjustments (business_id, outlet_id, order_id, order_item_id, kind, mode, value, amount,
          reason, given_by, approval, approved_by, approved_by_name, approved_at, approval_valid)
        values (d.business_id, d.outlet_id, sale_id, item_id, 'discount', adj ->> 'mode', (adj ->> 'value')::bigint, line_discount,
          reason, acting, ap.via, case when ap.via = 'pin' then ap.approver end,
          case when ap.via = 'pin' then app.user_label(ap.approver) end, ap.approved_at, ap.ok);
    end if;
    gross := gross + line_value;
    discount_total := discount_total + line_discount;
  end loop;

  if is_table then
    -- Yang ditagih harus sama dengan yang dikirim ke dapur: menu, harga, pilihan tambahan, catatan, jumlah.
    with s as (
      select oi.menu_item_id, oi.unit_price, coalesce(oi.note, '') as item_note,
        coalesce((select string_agg(m.modifier_id::text || ':' || m.extra_price, ',' order by m.modifier_id::text)
          from public.order_item_modifiers m where m.order_item_id = oi.id), '') as mods, oi.qty
      from public.order_items oi where oi.order_id = sale_id
    ), sg as (
      select menu_item_id, unit_price, item_note, mods, sum(qty) as qty from s group by 1, 2, 3, 4
    ), k as (
      select (x.value ->> 'menu_item_id')::uuid as menu_item_id, (x.value ->> 'unit_price')::bigint as unit_price,
        coalesce(x.value ->> 'note', '') as item_note,
        coalesce((select string_agg((mm.value ->> 'id') || ':' || (mm.value ->> 'extra_price'), ',' order by mm.value ->> 'id')
          from jsonb_array_elements(x.value -> 'modifiers') mm), '') as mods,
        (x.value ->> 'qty')::int as qty
      from public.kitchen_tickets kt cross join lateral jsonb_array_elements(kt.items) x
      where kt.table_order_id = tor.id
    ), kg as (
      select menu_item_id, unit_price, item_note, mods, sum(qty) as qty from k group by 1, 2, 3, 4
    )
    select exists ((select * from sg except select * from kg) union all (select * from kg except select * from sg)) into tbl_diff;
    if tbl_diff then
      raise exception 'Isi tagihan meja % berbeda dengan yang sudah dikirim ke dapur. Muat ulang meja.', tor.table_name;
    end if;
  end if;

  -- Diskon seluruh pesanan, dari nilai setelah diskon baris (compliment tidak ikut).
  adj := sale -> 'order_discount';
  if jsonb_typeof(adj) = 'object' then
    od_amount := app.discount_amount(gross - discount_total, adj);
    if od_amount is null or od_amount <= 0 or od_amount > gross - discount_total then
      raise exception 'Diskon pesanan tidak sah: isi persen 0,01–100 atau rupiah sampai nilai pesanan.';
    end if;
    reason := nullif(btrim(coalesce(adj ->> 'reason', '')), '');
    if reason is null or char_length(reason) > 140 then
      raise exception 'Isi alasan diskon pesanan (paling banyak 140 karakter).';
    end if;
    select * into ap from app.check_approval(d.business_id, d.outlet_id, acting, 'give_discount', adj -> 'approval',
      od_amount::numeric * 10000 <= eff_free_bps::numeric * (gross - discount_total), ordered);
    if ap.via is null then
      raise exception 'Diskon pesanan perlu persetujuan.';
    end if;
    if not ap.ok then
      if not late then
        raise exception 'Persetujuan diskon pesanan tidak sah: perlu izin Beri Diskon atau PIN penyetuju.';
      end if;
      issue := true;
    end if;
    insert into public.sale_adjustments (business_id, outlet_id, order_id, kind, mode, value, amount,
        reason, given_by, approval, approved_by, approved_by_name, approved_at, approval_valid)
      values (d.business_id, d.outlet_id, sale_id, 'discount', adj ->> 'mode', (adj ->> 'value')::bigint, od_amount,
        reason, acting, ap.via, case when ap.via = 'pin' then ap.approver end,
        case when ap.via = 'pin' then app.user_label(ap.approver) end, ap.approved_at, ap.ok);
    discount_total := discount_total + od_amount;
  end if;

  select * into t from app.calc_totals(gross - discount_total, eff_tax_bps, eff_service_bps, eff_tax_included, eff_service_included, eff_service_taxable);
  if (sale ->> 'expected_total') is distinct from t.total::text then
    raise exception 'Total di perangkat (%) berbeda dengan server (Rp%). Muat ulang menu dan pengaturan.',
      coalesce('Rp' || (sale ->> 'expected_total'), 'kosong'), t.total;
  end if;

  -- Pembayaran.
  if otype = 'online' then
    if jsonb_array_length(coalesce(sale -> 'payments', '[]'::jsonb)) > 0 then
      raise exception 'Pesanan online dibayar lewat kanal; jangan isi pembayaran.';
    end if;
    remainder := 0;
    cash_due := 0;
  elsif t.total = 0 then
    -- Seluruhnya compliment atau diskon 100%: tidak ada pembayaran.
    if jsonb_array_length(coalesce(sale -> 'payments', '[]'::jsonb)) > 0 then
      raise exception 'Total Rp0; jangan isi pembayaran.';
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
          and (relaxed or m.kind = 'cash'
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
      gross, discount, net, service, tax, total, cash_rounding, paid_at)
    values (d.business_id, sale_id, sh.business_day_id, d.id, rseq,
      outlet.code || '-K' || d.number || '-' || to_char(sh.business_date, 'YYMMDD') || '-' || lpad(rseq::text, 4, '0'),
      gross, discount_total, t.net, t.service, t.tax, t.total, cash_due - remainder, paid)
    returning id into bill_id;

  if otype = 'online' then
    insert into public.payments (business_id, bill_id, shift_id, method_id, kind, method_name, amount)
      select d.business_id, bill_id, sh.id, m.id, m.kind, m.name, t.total
      from public.payment_methods m where m.business_id = d.business_id and m.kind = 'channel';
  elsif t.total > 0 then
    insert into public.payments (business_id, bill_id, shift_id, method_id, kind, method_name, amount, tendered, change)
      select d.business_id, bill_id, sh.id, m.id, m.kind, m.name,
        case when m.kind = 'cash' then cash_due else (p.value ->> 'amount')::bigint end,
        case when m.kind = 'cash' then (p.value ->> 'tendered')::bigint end,
        case when m.kind = 'cash' then (p.value ->> 'tendered')::bigint - cash_due end
      from jsonb_array_elements(sale -> 'payments') p
      join public.payment_methods m on m.id = (p.value ->> 'method_id')::uuid
      where m.kind <> 'cash' or cash_due > 0 or coalesce((p.value ->> 'tendered')::bigint, 0) > 0;
  end if;

  update public.orders set price_mismatch = mismatch, approval_issue = issue, order_discount = od_amount
    where id = sale_id;
  if is_table then
    update public.table_orders set status = 'paid', order_id = sale_id, closed_at = now() where id = tor.id;
  end if;
  -- Pasang ke meja. Tidak pernah menggagalkan penjualan: bila meja sudah terisi atau tidak sah,
  -- pesanan masuk daftar Belum Dapat Meja.
  if seat_table is not null and not is_table and otype = 'dine_in' then
    seat_result := app.seat_order(sale_id, seat_table, seat_join, acting);
  end if;
  update public.devices set last_seen_at = now() where id = d.id;
  return app.sale_result(sale_id) || jsonb_build_object('repeated', false, 'price_mismatch', mismatch, 'approval_issue', issue,
    'seat', seat_result);
end
$$;

-- ---------------------------------------------------------------------------
-- Settlement: peringatan meja yang masih Terisi atau Perlu Dibersihkan (tidak menghalangi).
-- Sama dengan 20261209062430_open_tables selain itu.
-- ---------------------------------------------------------------------------

create or replace function app.settlement_checklist(target_day uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  with dev as (
    select dv.id, dv.number, dv.name, q.pending, q.failed, q.reported_at, ds.last_closed,
      case
        when coalesce(q.pending, 0) > 0 then 'pending'
        when q.reported_at is null or ds.any_open or q.reported_at < ds.last_closed then 'unknown'
        else 'ok'
      end as status
    from (
      select device_id, max(closed_at) as last_closed, bool_or(closed_at is null) as any_open
      from public.shifts where business_day_id = target_day group by device_id
    ) ds
    join public.devices dv on dv.id = ds.device_id
    left join public.device_queue_status q on q.device_id = dv.id
  ),
  open_shifts as (
    select s.id, s.number, dv.number as device_number
    from public.shifts s join public.devices dv on dv.id = s.device_id
    where s.business_day_id = target_day and s.closed_at is null
  ),
  open_tables as (
    select t.id, t.table_name, t.opened_at
    from public.table_orders t
    where t.business_day_id = target_day and t.status = 'open'
  ),
  seated as (
    select s.table_name, s.status
    from public.seatings s join public.business_days bd on bd.outlet_id = s.outlet_id
    where bd.id = target_day and s.status <> 'done'
  ),
  diffs as (
    select s.id, s.number, s.counted_cash - s.expected_cash as difference
    from public.shifts s
    where s.business_day_id = target_day and s.closed_at is not null and s.counted_cash <> s.expected_cash
  )
  select jsonb_build_object(
    'open_shifts', coalesce((select jsonb_agg(jsonb_build_object('shift_id', id, 'number', number, 'device_number', device_number) order by number) from open_shifts), '[]'),
    'devices', coalesce((select jsonb_agg(jsonb_build_object(
        'device_id', id, 'number', number, 'name', name, 'status', status,
        'pending', pending, 'failed', failed, 'reported_at', reported_at, 'last_closed_at', last_closed) order by number) from dev), '[]'),
    'open_tables', coalesce((select jsonb_agg(jsonb_build_object('table_order_id', id, 'table_name', table_name, 'opened_at', opened_at) order by table_name) from open_tables), '[]'),
    'seated_tables', coalesce((select jsonb_agg(jsonb_build_object('table_name', table_name, 'status', status) order by table_name) from seated), '[]'),
    'differences', coalesce((select jsonb_agg(jsonb_build_object('shift_id', id, 'number', number, 'difference', difference) order by number) from diffs), '[]'),
    'failed', coalesce((select sum(failed) from dev), 0),
    'blocked', exists (select 1 from open_shifts) or exists (select 1 from open_tables) or exists (select 1 from dev where status = 'pending'),
    'needs_confirm', exists (select 1 from dev where status = 'unknown'),
    'needs_note', exists (select 1 from diffs)
  )
$$;

-- ---------------------------------------------------------------------------
-- Hak jalankan.
-- ---------------------------------------------------------------------------

revoke execute on function app.seat_table_order(), app.seat_order(uuid, uuid, boolean, uuid),
  app.can_seat(uuid, uuid) from public, anon, authenticated;
revoke execute on function public.seat_order(uuid, uuid, boolean), public.leave_table(uuid),
  public.table_ready(uuid), public.seating_board(uuid) from public, anon;
grant execute on function public.seat_order(uuid, uuid, boolean), public.leave_table(uuid),
  public.table_ready(uuid), public.seating_board(uuid) to authenticated;
