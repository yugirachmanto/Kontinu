-- Tahap I2b: item yang langsung dibebankan saat dibeli.
--
-- Di lapangan F&B, sayur dan buah, air (production supplies), kemasan, dan guest supplies sering
-- langsung jadi biaya saat dibeli: tidak dicatat sebagai persediaan dan tidak di-opname.
-- - Tanda ada di kategori item (bukan per item): Perlakuan Biaya Persediaan (bawaan) atau Langsung
--   Dibebankan beserta akun bebannya (akun HPP atau beban, bukan akun judul). Subkategori ikut
--   kategorinya.
-- - Item yang langsung dibebankan tetap boleh masuk BoM; takarannya untuk dokumentasi resep dan
--   biayanya dihitung 0 saat Settlement. Biayanya masuk laporan lewat pembelian (tahap Procurement).
-- - Menu yang semua bahannya langsung dibebankan punya HPP 0 dan dianggap lengkap.
-- - Perlakuan dibaca saat Settlement; hari yang sudah Settlement tidak ikut berubah.

alter table public.item_categories
  add column cost_treatment text not null default 'inventory',
  add column expense_account_id uuid,
  add constraint item_categories_cost_treatment check (cost_treatment in ('inventory', 'expense')),
  add constraint item_categories_expense_account
    foreign key (business_id, expense_account_id) references public.coa_accounts (business_id, id),
  -- Perlakuan hanya di kategori; subkategori ikut induknya.
  add constraint item_categories_treatment_on_top check (parent_id is null or (cost_treatment = 'inventory' and expense_account_id is null)),
  -- Akun beban hanya untuk yang langsung dibebankan; akun persediaan hanya untuk persediaan.
  add constraint item_categories_expense_account_only check (cost_treatment = 'expense' or expense_account_id is null),
  add constraint item_categories_inventory_account_only check (cost_treatment = 'inventory' or inventory_account_id is null);

comment on column public.item_categories.cost_treatment is
  'inventory: persediaan, dihitung lewat BoM. expense: langsung dibebankan saat dibeli, biaya di BoM 0 (tahap I2b)';
comment on column public.item_categories.expense_account_id is 'Akun HPP atau beban untuk kategori yang langsung dibebankan';

-- Akun beban harus akun HPP atau beban (bukan judul) milik usaha yang sama.
create function app.check_expense_account(target_business uuid, target_account uuid)
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if target_account is null then return; end if;
  if not exists (
    select 1 from public.coa_accounts a
    where a.id = target_account and a.business_id = target_business and a.account_type in ('cogs', 'expense') and not a.is_header
  ) then
    raise exception 'Akun beban harus akun HPP atau beban, bukan akun judul.';
  end if;
end
$$;

-- Sama dengan versi I1, ditambah pemeriksaan akun beban.
create or replace function app.guard_item_category()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  used integer;
begin
  if new.parent_id is not null and exists (
    select 1 from public.item_categories p where p.id = new.parent_id and p.parent_id is not null
  ) then
    raise exception 'Subkategori hanya bisa di bawah kategori, tidak di bawah subkategori lain.';
  end if;
  perform app.check_inventory_account(new.business_id, new.inventory_account_id);
  perform app.check_expense_account(new.business_id, new.expense_account_id);
  if tg_op = 'UPDATE' and old.active and not new.active then
    select count(*) into used from public.items i
    where i.active and (i.category_id = old.id or i.subcategory_id = old.id);
    if used > 0 then
      raise exception '% masih dipakai % item aktif. Pindahkan atau nonaktifkan itemnya dulu.', old.name, used;
    end if;
  end if;
  return new;
end
$$;

grant insert (cost_treatment, expense_account_id), update (cost_treatment, expense_account_id)
  on public.item_categories to authenticated;

-- Item yang kategorinya langsung dibebankan.
create function app.item_expensed(target_item uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((
    select c.cost_treatment = 'expense' from public.items i join public.item_categories c on c.id = i.category_id
    where i.id = target_item
  ), false)
$$;

-- Sama dengan versi I2, kecuali bahan yang langsung dibebankan: biayanya 0 dan tidak perlu harga awal.
create or replace function app.line_direct_cost(target_menu uuid, modifier_ids uuid[], at date)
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
    continue when app.item_expensed(k::uuid);
    price := app.item_unit_price(k::uuid, at);
    if price is null then
      return jsonb_build_object('direct', null, 'reason', 'no_price');
    end if;
    total := total + v * price;
  end loop;
  return jsonb_build_object('direct', total, 'reason', null);
end
$$;


-- ---------------------------------------------------------------------------
-- Hari ini untuk BoM dan harga awal = hari bisnis outlet, bukan tanggal kalender.
--
-- Outlet berganti hari bisnis pada jam ganti hari (bawaan 04.00). Sebelumnya BoM dan harga awal
-- memakai tanggal kalender WIB: yang disetujui lewat tengah malam berlaku mulai tanggal kalender,
-- sehingga penjualan malam itu (masih hari bisnis kemarin) tidak memakainya. Dengan beberapa
-- outlet dipakai hari bisnis paling awal, supaya tidak ada outlet yang tertinggal.
-- ---------------------------------------------------------------------------

create function app.business_today(target_business uuid)
returns date language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select min(app.business_date_now(o.id)) from public.outlets o where o.business_id = target_business and o.active),
    app.today()
  )
$$;

-- Sama dengan versi I2; tanggal paling awal kini hari bisnis.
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
  if starts is null or starts < app.business_today(it.business_id) then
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
  if starts is null or starts < app.business_today(b.business_id) then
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

create or replace function public.bom_overview(target_business uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  today date := app.business_today(target_business);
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

-- Sama dengan versi I1; satuan beli hasil impor berlaku mulai hari bisnis.
create or replace function public.import_items(target_business uuid, payload jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  refs jsonb := '{}'::jsonb;
  x jsonb;
  p jsonb;
  new_id uuid;
  target_item uuid;
  existing public.items;
  cat_ref uuid;
  uom_ref uuid;
  current numeric;
  created integer := 0;
  updated integer := 0;
  skipped integer := 0;
  item_count integer;
begin
  if not (app.has_permission(target_business, 'manage_items') and app.has_product(target_business, 'purchasing_inventory')) then
    raise exception 'Tidak ada izin Kelola Item Master, atau Inventory tidak aktif.' using errcode = '42501';
  end if;
  if jsonb_typeof(payload -> 'items') <> 'array' then
    raise exception 'Isi impor tidak dikenal.';
  end if;
  item_count := jsonb_array_length(payload -> 'items');
  if item_count = 0 or item_count > 2000 then
    raise exception 'Impor berisi 1 sampai 2.000 item sekali jalan.';
  end if;

  -- Satuan baru.
  for x in select * from jsonb_array_elements(coalesce(payload -> 'uoms', '[]'::jsonb)) loop
    insert into public.uoms (business_id, name, position)
      values (target_business, btrim(x ->> 'name'),
        coalesce((select max(position) from public.uoms where business_id = target_business), 0) + 1)
      returning id into new_id;
    refs := refs || jsonb_build_object('new:' || (x ->> 'key'), new_id);
  end loop;

  -- Kategori baru dulu (tanpa induk), lalu subkategori baru.
  for x in
    select e from jsonb_array_elements(coalesce(payload -> 'categories', '[]'::jsonb)) e
    order by (e ->> 'parent') is not null
  loop
    cat_ref := case
      when x ->> 'parent' is null then null
      when x ->> 'parent' like 'new:%' then (refs ->> (x ->> 'parent'))::uuid
      else (x ->> 'parent')::uuid
    end;
    if x ->> 'parent' is not null and cat_ref is null then
      raise exception 'Kategori induk untuk % tidak ditemukan.', x ->> 'name';
    end if;
    insert into public.item_categories (business_id, parent_id, name, position)
      values (target_business, cat_ref, btrim(x ->> 'name'),
        coalesce((select max(position) from public.item_categories where business_id = target_business), 0) + 1)
      returning id into new_id;
    refs := refs || jsonb_build_object('new:' || (x ->> 'key'), new_id);
  end loop;

  for x in select * from jsonb_array_elements(payload -> 'items') loop
    select * into existing from public.items i
      where i.business_id = target_business and upper(i.code) = upper(btrim(x ->> 'code'));
    if existing.id is not null and coalesce(x ->> 'on_existing', 'skip') <> 'update' then
      skipped := skipped + 1;
      continue;
    end if;

    if existing.id is null then
      insert into public.items (business_id, code, name, category_id, subcategory_id, stock_uom_id, active)
        values (
          target_business, x ->> 'code', x ->> 'name',
          app.import_ref(refs, x ->> 'category'), app.import_ref(refs, x ->> 'subcategory'),
          app.import_ref(refs, x ->> 'stock_uom'), coalesce((x ->> 'active')::boolean, true))
        returning id into target_item;
      created := created + 1;
    else
      update public.items set
        name = x ->> 'name',
        category_id = app.import_ref(refs, x ->> 'category'),
        subcategory_id = app.import_ref(refs, x ->> 'subcategory'),
        stock_uom_id = app.import_ref(refs, x ->> 'stock_uom'),
        active = coalesce((x ->> 'active')::boolean, true)
      where id = existing.id;
      target_item := existing.id;
      updated := updated + 1;
    end if;

    for p in select * from jsonb_array_elements(coalesce(x -> 'purchase', '[]'::jsonb)) loop
      uom_ref := app.import_ref(refs, p ->> 'uom');
      if uom_ref = app.import_ref(refs, x ->> 'stock_uom') then
        continue;
      end if;
      current := app.purchase_factor(target_item, uom_ref, app.business_today(target_business));
      if current is distinct from (p ->> 'factor')::numeric then
        insert into public.item_purchase_uoms (business_id, item_id, uom_id, factor, valid_from)
          values (target_business, target_item, uom_ref, (p ->> 'factor')::numeric, app.business_today(target_business))
          on conflict (item_id, uom_id, valid_from) do update set factor = excluded.factor;
      end if;
    end loop;

    if x ->> 'default_purchase' is not null then
      update public.items set default_purchase_uom_id = app.import_ref(refs, x ->> 'default_purchase') where id = target_item;
    end if;
  end loop;

  return jsonb_build_object('created', created, 'updated', updated, 'skipped', skipped);
end
$$;

revoke all on function app.check_expense_account(uuid, uuid), app.item_expensed(uuid), app.business_today(uuid)
  from public, anon, authenticated;
