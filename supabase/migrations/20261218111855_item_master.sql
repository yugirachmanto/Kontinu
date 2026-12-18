-- Tahap I1 (docs/instruksi-pos-v3.md): Item Master dan satuan.
--
-- Tabel di Core supaya Inventory, Purchasing, dan Accounting memakai data yang sama, tetapi
-- hanya terbuka untuk usaha dengan produk Inventory aktif.
--
-- - uoms: satuan per usaha (gram, ml, pcs, ...), bawaan terisi.
-- - item_categories: kategori (tingkat 1) dan subkategori (tingkat 2). Akun persediaan CoA
--   dipasang di kategori; item mewarisinya, kecuali item punya akun sendiri. Subkategori hanya
--   pengelompokan, akunnya ikut induknya.
-- - items: kode unik per usaha (tanpa beda huruf besar-kecil), satuan stok.
-- - item_purchase_uoms: satuan beli dengan isi dalam satuan stok dan tanggal mulai berlaku.
--   Konversi berubah = baris baru; baris lama tidak diubah. Satuan stok selalu bisa dipakai
--   membeli dengan isi 1 tanpa didaftarkan.
-- - item_outlets: item aktif per outlet; bawaan aktif di semua outlet.

-- ---------------------------------------------------------------------------
-- 1) Izin bawaan: Kelola Item Master untuk pemilik dan manager.
-- ---------------------------------------------------------------------------

create or replace function app.default_permission(target_role public.member_role, target_permission public.permission_code)
returns boolean language sql immutable set search_path = '' as $$
  select case target_permission
    when 'manage_tables' then target_role = any (array['owner', 'manager']::public.member_role[])
    when 'manage_menu' then target_role = any (array['owner', 'manager']::public.member_role[])
    when 'manage_charges' then target_role = 'owner'
    when 'manage_devices' then target_role = any (array['owner', 'manager']::public.member_role[])
    when 'run_shift' then target_role = any (array['owner', 'manager', 'cashier']::public.member_role[])
    when 'close_day' then target_role = any (array['owner', 'manager', 'cashier']::public.member_role[])
    when 'take_payment' then target_role = any (array['owner', 'manager', 'cashier']::public.member_role[])
    when 'view_sales' then target_role = any (array['owner', 'manager', 'cashier']::public.member_role[])
    when 'view_revenue' then target_role = any (array['owner', 'manager']::public.member_role[])
    when 'give_discount' then target_role = any (array['owner', 'manager']::public.member_role[])
    when 'give_compliment' then target_role = any (array['owner', 'manager']::public.member_role[])
    when 'void_sale' then target_role = any (array['owner', 'manager']::public.member_role[])
    when 'reopen_day' then target_role = 'owner'
    when 'manage_receipt' then target_role = any (array['owner', 'manager']::public.member_role[])
    when 'manage_seating' then target_role = any (array['owner', 'manager', 'cashier', 'waiter']::public.member_role[])
    when 'take_order' then target_role = any (array['owner', 'manager', 'cashier', 'waiter']::public.member_role[])
    when 'manage_items' then target_role = any (array['owner', 'manager']::public.member_role[])
    else false
  end
$$;

-- ---------------------------------------------------------------------------
-- 2) Tabel
-- ---------------------------------------------------------------------------

create table public.uoms (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id),
  name text not null check (btrim(name) <> '' and char_length(name) <= 20),
  position integer not null default 0,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (business_id, id)
);
create unique index uoms_name_per_business on public.uoms (business_id, lower(btrim(name)));
comment on table public.uoms is 'Satuan per usaha (Item Master, tahap I1)';

create table public.item_categories (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id),
  -- Kosong: kategori. Terisi: subkategori dari kategori itu (hanya dua tingkat).
  parent_id uuid,
  name text not null check (btrim(name) <> '' and char_length(name) <= 40),
  -- Akun persediaan untuk item di kategori ini; hanya di kategori, bukan subkategori.
  inventory_account_id uuid,
  position integer not null default 0,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (business_id, id),
  foreign key (business_id, parent_id) references public.item_categories (business_id, id),
  foreign key (business_id, inventory_account_id) references public.coa_accounts (business_id, id),
  check (parent_id is null or inventory_account_id is null)
);
create unique index item_categories_name on public.item_categories
  (business_id, coalesce(parent_id, '00000000-0000-0000-0000-000000000000'::uuid), lower(btrim(name)));
create index on public.item_categories (business_id, parent_id);
comment on table public.item_categories is 'Kategori dan subkategori item; akun persediaan dipasang di kategori (tahap I1)';

create table public.items (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id),
  code text not null check (btrim(code) <> '' and char_length(code) <= 30),
  name text not null check (btrim(name) <> '' and char_length(name) <= 80),
  category_id uuid not null,
  subcategory_id uuid,
  stock_uom_id uuid not null,
  -- Satuan beli yang terpilih otomatis di PO; kosong = satuan stok.
  default_purchase_uom_id uuid,
  -- Kosong: ikut akun persediaan kategori.
  inventory_account_id uuid,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (business_id, id),
  foreign key (business_id, category_id) references public.item_categories (business_id, id),
  foreign key (business_id, subcategory_id) references public.item_categories (business_id, id),
  foreign key (business_id, stock_uom_id) references public.uoms (business_id, id),
  foreign key (business_id, default_purchase_uom_id) references public.uoms (business_id, id),
  foreign key (business_id, inventory_account_id) references public.coa_accounts (business_id, id)
);
create unique index items_code_per_business on public.items (business_id, upper(btrim(code)));
create index on public.items (business_id, category_id);
comment on table public.items is 'Item Master: bahan dan barang yang distok (tahap I1)';

create table public.item_purchase_uoms (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null,
  item_id uuid not null,
  uom_id uuid not null,
  -- Isi satu satuan beli dalam satuan stok item. Contoh: sak = 5000 (gram).
  factor numeric(14, 4) not null check (factor > 0),
  valid_from date not null default ((now() at time zone 'Asia/Jakarta')::date),
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid() references auth.users (id),
  unique (item_id, uom_id, valid_from),
  foreign key (business_id, item_id) references public.items (business_id, id) on delete cascade,
  foreign key (business_id, uom_id) references public.uoms (business_id, id)
);
create index on public.item_purchase_uoms (business_id, uom_id);
comment on table public.item_purchase_uoms is 'Satuan beli per item dengan tanggal mulai berlaku; konversi berubah = baris baru (tahap I1)';

create table public.item_outlets (
  business_id uuid not null,
  item_id uuid not null,
  outlet_id uuid not null,
  active boolean not null default true,
  primary key (item_id, outlet_id),
  foreign key (business_id, item_id) references public.items (business_id, id) on delete cascade,
  foreign key (business_id, outlet_id) references public.outlets (business_id, id)
);
create index on public.item_outlets (outlet_id);
comment on table public.item_outlets is 'Item aktif per outlet; bawaan aktif di semua outlet (tahap I1)';

-- ---------------------------------------------------------------------------
-- 3) Aturan
-- ---------------------------------------------------------------------------

-- Akun persediaan harus akun aset (bukan judul) milik usaha yang sama.
create function app.check_inventory_account(target_business uuid, target_account uuid)
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if target_account is null then return; end if;
  if not exists (
    select 1 from public.coa_accounts a
    where a.id = target_account and a.business_id = target_business and a.account_type = 'asset' and not a.is_header
  ) then
    raise exception 'Akun persediaan harus akun aset, bukan akun judul.';
  end if;
end
$$;

create function app.guard_item_category()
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

create trigger guard before insert or update on public.item_categories
  for each row execute function app.guard_item_category();

create function app.guard_uom()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  used integer;
begin
  if tg_op = 'UPDATE' and old.active and not new.active then
    select count(*) into used from public.items i where i.active and i.stock_uom_id = old.id;
    if used > 0 then
      raise exception 'Satuan % masih jadi satuan stok % item aktif.', old.name, used;
    end if;
  end if;
  return new;
end
$$;

create trigger guard before update on public.uoms
  for each row execute function app.guard_uom();

create function app.guard_item()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  cat public.item_categories;
begin
  new.code := btrim(new.code);
  new.name := btrim(new.name);
  select * into cat from public.item_categories c where c.id = new.category_id;
  if cat.parent_id is not null then
    raise exception 'Item %: pilih kategori, bukan subkategori, sebagai kategori.', new.code;
  end if;
  if new.subcategory_id is not null and not exists (
    select 1 from public.item_categories s where s.id = new.subcategory_id and s.parent_id = new.category_id
  ) then
    raise exception 'Item %: subkategori harus berada di bawah kategori yang dipilih.', new.code;
  end if;
  -- Pilihan baru hanya dari kategori dan satuan aktif.
  if (tg_op = 'INSERT' or new.category_id is distinct from old.category_id) and not cat.active then
    raise exception 'Item %: kategori % sudah nonaktif.', new.code, cat.name;
  end if;
  if (tg_op = 'INSERT' or new.stock_uom_id is distinct from old.stock_uom_id)
    and not exists (select 1 from public.uoms u where u.id = new.stock_uom_id and u.active) then
    raise exception 'Item %: satuan stok sudah nonaktif.', new.code;
  end if;
  if tg_op = 'UPDATE' and new.stock_uom_id is distinct from old.stock_uom_id
    and exists (select 1 from public.item_purchase_uoms p where p.item_id = new.id) then
    raise exception 'Item %: satuan stok tidak bisa diganti karena sudah punya satuan beli. Isi satuan beli dihitung dari satuan stok.', new.code;
  end if;
  if new.default_purchase_uom_id is not null and new.default_purchase_uom_id <> new.stock_uom_id
    and not exists (select 1 from public.item_purchase_uoms p where p.item_id = new.id and p.uom_id = new.default_purchase_uom_id) then
    raise exception 'Item %: satuan beli bawaan harus salah satu satuan beli item ini.', new.code;
  end if;
  if new.default_purchase_uom_id = new.stock_uom_id then
    new.default_purchase_uom_id := null;
  end if;
  perform app.check_inventory_account(new.business_id, new.inventory_account_id);
  if tg_op = 'UPDATE' then
    new.updated_at := now();
  end if;
  return new;
end
$$;

create trigger guard before insert or update on public.items
  for each row execute function app.guard_item();

create function app.guard_item_purchase_uom()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.items i where i.id = new.item_id and i.stock_uom_id = new.uom_id) then
    raise exception 'Satuan stok tidak perlu didaftarkan sebagai satuan beli; isinya selalu 1.';
  end if;
  if not exists (select 1 from public.uoms u where u.id = new.uom_id and u.active) then
    raise exception 'Satuan beli sudah nonaktif.';
  end if;
  return new;
end
$$;

create trigger guard before insert on public.item_purchase_uoms
  for each row execute function app.guard_item_purchase_uom();

-- Satuan beli terakhir dihapus: lepaskan dari satuan beli bawaan item.
create function app.release_default_purchase_uom()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.item_purchase_uoms p where p.item_id = old.item_id and p.uom_id = old.uom_id) then
    update public.items set default_purchase_uom_id = null
    where id = old.item_id and default_purchase_uom_id = old.uom_id;
  end if;
  return old;
end
$$;

create trigger release_default after delete on public.item_purchase_uoms
  for each row execute function app.release_default_purchase_uom();

-- Isi satuan beli dalam satuan stok pada tanggal tertentu; satuan stok selalu 1.
create function app.purchase_factor(target_item uuid, target_uom uuid, at date)
returns numeric language sql stable security definer set search_path = '' as $$
  select case
    when exists (select 1 from public.items i where i.id = target_item and i.stock_uom_id = target_uom) then 1::numeric
    else (
      select p.factor from public.item_purchase_uoms p
      where p.item_id = target_item and p.uom_id = target_uom and p.valid_from <= at
      order by p.valid_from desc limit 1
    )
  end
$$;

-- Item baru aktif di semua outlet; outlet baru mendapat semua item.
create function app.item_to_outlets()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.item_outlets (business_id, item_id, outlet_id)
    select new.business_id, new.id, o.id from public.outlets o where o.business_id = new.business_id
    on conflict do nothing;
  return new;
end
$$;

create trigger to_outlets after insert on public.items
  for each row execute function app.item_to_outlets();

create function app.outlet_to_items()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.item_outlets (business_id, item_id, outlet_id)
    select new.business_id, i.id, new.id from public.items i where i.business_id = new.business_id
    on conflict do nothing;
  return new;
end
$$;

create trigger items_to_outlet after insert on public.outlets
  for each row execute function app.outlet_to_items();

-- ---------------------------------------------------------------------------
-- 4) Bawaan: satuan dan kategori yang dipetakan ke akun persediaan template CoA.
-- ---------------------------------------------------------------------------

create function app.seed_item_master(target_business uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.uoms where business_id = target_business) then
    insert into public.uoms (business_id, name, position)
      select target_business, u.name, u.position
      from (values ('gram', 1), ('kg', 2), ('ml', 3), ('liter', 4), ('pcs', 5), ('butir', 6), ('ikat', 7), ('bungkus', 8))
        as u (name, position);
  end if;
  if not exists (select 1 from public.item_categories where business_id = target_business) then
    perform app.seed_coa(target_business);
    insert into public.item_categories (business_id, name, position, inventory_account_id)
      select target_business, c.name, c.position,
        (select a.id from public.coa_accounts a where a.business_id = target_business and a.template_code = c.template)
      from (values
        ('Bahan Kering', 1, '1.3.01.001'),
        ('Susu & Telur', 2, '1.3.01.002'),
        ('Saus, Sirup & Bumbu', 3, '1.3.01.003'),
        ('Bahan Beku', 4, '1.3.01.004'),
        ('Protein', 5, '1.3.01.005'),
        ('Buah & Sayur', 6, '1.3.01.006'),
        ('Minuman Kemasan', 7, '1.3.01.007'),
        ('Kemasan & Sekali Pakai', 8, '1.3.01.008'),
        ('Bahan Lain', 9, '1.3.01.009')
      ) as c (name, position, template);
  end if;
end
$$;

create function app.trg_seed_item_master()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform app.seed_item_master(new.id);
  return new;
end
$$;

-- Nama "zz_" agar berjalan sesudah trigger CoA (trigger dijalankan urut nama).
create trigger zz_seed_item_master after insert on public.businesses
  for each row execute function app.trg_seed_item_master();

-- ---------------------------------------------------------------------------
-- 5) Hak akses: anggota usaha dengan Inventory aktif membaca; mengubah butuh izin Kelola Item
--    Master. Item per outlet: hanya outlet yang boleh diakses.
-- ---------------------------------------------------------------------------

alter table public.uoms enable row level security;
alter table public.item_categories enable row level security;
alter table public.items enable row level security;
alter table public.item_purchase_uoms enable row level security;
alter table public.item_outlets enable row level security;

grant select on public.uoms, public.item_categories, public.items, public.item_purchase_uoms, public.item_outlets to authenticated;
grant insert (business_id, name, position), update (name, position, active) on public.uoms to authenticated;
grant insert (business_id, parent_id, name, inventory_account_id, position), update (name, inventory_account_id, position, active)
  on public.item_categories to authenticated;
grant insert (business_id, code, name, category_id, subcategory_id, stock_uom_id, inventory_account_id, active),
  update (code, name, category_id, subcategory_id, stock_uom_id, default_purchase_uom_id, inventory_account_id, active)
  on public.items to authenticated;
-- Satuan beli tidak diubah: konversi berubah = baris baru. Hapus untuk salah input.
grant insert (business_id, item_id, uom_id, factor, valid_from), delete on public.item_purchase_uoms to authenticated;
grant update (active) on public.item_outlets to authenticated;

create policy read on public.uoms for select to authenticated
  using (app.has_product(business_id, 'purchasing_inventory'));
create policy add on public.uoms for insert to authenticated
  with check (app.has_permission(business_id, 'manage_items') and app.has_product(business_id, 'purchasing_inventory'));
create policy change on public.uoms for update to authenticated
  using (app.has_permission(business_id, 'manage_items') and app.has_product(business_id, 'purchasing_inventory'))
  with check (app.has_permission(business_id, 'manage_items') and app.has_product(business_id, 'purchasing_inventory'));

create policy read on public.item_categories for select to authenticated
  using (app.has_product(business_id, 'purchasing_inventory'));
create policy add on public.item_categories for insert to authenticated
  with check (app.has_permission(business_id, 'manage_items') and app.has_product(business_id, 'purchasing_inventory'));
create policy change on public.item_categories for update to authenticated
  using (app.has_permission(business_id, 'manage_items') and app.has_product(business_id, 'purchasing_inventory'))
  with check (app.has_permission(business_id, 'manage_items') and app.has_product(business_id, 'purchasing_inventory'));

create policy read on public.items for select to authenticated
  using (app.has_product(business_id, 'purchasing_inventory'));
create policy add on public.items for insert to authenticated
  with check (app.has_permission(business_id, 'manage_items') and app.has_product(business_id, 'purchasing_inventory'));
create policy change on public.items for update to authenticated
  using (app.has_permission(business_id, 'manage_items') and app.has_product(business_id, 'purchasing_inventory'))
  with check (app.has_permission(business_id, 'manage_items') and app.has_product(business_id, 'purchasing_inventory'));

create policy read on public.item_purchase_uoms for select to authenticated
  using (app.has_product(business_id, 'purchasing_inventory'));
create policy add on public.item_purchase_uoms for insert to authenticated
  with check (app.has_permission(business_id, 'manage_items') and app.has_product(business_id, 'purchasing_inventory'));
create policy remove on public.item_purchase_uoms for delete to authenticated
  using (app.has_permission(business_id, 'manage_items') and app.has_product(business_id, 'purchasing_inventory'));

create policy read on public.item_outlets for select to authenticated
  using (app.has_product(business_id, 'purchasing_inventory'));
create policy change on public.item_outlets for update to authenticated
  using (app.has_permission(business_id, 'manage_items') and app.can_access_outlet(business_id, outlet_id)
    and app.has_product(business_id, 'purchasing_inventory'))
  with check (app.has_permission(business_id, 'manage_items') and app.can_access_outlet(business_id, outlet_id)
    and app.has_product(business_id, 'purchasing_inventory'));

create trigger audit after insert or update or delete on public.uoms
  for each row execute function app.write_audit();
create trigger audit after insert or update or delete on public.item_categories
  for each row execute function app.write_audit();
create trigger audit after insert or update or delete on public.items
  for each row execute function app.write_audit();
create trigger audit after insert or update or delete on public.item_purchase_uoms
  for each row execute function app.write_audit();
-- Baris item per outlet dibuat otomatis; yang dicatat hanya perubahan aktif/nonaktif.
create trigger audit after update on public.item_outlets
  for each row execute function app.write_audit();

-- ---------------------------------------------------------------------------
-- 6) Impor Item Master dari Excel: sekaligus, semua atau tidak sama sekali.
--
-- payload:
--   uoms:       [{ key, name }]                         satuan baru
--   categories: [{ key, name, parent }]                 kategori baru; parent = ref kategori (subkategori)
--   items:      [{ code, name, category, subcategory, stock_uom, active, on_existing,
--                  purchase: [{ uom, factor }], default_purchase }]
-- ref = id yang sudah ada, atau "new:<key>" untuk satuan/kategori baru di payload yang sama.
-- on_existing: 'update' menimpa item dengan kode yang sama, 'skip' melewatinya.
-- Satuan beli: bila isi berbeda dari yang berlaku hari ini, dibuat baris baru mulai hari ini.
-- ---------------------------------------------------------------------------

create function public.import_items(target_business uuid, payload jsonb)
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
      current := app.purchase_factor(target_item, uom_ref, app.today());
      if current is distinct from (p ->> 'factor')::numeric then
        insert into public.item_purchase_uoms (business_id, item_id, uom_id, factor, valid_from)
          values (target_business, target_item, uom_ref, (p ->> 'factor')::numeric, app.today())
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

create function app.import_ref(refs jsonb, ref text)
returns uuid language plpgsql immutable set search_path = '' as $$
begin
  if ref is null or ref = '' then return null; end if;
  if ref like 'new:%' then
    if not refs ? ref then raise exception 'Data impor tidak lengkap (%).', ref; end if;
    return (refs ->> ref)::uuid;
  end if;
  return ref::uuid;
end
$$;

revoke all on function app.check_inventory_account(uuid, uuid), app.guard_item_category(), app.guard_uom(), app.guard_item(),
  app.guard_item_purchase_uom(), app.release_default_purchase_uom(), app.purchase_factor(uuid, uuid, date),
  app.item_to_outlets(), app.outlet_to_items(), app.seed_item_master(uuid), app.trg_seed_item_master(),
  app.import_ref(jsonb, text)
  from public, anon, authenticated;
revoke all on function public.import_items(uuid, jsonb) from public, anon;
grant execute on function public.import_items(uuid, jsonb) to authenticated;

-- Usaha yang sudah ada mendapat satuan dan kategori bawaan.
select app.seed_item_master(id) from public.businesses;
