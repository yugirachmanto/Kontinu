-- Core: usaha, outlet, keanggotaan, langganan, menu, meja, audit.
-- Prinsip: klien tidak pernah menulis usaha, keanggotaan, atau langganan secara langsung.

create schema if not exists app;
revoke all on schema app from public;
grant usage on schema app to authenticated, service_role;

-- Supabase memberi hak bawaan ke anon/authenticated; cabut dulu, beri seperlunya.
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on functions from anon, authenticated;
-- Hak jalankan untuk public hanya bisa dicabut secara global, bukan per schema.
alter default privileges revoke execute on functions from public;

create type public.member_role as enum ('owner', 'manager', 'cashier', 'waiter');
create type public.product_code as enum ('pos', 'purchasing_inventory', 'accounting', 'hris', 'crm');

create table public.businesses (
  id uuid primary key default gen_random_uuid(),
  name text not null check (btrim(name) <> ''),
  created_at timestamptz not null default now()
);

create table public.profiles (
  user_id uuid primary key references auth.users (id) on delete cascade,
  full_name text not null default ''
);

create table public.outlets (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id),
  code text not null check (code ~ '^[A-Z0-9]{2,8}$'),
  name text not null check (btrim(name) <> ''),
  timezone text not null default 'Asia/Jakarta'
    check (timezone in ('Asia/Jakarta', 'Asia/Makassar', 'Asia/Jayapura')),
  day_cutoff_minutes int not null default 0 check (day_cutoff_minutes between 0 and 1439),
  active boolean not null default true,
  unique (business_id, id),
  unique (business_id, code)
);

create table public.memberships (
  business_id uuid not null references public.businesses (id),
  user_id uuid not null references auth.users (id) on delete cascade,
  role public.member_role not null,
  active boolean not null default true,
  primary key (business_id, user_id)
);
create index on public.memberships (user_id);

-- Outlet yang boleh diakses. Pemilik selalu boleh semua outlet.
create table public.membership_outlets (
  business_id uuid not null,
  user_id uuid not null,
  outlet_id uuid not null,
  primary key (business_id, user_id, outlet_id),
  foreign key (business_id, user_id) references public.memberships (business_id, user_id) on delete cascade,
  foreign key (business_id, outlet_id) references public.outlets (business_id, id)
);

create table public.subscriptions (
  business_id uuid not null references public.businesses (id),
  product public.product_code not null,
  active_until date,
  primary key (business_id, product)
);

create table public.menu_categories (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id),
  name text not null check (btrim(name) <> ''),
  position int not null default 0,
  active boolean not null default true,
  unique (business_id, id)
);

create table public.menu_items (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id),
  category_id uuid,
  name text not null check (btrim(name) <> ''),
  active boolean not null default true,
  unique (business_id, id),
  foreign key (business_id, category_id) references public.menu_categories (business_id, id)
);

create table public.outlet_menu_items (
  business_id uuid not null,
  outlet_id uuid not null,
  menu_item_id uuid not null,
  price bigint check (price > 0), -- kosong = belum ada harga, tidak bisa dijual
  available boolean not null default true,
  primary key (outlet_id, menu_item_id),
  foreign key (business_id, outlet_id) references public.outlets (business_id, id),
  foreign key (business_id, menu_item_id) references public.menu_items (business_id, id)
);

create table public.dining_tables (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null,
  outlet_id uuid not null,
  name text not null check (btrim(name) <> ''),
  active boolean not null default true,
  unique (business_id, id),
  unique (outlet_id, name),
  foreign key (business_id, outlet_id) references public.outlets (business_id, id)
);

create table public.audit_log (
  id bigint generated always as identity primary key,
  business_id uuid not null references public.businesses (id),
  actor_id uuid,
  action text not null,
  table_name text not null,
  old_data jsonb,
  new_data jsonb,
  at timestamptz not null default now()
);
create index on public.audit_log (business_id, at);

-- Pemeriksaan keanggotaan. SECURITY DEFINER agar kebijakan tidak berputar pada
-- tabel memberships; semuanya hanya menjawab tentang pemanggil sendiri.
create function app.has_role(target_business uuid, roles public.member_role[])
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.memberships m
    where m.business_id = target_business and m.user_id = auth.uid()
      and m.active and m.role = any (roles)
  )
$$;

create function app.is_member(target_business uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select app.has_role(target_business, array['owner', 'manager', 'cashier', 'waiter']::public.member_role[])
$$;

create function app.can_access_outlet(target_business uuid, target_outlet uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select app.has_role(target_business, array['owner']::public.member_role[])
    or (app.is_member(target_business) and exists (
      select 1 from public.membership_outlets mo
      where mo.business_id = target_business and mo.outlet_id = target_outlet and mo.user_id = auth.uid()
    ))
$$;

create function app.can_manage_outlet(target_business uuid, target_outlet uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select app.has_role(target_business, array['owner', 'manager']::public.member_role[])
    and app.can_access_outlet(target_business, target_outlet)
$$;

create function app.shares_business(other_user uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.memberships m
    where m.user_id = other_user and app.is_member(m.business_id)
  )
$$;

create function app.write_audit()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  row_data jsonb := to_jsonb(coalesce(new, old));
begin
  insert into public.audit_log (business_id, actor_id, action, table_name, old_data, new_data)
  values (
    (row_data ->> 'business_id')::uuid, auth.uid(), tg_op, tg_table_name,
    case when tg_op <> 'INSERT' then to_jsonb(old) end,
    case when tg_op <> 'DELETE' then to_jsonb(new) end
  );
  return coalesce(new, old);
end
$$;

create function app.reject_change()
returns trigger language plpgsql set search_path = '' as $$
begin
  raise exception 'Jejak audit tidak bisa diubah atau dihapus';
end
$$;

create trigger audit_log_append_only before update or delete on public.audit_log
  for each row execute function app.reject_change();

create trigger audit after insert or update or delete on public.memberships
  for each row execute function app.write_audit();
create trigger audit after insert or update or delete on public.membership_outlets
  for each row execute function app.write_audit();
create trigger audit after insert or update or delete on public.subscriptions
  for each row execute function app.write_audit();
create trigger audit after insert or update or delete on public.menu_items
  for each row execute function app.write_audit();
create trigger audit after insert or update or delete on public.outlet_menu_items
  for each row execute function app.write_audit();

revoke execute on all functions in schema app from public, anon, authenticated;

grant execute on function
  app.has_role(uuid, public.member_role[]), app.is_member(uuid), app.can_access_outlet(uuid, uuid),
  app.can_manage_outlet(uuid, uuid), app.shares_business(uuid)
  to authenticated;

-- Hak tabel. Anon tidak mendapat apa pun.
revoke all on all tables in schema public from anon, authenticated;
grant all on all tables in schema public to service_role;
revoke update, delete, truncate on public.audit_log from service_role;

grant select on public.businesses, public.profiles, public.outlets, public.memberships,
  public.membership_outlets, public.subscriptions, public.menu_categories, public.menu_items,
  public.outlet_menu_items, public.dining_tables, public.audit_log to authenticated;
grant update (full_name) on public.profiles to authenticated;
grant insert, update (name, position, active) on public.menu_categories to authenticated;
grant insert, update (category_id, name, active) on public.menu_items to authenticated;
grant insert, update (price, available) on public.outlet_menu_items to authenticated;
grant insert, update (name, active) on public.dining_tables to authenticated;

alter table public.businesses enable row level security;
alter table public.profiles enable row level security;
alter table public.outlets enable row level security;
alter table public.memberships enable row level security;
alter table public.membership_outlets enable row level security;
alter table public.subscriptions enable row level security;
alter table public.menu_categories enable row level security;
alter table public.menu_items enable row level security;
alter table public.outlet_menu_items enable row level security;
alter table public.dining_tables enable row level security;
alter table public.audit_log enable row level security;

create policy read on public.businesses for select to authenticated using (app.is_member(id));
create policy read on public.profiles for select to authenticated
  using (user_id = auth.uid() or app.shares_business(user_id));
create policy update_own on public.profiles for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy read on public.outlets for select to authenticated
  using (app.can_access_outlet(business_id, id));
create policy read on public.memberships for select to authenticated
  using (user_id = auth.uid() or app.has_role(business_id, array['owner', 'manager']::public.member_role[]));
create policy read on public.membership_outlets for select to authenticated
  using (user_id = auth.uid() or app.has_role(business_id, array['owner', 'manager']::public.member_role[]));
create policy read on public.subscriptions for select to authenticated using (app.is_member(business_id));
create policy read on public.audit_log for select to authenticated
  using (app.has_role(business_id, array['owner']::public.member_role[]));

create policy read on public.menu_categories for select to authenticated using (app.is_member(business_id));
create policy add on public.menu_categories for insert to authenticated
  with check (app.has_role(business_id, array['owner', 'manager']::public.member_role[]));
create policy change on public.menu_categories for update to authenticated
  using (app.has_role(business_id, array['owner', 'manager']::public.member_role[]))
  with check (app.has_role(business_id, array['owner', 'manager']::public.member_role[]));

create policy read on public.menu_items for select to authenticated using (app.is_member(business_id));
create policy add on public.menu_items for insert to authenticated
  with check (app.has_role(business_id, array['owner', 'manager']::public.member_role[]));
create policy change on public.menu_items for update to authenticated
  using (app.has_role(business_id, array['owner', 'manager']::public.member_role[]))
  with check (app.has_role(business_id, array['owner', 'manager']::public.member_role[]));

create policy read on public.outlet_menu_items for select to authenticated
  using (app.can_access_outlet(business_id, outlet_id));
create policy add on public.outlet_menu_items for insert to authenticated
  with check (app.can_manage_outlet(business_id, outlet_id));
create policy change on public.outlet_menu_items for update to authenticated
  using (app.can_manage_outlet(business_id, outlet_id))
  with check (app.can_manage_outlet(business_id, outlet_id));

create policy read on public.dining_tables for select to authenticated
  using (app.can_access_outlet(business_id, outlet_id));
create policy add on public.dining_tables for insert to authenticated
  with check (app.can_manage_outlet(business_id, outlet_id));
create policy change on public.dining_tables for update to authenticated
  using (app.can_manage_outlet(business_id, outlet_id))
  with check (app.can_manage_outlet(business_id, outlet_id));
