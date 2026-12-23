-- Tahap H1 (docs/instruksi-pos-v3.md): harga jual dengan tanggal mulai berlaku.
--
-- Tiga lapis harga punya jadwal: harga dasar menu, harga outlet (kosong = ikut harga dasar), dan harga khusus
-- kanal (kosong = ikut hitungan outlet + markup). Kolom harga yang lama (menu_items.price,
-- outlet_menu_items.price, channel_item_prices.price) menjadi harga awal: dipakai sampai jadwal pertama
-- berlaku. Sesudah itu harga di sebuah tanggal = baris jadwal terbaru yang tanggal mulainya sudah lewat.
-- Tanggal yang dipakai adalah tanggal hari bisnis penjualan, sehingga penjualan lewat tengah malam tetap
-- memakai harga hari bisnisnya. Penjualan lama tidak berubah (harga tiap baris sudah tersimpan).

create table public.menu_price_changes (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id),
  menu_item_id uuid not null,
  level text not null check (level in ('base', 'outlet', 'channel')),
  outlet_id uuid,
  channel_id uuid,
  price bigint check (price between 1 and 100000000),
  valid_from date not null check (valid_from >= date '2000-01-01'),
  created_by uuid references auth.users (id),
  created_at timestamptz not null default now(),
  foreign key (business_id, menu_item_id) references public.menu_items (business_id, id),
  foreign key (business_id, outlet_id) references public.outlets (business_id, id),
  foreign key (business_id, channel_id) references public.sales_channels (business_id, id) on delete cascade,
  check (
    (level = 'base' and outlet_id is null and channel_id is null and price is not null)
    or (level = 'outlet' and outlet_id is not null and channel_id is null)
    or (level = 'channel' and channel_id is not null and outlet_id is null)
  )
);
-- Satu perubahan per lapis per tanggal.
create unique index menu_price_changes_scope on public.menu_price_changes
  (menu_item_id, level, coalesce(outlet_id, '00000000-0000-0000-0000-000000000000'::uuid),
   coalesce(channel_id, '00000000-0000-0000-0000-000000000000'::uuid), valid_from);
create index on public.menu_price_changes (business_id, valid_from);
create trigger audit after insert or update or delete on public.menu_price_changes
  for each row execute function app.write_audit();

alter table public.menu_price_changes enable row level security;
revoke all on public.menu_price_changes from anon, authenticated;
grant all on public.menu_price_changes to service_role;
grant select on public.menu_price_changes to authenticated;
-- Semua anggota membaca (kasir butuh jadwalnya); menulis hanya lewat set_menu_price dan cancel_menu_price.
create policy read on public.menu_price_changes for select to authenticated using (app.is_member(business_id));

-- ---------------------------------------------------------------------------
-- Harga di sebuah tanggal.
-- ---------------------------------------------------------------------------

create function app.base_price_on(item uuid, on_date date)
returns bigint language plpgsql stable security definer set search_path = '' as $$
declare
  r record;
begin
  select c.price into r from public.menu_price_changes c
    where c.menu_item_id = item and c.level = 'base' and c.valid_from <= on_date
    order by c.valid_from desc limit 1;
  if found then
    return r.price;
  end if;
  return (select m.price from public.menu_items m where m.id = item);
end
$$;

-- Kosong bila ikut harga dasar.
create function app.outlet_price_on(item uuid, outlet uuid, on_date date)
returns bigint language plpgsql stable security definer set search_path = '' as $$
declare
  r record;
begin
  select c.price into r from public.menu_price_changes c
    where c.menu_item_id = item and c.level = 'outlet' and c.outlet_id = outlet and c.valid_from <= on_date
    order by c.valid_from desc limit 1;
  if found then
    return r.price;
  end if;
  return (select om.price from public.outlet_menu_items om where om.menu_item_id = item and om.outlet_id = outlet);
end
$$;

-- Harga khusus kanal; kosong bila ikut hitungan outlet dan markup.
create function app.special_price_on(item uuid, channel uuid, on_date date)
returns bigint language plpgsql stable security definer set search_path = '' as $$
declare
  r record;
begin
  if channel is null then
    return null;
  end if;
  select c.price into r from public.menu_price_changes c
    where c.menu_item_id = item and c.level = 'channel' and c.channel_id = channel and c.valid_from <= on_date
    order by c.valid_from desc limit 1;
  if found then
    return r.price;
  end if;
  return (select cp.price from public.channel_item_prices cp where cp.menu_item_id = item and cp.channel_id = channel);
end
$$;

-- ---------------------------------------------------------------------------
-- Mengatur jadwal.
-- ---------------------------------------------------------------------------

create function public.set_menu_price(target_business uuid, target_item uuid, price_level text,
  target_outlet uuid, target_channel uuid, new_price bigint, start_date date)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  c uuid;
begin
  if not (app.has_permission(target_business, 'manage_menu') and app.has_product(target_business, 'pos')) then
    raise exception 'Anda tidak punya izin ubah menu, atau langganan POS tidak aktif.' using errcode = '42501';
  end if;
  if price_level not in ('base', 'outlet', 'channel') then
    raise exception 'Lapis harga harus dasar, outlet, atau kanal.';
  end if;
  if not exists (select 1 from public.menu_items where id = target_item and business_id = target_business) then
    raise exception 'Menu tidak ditemukan.';
  end if;
  if price_level = 'outlet' then
    if target_outlet is null or target_channel is not null
       or not exists (select 1 from public.outlets where id = target_outlet and business_id = target_business) then
      raise exception 'Pilih outlet yang benar.';
    end if;
    if not app.can_access_outlet(target_business, target_outlet) then
      raise exception 'Anda tidak punya akses ke outlet ini.' using errcode = '42501';
    end if;
  elsif price_level = 'channel' then
    if target_channel is null or target_outlet is not null
       or not exists (select 1 from public.sales_channels where id = target_channel and business_id = target_business) then
      raise exception 'Pilih kanal yang benar.';
    end if;
  elsif target_outlet is not null or target_channel is not null then
    raise exception 'Harga dasar tidak memakai outlet atau kanal.';
  end if;
  if price_level = 'base' and new_price is null then
    raise exception 'Isi harga dasar.';
  end if;
  if new_price is not null and new_price not between 1 and 100000000 then
    raise exception 'Harga harus lebih dari nol dan paling banyak Rp100.000.000.';
  end if;
  if start_date is null or start_date < app.today() then
    raise exception 'Tanggal mulai berlaku tidak boleh sebelum hari ini.';
  end if;
  if start_date > app.today() + 366 then
    raise exception 'Tanggal mulai berlaku paling jauh satu tahun dari hari ini.';
  end if;

  -- Menyimpan lagi di tanggal yang sama mengganti perubahan sebelumnya.
  delete from public.menu_price_changes
    where menu_item_id = target_item and level = price_level and valid_from = start_date
      and outlet_id is not distinct from target_outlet and channel_id is not distinct from target_channel;
  insert into public.menu_price_changes (business_id, menu_item_id, level, outlet_id, channel_id, price, valid_from, created_by)
    values (target_business, target_item, price_level, target_outlet, target_channel, new_price, start_date, auth.uid())
    returning id into c;
  return c;
end
$$;

-- Membatalkan perubahan yang belum berlaku. Yang sudah berlaku jadi riwayat dan tidak bisa dihapus.
create function public.cancel_menu_price(target_change uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  r public.menu_price_changes;
begin
  select * into r from public.menu_price_changes where id = target_change for update;
  if r.id is null or not (app.has_permission(r.business_id, 'manage_menu') and app.has_product(r.business_id, 'pos')) then
    raise exception 'Anda tidak punya izin ubah menu, atau langganan POS tidak aktif.' using errcode = '42501';
  end if;
  if r.outlet_id is not null and not app.can_access_outlet(r.business_id, r.outlet_id) then
    raise exception 'Anda tidak punya akses ke outlet ini.' using errcode = '42501';
  end if;
  if r.valid_from <= app.today() then
    raise exception 'Perubahan harga ini sudah berlaku dan tersimpan sebagai riwayat.';
  end if;
  delete from public.menu_price_changes where id = r.id;
end
$$;

-- ---------------------------------------------------------------------------
-- Fungsi yang menghitung harga di server memakai harga pada tanggal hari bisnis.
-- Salinan dari fungsi lama (pos_bug_fixes, waiter_orders); yang berubah hanya pencarian harga dan
-- variabel price_day.
-- ---------------------------------------------------------------------------

create or replace function app.record_sale_core(device_token text, sale jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  price_day date;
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
  eff_tax_type text;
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
    if tor.status = 'merged' then
      raise exception 'Meja % sudah digabung ke meja lain. Bayar dari meja gabungannya.', tor.table_name;
    elsif tor.status <> 'open' then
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
  eff_tax_type := settings.tax_type;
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
      -- Jenis pajak ikut salinan; tablet lama dan meja lama belum menyimpannya: pengaturan server.
      eff_tax_type := coalesce(charges ->> 'tax_type', settings.tax_type);
    exception when others then
      raise exception 'Data pajak dan service penjualan tidak sah.';
    end;
    if eff_tax_bps not between 0 and 10000 or eff_service_bps not between 0 and 10000 or eff_step not between 1 and 100000
        or eff_free_bps not between 0 and 10000
        or eff_tax_included is null or eff_service_included is null or eff_service_taxable is null
        or eff_tax_type not in ('pb1', 'ppn') then
      raise exception 'Data pajak dan service penjualan tidak sah.';
    end if;
    mismatch := eff_tax_bps <> srv_tax_bps or eff_service_bps <> srv_service_bps
      or eff_tax_included <> srv_tax_included or eff_service_included <> srv_service_included
      or eff_service_taxable <> settings.service_taxable or eff_step <> settings.cash_rounding_step
      or eff_free_bps <> settings.discount_free_bps or (eff_tax_bps > 0 and eff_tax_type <> settings.tax_type);
    if is_table then
      mismatch := tor.price_mismatch;
    end if;
  end if;

  insert into public.orders (id, business_id, outlet_id, business_day_id, shift_id, device_id, order_type, channel_id,
      channel_order_ref, queue_number, tax_bps, tax_included, service_bps, service_included, service_taxable,
      cash_rounding_step, ordered_at, created_by, sent_by, offline, table_id, table_name, customer_label, tax_type)
    values (sale_id, d.business_id, d.outlet_id, sh.business_day_id, sh.id, d.id, otype, chan_id,
      ref, queue, eff_tax_bps, eff_tax_included, eff_service_bps, eff_service_included, eff_service_taxable,
      eff_step, ordered, acting, auth.uid(), late, tor.table_id, tor.table_name, customer, eff_tax_type);

  -- Tahap H1: harga menurut tanggal hari bisnis penjualan.
  price_day := (select bd.business_date from public.business_days bd where bd.id = sh.business_day_id);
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

    select m.id, m.name, app.base_price_on(m.id, price_day) as price, c.name as category_name,
        app.outlet_price_on(m.id, d.outlet_id, price_day) as outlet_price, app.special_price_on(m.id, chan_id, price_day) as special, mc.cost,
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
      -- Termasuk tiket meja yang sudah digabung ke meja ini.
      where kt.table_order_id = tor.id
        or kt.table_order_id in (select m.id from public.table_orders m where m.merged_into = tor.id and m.status = 'merged')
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

create or replace function app.send_to_kitchen_core(device_token text, ticket jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  price_day date;
  d public.devices;
  tid uuid;
  tor_id uuid;
  tor public.table_orders;
  table_req jsonb;
  tbl record;
  sent timestamptz;
  opened timestamptz;
  late boolean;
  shift_id uuid;
  sh record;
  outlet record;
  cashier uuid;
  acting uuid;
  settings public.charge_settings;
  ot public.order_type_settings;
  srv_charges jsonb;
  charges jsonb;
  mismatch boolean := false;
  item jsonb;
  mi record;
  line int := 0;
  line_qty int;
  note text;
  unit bigint;
  srv_unit bigint;
  mod_ids uuid[];
  mod_prices jsonb;
  mods jsonb;
  out_items jsonb := '[]';
  num int;
begin
  if auth.uid() is null then
    raise exception 'Masuk dulu sebelum mengirim pesanan.';
  end if;
  d := app.device_by_token(device_token);
  if not (app.has_permission(d.business_id, 'take_payment') and app.can_access_outlet(d.business_id, d.outlet_id)
      and app.has_product(d.business_id, 'pos')) then
    raise exception 'Anda tidak punya izin terima pembayaran di outlet ini, atau langganan POS tidak aktif.';
  end if;

  begin
    tid := (ticket ->> 'id')::uuid;
    sent := (ticket ->> 'sent_at')::timestamptz;
    shift_id := (ticket ->> 'shift_id')::uuid;
    cashier := (ticket ->> 'cashier_id')::uuid;
    late := coalesce((ticket ->> 'offline')::boolean, false);
    table_req := ticket -> 'table_order';
    tor_id := (table_req ->> 'id')::uuid;
  exception when others then
    raise exception 'Data pesanan meja tidak sah.';
  end;
  if tid is null or sent is null or tor_id is null then
    raise exception 'Data pesanan meja tidak lengkap.';
  end if;
  late := late or sent < now() - interval '2 minutes';

  -- Kunci outlet: kiriman, penjualan, tutup shift, dan Settlement tidak boleh berbarengan.
  select id, active into outlet from public.outlets where id = d.outlet_id for update;

  if exists (select 1 from public.kitchen_tickets where id = tid) then
    if not exists (select 1 from public.kitchen_tickets where id = tid and device_id = d.id) then
      raise exception 'ID tiket dapur sudah dipakai.';
    end if;
    return app.kitchen_result(tid) || jsonb_build_object('repeated', true);
  end if;
  if not outlet.active and not late then
    raise exception 'Outlet ini nonaktif.';
  end if;

  select s.id, s.device_id, s.opened_at, s.business_day_id into sh
    from public.shifts s
    where s.outlet_id = d.outlet_id and s.closed_at is null
      and (s.id = shift_id or (shift_id is null and s.device_id = d.id));
  if sh.id is null then
    raise exception 'Shift tidak terbuka. Buka shift dulu.';
  end if;
  if sh.device_id <> d.id then
    raise exception 'Shift terbuka di perangkat lain. Pesanan meja dicatat dari perangkat yang membuka shift.';
  end if;
  if sent > now() + interval '5 minutes' or sent < sh.opened_at - interval '5 minutes' then
    raise exception 'Jam perangkat tidak cocok dengan jam server. Periksa pengaturan jam perangkat.';
  end if;
  acting := app.acting_user(d.business_id, d.outlet_id, cashier);

  select * into ot from public.order_type_settings where outlet_id = d.outlet_id and order_type = 'dine_in';

  select * into tor from public.table_orders where id = tor_id for update;
  if tor.id is not null then
    if tor.outlet_id <> d.outlet_id then
      raise exception 'Pesanan meja tidak ditemukan di outlet ini.';
    end if;
    if tor.status = 'merged' then
      raise exception 'Meja % sudah digabung ke meja lain. Kirim pesanan dari meja gabungannya.', tor.table_name;
    elsif tor.status <> 'open' then
      raise exception 'Meja % sudah dibayar. Buka meja lagi untuk pesanan baru.', tor.table_name;
    end if;
  else
    -- Kiriman pertama: buka meja.
    begin
      opened := (table_req ->> 'opened_at')::timestamptz;
      select t.id, t.name, t.active into tbl from public.dining_tables t
        where t.id = (table_req ->> 'table_id')::uuid and t.outlet_id = d.outlet_id;
    exception when others then
      raise exception 'Data meja tidak sah.';
    end;
    if tbl.id is null or (not tbl.active and not late) then
      raise exception 'Meja tidak ada atau tidak aktif di outlet ini. Muat ulang kasir.';
    end if;
    if opened is null or opened > sent + interval '1 minute' or opened < sh.opened_at - interval '5 minutes' then
      raise exception 'Jam buka meja tidak sah.';
    end if;
    if ot.order_type is null or (ot.enabled is not true and not late) then
      raise exception 'Makan di Tempat tidak aktif di outlet ini.';
    end if;
    if exists (select 1 from public.table_orders where table_id = tbl.id and status = 'open') then
      raise exception 'Meja % sudah terbuka. Muat ulang meja.', tbl.name;
    end if;

    select * into settings from public.charge_settings where outlet_id = d.outlet_id;
    srv_charges := jsonb_build_object(
      'tax_bps', case when settings.tax_enabled then settings.tax_bps else 0 end,
      'tax_included', settings.tax_enabled and settings.tax_included,
      'service_bps', case when settings.service_enabled and ot.service_charge then settings.service_bps else 0 end,
      'service_included', settings.service_enabled and ot.service_charge and settings.service_included,
      'service_taxable', settings.service_taxable,
      'cash_rounding_step', settings.cash_rounding_step,
      'discount_free_bps', settings.discount_free_bps,
      'tax_type', settings.tax_type);
    charges := srv_charges;
    if late and jsonb_typeof(table_req -> 'charges') = 'object' then
      begin
        charges := jsonb_build_object(
          'tax_bps', (table_req -> 'charges' ->> 'tax_bps')::int,
          'tax_included', (table_req -> 'charges' ->> 'tax_included')::boolean,
          'service_bps', (table_req -> 'charges' ->> 'service_bps')::int,
          'service_included', (table_req -> 'charges' ->> 'service_included')::boolean,
          'service_taxable', (table_req -> 'charges' ->> 'service_taxable')::boolean,
          'cash_rounding_step', (table_req -> 'charges' ->> 'cash_rounding_step')::int,
          'discount_free_bps', coalesce((table_req -> 'charges' ->> 'discount_free_bps')::int, settings.discount_free_bps),
          -- Tablet lama belum mengirim jenis pajak: pakai pengaturan server.
          'tax_type', coalesce(table_req -> 'charges' ->> 'tax_type', settings.tax_type));
      exception when others then
        raise exception 'Data pajak dan service meja tidak sah.';
      end;
      if (charges ->> 'tax_bps')::int not between 0 and 10000 or (charges ->> 'service_bps')::int not between 0 and 10000
          or charges ->> 'tax_type' not in ('pb1', 'ppn')
          or (charges ->> 'cash_rounding_step')::int not between 1 and 100000
          or (charges ->> 'discount_free_bps')::int not between 0 and 10000
          or exists (select 1 from jsonb_each(charges) c where c.value = 'null'::jsonb) then
        raise exception 'Data pajak dan service meja tidak sah.';
      end if;
      mismatch := charges <> srv_charges;
    end if;

    insert into public.table_orders (id, business_id, outlet_id, business_day_id, table_id, table_name, device_id,
        opened_at, opened_by, charges, price_mismatch, offline)
      values (tor_id, d.business_id, d.outlet_id, sh.business_day_id, tbl.id, tbl.name, d.id,
        opened, acting, charges, mismatch, late)
      returning * into tor;
  end if;

  -- Tahap H1: harga menurut tanggal hari bisnis meja.
  price_day := (select bd.business_date from public.business_days bd where bd.id = sh.business_day_id);
  -- Item: menu aktif yang dijual di outlet ini, harga dari server (susulan: harga tablet, ditandai bila beda).
  if jsonb_typeof(ticket -> 'items') <> 'array' or jsonb_array_length(ticket -> 'items') = 0 then
    raise exception 'Belum ada item untuk dikirim ke dapur.';
  end if;
  if jsonb_array_length(ticket -> 'items') > 100 then
    raise exception 'Paling banyak 100 baris per kiriman.';
  end if;
  for item in select value from jsonb_array_elements(ticket -> 'items') loop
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

    select m.id, m.name, app.base_price_on(m.id, price_day) as price, c.name as category_name,
        app.outlet_price_on(m.id, d.outlet_id, price_day) as outlet_price,
        (m.active and c.active and coalesce(om.available, true)) as sellable into mi
      from public.menu_items m
      join public.menu_categories c on c.id = m.category_id
      left join public.outlet_menu_items om on om.menu_item_id = m.id and om.outlet_id = d.outlet_id
      where m.id = (item ->> 'menu_item_id')::uuid and m.business_id = d.business_id;
    if mi.id is null or (not mi.sellable and not late) then
      raise exception 'Menu di baris % tidak dijual di outlet ini. Muat ulang menu.', line;
    end if;
    srv_unit := coalesce(mi.outlet_price, mi.price);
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
      if exists (select 1 from unnest(mod_ids) x
          where not exists (select 1 from public.modifiers md where md.id = x and md.business_id = d.business_id)) then
        raise exception 'Pilihan tambahan baris % tidak dikenal.', line;
      end if;
    else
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
    begin
      select coalesce(jsonb_agg(jsonb_build_object('id', md.id, 'group_name', g.name, 'name', md.name,
          'extra_price', case when late and mod_prices ? md.id::text then (mod_prices ->> md.id::text)::bigint else md.extra_price end)
          order by g.name, md.name), '[]')
        into mods
        from public.modifiers md join public.modifier_groups g on g.id = md.group_id
        where md.id = any (mod_ids);
    exception when others then
      raise exception 'Harga pilihan tambahan baris % tidak sah.', line;
    end;
    if exists (select 1 from jsonb_array_elements(mods) x where (x.value ->> 'extra_price')::bigint not between 0 and 100000000) then
      raise exception 'Harga pilihan tambahan baris % tidak sah.', line;
    end if;
    if exists (select 1 from jsonb_array_elements(mods) x join public.modifiers md on md.id = (x.value ->> 'id')::uuid
        where (x.value ->> 'extra_price')::bigint <> md.extra_price) then
      mismatch := true;
    end if;

    out_items := out_items || jsonb_build_array(jsonb_build_object(
      'menu_item_id', mi.id, 'name', mi.name, 'category_name', mi.category_name, 'qty', line_qty,
      'unit_price', unit, 'modifiers', mods, 'note', note));
  end loop;

  select coalesce(max(number), 0) + 1 into num from public.kitchen_tickets where table_order_id = tor.id;
  if num > 999 then
    raise exception 'Meja % sudah terlalu banyak kiriman.', tor.table_name;
  end if;
  insert into public.kitchen_tickets (id, business_id, outlet_id, table_order_id, number, device_id, shift_id,
      sent_at, sent_by, offline, items)
    values (tid, d.business_id, d.outlet_id, tor.id, num, d.id, sh.id, sent, acting, late, out_items);
  if mismatch and not tor.price_mismatch then
    update public.table_orders set price_mismatch = true where id = tor.id;
  end if;
  update public.devices set last_seen_at = now() where id = d.id;
  return app.kitchen_result(tid) || jsonb_build_object('repeated', false, 'price_mismatch', mismatch);
end
$$;

create or replace function app.waiter_order_items(target_business uuid, target_outlet uuid, items jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  item jsonb;
  mi record;
  line int := 0;
  line_qty int;
  note text;
  mod_ids uuid[];
  mods jsonb;
  out_items jsonb := '[]';
begin
  if jsonb_typeof(items) is distinct from 'array' or jsonb_array_length(items) = 0 then
    raise exception 'Belum ada item untuk dikirim.';
  end if;
  if jsonb_array_length(items) > 100 then
    raise exception 'Paling banyak 100 baris per pesanan.';
  end if;
  for item in select value from jsonb_array_elements(items) loop
    line := line + 1;
    begin
      line_qty := (item ->> 'qty')::int;
      mod_ids := coalesce(array(select (jsonb_array_elements_text(coalesce(item -> 'modifiers', '[]'::jsonb)))::uuid), '{}');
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
    begin
      select m.id, m.name, coalesce(app.outlet_price_on(m.id, target_outlet, app.today()), app.base_price_on(m.id, app.today())) as price into mi
        from public.menu_items m
        join public.menu_categories c on c.id = m.category_id
        left join public.outlet_menu_items om on om.menu_item_id = m.id and om.outlet_id = target_outlet
        where m.id = (item ->> 'menu_item_id')::uuid and m.business_id = target_business
          and m.active and c.active and coalesce(om.available, true);
    exception when others then
      raise exception 'Data item baris % tidak sah.', line;
    end;
    if mi.id is null then
      raise exception 'Menu di baris % tidak dijual di outlet ini. Muat ulang menu.', line;
    end if;
    if cardinality(mod_ids) <> (select count(distinct x) from unnest(mod_ids) x) then
      raise exception 'Pilihan tambahan baris % kembar.', line;
    end if;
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
    select coalesce(jsonb_agg(jsonb_build_object('id', md.id, 'group_name', g.name, 'name', md.name, 'extra_price', md.extra_price)
        order by g.name, md.name), '[]')
      into mods
      from public.modifiers md join public.modifier_groups g on g.id = md.group_id
      where md.id = any (mod_ids);
    out_items := out_items || jsonb_build_array(jsonb_build_object(
      'menu_item_id', mi.id, 'name', mi.name, 'qty', line_qty, 'unit_price', mi.price, 'modifiers', mods, 'note', note));
  end loop;
  return out_items;
end
$$;

revoke all on function app.base_price_on(uuid, date), app.outlet_price_on(uuid, uuid, date), app.special_price_on(uuid, uuid, date)
  from public, anon, authenticated;
revoke all on function public.set_menu_price(uuid, uuid, text, uuid, uuid, bigint, date), public.cancel_menu_price(uuid)
  from public, anon;
grant execute on function public.set_menu_price(uuid, uuid, text, uuid, uuid, bigint, date), public.cancel_menu_price(uuid)
  to authenticated;
