-- Diskon dan compliment di kasir.
--
-- - Diskon bebas (persen atau rupiah), per baris dan per pesanan, dihitung sebelum service
--   dan pajak. Persen dibulatkan ke rupiah bawah. Tidak boleh melebihi nilai yang didiskon.
-- - Compliment: baris digratiskan seluruhnya, tidak kena service dan pajak, dicatat dengan
--   jenisnya (bawaan Officer dan Marketing) dan HPP saat transaksi.
-- - Persetujuan: kasir yang berizin (Beri Diskon / Beri Compliment), diskon sampai batas
--   persen outlet tanpa persetujuan, atau PIN penyetuju. Penjualan biasa yang tidak sah
--   ditolak; penjualan susulan tetap diterima dan ditandai Persetujuan Perlu Dicek.
-- - Pesanan online tidak bisa didiskon atau di-compliment di kasir (promo kanal diatur kanal).

-- ---------------------------------------------------------------------------
-- Jenis compliment per usaha.
-- ---------------------------------------------------------------------------

create table public.compliment_types (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id),
  name text not null check (btrim(name) <> '' and char_length(name) <= 40),
  active boolean not null default true,
  unique (business_id, id)
);
create unique index compliment_types_name_per_business on public.compliment_types (business_id, lower(btrim(name)));

create function app.create_default_compliment_types()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.compliment_types (business_id, name) values
    (new.id, 'Officer Compliment'),
    (new.id, 'Marketing Compliment');
  return new;
end
$$;

create trigger default_compliment_types after insert on public.businesses
  for each row execute function app.create_default_compliment_types();

insert into public.compliment_types (business_id, name)
  select b.id, v.name from public.businesses b cross join (values ('Officer Compliment'), ('Marketing Compliment')) v (name);

alter table public.compliment_types enable row level security;
grant select on public.compliment_types to authenticated;
grant insert (business_id, name), update (name, active) on public.compliment_types to authenticated;
create policy read on public.compliment_types for select to authenticated using (app.is_member(business_id));
create policy add on public.compliment_types for insert to authenticated
  with check (app.has_permission(business_id, 'manage_charges') and app.has_product(business_id, 'pos'));
create policy change on public.compliment_types for update to authenticated
  using (app.has_permission(business_id, 'manage_charges') and app.has_product(business_id, 'pos'))
  with check (app.has_permission(business_id, 'manage_charges') and app.has_product(business_id, 'pos'));
create trigger audit after insert or update or delete on public.compliment_types
  for each row execute function app.write_audit();

-- ---------------------------------------------------------------------------
-- HPP per menu. Tabel tersendiri supaya hanya yang berizin ubah menu yang bisa membacanya.
-- ---------------------------------------------------------------------------

create table public.menu_costs (
  menu_item_id uuid primary key,
  business_id uuid not null,
  cost bigint not null check (cost between 0 and 100000000),
  updated_at timestamptz not null default now(),
  foreign key (business_id, menu_item_id) references public.menu_items (business_id, id) on delete cascade
);

alter table public.menu_costs enable row level security;
grant select, insert (business_id, menu_item_id, cost), update (cost, updated_at), delete on public.menu_costs to authenticated;
create policy read on public.menu_costs for select to authenticated
  using (app.has_permission(business_id, 'manage_menu'));
create policy add on public.menu_costs for insert to authenticated
  with check (app.has_permission(business_id, 'manage_menu') and app.has_product(business_id, 'pos'));
create policy change on public.menu_costs for update to authenticated
  using (app.has_permission(business_id, 'manage_menu') and app.has_product(business_id, 'pos'))
  with check (app.has_permission(business_id, 'manage_menu') and app.has_product(business_id, 'pos'));
create policy remove on public.menu_costs for delete to authenticated
  using (app.has_permission(business_id, 'manage_menu') and app.has_product(business_id, 'pos'));
create trigger audit after insert or update or delete on public.menu_costs
  for each row execute function app.write_audit();

-- ---------------------------------------------------------------------------
-- Batas diskon tanpa persetujuan per outlet (basis poin; 0 = selalu perlu izin atau PIN).
-- ---------------------------------------------------------------------------

alter table public.charge_settings
  add column discount_free_bps int not null default 0 check (discount_free_bps between 0 and 10000);
grant update (discount_free_bps) on public.charge_settings to authenticated;

-- ---------------------------------------------------------------------------
-- Penjualan: diskon baris, compliment, HPP, dan catatan persetujuan.
-- ---------------------------------------------------------------------------

alter table public.bills
  drop constraint bills_gross_check,
  drop constraint bills_discount_check,
  add constraint bills_gross_check check (gross >= 0),
  add constraint bills_discount_check check (discount between 0 and gross);

alter table public.order_items
  add column discount bigint not null default 0,
  add column compliment boolean not null default false,
  add column unit_cost bigint check (unit_cost >= 0),
  add constraint order_items_discount_check check (discount between 0 and line_total and not (compliment and discount > 0));

alter table public.orders
  add column order_discount bigint not null default 0 check (order_discount >= 0),
  add column approval_issue boolean not null default false;

create table public.sale_adjustments (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null,
  outlet_id uuid not null,
  order_id uuid not null,
  -- Kosong untuk diskon seluruh pesanan.
  order_item_id uuid,
  kind text not null check (kind in ('discount', 'compliment')),
  -- Diskon saja: persen (basis poin) atau rupiah, sesuai yang diisi kasir.
  mode text check (mode in ('percent', 'amount')),
  value bigint check (value > 0),
  -- Rupiah yang dikurangi dari tagihan; untuk compliment = nilai jual baris.
  amount bigint not null check (amount > 0),
  -- Compliment saja: HPP x jumlah saat transaksi (kosong bila HPP belum diisi).
  cost bigint check (cost >= 0),
  compliment_type_id uuid,
  compliment_type_name text,
  reason text not null check (btrim(reason) <> '' and char_length(reason) <= 140),
  given_by uuid not null references auth.users (id),
  approval text not null check (approval in ('own', 'limit', 'pin')),
  approved_by uuid references auth.users (id),
  approved_by_name text,
  approved_at timestamptz,
  -- Penjualan susulan yang persetujuannya tidak lagi sah saat terkirim.
  approval_valid boolean not null default true,
  foreign key (business_id, order_id) references public.orders (business_id, id),
  foreign key (business_id, order_item_id) references public.order_items (business_id, id),
  foreign key (business_id, compliment_type_id) references public.compliment_types (business_id, id),
  foreign key (business_id, outlet_id) references public.outlets (business_id, id),
  check ((kind = 'discount') = (mode is not null and value is not null)),
  check ((kind = 'compliment') = (compliment_type_id is not null and compliment_type_name is not null and order_item_id is not null)),
  check (approval = 'pin' or approved_by is null),
  check (approval <> 'pin' or approved_by is not null or not approval_valid)
);
create index on public.sale_adjustments (order_id);

alter table public.sale_adjustments enable row level security;
grant select on public.sale_adjustments to authenticated;
create policy read on public.sale_adjustments for select to authenticated using (app.can_view_sales(business_id, outlet_id));

-- ---------------------------------------------------------------------------
-- Fungsi bantu.
-- ---------------------------------------------------------------------------

-- Nama untuk dicatat: nama profil, atau email.
create function app.user_label(target_user uuid)
returns text language sql stable security definer set search_path = '' as $$
  select coalesce(nullif(btrim(p.full_name), ''), u.email, '')
  from auth.users u left join public.profiles p on p.user_id = u.id
  where u.id = target_user
$$;

-- Rupiah diskon dari isian kasir; persen dibulatkan ke bawah. Null bila isian tidak sah.
create function app.discount_amount(base bigint, discount jsonb)
returns bigint language plpgsql immutable set search_path = '' as $$
declare
  v bigint;
begin
  begin
    v := (discount ->> 'value')::bigint;
  exception when others then
    return null;
  end;
  if v is null or v <= 0 then
    return null;
  end if;
  if discount ->> 'mode' = 'percent' then
    if v > 10000 then return null; end if;
    return floor(base::numeric * v / 10000)::bigint;
  elsif discount ->> 'mode' = 'amount' then
    return v;
  end if;
  return null;
end
$$;

-- Periksa persetujuan diskon atau compliment.
-- approval: { by: 'own' | 'limit' | 'pin', approver_id?, approved_at? }
create function app.check_approval(
  target_business uuid, target_outlet uuid, acting uuid, target_permission public.permission_code,
  approval jsonb, within_limit boolean, default_at timestamptz,
  out ok boolean, out via text, out approver uuid, out approved_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  via := approval ->> 'by';
  ok := false;
  approver := null;
  approved_at := null;
  if via = 'own' then
    ok := app.can_approve(target_business, target_outlet, acting, target_permission);
    approver := acting;
    approved_at := default_at;
  elsif via = 'limit' then
    ok := target_permission = 'give_discount' and within_limit;
  elsif via = 'pin' then
    begin
      approver := (approval ->> 'approver_id')::uuid;
      approved_at := coalesce((approval ->> 'approved_at')::timestamptz, default_at);
    exception when others then
      approver := null;
    end;
    ok := approver is not null and app.can_approve(target_business, target_outlet, approver, target_permission);
  else
    via := null;
  end if;
end
$$;

-- ---------------------------------------------------------------------------
-- Catat penjualan, dengan diskon dan compliment.
--
-- Tambahan pada sale: order_discount?: { mode, value, reason, approval },
--   items[].discount?: { mode, value, reason, approval },
--   items[].compliment?: { type_id, reason, approval },
--   charges.discount_free_bps (untuk penjualan susulan).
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
  acting := app.acting_user(d.business_id, d.outlet_id, cashier);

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
  charges := sale -> 'charges';
  if late and jsonb_typeof(charges) = 'object' then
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
  end if;

  insert into public.orders (id, business_id, outlet_id, business_day_id, shift_id, device_id, order_type, channel_id,
      channel_order_ref, queue_number, tax_bps, tax_included, service_bps, service_included, service_taxable,
      cash_rounding_step, ordered_at, created_by, sent_by, offline)
    values (sale_id, d.business_id, d.outlet_id, sh.business_day_id, sh.id, d.id, otype, chan_id,
      ref, queue, eff_tax_bps, eff_tax_included, eff_service_bps, eff_service_included, eff_service_taxable,
      eff_step, ordered, acting, auth.uid(), late);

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
        unit_price, modifiers_price, line_total, note, unit_cost)
      values (d.business_id, sale_id, line, mi.id, mi.name, mi.category_name, line_qty, unit, 0, unit * line_qty, note, mi.cost)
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
      gross, discount, net, service, tax, total, cash_rounding, paid_at)
    values (d.business_id, sale_id, sh.business_day_id, d.id, rseq,
      outlet.code || '-K' || d.number || '-' || to_char(sh.business_date, 'YYMMDD') || '-' || lpad(rseq::text, 4, '0'),
      gross, discount_total, t.net, t.service, t.tax, t.total, cash_due - remainder, ordered)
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
  update public.devices set last_seen_at = now() where id = d.id;
  return app.sale_result(sale_id) || jsonb_build_object('repeated', false, 'price_mismatch', mismatch, 'approval_issue', issue);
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
  public.record_sale(text, jsonb), public.next_sale_numbers(text),
  public.set_my_pin(uuid, text, text, int), public.remove_my_pin(uuid), public.device_approvers(text)
  to authenticated;
