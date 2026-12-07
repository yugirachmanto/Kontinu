-- Izin yang bisa diatur pemilik, area meja per outlet, dan meja di dalam area.

-- ---------------------------------------------------------------------------
-- Izin: bawaan per peran → diubah per peran → dikecualikan per orang.
-- Pemilik selalu boleh semuanya dan izinnya tidak bisa diubah.
-- ---------------------------------------------------------------------------

create type public.permission_code as enum ('manage_tables');

create table public.role_permissions (
  business_id uuid not null references public.businesses (id),
  role public.member_role not null check (role <> 'owner'),
  permission public.permission_code not null,
  allowed boolean not null,
  primary key (business_id, role, permission)
);

create table public.member_permissions (
  business_id uuid not null,
  user_id uuid not null,
  permission public.permission_code not null,
  allowed boolean not null,
  primary key (business_id, user_id, permission),
  foreign key (business_id, user_id) references public.memberships (business_id, user_id) on delete cascade
);

create function app.default_permission(target_role public.member_role, target_permission public.permission_code)
returns boolean language sql immutable set search_path = '' as $$
  select case target_permission
    when 'manage_tables' then target_role = any (array['owner', 'manager']::public.member_role[])
    else false
  end
$$;

create function app.has_permission(target_business uuid, target_permission public.permission_code)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((
    select case
      when m.role = 'owner' then true
      else coalesce(mp.allowed, rp.allowed, app.default_permission(m.role, target_permission))
    end
    from public.memberships m
    left join public.member_permissions mp
      on mp.business_id = m.business_id and mp.user_id = m.user_id and mp.permission = target_permission
    left join public.role_permissions rp
      on rp.business_id = m.business_id and rp.role = m.role and rp.permission = target_permission
    where m.business_id = target_business and m.user_id = auth.uid() and m.active
  ), false)
$$;

-- Untuk tampilan: hanya menjawab tentang pemanggil sendiri.
create function public.can_i(target_business uuid, target_permission public.permission_code)
returns boolean language sql stable security definer set search_path = '' as $$
  select app.has_permission(target_business, target_permission)
$$;

create function public.set_role_permission(
  target_business uuid, target_role public.member_role, target_permission public.permission_code, make_allowed boolean
)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not app.has_role(target_business, array['owner']::public.member_role[]) then
    raise exception 'Hanya pemilik yang bisa mengatur izin' using errcode = '42501';
  end if;
  if not app.has_any_product(target_business) then
    raise exception 'Langganan tidak aktif; pengaturan hanya bisa dibaca';
  end if;
  if target_role = 'owner' then
    raise exception 'Izin pemilik tidak bisa diubah';
  end if;
  if make_allowed is null then
    raise exception 'Pilih boleh atau tidak';
  end if;
  insert into public.role_permissions (business_id, role, permission, allowed)
    values (target_business, target_role, target_permission, make_allowed)
    on conflict (business_id, role, permission) do update set allowed = excluded.allowed;
end
$$;

-- make_allowed null = hapus pengecualian, kembali ikut peran.
create function public.set_member_permission(
  target_business uuid, target_user uuid, target_permission public.permission_code, make_allowed boolean
)
returns void language plpgsql security definer set search_path = '' as $$
declare
  target_role public.member_role;
begin
  if not app.has_role(target_business, array['owner']::public.member_role[]) then
    raise exception 'Hanya pemilik yang bisa mengatur izin' using errcode = '42501';
  end if;
  if not app.has_any_product(target_business) then
    raise exception 'Langganan tidak aktif; pengaturan hanya bisa dibaca';
  end if;
  select role into target_role from public.memberships where business_id = target_business and user_id = target_user;
  if not found then
    raise exception 'Anggota tidak ditemukan';
  end if;
  if target_role = 'owner' then
    raise exception 'Izin pemilik tidak bisa diubah';
  end if;
  if make_allowed is null then
    delete from public.member_permissions
      where business_id = target_business and user_id = target_user and permission = target_permission;
  else
    insert into public.member_permissions (business_id, user_id, permission, allowed)
      values (target_business, target_user, target_permission, make_allowed)
      on conflict (business_id, user_id, permission) do update set allowed = excluded.allowed;
  end if;
end
$$;

alter table public.role_permissions enable row level security;
alter table public.member_permissions enable row level security;
grant select on public.role_permissions, public.member_permissions to authenticated;

create policy read on public.role_permissions for select to authenticated
  using (app.is_member(business_id));
create policy read on public.member_permissions for select to authenticated
  using (user_id = auth.uid() or app.has_role(business_id, array['owner']::public.member_role[]));

create trigger audit after insert or update or delete on public.role_permissions
  for each row execute function app.write_audit();
create trigger audit after insert or update or delete on public.member_permissions
  for each row execute function app.write_audit();

-- ---------------------------------------------------------------------------
-- Area meja per outlet. Outlet baru otomatis punya Indoor dan Outdoor.
-- ---------------------------------------------------------------------------

create table public.table_areas (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null,
  outlet_id uuid not null,
  name text not null check (btrim(name) <> '' and char_length(name) <= 40),
  unique (business_id, id),
  unique (business_id, outlet_id, id),
  foreign key (business_id, outlet_id) references public.outlets (business_id, id)
);
create unique index table_areas_name_per_outlet on public.table_areas (outlet_id, lower(btrim(name)));

create function app.create_default_areas()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.table_areas (business_id, outlet_id, name)
    values (new.business_id, new.id, 'Indoor'), (new.business_id, new.id, 'Outdoor');
  return new;
end
$$;

create trigger default_areas after insert on public.outlets
  for each row execute function app.create_default_areas();

insert into public.table_areas (business_id, outlet_id, name)
  select o.business_id, o.id, v.name from public.outlets o cross join (values ('Indoor'), ('Outdoor')) v (name);

-- Area yang masih berisi meja (aktif atau tidak) tidak bisa dihapus.
create function app.guard_area_delete()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.dining_tables t where t.area_id = old.id) then
    raise exception 'Area masih berisi meja. Pindahkan mejanya ke area lain dulu.';
  end if;
  return old;
end
$$;

create trigger guard before delete on public.table_areas
  for each row execute function app.guard_area_delete();

-- ---------------------------------------------------------------------------
-- Meja wajib berada di satu area milik outlet yang sama.
-- ---------------------------------------------------------------------------

alter table public.dining_tables add column area_id uuid;
update public.dining_tables t set area_id = a.id
  from public.table_areas a where a.outlet_id = t.outlet_id and a.name = 'Indoor';
alter table public.dining_tables alter column area_id set not null;
alter table public.dining_tables add foreign key (business_id, outlet_id, area_id)
  references public.table_areas (business_id, outlet_id, id);
create index on public.dining_tables (area_id);

-- ---------------------------------------------------------------------------
-- Hak akses: siapa pun yang punya izin atur meja di outlet yang boleh ia akses,
-- selama langganan POS aktif.
-- ---------------------------------------------------------------------------

alter table public.table_areas enable row level security;
grant select, delete on public.table_areas to authenticated;
grant insert (business_id, outlet_id, name), update (name) on public.table_areas to authenticated;
grant update (area_id) on public.dining_tables to authenticated;

create policy read on public.table_areas for select to authenticated
  using (app.can_access_outlet(business_id, outlet_id));
create policy add on public.table_areas for insert to authenticated
  with check (app.has_permission(business_id, 'manage_tables') and app.can_access_outlet(business_id, outlet_id)
    and app.has_product(business_id, 'pos'));
create policy change on public.table_areas for update to authenticated
  using (app.has_permission(business_id, 'manage_tables') and app.can_access_outlet(business_id, outlet_id)
    and app.has_product(business_id, 'pos'))
  with check (app.has_permission(business_id, 'manage_tables') and app.can_access_outlet(business_id, outlet_id)
    and app.has_product(business_id, 'pos'));
create policy remove on public.table_areas for delete to authenticated
  using (app.has_permission(business_id, 'manage_tables') and app.can_access_outlet(business_id, outlet_id)
    and app.has_product(business_id, 'pos'));

alter policy add on public.dining_tables
  with check (app.has_permission(business_id, 'manage_tables') and app.can_access_outlet(business_id, outlet_id)
    and app.has_product(business_id, 'pos'));
alter policy change on public.dining_tables
  using (app.has_permission(business_id, 'manage_tables') and app.can_access_outlet(business_id, outlet_id)
    and app.has_product(business_id, 'pos'))
  with check (app.has_permission(business_id, 'manage_tables') and app.can_access_outlet(business_id, outlet_id)
    and app.has_product(business_id, 'pos'));

create trigger audit after insert or update or delete on public.table_areas
  for each row execute function app.write_audit();
create trigger audit after insert or update or delete on public.dining_tables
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
