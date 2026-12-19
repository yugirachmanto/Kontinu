-- Tahap I2 (docs/instruksi-pos-v3.md): BoM berversi dan HPP.
--
-- - item_prices: harga awal per item per usaha, diketik per satuan (stok atau beli) dan disimpan
--   juga per satuan stok. Berubah = baris baru dengan tanggal mulai berlaku. Selama Procurement
--   belum ada, harga inilah yang dipakai HPP; Moving Average per outlet menyusul.
-- - boms: versi BoM per menu (jenis Produksi, Siap Jual, Paket) atau per pilihan tambahan.
--   Draf bisa diubah; versi Disetujui tetap dan berlaku mulai tanggalnya (hari ini atau nanti).
-- - bom_lines: menambah item (takaran dalam satuan stok), menambah menu komponen (Paket), atau
--   mengganti item (pilihan tambahan: Oat Milk menggantikan Susu Segar dengan rasio).
-- - businesses.indirect_cost_bps: biaya tidak langsung (bawaan 10 persen, boleh 0).
-- - HPP dihitung saat Settlement untuk setiap baris penjualan hari itu: takaran BoM yang berlaku
--   di tanggal bisnis dikali harga bahan di tanggal itu, ditambah biaya tidak langsung.
--   Baris tanpa BoM atau dengan bahan tanpa harga tetap tanpa HPP (hitung belakangan di I3).

-- ---------------------------------------------------------------------------
-- 1) Biaya tidak langsung per usaha
-- ---------------------------------------------------------------------------

alter table public.businesses
  add column indirect_cost_bps integer not null default 1000 check (indirect_cost_bps between 0 and 10000);
comment on column public.businesses.indirect_cost_bps is 'Biaya tidak langsung HPP dalam basis poin (1000 = 10 persen), tahap I2';

alter table public.order_items
  add column unit_direct_cost bigint check (unit_direct_cost >= 0);
comment on column public.order_items.unit_direct_cost is 'Biaya bahan langsung per unit dari BoM saat Settlement (tanpa biaya tidak langsung), tahap I2';

-- ---------------------------------------------------------------------------
-- 2) Tabel
-- ---------------------------------------------------------------------------

create table public.item_prices (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null,
  item_id uuid not null,
  valid_from date not null,
  -- Satuan dan harga seperti yang diketik; isi satuan itu (dalam satuan stok) pada tanggal berlaku.
  uom_id uuid not null,
  uom_price numeric(16, 2) not null check (uom_price > 0 and uom_price < 1e12),
  factor numeric(14, 4) not null check (factor > 0),
  unit_price numeric(20, 6) generated always as (uom_price / factor) stored,
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid() references auth.users (id),
  unique (item_id, valid_from),
  foreign key (business_id, item_id) references public.items (business_id, id) on delete cascade,
  foreign key (business_id, uom_id) references public.uoms (business_id, id)
);
create index on public.item_prices (business_id);
comment on table public.item_prices is 'Harga awal item per usaha dengan tanggal mulai berlaku; unit_price per satuan stok (tahap I2)';

create table public.boms (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null,
  -- Tepat satu: BoM menu atau BoM pilihan tambahan.
  menu_item_id uuid,
  modifier_id uuid,
  -- Menu saja: produced = Produksi, ready = Siap Jual (RTD), bundle = Paket.
  kind text check (kind in ('produced', 'ready', 'bundle')),
  version integer not null check (version > 0),
  status text not null default 'draft' check (status in ('draft', 'approved')),
  valid_from date,
  note text check (char_length(note) <= 200),
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid() references auth.users (id),
  updated_at timestamptz not null default now(),
  approved_at timestamptz,
  approved_by uuid references auth.users (id),
  unique (business_id, id),
  check (num_nonnulls(menu_item_id, modifier_id) = 1),
  check ((menu_item_id is null) = (kind is null)),
  check (status = 'draft' or (valid_from is not null and approved_at is not null)),
  foreign key (business_id, menu_item_id) references public.menu_items (business_id, id),
  foreign key (business_id, modifier_id) references public.modifiers (business_id, id)
);
create unique index boms_version on public.boms (coalesce(menu_item_id, modifier_id), version);
create unique index boms_one_draft on public.boms (coalesce(menu_item_id, modifier_id)) where status = 'draft';
create index on public.boms (business_id);
create index on public.boms (menu_item_id, valid_from) where status = 'approved';
create index on public.boms (modifier_id, valid_from) where status = 'approved';
comment on table public.boms is 'Versi BoM per menu atau pilihan tambahan; hanya versi Disetujui yang dipakai (tahap I2)';

create table public.bom_lines (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null,
  bom_id uuid not null,
  position integer not null default 0,
  -- add: tambah item_id atau component_menu_id sebanyak qty.
  -- swap: ganti from_item_id dengan item_id (kosong = dihilangkan), jumlah = jumlah lama x ratio.
  action text not null default 'add' check (action in ('add', 'swap')),
  item_id uuid,
  component_menu_id uuid,
  qty numeric(14, 4) check (qty > 0 and qty < 1e9),
  from_item_id uuid,
  ratio numeric(10, 4) check (ratio >= 0 and ratio <= 1000),
  check (
    (action = 'add' and num_nonnulls(item_id, component_menu_id) = 1 and qty is not null and from_item_id is null and ratio is null)
    or (action = 'swap' and from_item_id is not null and component_menu_id is null and qty is null and ratio is not null)
  ),
  foreign key (business_id, bom_id) references public.boms (business_id, id) on delete cascade,
  foreign key (business_id, item_id) references public.items (business_id, id),
  foreign key (business_id, from_item_id) references public.items (business_id, id),
  foreign key (business_id, component_menu_id) references public.menu_items (business_id, id)
);
create index on public.bom_lines (bom_id, position);
create index on public.bom_lines (business_id);
comment on table public.bom_lines is 'Baris BoM: takaran item dalam satuan stok, menu komponen Paket, atau ganti bahan (tahap I2)';

-- ---------------------------------------------------------------------------
-- 3) Hak akses. Resep dan harga hanya untuk yang mengurus item atau melihat pendapatan
--    (pemilik dan manager bawaannya); kasir tidak melihat harga bahan. Perubahan lewat fungsi.
-- ---------------------------------------------------------------------------

create function app.can_view_costs(target_business uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select app.has_product(target_business, 'purchasing_inventory')
    and (app.has_permission(target_business, 'manage_items') or app.has_permission(target_business, 'view_revenue'))
$$;

alter table public.item_prices enable row level security;
alter table public.boms enable row level security;
alter table public.bom_lines enable row level security;

grant select on public.item_prices, public.boms, public.bom_lines to authenticated;

create policy read on public.item_prices for select to authenticated using (app.can_view_costs(business_id));
create policy read on public.boms for select to authenticated using (app.can_view_costs(business_id));
create policy read on public.bom_lines for select to authenticated using (app.can_view_costs(business_id));

create trigger audit after insert or update or delete on public.item_prices
  for each row execute function app.write_audit();
create trigger audit after insert or update or delete on public.boms
  for each row execute function app.write_audit();
create trigger audit after insert or update or delete on public.bom_lines
  for each row execute function app.write_audit();

-- ---------------------------------------------------------------------------
-- 4) Harga awal dan biaya tidak langsung
-- ---------------------------------------------------------------------------

-- Harga awal per satuan yang dipilih (satuan stok atau satuan beli item). Tanggal hari ini atau
-- nanti; tanggal yang sama ditimpa.
create function public.set_item_price(target_item uuid, target_uom uuid, price numeric, starts date)
returns void language plpgsql security definer set search_path = '' as $$
declare
  it public.items;
  f numeric;
begin
  select * into it from public.items where id = target_item;
  if it.id is null or not app.has_permission(it.business_id, 'manage_items')
      or not app.has_product(it.business_id, 'purchasing_inventory') then
    raise exception 'Tidak ada izin Kelola Item Master, atau Inventory tidak aktif.' using errcode = '42501';
  end if;
  if price is null or price <= 0 or price >= 1e12 then
    raise exception 'Isi harga lebih dari nol.';
  end if;
  if starts is null or starts < app.today() then
    raise exception 'Harga awal berlaku mulai hari ini atau nanti, tidak bisa mundur.';
  end if;
  f := app.purchase_factor(target_item, target_uom, starts);
  if f is null then
    raise exception 'Satuan ini bukan satuan stok atau satuan beli item % pada tanggal itu.', it.code;
  end if;
  insert into public.item_prices (business_id, item_id, valid_from, uom_id, uom_price, factor)
    values (it.business_id, it.id, starts, target_uom, round(price, 2), f)
    on conflict (item_id, valid_from) do update
      set uom_id = excluded.uom_id, uom_price = excluded.uom_price, factor = excluded.factor,
        created_at = now(), created_by = auth.uid();
end
$$;

create function public.set_indirect_cost(target_business uuid, bps integer)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not app.has_role(target_business, array['owner']::public.member_role[])
      or not app.has_product(target_business, 'purchasing_inventory') then
    raise exception 'Hanya pemilik usaha yang bisa mengubah biaya tidak langsung, dan Inventory harus aktif.' using errcode = '42501';
  end if;
  if bps is null or bps < 0 or bps > 10000 then
    raise exception 'Biaya tidak langsung 0 sampai 100 persen.';
  end if;
  update public.businesses set indirect_cost_bps = bps where id = target_business;
end
$$;

-- ---------------------------------------------------------------------------
-- 5) Menyimpan dan menyetujui BoM
--
-- save_bom_draft(target_business, payload):
--   payload: { menu_item_id | modifier_id, kind (menu saja), note,
--              lines: [{ action: 'add', item_id | component_menu_id, qty }
--                      | { action: 'swap', from_item_id, item_id (boleh kosong), ratio }] }
--   Membuat draf (versi berikutnya) bila belum ada, lalu mengganti semua barisnya.
-- ---------------------------------------------------------------------------

create function public.save_bom_draft(target_business uuid, payload jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  menu uuid := nullif(payload ->> 'menu_item_id', '')::uuid;
  modifier uuid := nullif(payload ->> 'modifier_id', '')::uuid;
  bom_kind text := nullif(payload ->> 'kind', '');
  draft public.boms;
  x jsonb;
  pos integer := 0;
  n integer;
  item_ref uuid;
  from_ref uuid;
  comp_ref uuid;
  amount numeric;
  seen uuid[] := '{}';
begin
  if not (app.has_permission(target_business, 'manage_items') and app.has_product(target_business, 'purchasing_inventory')) then
    raise exception 'Tidak ada izin Kelola Item Master, atau Inventory tidak aktif.' using errcode = '42501';
  end if;
  if num_nonnulls(menu, modifier) <> 1 then
    raise exception 'Pilih menu atau pilihan tambahan.';
  end if;
  if menu is not null and not exists (select 1 from public.menu_items m where m.id = menu and m.business_id = target_business) then
    raise exception 'Menu tidak ditemukan.';
  end if;
  if modifier is not null and not exists (select 1 from public.modifiers m where m.id = modifier and m.business_id = target_business) then
    raise exception 'Pilihan tambahan tidak ditemukan.';
  end if;
  if menu is not null and (bom_kind is null or bom_kind not in ('produced', 'ready', 'bundle')) then
    raise exception 'Pilih jenis menu: Produksi, Siap Jual, atau Paket.';
  end if;
  if modifier is not null then
    bom_kind := null;
  end if;
  if jsonb_typeof(payload -> 'lines') <> 'array' then
    raise exception 'Isi BoM tidak dikenal.';
  end if;
  n := jsonb_array_length(payload -> 'lines');
  if n > 100 then
    raise exception 'BoM berisi paling banyak 100 baris.';
  end if;

  select * into draft from public.boms b
    where coalesce(b.menu_item_id, b.modifier_id) = coalesce(menu, modifier) and b.status = 'draft';
  if draft.id is null then
    insert into public.boms (business_id, menu_item_id, modifier_id, kind, version, note)
      values (target_business, menu, modifier, bom_kind,
        coalesce((select max(version) from public.boms b where coalesce(b.menu_item_id, b.modifier_id) = coalesce(menu, modifier)), 0) + 1,
        nullif(btrim(payload ->> 'note'), ''))
      returning * into draft;
  else
    update public.boms set kind = bom_kind, note = nullif(btrim(payload ->> 'note'), ''), updated_at = now()
      where id = draft.id returning * into draft;
    delete from public.bom_lines where bom_id = draft.id;
  end if;

  for x in select * from jsonb_array_elements(payload -> 'lines') loop
    pos := pos + 1;
    item_ref := nullif(x ->> 'item_id', '')::uuid;
    from_ref := nullif(x ->> 'from_item_id', '')::uuid;
    comp_ref := nullif(x ->> 'component_menu_id', '')::uuid;
    if coalesce(x ->> 'action', 'add') = 'add' then
      amount := nullif(x ->> 'qty', '')::numeric;
      if amount is null or amount <= 0 then
        raise exception 'Baris %: isi takaran lebih dari nol.', pos;
      end if;
      if comp_ref is not null then
        if bom_kind is distinct from 'bundle' then
          raise exception 'Baris %: menu komponen hanya untuk jenis Paket.', pos;
        end if;
        if comp_ref = menu then
          raise exception 'Baris %: Paket tidak bisa berisi dirinya sendiri.', pos;
        end if;
        if comp_ref = any (seen) then
          raise exception 'Baris %: menu komponen tercatat dua kali. Gabungkan jumlahnya.', pos;
        end if;
        seen := seen || comp_ref;
        insert into public.bom_lines (business_id, bom_id, position, action, component_menu_id, qty)
          values (target_business, draft.id, pos, 'add', comp_ref, amount);
      else
        if item_ref is null then
          raise exception 'Baris %: pilih item.', pos;
        end if;
        if item_ref = any (seen) then
          raise exception 'Baris %: item tercatat dua kali. Gabungkan takarannya.', pos;
        end if;
        seen := seen || item_ref;
        insert into public.bom_lines (business_id, bom_id, position, action, item_id, qty)
          values (target_business, draft.id, pos, 'add', item_ref, amount);
      end if;
    elsif x ->> 'action' = 'swap' then
      if modifier is null then
        raise exception 'Baris %: ganti bahan hanya untuk pilihan tambahan.', pos;
      end if;
      if from_ref is null then
        raise exception 'Baris %: pilih item yang diganti.', pos;
      end if;
      amount := coalesce(nullif(x ->> 'ratio', '')::numeric, 1);
      if amount < 0 then
        raise exception 'Baris %: rasio tidak boleh minus.', pos;
      end if;
      insert into public.bom_lines (business_id, bom_id, position, action, from_item_id, item_id, ratio)
        values (target_business, draft.id, pos, 'swap', from_ref, item_ref, amount);
    else
      raise exception 'Baris %: jenis baris tidak dikenal.', pos;
    end if;
  end loop;

  -- Item baru di BoM harus aktif.
  if exists (
    select 1 from public.bom_lines l join public.items i on i.id in (l.item_id, l.from_item_id)
    where l.bom_id = draft.id and not i.active
  ) then
    raise exception 'Ada item nonaktif di BoM. Aktifkan itemnya atau pilih item lain.';
  end if;
  return draft.id;
end
$$;

create function public.discard_bom_draft(target_bom uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  b public.boms;
begin
  select * into b from public.boms where id = target_bom;
  if b.id is null or not (app.has_permission(b.business_id, 'manage_items') and app.has_product(b.business_id, 'purchasing_inventory')) then
    raise exception 'Tidak ada izin Kelola Item Master, atau Inventory tidak aktif.' using errcode = '42501';
  end if;
  if b.status <> 'draft' then
    raise exception 'Versi yang sudah disetujui tidak bisa dihapus.';
  end if;
  delete from public.boms where id = b.id;
end
$$;

-- Setujui draf: pemilik atau manager. Berlaku mulai hari ini atau nanti (tanggal mundur di I3).
create function public.approve_bom(target_bom uuid, starts date)
returns void language plpgsql security definer set search_path = '' as $$
declare
  b public.boms;
  n integer;
begin
  select * into b from public.boms where id = target_bom for update;
  if b.id is null or not app.has_role(b.business_id, array['owner', 'manager']::public.member_role[])
      or not app.has_permission(b.business_id, 'manage_items') or not app.has_product(b.business_id, 'purchasing_inventory') then
    raise exception 'Hanya pemilik atau manager dengan izin Kelola Item Master yang bisa menyetujui BoM.' using errcode = '42501';
  end if;
  if b.status <> 'draft' then
    raise exception 'Versi ini sudah disetujui.';
  end if;
  if starts is null or starts < app.today() then
    raise exception 'BoM berlaku mulai hari ini atau nanti.';
  end if;
  select count(*) into n from public.bom_lines where bom_id = b.id;
  if n = 0 then
    raise exception 'BoM masih kosong. Tambah bahan dulu.';
  end if;
  if b.kind = 'ready' and (n <> 1 or exists (select 1 from public.bom_lines where bom_id = b.id and item_id is null)) then
    raise exception 'Menu Siap Jual berisi tepat satu item, misalnya 1 PCS air mineral.';
  end if;
  if b.kind in ('produced', 'ready') and exists (select 1 from public.bom_lines where bom_id = b.id and component_menu_id is not null) then
    raise exception 'Menu komponen hanya untuk jenis Paket.';
  end if;
  -- Paket tidak berisi Paket lain, dan menu yang menjadi komponen Paket tidak bisa menjadi Paket.
  if b.kind = 'bundle' and exists (
    select 1 from public.bom_lines l
    where l.bom_id = b.id and l.component_menu_id is not null
      and (select x.kind from public.boms x where x.menu_item_id = l.component_menu_id order by x.version desc limit 1) = 'bundle'
  ) then
    raise exception 'Paket tidak bisa berisi Paket lain.';
  end if;
  if b.kind = 'bundle' and exists (
    select 1 from public.bom_lines l join public.boms x on x.id = l.bom_id
    where l.component_menu_id = b.menu_item_id
  ) then
    raise exception 'Menu ini menjadi komponen Paket lain, jadi tidak bisa berjenis Paket.';
  end if;
  update public.boms set status = 'approved', valid_from = starts, approved_at = now(), approved_by = auth.uid(), updated_at = now()
    where id = b.id;
end
$$;

-- ---------------------------------------------------------------------------
-- 6) Perhitungan: pemakaian bahan dan HPP
-- ---------------------------------------------------------------------------

-- Versi BoM yang berlaku pada tanggal itu; yang disetujui belakangan menang bila tanggalnya sama.
create function app.bom_at(target_menu uuid, target_modifier uuid, at date)
returns uuid language sql stable security definer set search_path = '' as $$
  select b.id from public.boms b
  where b.status = 'approved' and b.valid_from <= at
    and ((target_menu is not null and b.menu_item_id = target_menu) or (target_modifier is not null and b.modifier_id = target_modifier))
  order by b.valid_from desc, b.version desc
  limit 1
$$;

-- Pemakaian bahan satu porsi menu: {item_id: qty dalam satuan stok}. Kosong (null) bila menu atau
-- salah satu komponennya belum punya BoM yang berlaku.
create function app.menu_usage(target_menu uuid, at date, depth integer default 0)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  bom uuid := app.bom_at(target_menu, null, at);
  usage jsonb := '{}'::jsonb;
  l record;
  sub jsonb;
  k text;
  v numeric;
begin
  if bom is null or depth > 1 then
    return null;
  end if;
  for l in select * from public.bom_lines where bom_id = bom and action = 'add' order by position loop
    if l.component_menu_id is not null then
      sub := app.menu_usage(l.component_menu_id, at, depth + 1);
      if sub is null then
        return null;
      end if;
      for k, v in select key, value::numeric from jsonb_each_text(sub) loop
        usage := jsonb_set(usage, array[k], to_jsonb(coalesce((usage ->> k)::numeric, 0) + v * l.qty));
      end loop;
    else
      k := l.item_id::text;
      usage := jsonb_set(usage, array[k], to_jsonb(coalesce((usage ->> k)::numeric, 0) + l.qty));
    end if;
  end loop;
  return usage;
end
$$;

-- Terapkan BoM pilihan tambahan (urut sesuai daftar): tambah item, atau ganti item dengan rasio.
create function app.apply_modifier_usage(usage jsonb, modifier_ids uuid[], at date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  m uuid;
  bom uuid;
  l record;
  k text;
  q numeric;
begin
  if usage is null then
    return null;
  end if;
  foreach m in array coalesce(modifier_ids, '{}'::uuid[]) loop
    bom := app.bom_at(null, m, at);
    continue when bom is null;
    for l in select * from public.bom_lines where bom_id = bom order by position loop
      if l.action = 'add' then
        k := l.item_id::text;
        usage := jsonb_set(usage, array[k], to_jsonb(coalesce((usage ->> k)::numeric, 0) + l.qty));
      else
        q := (usage ->> l.from_item_id::text)::numeric;
        continue when q is null;
        usage := usage - l.from_item_id::text;
        if l.item_id is not null and l.ratio > 0 then
          k := l.item_id::text;
          usage := jsonb_set(usage, array[k], to_jsonb(coalesce((usage ->> k)::numeric, 0) + q * l.ratio));
        end if;
      end if;
    end loop;
  end loop;
  return usage;
end
$$;

-- Harga awal per satuan stok yang berlaku pada tanggal itu.
create function app.item_unit_price(target_item uuid, at date)
returns numeric language sql stable security definer set search_path = '' as $$
  select p.unit_price from public.item_prices p
  where p.item_id = target_item and p.valid_from <= at
  order by p.valid_from desc limit 1
$$;

-- Biaya bahan langsung satu porsi: {direct, reason}. reason 'no_bom' bila belum ada BoM yang
-- berlaku, 'no_price' bila ada bahan tanpa harga; direct kosong pada keduanya.
create function app.line_direct_cost(target_menu uuid, modifier_ids uuid[], at date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  usage jsonb := app.apply_modifier_usage(app.menu_usage(target_menu, at), modifier_ids, at);
  total numeric := 0;
  k text;
  v numeric;
  price numeric;
begin
  if usage is null then
    return jsonb_build_object('direct', null, 'reason', 'no_bom');
  end if;
  for k, v in select key, value::numeric from jsonb_each_text(usage) loop
    price := app.item_unit_price(k::uuid, at);
    if price is null then
      return jsonb_build_object('direct', null, 'reason', 'no_price');
    end if;
    total := total + v * price;
  end loop;
  return jsonb_build_object('direct', total, 'reason', null);
end
$$;

-- HPP semua baris penjualan satu hari bisnis (dipanggil saat Settlement). Hari yang dibuka ulang
-- dan di-Settlement lagi dihitung ulang (periode masih terbuka).
create function app.cost_day(target_day uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  bd record;
  r record;
  direct numeric;
begin
  select d.id, d.business_id, d.business_date, b.indirect_cost_bps into bd
    from public.business_days d join public.businesses b on b.id = d.business_id where d.id = target_day;
  if bd.id is null or not exists (
    select 1 from public.subscriptions s
    where s.business_id = bd.business_id and s.product = 'purchasing_inventory'
      and (s.active_until is null or s.active_until >= app.today())
  ) then
    return;
  end if;
  for r in
    select oi.id, oi.menu_item_id,
      array(select m.modifier_id from public.order_item_modifiers m where m.order_item_id = oi.id order by m.modifier_id) as mods
    from public.order_items oi join public.orders o on o.id = oi.order_id
    where o.business_day_id = target_day and exists (select 1 from public.bills b where b.order_id = o.id)
  loop
    direct := (app.line_direct_cost(r.menu_item_id, r.mods, bd.business_date) ->> 'direct')::numeric;
    update public.order_items
      set unit_direct_cost = round(direct)::bigint,
        unit_cost = round(direct * (10000 + bd.indirect_cost_bps) / 10000)::bigint
      where id = r.id;
  end loop;
  -- Biaya compliment mengikuti HPP barisnya.
  update public.sale_adjustments sa set cost = oi.unit_cost * oi.qty
    from public.order_items oi join public.orders o on o.id = oi.order_id
    where sa.kind = 'compliment' and sa.order_item_id = oi.id and o.business_day_id = target_day;
end
$$;

-- Settlement: hitung HPP hari itu dulu, lalu fungsi Settlement yang sudah ada (foto serah terima).
alter function public.settle_day(uuid, text, boolean) set schema app;
alter function app.settle_day(uuid, text, boolean) rename to settle_day_photo;

create function public.settle_day(target_day uuid, cash_note text, confirm_unknown boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  bd record;
begin
  select id, business_id, outlet_id into bd from public.business_days where id = target_day;
  if bd.id is not null and auth.uid() is not null and app.can_close_day(bd.business_id, bd.outlet_id)
      and app.has_product(bd.business_id, 'purchasing_inventory') then
    perform app.cost_day(bd.id);
  end if;
  -- Pemeriksaan dan pesan lengkap tetap di fungsi lama; bila gagal, HPP di atas ikut dibatalkan.
  return app.settle_day_photo(target_day, cash_note, confirm_unknown);
end
$$;

-- Cek HPP di Settlement: baris yang belum bisa diberi HPP, per menu, dengan alasannya.
create or replace function public.day_cost_gaps(target_day uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  bd record;
begin
  select id, business_id, outlet_id, business_date into bd from public.business_days where id = target_day;
  if bd.id is null or not app.can_close_day(bd.business_id, bd.outlet_id) then
    raise exception 'Anda tidak punya izin Settlement di outlet ini, atau langganan POS tidak aktif.';
  end if;
  if not app.has_product(bd.business_id, 'purchasing_inventory') then
    return jsonb_build_object('lines', 0, 'lines_without_cost', 0, 'items', '[]'::jsonb);
  end if;
  return (
    with l as (
      select oi.menu_item_id, oi.name, oi.qty - oi.voided_qty as qty,
        (oi.unit_price + oi.modifiers_price) * (oi.qty - oi.voided_qty) as amount,
        array(select m.modifier_id from public.order_item_modifiers m where m.order_item_id = oi.id order by m.modifier_id) as mods
      from public.order_items oi join public.orders o on o.id = oi.order_id
      where o.business_day_id = target_day and oi.qty > oi.voided_qty
        and exists (select 1 from public.bills b where b.order_id = o.id)
    ),
    kinds as (
      select distinct menu_item_id, mods from l
    ),
    costed as (
      select k.menu_item_id, k.mods, app.line_direct_cost(k.menu_item_id, k.mods, bd.business_date) ->> 'reason' as reason
      from kinds k
    ),
    gaps as (
      select l.*, c.reason from l join costed c on c.menu_item_id = l.menu_item_id and c.mods = l.mods
      where c.reason is not null
    )
    select jsonb_build_object(
      'lines', (select count(*) from l),
      'lines_without_cost', (select count(*) from gaps),
      'items', coalesce((
        select jsonb_agg(jsonb_build_object('menu_item_id', menu_item_id, 'name', name, 'qty', qty, 'amount', amount, 'reason', reason)
            order by amount desc, name)
        from (select menu_item_id, min(name) as name, sum(qty) as qty, sum(amount) as amount,
                case when bool_or(reason = 'no_bom') then 'no_bom' else 'no_price' end as reason
              from gaps group by menu_item_id) g
      ), '[]'::jsonb)
    )
  );
end $$;

-- Ringkasan BoM untuk layar BoM dan Daftar Menu: per menu dan per pilihan tambahan, versi yang
-- berlaku hari ini, draf, dan biaya bahan langsung hari ini (tanpa pilihan tambahan).
create function public.bom_overview(target_business uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  today date := app.today();
begin
  if not (app.can_view_costs(target_business)
      or (app.has_product(target_business, 'purchasing_inventory') and app.has_permission(target_business, 'manage_menu'))) then
    raise exception 'Anda tidak punya izin melihat BoM.' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'indirect_cost_bps', (select indirect_cost_bps from public.businesses where id = target_business),
    'menus', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', m.id, 'name', m.name, 'active', m.active, 'category_id', m.category_id,
          'kind', coalesce(cur.kind, last.kind), 'version', cur.version, 'valid_from', cur.valid_from,
          'draft_id', dr.id, 'next_valid_from', nxt.valid_from,
          -- Biaya hanya untuk yang boleh melihat harga; pemegang Ubah Menu saja melihat status BoM tanpa angka.
          'cost', case when app.can_view_costs(target_business) then app.line_direct_cost(m.id, '{}', today) end) order by m.name)
      from public.menu_items m
      left join public.boms cur on cur.id = app.bom_at(m.id, null, today)
      left join lateral (select x.kind from public.boms x where x.menu_item_id = m.id order by x.version desc limit 1) last on true
      left join public.boms dr on dr.menu_item_id = m.id and dr.status = 'draft'
      left join lateral (
        select x.valid_from from public.boms x
        where x.menu_item_id = m.id and x.status = 'approved' and x.valid_from > today order by x.valid_from limit 1
      ) nxt on true
      where m.business_id = target_business
    ), '[]'::jsonb),
    'modifiers', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', md.id, 'name', md.name, 'group_name', g.name, 'active', md.active and g.active,
          'version', cur.version, 'valid_from', cur.valid_from, 'draft_id', dr.id) order by g.name, md.position, md.name)
      from public.modifiers md
      join public.modifier_groups g on g.id = md.group_id
      left join public.boms cur on cur.id = app.bom_at(null, md.id, today)
      left join public.boms dr on dr.modifier_id = md.id and dr.status = 'draft'
      where md.business_id = target_business
    ), '[]'::jsonb)
  );
end
$$;

-- ---------------------------------------------------------------------------
-- 7) Hak fungsi
-- ---------------------------------------------------------------------------

revoke all on function app.can_view_costs(uuid), app.bom_at(uuid, uuid, date), app.menu_usage(uuid, date, integer),
  app.apply_modifier_usage(jsonb, uuid[], date), app.item_unit_price(uuid, date), app.line_direct_cost(uuid, uuid[], date),
  app.cost_day(uuid), app.settle_day_photo(uuid, text, boolean)
  from public, anon, authenticated;
-- can_view_costs dipakai kebijakan RLS.
grant execute on function app.can_view_costs(uuid) to authenticated;

revoke all on function public.set_item_price(uuid, uuid, numeric, date), public.set_indirect_cost(uuid, integer),
  public.save_bom_draft(uuid, jsonb), public.discard_bom_draft(uuid), public.approve_bom(uuid, date),
  public.settle_day(uuid, text, boolean), public.bom_overview(uuid)
  from public, anon;
grant execute on function public.set_item_price(uuid, uuid, numeric, date), public.set_indirect_cost(uuid, integer),
  public.save_bom_draft(uuid, jsonb), public.discard_bom_draft(uuid), public.approve_bom(uuid, date),
  public.settle_day(uuid, text, boolean), public.bom_overview(uuid)
  to authenticated;
