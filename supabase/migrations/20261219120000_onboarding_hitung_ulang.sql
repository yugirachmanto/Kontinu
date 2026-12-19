-- Tahap I3a: onboarding Inventory, BoM dan harga bertanggal mundur, impor Excel, Hitung Ulang HPP.
--
-- - Tanggal mundur untuk harga awal dan BoM: paling awal hari pertama data penjualan usaha, dan tidak
--   masuk periode yang sudah dikunci. Aturan kunci sementara (sampai Bulan Final di tahap A2): bulan
--   sebelumnya dikunci pada tanggal 4 bulan berikutnya.
-- - Versi mundur tidak mengubah HPP yang sudah tercatat. Hitung Ulang HPP (pemilik) mengisi baris
--   Settlement yang HPP-nya masih kosong; "timpa semua" juga menghitung ulang baris yang sudah ada.
-- - Tiap hitung ulang tercatat di cost_recalcs, dan ringkasan Settlement hari itu disegarkan.
-- - Impor Harga Awal dan BoM (draf), setujui semua draf sekaligus, dan ringkasan untuk layar onboarding.

-- Awal periode yang masih terbuka: bulan lalu dikunci tanggal 4 (sementara, sampai tahap A2).
create function app.cost_lock_from(target_business uuid)
returns date language sql stable security definer set search_path = '' as $$
  select date_trunc('month', app.business_today(target_business) - 3)::date
$$;

-- Tanggal paling awal untuk BoM, harga awal, dan hitung ulang: hari pertama data penjualan usaha,
-- dan tidak sebelum awal periode terbuka. Belum ada penjualan: hari ini.
create function app.cost_floor(target_business uuid)
returns date language sql stable security definer set search_path = '' as $$
  select least(
    app.business_today(target_business),
    greatest(
      app.cost_lock_from(target_business),
      coalesce((select min(d.business_date) from public.business_days d where d.business_id = target_business), app.business_today(target_business))
    )
  )
$$;

-- Sama dengan versi I2b; tanggal paling awal kini app.cost_floor.
create or replace function public.set_item_price(target_item uuid, target_uom uuid, price numeric, starts date)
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
  if starts is null or starts < app.cost_floor(it.business_id) then
    raise exception 'Harga awal berlaku paling awal %. Tanggal sebelumnya sudah dikunci atau belum ada data usaha.',
      to_char(app.cost_floor(it.business_id), 'DD-MM-YYYY');
  end if;
  f := app.purchase_factor(target_item, target_uom, starts);
  -- Tanggal mundur sebelum satuan beli tercatat: pakai isi pertama yang tercatat.
  if f is null then
    select p.factor into f from public.item_purchase_uoms p
      where p.item_id = target_item and p.uom_id = target_uom order by p.valid_from limit 1;
  end if;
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

create or replace function public.approve_bom(target_bom uuid, starts date)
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
  if starts is null or starts < app.cost_floor(b.business_id) then
    raise exception 'BoM berlaku paling awal %. Tanggal sebelumnya sudah dikunci atau belum ada data usaha.',
      to_char(app.cost_floor(b.business_id), 'DD-MM-YYYY');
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
-- Impor Harga Awal dan BoM (draf), dan setujui semua draf
-- ---------------------------------------------------------------------------

-- Baris: {code, uom, price, starts}. Satu kegagalan membatalkan seluruh impor.
create function public.import_prices(target_business uuid, rows jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  x jsonb;
  n integer := 0;
  item_ref uuid;
  uom_ref uuid;
  day date;
begin
  if not (app.has_permission(target_business, 'manage_items') and app.has_product(target_business, 'purchasing_inventory')) then
    raise exception 'Tidak ada izin Kelola Item Master, atau Inventory tidak aktif.' using errcode = '42501';
  end if;
  if jsonb_typeof(rows) <> 'array' or jsonb_array_length(rows) not between 1 and 2000 then
    raise exception 'Impor berisi 1 sampai 2.000 baris sekali jalan.';
  end if;
  for x in select * from jsonb_array_elements(rows) loop
    n := n + 1;
    select i.id into item_ref from public.items i
      where i.business_id = target_business and upper(i.code) = upper(btrim(x ->> 'code'));
    if item_ref is null then
      raise exception 'Baris %: kode item % tidak ditemukan.', n, coalesce(x ->> 'code', '');
    end if;
    select u.id into uom_ref from public.uoms u
      where u.business_id = target_business and upper(u.name) = upper(btrim(x ->> 'uom'));
    if uom_ref is null then
      raise exception 'Baris %: satuan % tidak ditemukan.', n, coalesce(x ->> 'uom', '');
    end if;
    day := coalesce(nullif(x ->> 'starts', '')::date, app.business_today(target_business));
    begin
      perform public.set_item_price(item_ref, uom_ref, (x ->> 'price')::numeric, day);
    exception when others then
      raise exception 'Baris % (%): %', n, x ->> 'code', sqlerrm;
    end;
  end loop;
  return jsonb_build_object('saved', n);
end
$$;

-- Menu: {menu, kind, lines: [{item, qty} atau {menu, qty}]}. Hasilnya draf BoM per menu; disetujui
-- di layar BoM atau lewat approve_all_boms.
create function public.import_boms(target_business uuid, payload jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  m jsonb;
  l jsonb;
  n integer := 0;
  menu_ref uuid;
  menu_count integer;
  item_ref uuid;
  comp_ref uuid;
  built jsonb;
  label text;
begin
  if not (app.has_permission(target_business, 'manage_items') and app.has_product(target_business, 'purchasing_inventory')) then
    raise exception 'Tidak ada izin Kelola Item Master, atau Inventory tidak aktif.' using errcode = '42501';
  end if;
  if jsonb_typeof(payload -> 'menus') <> 'array' or jsonb_array_length(payload -> 'menus') not between 1 and 500 then
    raise exception 'Impor berisi 1 sampai 500 menu sekali jalan.';
  end if;
  for m in select * from jsonb_array_elements(payload -> 'menus') loop
    n := n + 1;
    label := coalesce(m ->> 'menu', '');
    select count(*), min(mi.id::text)::uuid into menu_count, menu_ref from public.menu_items mi
      where mi.business_id = target_business and upper(btrim(mi.name)) = upper(btrim(label));
    if menu_count = 0 then
      raise exception 'Menu % tidak ditemukan.', label;
    elsif menu_count > 1 then
      raise exception 'Ada lebih dari satu menu bernama %. Samakan nama atau ubah salah satunya.', label;
    end if;
    built := '[]'::jsonb;
    for l in select * from jsonb_array_elements(coalesce(m -> 'lines', '[]'::jsonb)) loop
      if nullif(btrim(l ->> 'item'), '') is not null then
        select i.id into item_ref from public.items i
          where i.business_id = target_business and upper(i.code) = upper(btrim(l ->> 'item'));
        if item_ref is null then
          raise exception 'Menu %: kode item % tidak ditemukan.', label, l ->> 'item';
        end if;
        built := built || jsonb_build_array(jsonb_build_object('action', 'add', 'item_id', item_ref, 'qty', l -> 'qty'));
      elsif nullif(btrim(l ->> 'menu'), '') is not null then
        select mi.id into comp_ref from public.menu_items mi
          where mi.business_id = target_business and upper(btrim(mi.name)) = upper(btrim(l ->> 'menu'));
        if comp_ref is null then
          raise exception 'Menu %: menu komponen % tidak ditemukan.', label, l ->> 'menu';
        end if;
        built := built || jsonb_build_array(jsonb_build_object('action', 'add', 'component_menu_id', comp_ref, 'qty', l -> 'qty'));
      else
        raise exception 'Menu %: ada baris tanpa kode item.', label;
      end if;
    end loop;
    begin
      perform public.save_bom_draft(target_business, jsonb_build_object(
        'menu_item_id', menu_ref, 'kind', coalesce(nullif(m ->> 'kind', ''), 'produced'), 'lines', built));
    exception when others then
      raise exception 'Menu %: %', label, sqlerrm;
    end;
  end loop;
  return jsonb_build_object('saved', n);
end
$$;

-- Setujui semua draf BoM menu yang bisa disetujui; sisanya dilaporkan beserta alasannya.
create function public.approve_all_boms(target_business uuid, starts date)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  b record;
  approved integer := 0;
  skipped jsonb := '[]'::jsonb;
begin
  if not (app.has_role(target_business, array['owner', 'manager']::public.member_role[])
      and app.has_permission(target_business, 'manage_items') and app.has_product(target_business, 'purchasing_inventory')) then
    raise exception 'Hanya pemilik atau manager dengan izin Kelola Item Master yang bisa menyetujui BoM.' using errcode = '42501';
  end if;
  for b in
    select x.id, coalesce(m.name, md.name) as name
    from public.boms x
    left join public.menu_items m on m.id = x.menu_item_id
    left join public.modifiers md on md.id = x.modifier_id
    where x.business_id = target_business and x.status = 'draft'
    order by coalesce(m.name, md.name)
  loop
    begin
      perform public.approve_bom(b.id, starts);
      approved := approved + 1;
    exception when others then
      skipped := skipped || jsonb_build_array(jsonb_build_object('name', b.name, 'reason', sqlerrm));
    end;
  end loop;
  return jsonb_build_object('approved', approved, 'skipped', skipped);
end
$$;

-- ---------------------------------------------------------------------------
-- Hitung Ulang HPP
-- ---------------------------------------------------------------------------

create table public.cost_recalcs (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  outlet_id uuid,
  from_date date not null,
  to_date date not null,
  overwrite boolean not null,
  lines_changed integer not null,
  cost_before numeric(18, 0) not null,
  cost_after numeric(18, 0) not null,
  days jsonb not null,
  run_at timestamptz not null default now(),
  run_by uuid default auth.uid() references auth.users (id),
  foreign key (business_id, outlet_id) references public.outlets (business_id, id)
);
create index on public.cost_recalcs (business_id, run_at desc);
comment on table public.cost_recalcs is 'Riwayat Hitung Ulang HPP: rentang, mode, jumlah baris dan HPP sebelum dan sesudah (tahap I3a)';

alter table public.cost_recalcs enable row level security;
grant select on public.cost_recalcs to authenticated;
create policy read on public.cost_recalcs for select to authenticated
  using (app.has_role(business_id, array['owner']::public.member_role[]) and app.has_product(business_id, 'purchasing_inventory'));
create trigger audit after insert or update or delete on public.cost_recalcs
  for each row execute function app.write_audit();

-- Hitung Ulang HPP untuk hari yang sudah di-Settlement (pemilik). apply = false: pratinjau.
-- Bawaan hanya mengisi baris yang HPP-nya kosong dan kini bisa dihitung; overwrite = true juga
-- menghitung ulang baris yang sudah ada (BoM dan harga yang berlaku sekarang, biaya tidak langsung
-- sekarang). Baris yang tetap tidak bisa dihitung tidak diubah. Periode terkunci ditolak.
create function public.recalc_cost(target_business uuid, target_outlet uuid, from_date date, to_date date, overwrite boolean, apply boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  floor_date date := app.cost_floor(target_business);
  bps integer;
  d record;
  r record;
  direct numeric;
  new_direct bigint;
  new_cost bigint;
  day_lines integer;
  day_open integer;
  day_changed integer;
  day_before numeric;
  day_after numeric;
  per_day jsonb := '[]'::jsonb;
  tot_changed integer := 0;
  tot_open integer := 0;
  tot_before numeric := 0;
  tot_after numeric := 0;
begin
  if not (app.has_role(target_business, array['owner']::public.member_role[]) and app.has_product(target_business, 'purchasing_inventory')) then
    raise exception 'Hanya pemilik yang bisa Hitung Ulang HPP, dan Inventory harus aktif.' using errcode = '42501';
  end if;
  if from_date is null or to_date is null or to_date < from_date then
    raise exception 'Isi rentang tanggal dari dan sampai.';
  end if;
  if to_date - from_date > 92 then
    raise exception 'Rentang paling lama 93 hari sekali jalan.';
  end if;
  if from_date < floor_date then
    raise exception 'Hitung ulang paling awal %. Tanggal sebelumnya sudah dikunci atau belum ada data usaha.', to_char(floor_date, 'DD-MM-YYYY');
  end if;
  if target_outlet is not null and not exists (select 1 from public.outlets o where o.id = target_outlet and o.business_id = target_business) then
    raise exception 'Outlet tidak ditemukan.';
  end if;
  select b.indirect_cost_bps into bps from public.businesses b where b.id = target_business;

  for d in
    select bd.id, bd.outlet_id, bd.business_date, o.name as outlet_name
    from public.business_days bd join public.outlets o on o.id = bd.outlet_id
    where bd.business_id = target_business and (target_outlet is null or bd.outlet_id = target_outlet)
      and bd.business_date between from_date and to_date
      and bd.closed_at is not null and bd.reopened_at is null
    order by bd.business_date, o.code
  loop
    day_lines := 0; day_open := 0; day_changed := 0; day_before := 0; day_after := 0;
    for r in
      select oi.id, oi.menu_item_id, oi.unit_cost, oi.unit_direct_cost, oi.qty - oi.voided_qty as qty,
        array(select m.modifier_id from public.order_item_modifiers m where m.order_item_id = oi.id order by m.modifier_id) as mods
      from public.order_items oi join public.orders o on o.id = oi.order_id
      where o.business_day_id = d.id and oi.qty > oi.voided_qty and exists (select 1 from public.bills b where b.order_id = o.id)
    loop
      day_lines := day_lines + 1;
      day_before := day_before + coalesce(r.unit_cost, 0) * r.qty;
      direct := (app.line_direct_cost(r.menu_item_id, r.mods, d.business_date) ->> 'direct')::numeric;
      if direct is null then
        if r.unit_cost is null then day_open := day_open + 1; end if;
        day_after := day_after + coalesce(r.unit_cost, 0) * r.qty;
        continue;
      end if;
      new_direct := round(direct)::bigint;
      new_cost := round(direct * (10000 + bps) / 10000)::bigint;
      if r.unit_cost is null or (overwrite and (r.unit_cost <> new_cost or r.unit_direct_cost is distinct from new_direct)) then
        day_changed := day_changed + 1;
        day_after := day_after + new_cost * r.qty;
        if apply then
          update public.order_items set unit_direct_cost = new_direct, unit_cost = new_cost where id = r.id;
        end if;
      else
        day_after := day_after + r.unit_cost * r.qty;
      end if;
    end loop;

    if apply and day_changed > 0 then
      update public.sale_adjustments sa set cost = oi.unit_cost * oi.qty
        from public.order_items oi join public.orders o on o.id = oi.order_id
        where sa.kind = 'compliment' and sa.order_item_id = oi.id and o.business_day_id = d.id;
      -- Ringkasan Settlement menyimpan HPP hari itu; segarkan supaya sama dengan baris penjualan.
      update public.settlements set summary = app.day_summary(d.id)
        where business_day_id = d.id and reopened_at is null;
    end if;

    tot_changed := tot_changed + day_changed;
    tot_open := tot_open + day_open;
    tot_before := tot_before + day_before;
    tot_after := tot_after + day_after;
    if day_changed > 0 or day_open > 0 then
      per_day := per_day || jsonb_build_array(jsonb_build_object(
        'date', d.business_date, 'outlet_id', d.outlet_id, 'outlet', d.outlet_name, 'lines', day_lines,
        'changed', day_changed, 'still_open', day_open, 'cost_before', day_before, 'cost_after', day_after));
    end if;
  end loop;

  if apply and tot_changed > 0 then
    insert into public.cost_recalcs (business_id, outlet_id, from_date, to_date, overwrite, lines_changed, cost_before, cost_after, days)
      values (target_business, target_outlet, from_date, to_date, overwrite, tot_changed, tot_before, tot_after, per_day);
  end if;
  return jsonb_build_object('applied', apply, 'lines_changed', tot_changed, 'lines_still_open', tot_open,
    'cost_before', tot_before, 'cost_after', tot_after, 'days', per_day, 'earliest', floor_date);
end
$$;

-- ---------------------------------------------------------------------------
-- Ringkasan untuk layar Onboarding Inventory
-- ---------------------------------------------------------------------------

create function public.inventory_onboarding(target_business uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  today date := app.business_today(target_business);
  floor_date date := app.cost_floor(target_business);
begin
  if not app.can_view_costs(target_business) then
    raise exception 'Anda tidak punya izin melihat onboarding Inventory.' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'today', today,
    'earliest', floor_date,
    'categories', (select count(*) from public.item_categories c where c.business_id = target_business and c.parent_id is null and c.active),
    'categories_expensed', (select count(*) from public.item_categories c where c.business_id = target_business and c.parent_id is null and c.active and c.cost_treatment = 'expense'),
    'items', (select count(*) from public.items i where i.business_id = target_business and i.active),
    'items_stocked', (select count(*) from public.items i where i.business_id = target_business and i.active and not app.item_expensed(i.id)),
    'items_with_price', (
      select count(*) from public.items i
      where i.business_id = target_business and i.active and not app.item_expensed(i.id)
        and exists (select 1 from public.item_prices p where p.item_id = i.id)),
    'bom_items_without_price', (
      select count(distinct l.item_id) from public.bom_lines l
      join public.items i on i.id = l.item_id
      where l.business_id = target_business and i.active and not app.item_expensed(i.id)
        and not exists (select 1 from public.item_prices p where p.item_id = i.id)),
    'menus', (select count(*) from public.menu_items m where m.business_id = target_business and m.active),
    'menus_with_bom', (
      select count(*) from public.menu_items m
      where m.business_id = target_business and m.active and app.bom_at(m.id, null, today) is not null),
    'menus_with_draft', (
      select count(*) from public.menu_items m
      where m.business_id = target_business and m.active and app.bom_at(m.id, null, today) is null
        and exists (select 1 from public.boms b where b.menu_item_id = m.id and b.status = 'draft')),
    'indirect_cost_bps', (select b.indirect_cost_bps from public.businesses b where b.id = target_business),
    'sales_lines_without_cost', (
      select count(*) from public.order_items oi
      join public.orders o on o.id = oi.order_id
      join public.business_days d on d.id = o.business_day_id
      where d.business_id = target_business and d.closed_at is not null and d.reopened_at is null
        and d.business_date >= floor_date
        and oi.qty > oi.voided_qty and oi.unit_cost is null
        and exists (select 1 from public.bills b where b.order_id = o.id))
  );
end
$$;

-- Tanggal paling awal untuk BoM, harga awal, dan hitung ulang (untuk layar).
create function public.cost_earliest(target_business uuid)
returns date language plpgsql stable security definer set search_path = '' as $$
begin
  if not app.can_view_costs(target_business) then
    raise exception 'Anda tidak punya izin melihat BoM dan harga.' using errcode = '42501';
  end if;
  return app.cost_floor(target_business);
end
$$;

revoke all on function app.cost_lock_from(uuid), app.cost_floor(uuid) from public, anon, authenticated;
revoke all on function public.import_prices(uuid, jsonb), public.import_boms(uuid, jsonb), public.approve_all_boms(uuid, date),
  public.recalc_cost(uuid, uuid, date, date, boolean, boolean), public.inventory_onboarding(uuid), public.cost_earliest(uuid) from public, anon;
grant execute on function public.import_prices(uuid, jsonb), public.import_boms(uuid, jsonb), public.approve_all_boms(uuid, date),
  public.recalc_cost(uuid, uuid, date, date, boolean, boolean), public.inventory_onboarding(uuid), public.cost_earliest(uuid) to authenticated;
