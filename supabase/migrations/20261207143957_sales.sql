-- Penjualan bayar di depan: pesanan, item, pilihan tambahan, bill, dan pembayaran.
--
-- Perangkat kasir mengirim satu penjualan lengkap lewat record_sale. Server memeriksa
-- semuanya dan menghitung ulang harga serta total dengan rumus yang sama dengan modul
-- hitung TypeScript (src/domain/bill.ts); total kiriman yang berbeda ditolak.
--
-- - ID pesanan dibuat perangkat. Kiriman ulang dengan ID yang sama diterima sekali dan
--   mengembalikan hasil yang sama (aman untuk antrean offline nanti).
-- - Nomor struk dari perangkat: urutan per perangkat per hari bisnis, disusun menjadi
--   KODEOUTLET-K1-YYMMDD-0001.
-- - Harga, nama, dan tarif disalin ke penjualan, jadi perubahan menu tidak mengubah riwayat.
-- - Bayar campur: metode non-tunai dibayar persis; sisanya tunai, dibulatkan ke bawah
--   menurut pembulatan tunai outlet, dengan kembalian. Pesanan online dibayar lewat kanal.
-- - Diskon belum ada (menyusul bersama PIN manager).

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
    else false
  end
$$;

create table public.orders (
  id uuid primary key,
  business_id uuid not null,
  outlet_id uuid not null,
  business_day_id uuid not null,
  shift_id uuid not null,
  device_id uuid not null,
  order_type public.order_type not null,
  channel_id uuid,
  channel_order_ref text check (btrim(channel_order_ref) <> '' and char_length(channel_order_ref) <= 40),
  queue_number int check (queue_number between 1 and 9999),
  -- Salinan pengaturan saat penjualan (sudah disesuaikan dengan jenis pesanan).
  tax_bps int not null check (tax_bps between 0 and 10000),
  tax_included boolean not null,
  service_bps int not null check (service_bps between 0 and 10000),
  service_included boolean not null,
  service_taxable boolean not null,
  cash_rounding_step int not null,
  ordered_at timestamptz not null,
  created_at timestamptz not null default now(),
  created_by uuid not null references auth.users (id),
  unique (business_id, id),
  foreign key (business_id, outlet_id) references public.outlets (business_id, id),
  foreign key (outlet_id, business_day_id) references public.business_days (outlet_id, id),
  foreign key (business_id, shift_id) references public.shifts (business_id, id),
  foreign key (business_id, device_id) references public.devices (business_id, id),
  foreign key (business_id, channel_id) references public.sales_channels (business_id, id),
  check ((order_type = 'online') = (channel_id is not null)),
  check ((channel_id is null) = (channel_order_ref is null))
);
create unique index orders_queue_per_day on public.orders (business_day_id, queue_number) where queue_number is not null;
create index on public.orders (shift_id);

create table public.order_items (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null,
  order_id uuid not null,
  line_no int not null check (line_no between 1 and 100),
  menu_item_id uuid not null,
  name text not null,
  category_name text not null,
  qty int not null check (qty between 1 and 999),
  -- Harga satu porsi tanpa pilihan tambahan, dan jumlah harga pilihan tambahan per porsi.
  unit_price bigint not null check (unit_price > 0),
  modifiers_price bigint not null check (modifiers_price >= 0),
  line_total bigint not null check (line_total = (unit_price + modifiers_price) * qty),
  note text check (char_length(note) <= 140),
  unique (business_id, id),
  unique (order_id, line_no),
  foreign key (business_id, order_id) references public.orders (business_id, id),
  foreign key (business_id, menu_item_id) references public.menu_items (business_id, id)
);

create table public.order_item_modifiers (
  business_id uuid not null,
  order_item_id uuid not null,
  modifier_id uuid not null,
  group_name text not null,
  name text not null,
  extra_price bigint not null check (extra_price >= 0),
  primary key (order_item_id, modifier_id),
  foreign key (business_id, order_item_id) references public.order_items (business_id, id),
  foreign key (business_id, modifier_id) references public.modifiers (business_id, id)
);

-- Satu bill per pesanan untuk bayar di depan; pisah bill menambah bill lain nanti.
create table public.bills (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null,
  order_id uuid not null,
  business_day_id uuid not null,
  device_id uuid not null,
  seq int not null check (seq between 1 and 9999),
  number text not null,
  gross bigint not null check (gross > 0),
  discount bigint not null default 0 check (discount = 0),
  net bigint not null,
  service bigint not null check (service >= 0),
  tax bigint not null check (tax >= 0),
  total bigint not null check (total = net + service + tax),
  -- Pembulatan tunai (ke bawah, jadi nol atau negatif): yang diterima = total + cash_rounding.
  cash_rounding bigint not null check (cash_rounding <= 0),
  paid_at timestamptz not null,
  unique (business_id, id),
  unique (business_id, number),
  unique (device_id, business_day_id, seq),
  foreign key (business_id, order_id) references public.orders (business_id, id),
  foreign key (business_id, device_id) references public.devices (business_id, id)
);
create index on public.bills (order_id);

create table public.payments (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null,
  bill_id uuid not null,
  shift_id uuid not null,
  method_id uuid not null,
  kind public.payment_kind not null,
  method_name text not null,
  amount bigint not null check (amount >= 0),
  -- Tunai saja: uang yang diterima dan kembaliannya.
  tendered bigint check (tendered >= 0),
  change bigint check (change >= 0),
  created_at timestamptz not null default now(),
  foreign key (business_id, bill_id) references public.bills (business_id, id),
  foreign key (business_id, shift_id) references public.shifts (business_id, id),
  foreign key (business_id, method_id) references public.payment_methods (business_id, id),
  check ((kind = 'cash') = (tendered is not null)),
  check ((tendered is null) = (change is null)),
  check (tendered is null or tendered = amount + change),
  check (kind = 'cash' or amount > 0)
);
create index on public.payments (bill_id);
create index on public.payments (shift_id);

-- ---------------------------------------------------------------------------
-- Hitungan. Cermin src/domain/bill.ts (calculateTotals tanpa diskon, total tidak dibulatkan)
-- dan src/lib/channels.ts (channelPrice). Bilangan bulat; setengah dibulatkan ke atas.
-- ---------------------------------------------------------------------------

create function app.div_round(numerator numeric, denominator numeric)
returns bigint language sql immutable set search_path = '' as $$
  select floor((numerator * 2 + denominator) / (denominator * 2))::bigint
$$;

create function app.calc_totals(
  gross bigint, tax_bps int, service_bps int, tax_included boolean, service_included boolean, service_taxable boolean,
  out net bigint, out service bigint, out tax bigint, out total bigint)
language plpgsql immutable set search_path = '' as $$
declare
  scale numeric := 10000;
  divisor numeric;
  tax_on_base bigint;
  tax_on_service bigint;
  included bigint;
begin
  divisor := scale * scale
    + case when service_included then service_bps * scale else 0 end
    + case when tax_included then tax_bps * scale
        + case when service_taxable and service_included then tax_bps::numeric * service_bps else 0 end
      else 0 end;
  service := app.div_round(gross::numeric * service_bps * scale, divisor);
  tax_on_base := app.div_round(gross::numeric * tax_bps * scale, divisor);
  tax_on_service := case when service_taxable then app.div_round(gross::numeric * service_bps * tax_bps, divisor) else 0 end;
  included := case when service_included then service else 0 end
    + case when tax_included then tax_on_base + case when service_included then tax_on_service else 0 end else 0 end;
  net := gross - included;
  tax := tax_on_base + tax_on_service;
  total := net + service + tax;
end
$$;

create function app.channel_price(source bigint, markup_bps int, rounding_step int, special bigint)
returns bigint language sql immutable set search_path = '' as $$
  select coalesce(special, (
    select case when rounding_step <= 1 or raised % rounding_step = 0 then raised
      else raised - raised % rounding_step + rounding_step end
    from (select app.div_round(source::numeric * (10000 + markup_bps), 10000) as raised) r
  ))
$$;

-- Kas seharusnya: modal awal ditambah tunai yang diterima (sudah dikurangi kembalian).
create or replace function app.shift_expected_cash(target_shift uuid)
returns bigint language sql stable security definer set search_path = '' as $$
  select s.opening_cash + coalesce((
    select sum(p.amount) from public.payments p where p.shift_id = s.id and p.kind = 'cash'
  ), 0)::bigint
  from public.shifts s where s.id = target_shift
$$;

-- ---------------------------------------------------------------------------
-- Catat penjualan.
-- ---------------------------------------------------------------------------

create function app.sale_result(target_order uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'order_id', o.id,
    'bill_number', b.number,
    'queue_number', o.queue_number,
    'total', b.total,
    'cash_rounding', b.cash_rounding,
    'change', coalesce((select sum(p.change) from public.payments p where p.bill_id = b.id), 0)
  )
  from public.orders o join public.bills b on b.order_id = o.id
  where o.id = target_order
$$;

create function public.record_sale(device_token text, sale jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  d public.devices;
  sale_id uuid;
  sh record;
  outlet record;
  settings public.charge_settings;
  ot public.order_type_settings;
  otype public.order_type;
  chan_id uuid;
  chan_markup int;
  chan_step int;
  ordered timestamptz;
  queue int;
  ref text;
  rseq int;
  item jsonb;
  mi record;
  line int := 0;
  qty int;
  note text;
  unit bigint;
  mods_price bigint;
  mod_ids uuid[];
  gross bigint := 0;
  t record;
  eff_tax_bps int;
  eff_service_bps int;
  eff_tax_included boolean;
  eff_service_included boolean;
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
    ordered := (sale ->> 'ordered_at')::timestamptz;
    otype := (sale ->> 'order_type')::public.order_type;
    rseq := (sale ->> 'receipt_seq')::int;
    queue := (sale ->> 'queue_number')::int;
  exception when others then
    raise exception 'Data penjualan tidak sah.';
  end;
  if sale_id is null or ordered is null or otype is null or rseq is null then
    raise exception 'Data penjualan tidak lengkap.';
  end if;

  -- Kunci outlet: penjualan, tutup shift, dan tutup hari tidak boleh berbarengan.
  select id, code, active into outlet from public.outlets where id = d.outlet_id for update;

  -- Kiriman ulang: penjualan yang sama sudah tersimpan.
  if exists (select 1 from public.orders where id = sale_id) then
    if not exists (select 1 from public.orders where id = sale_id and device_id = d.id) then
      raise exception 'ID penjualan sudah dipakai.';
    end if;
    return app.sale_result(sale_id) || jsonb_build_object('repeated', true);
  end if;

  if not outlet.active then
    raise exception 'Outlet ini nonaktif.';
  end if;
  select s.id, s.device_id, s.opened_at, s.business_day_id, bd.business_date into sh
    from public.shifts s join public.business_days bd on bd.id = s.business_day_id
    where s.outlet_id = d.outlet_id and s.closed_at is null;
  if sh.id is null then
    raise exception 'Belum ada shift terbuka. Buka shift dulu.';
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
  if ot.enabled is not true then
    raise exception 'Jenis pesanan ini tidak aktif di outlet.';
  end if;
  if ot.queue_number then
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
      from public.sales_channels c join public.outlet_sales_channels oc on oc.channel_id = c.id and oc.outlet_id = d.outlet_id
      where c.id = (sale ->> 'channel_id')::uuid;
    if chan_id is null then
      raise exception 'Pilih kanal online yang aktif di outlet ini.';
    end if;
    ref := nullif(btrim(coalesce(sale ->> 'channel_order_ref', '')), '');
    if ref is null or char_length(ref) > 40 then
      raise exception 'Isi nomor pesanan dari aplikasi kanal (paling banyak 40 karakter).';
    end if;
  end if;

  -- Pengaturan pajak dan service saat ini, disesuaikan jenis pesanan.
  select * into settings from public.charge_settings where outlet_id = d.outlet_id;
  eff_tax_bps := case when settings.tax_enabled then settings.tax_bps else 0 end;
  eff_service_bps := case when settings.service_enabled and ot.service_charge then settings.service_bps else 0 end;
  eff_tax_included := settings.tax_enabled and settings.tax_included;
  eff_service_included := settings.service_enabled and ot.service_charge and settings.service_included;

  insert into public.orders (id, business_id, outlet_id, business_day_id, shift_id, device_id, order_type, channel_id,
      channel_order_ref, queue_number, tax_bps, tax_included, service_bps, service_included, service_taxable,
      cash_rounding_step, ordered_at, created_by)
    values (sale_id, d.business_id, d.outlet_id, sh.business_day_id, sh.id, d.id, otype, chan_id,
      ref, queue, eff_tax_bps, eff_tax_included, eff_service_bps, eff_service_included, settings.service_taxable,
      settings.cash_rounding_step, ordered, auth.uid());

  -- Item: hanya menu aktif yang dijual di outlet ini, harga dari server.
  if jsonb_typeof(sale -> 'items') <> 'array' or jsonb_array_length(sale -> 'items') = 0 then
    raise exception 'Pesanan masih kosong.';
  end if;
  if jsonb_array_length(sale -> 'items') > 100 then
    raise exception 'Paling banyak 100 baris per pesanan.';
  end if;
  for item in select value from jsonb_array_elements(sale -> 'items') loop
    line := line + 1;
    begin
      qty := (item ->> 'qty')::int;
      mod_ids := coalesce(array(select (jsonb_array_elements_text(coalesce(item -> 'modifiers', '[]'::jsonb)))::uuid), '{}');
    exception when others then
      raise exception 'Data item baris % tidak sah.', line;
    end;
    if qty is null or qty not between 1 and 999 then
      raise exception 'Jumlah item baris % harus 1 sampai 999.', line;
    end if;
    note := nullif(btrim(coalesce(item ->> 'note', '')), '');
    if char_length(note) > 140 then
      raise exception 'Catatan baris % paling banyak 140 karakter.', line;
    end if;

    select m.id, m.name, m.price, c.name as category_name, om.price as outlet_price, cp.price as special into mi
      from public.menu_items m
      join public.menu_categories c on c.id = m.category_id and c.active
      left join public.outlet_menu_items om on om.menu_item_id = m.id and om.outlet_id = d.outlet_id
      left join public.channel_item_prices cp on cp.menu_item_id = m.id and cp.channel_id = chan_id
      where m.id = (item ->> 'menu_item_id')::uuid and m.business_id = d.business_id and m.active
        and coalesce(om.available, true);
    if mi.id is null then
      raise exception 'Menu di baris % tidak dijual di outlet ini. Muat ulang menu.', line;
    end if;
    unit := case when otype = 'online'
      then app.channel_price(coalesce(mi.outlet_price, mi.price), chan_markup, chan_step, mi.special)
      else coalesce(mi.outlet_price, mi.price) end;

    -- Pilihan tambahan: milik grup yang terpasang di menu ini, aktif, tanpa kembar, jumlah per grup sesuai aturan.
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
    select coalesce(sum(md.extra_price), 0) into mods_price from public.modifiers md where md.id = any (mod_ids);

    insert into public.order_items (business_id, order_id, line_no, menu_item_id, name, category_name, qty,
        unit_price, modifiers_price, line_total, note)
      values (d.business_id, sale_id, line, mi.id, mi.name, mi.category_name, qty, unit, mods_price,
        (unit + mods_price) * qty, note)
      returning id into item_id;
    insert into public.order_item_modifiers (business_id, order_item_id, modifier_id, group_name, name, extra_price)
      select d.business_id, item_id, md.id, g.name, md.name, md.extra_price
      from public.modifiers md join public.modifier_groups g on g.id = md.group_id
      where md.id = any (mod_ids);
    gross := gross + (unit + mods_price) * qty;
  end loop;

  select * into t from app.calc_totals(gross, eff_tax_bps, eff_service_bps, eff_tax_included, eff_service_included, settings.service_taxable);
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
  else
    if jsonb_typeof(sale -> 'payments') <> 'array' or jsonb_array_length(sale -> 'payments') = 0 then
      raise exception 'Pilih metode pembayaran.';
    end if;
    for pay in select value from jsonb_array_elements(sale -> 'payments') loop
      select m.id, m.kind into pm from public.payment_methods m
        where m.id = (pay ->> 'method_id')::uuid and m.business_id = d.business_id
          and (m.kind = 'cash' or exists (select 1 from public.outlet_payment_methods o where o.method_id = m.id and o.outlet_id = d.outlet_id));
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
    cash_due := remainder - remainder % settings.cash_rounding_step;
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

  update public.devices set last_seen_at = now() where id = d.id;
  return app.sale_result(sale_id) || jsonb_build_object('repeated', false);
end
$$;

-- ---------------------------------------------------------------------------
-- Hak akses. Yang boleh mengakses outlet membaca penjualannya. Klien tidak pernah
-- menulis langsung; penjualan tidak diedit (koreksi lewat void/refund nanti).
-- ---------------------------------------------------------------------------

alter table public.orders enable row level security;
alter table public.order_items enable row level security;
alter table public.order_item_modifiers enable row level security;
alter table public.bills enable row level security;
alter table public.payments enable row level security;

grant select on public.orders, public.order_items, public.order_item_modifiers, public.bills, public.payments to authenticated;

create policy read on public.orders for select to authenticated
  using (app.can_access_outlet(business_id, outlet_id));
create policy read on public.order_items for select to authenticated
  using (exists (select 1 from public.orders o where o.id = order_id and app.can_access_outlet(o.business_id, o.outlet_id)));
create policy read on public.order_item_modifiers for select to authenticated
  using (exists (select 1 from public.order_items i join public.orders o on o.id = i.order_id
    where i.id = order_item_id and app.can_access_outlet(o.business_id, o.outlet_id)));
create policy read on public.bills for select to authenticated
  using (exists (select 1 from public.orders o where o.id = order_id and app.can_access_outlet(o.business_id, o.outlet_id)));
create policy read on public.payments for select to authenticated
  using (exists (select 1 from public.bills b join public.orders o on o.id = b.order_id
    where b.id = bill_id and app.can_access_outlet(o.business_id, o.outlet_id)));

-- ---------------------------------------------------------------------------
-- Hak jalankan: cabut semua, lalu beri satu per satu.
-- ---------------------------------------------------------------------------

revoke execute on all functions in schema app from public, anon, authenticated;
grant execute on function
  app.has_role(uuid, public.member_role[]), app.is_member(uuid), app.can_access_outlet(uuid, uuid),
  app.can_manage_outlet(uuid, uuid), app.shares_business(uuid),
  app.has_product(uuid, public.product_code), app.has_any_product(uuid),
  app.has_permission(uuid, public.permission_code), app.default_permission(public.member_role, public.permission_code),
  app.can_manage_devices(uuid, uuid)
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
  public.open_shift(text, bigint), public.close_shift(text, bigint), public.close_business_day(uuid),
  public.record_sale(text, jsonb)
  to authenticated;
