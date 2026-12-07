-- Menu per usaha: kategori, item dengan harga dasar, pilihan tambahan, dan
-- harga serta ketersediaan per outlet. Siapa yang boleh mengubah: izin manage_menu.

-- ---------------------------------------------------------------------------
-- Bawaan izin: pemilik dan manager boleh mengatur meja dan menu.
-- ---------------------------------------------------------------------------

create or replace function app.default_permission(target_role public.member_role, target_permission public.permission_code)
returns boolean language sql immutable set search_path = '' as $$
  select case target_permission
    when 'manage_tables' then target_role = any (array['owner', 'manager']::public.member_role[])
    when 'manage_menu' then target_role = any (array['owner', 'manager']::public.member_role[])
    else false
  end
$$;

-- ---------------------------------------------------------------------------
-- Kategori: nama unik per usaha. Hanya bisa dihapus selama kosong.
-- ---------------------------------------------------------------------------

alter table public.menu_categories add constraint menu_categories_name_length check (char_length(name) <= 40);
create unique index menu_categories_name_per_business on public.menu_categories (business_id, lower(btrim(name)));

create function app.guard_category_delete()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.menu_items i where i.category_id = old.id) then
    raise exception 'Kategori masih berisi menu. Pindahkan menunya ke kategori lain dulu.';
  end if;
  return old;
end
$$;

create trigger guard before delete on public.menu_categories
  for each row execute function app.guard_category_delete();

-- ---------------------------------------------------------------------------
-- Item: wajib punya kategori dan harga dasar positif. Nama unik per usaha.
-- Tidak bisa dihapus; dinonaktifkan agar riwayat penjualan tetap utuh.
-- ---------------------------------------------------------------------------

alter table public.menu_items alter column category_id set not null;
alter table public.menu_items add column price bigint not null check (price > 0);
alter table public.menu_items add constraint menu_items_name_length check (char_length(name) <= 60);
create unique index menu_items_name_per_business on public.menu_items (business_id, lower(btrim(name)));
create index on public.menu_items (category_id);

-- Harga per outlet: kosong = ikut harga dasar. available = dijual di outlet ini.
comment on column public.outlet_menu_items.price is 'Harga khusus outlet; kosong berarti ikut harga dasar menu';

-- ---------------------------------------------------------------------------
-- Pilihan tambahan. Wajib dipilih bila min_select >= 1.
-- ---------------------------------------------------------------------------

create table public.modifier_groups (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id),
  name text not null check (btrim(name) <> '' and char_length(name) <= 40),
  min_select int not null default 0 check (min_select >= 0),
  max_select int not null default 1 check (max_select >= 1 and max_select <= 20),
  active boolean not null default true,
  check (min_select <= max_select),
  unique (business_id, id)
);
create unique index modifier_groups_name_per_business on public.modifier_groups (business_id, lower(btrim(name)));

create table public.modifiers (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null,
  group_id uuid not null,
  name text not null check (btrim(name) <> '' and char_length(name) <= 40),
  extra_price bigint not null default 0 check (extra_price >= 0),
  position int not null default 0,
  active boolean not null default true,
  unique (business_id, id),
  foreign key (business_id, group_id) references public.modifier_groups (business_id, id)
);
create unique index modifiers_name_per_group on public.modifiers (group_id, lower(btrim(name)));

create table public.item_modifier_groups (
  business_id uuid not null,
  menu_item_id uuid not null,
  group_id uuid not null,
  position int not null default 0,
  primary key (menu_item_id, group_id),
  foreign key (business_id, menu_item_id) references public.menu_items (business_id, id),
  foreign key (business_id, group_id) references public.modifier_groups (business_id, id)
);
create index on public.item_modifier_groups (group_id);

-- ---------------------------------------------------------------------------
-- Hak akses. Semua anggota aktif membaca menu (kasir butuh). Mengubah butuh
-- izin manage_menu dan langganan POS aktif; harga outlet juga butuh akses outlet.
-- ---------------------------------------------------------------------------

revoke insert, update, delete on public.menu_categories, public.menu_items, public.outlet_menu_items from authenticated;

alter table public.modifier_groups enable row level security;
alter table public.modifiers enable row level security;
alter table public.item_modifier_groups enable row level security;

grant select on public.modifier_groups, public.modifiers, public.item_modifier_groups to authenticated;
grant insert (business_id, name, position), update (name, position, active), delete
  on public.menu_categories to authenticated;
grant insert (business_id, category_id, name, price), update (category_id, name, price, active)
  on public.menu_items to authenticated;
grant insert (business_id, outlet_id, menu_item_id, price, available), update (price, available), delete
  on public.outlet_menu_items to authenticated;
grant insert (business_id, name, min_select, max_select), update (name, min_select, max_select, active)
  on public.modifier_groups to authenticated;
grant insert (business_id, group_id, name, extra_price, position), update (name, extra_price, position, active)
  on public.modifiers to authenticated;
grant insert (business_id, menu_item_id, group_id, position), update (position), delete
  on public.item_modifier_groups to authenticated;

alter policy add on public.menu_categories
  with check (app.has_permission(business_id, 'manage_menu') and app.has_product(business_id, 'pos'));
alter policy change on public.menu_categories
  using (app.has_permission(business_id, 'manage_menu') and app.has_product(business_id, 'pos'))
  with check (app.has_permission(business_id, 'manage_menu') and app.has_product(business_id, 'pos'));
create policy remove on public.menu_categories for delete to authenticated
  using (app.has_permission(business_id, 'manage_menu') and app.has_product(business_id, 'pos'));

alter policy add on public.menu_items
  with check (app.has_permission(business_id, 'manage_menu') and app.has_product(business_id, 'pos'));
alter policy change on public.menu_items
  using (app.has_permission(business_id, 'manage_menu') and app.has_product(business_id, 'pos'))
  with check (app.has_permission(business_id, 'manage_menu') and app.has_product(business_id, 'pos'));

alter policy add on public.outlet_menu_items
  with check (app.has_permission(business_id, 'manage_menu') and app.can_access_outlet(business_id, outlet_id)
    and app.has_product(business_id, 'pos'));
alter policy change on public.outlet_menu_items
  using (app.has_permission(business_id, 'manage_menu') and app.can_access_outlet(business_id, outlet_id)
    and app.has_product(business_id, 'pos'))
  with check (app.has_permission(business_id, 'manage_menu') and app.can_access_outlet(business_id, outlet_id)
    and app.has_product(business_id, 'pos'));
create policy remove on public.outlet_menu_items for delete to authenticated
  using (app.has_permission(business_id, 'manage_menu') and app.can_access_outlet(business_id, outlet_id)
    and app.has_product(business_id, 'pos'));

create policy read on public.modifier_groups for select to authenticated using (app.is_member(business_id));
create policy add on public.modifier_groups for insert to authenticated
  with check (app.has_permission(business_id, 'manage_menu') and app.has_product(business_id, 'pos'));
create policy change on public.modifier_groups for update to authenticated
  using (app.has_permission(business_id, 'manage_menu') and app.has_product(business_id, 'pos'))
  with check (app.has_permission(business_id, 'manage_menu') and app.has_product(business_id, 'pos'));

create policy read on public.modifiers for select to authenticated using (app.is_member(business_id));
create policy add on public.modifiers for insert to authenticated
  with check (app.has_permission(business_id, 'manage_menu') and app.has_product(business_id, 'pos'));
create policy change on public.modifiers for update to authenticated
  using (app.has_permission(business_id, 'manage_menu') and app.has_product(business_id, 'pos'))
  with check (app.has_permission(business_id, 'manage_menu') and app.has_product(business_id, 'pos'));

create policy read on public.item_modifier_groups for select to authenticated using (app.is_member(business_id));
create policy add on public.item_modifier_groups for insert to authenticated
  with check (app.has_permission(business_id, 'manage_menu') and app.has_product(business_id, 'pos'));
create policy change on public.item_modifier_groups for update to authenticated
  using (app.has_permission(business_id, 'manage_menu') and app.has_product(business_id, 'pos'))
  with check (app.has_permission(business_id, 'manage_menu') and app.has_product(business_id, 'pos'));
create policy remove on public.item_modifier_groups for delete to authenticated
  using (app.has_permission(business_id, 'manage_menu') and app.has_product(business_id, 'pos'));

create trigger audit after insert or update or delete on public.menu_categories
  for each row execute function app.write_audit();
create trigger audit after insert or update or delete on public.modifier_groups
  for each row execute function app.write_audit();
create trigger audit after insert or update or delete on public.modifiers
  for each row execute function app.write_audit();
create trigger audit after insert or update or delete on public.item_modifier_groups
  for each row execute function app.write_audit();

-- ---------------------------------------------------------------------------
-- Hak jalankan: cabut semua, lalu beri satu per satu.
-- ---------------------------------------------------------------------------

revoke execute on all functions in schema app from public, anon, authenticated;
grant execute on function
  app.has_role(uuid, public.member_role[]), app.is_member(uuid), app.can_access_outlet(uuid, uuid),
  app.can_manage_outlet(uuid, uuid), app.shares_business(uuid),
  app.has_product(uuid, public.product_code), app.has_any_product(uuid),
  app.has_permission(uuid, public.permission_code), app.default_permission(public.member_role, public.permission_code)
  to authenticated;

revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on function
  public.invite_member(uuid, text, public.member_role, uuid[]), public.revoke_invitation(uuid),
  public.my_invitations(), public.accept_invitation(uuid), public.set_member_active(uuid, uuid, boolean),
  public.create_business(text, text, text, text, text), public.am_i_platform_admin(),
  public.can_i(uuid, public.permission_code),
  public.set_role_permission(uuid, public.member_role, public.permission_code, boolean),
  public.set_member_permission(uuid, uuid, public.permission_code, boolean)
  to authenticated;
