-- Akses: profil otomatis, super admin Kontinu, pembuatan usaha, undangan,
-- pengelolaan anggota, dan pemeriksaan langganan.
-- Setiap fungsi berhak penuh memeriksa pemanggilnya sendiri.

create function app.create_profile()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (user_id) values (new.id) on conflict do nothing;
  return new;
end
$$;
create trigger create_profile after insert on auth.users
  for each row execute function app.create_profile();

-- Hanya diisi lewat SQL oleh pemilik database; tidak ada jalur dari aplikasi.
create table app.platform_admins (
  user_id uuid primary key references auth.users (id) on delete cascade
);

create function app.is_platform_admin()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from app.platform_admins where user_id = auth.uid())
$$;

create function app.today()
returns date language sql stable set search_path = '' as $$
  select (now() at time zone 'Asia/Jakarta')::date
$$;

create function app.has_product(target_business uuid, target_product public.product_code)
returns boolean language sql stable security definer set search_path = '' as $$
  select app.is_member(target_business) and exists (
    select 1 from public.subscriptions s
    where s.business_id = target_business and s.product = target_product
      and (s.active_until is null or s.active_until >= app.today())
  )
$$;

create function app.has_any_product(target_business uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select app.is_member(target_business) and exists (
    select 1 from public.subscriptions s
    where s.business_id = target_business and (s.active_until is null or s.active_until >= app.today())
  )
$$;

-- Email pemanggil, hanya bila sudah terbukti miliknya.
create function app.confirmed_email()
returns text language sql stable security definer set search_path = '' as $$
  select lower(email) from auth.users where id = auth.uid() and email_confirmed_at is not null
$$;

create table public.invitations (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id),
  email text not null check (email = lower(btrim(email)) and email like '%_@_%'),
  role public.member_role not null,
  outlet_ids uuid[] not null default '{}',
  invited_by uuid not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '7 days',
  accepted_at timestamptz,
  revoked_at timestamptz
);
create unique index invitations_one_open on public.invitations (business_id, email)
  where accepted_at is null and revoked_at is null;
create trigger audit after insert or update or delete on public.invitations
  for each row execute function app.write_audit();

alter table public.invitations enable row level security;
revoke all on public.invitations from anon, authenticated;
grant all on public.invitations to service_role;
grant select on public.invitations to authenticated;
create policy read on public.invitations for select to authenticated
  using (app.has_role(business_id, array['owner']::public.member_role[]));

-- Dipakai undangan oleh pemilik dan pembuatan usaha oleh super admin.
-- Tidak diberi hak jalankan kepada pengguna.
create function app.open_invitation(
  target_business uuid, target_email text, target_role public.member_role, target_outlets uuid[]
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  clean_email text := lower(btrim(target_email));
  clean_outlets uuid[] := case when target_role = 'owner' then '{}'
    else array(select distinct unnest(coalesce(target_outlets, '{}'))) end;
  new_id uuid;
begin
  if target_role <> 'owner' and cardinality(clean_outlets) = 0 then
    raise exception 'Pilih minimal satu outlet';
  end if;
  if exists (
    select 1 from unnest(clean_outlets) o
    where not exists (select 1 from public.outlets where id = o and business_id = target_business)
  ) then
    raise exception 'Outlet tidak ditemukan di usaha ini';
  end if;
  if exists (
    select 1 from public.memberships m join auth.users u on u.id = m.user_id
    where m.business_id = target_business and m.active and lower(u.email) = clean_email
  ) then
    raise exception 'Orang ini sudah menjadi anggota';
  end if;

  update public.invitations set revoked_at = now()
    where business_id = target_business and email = clean_email and accepted_at is null and revoked_at is null;
  insert into public.invitations (business_id, email, role, outlet_ids, invited_by)
    values (target_business, clean_email, target_role, clean_outlets, auth.uid())
    returning id into new_id;
  return new_id;
end
$$;

create function public.invite_member(
  target_business uuid, target_email text, target_role public.member_role, target_outlets uuid[] default '{}'
) returns uuid language plpgsql security definer set search_path = '' as $$
begin
  if not app.has_role(target_business, array['owner']::public.member_role[]) then
    raise exception 'Hanya pemilik yang bisa mengundang' using errcode = '42501';
  end if;
  return app.open_invitation(target_business, target_email, target_role, target_outlets);
end
$$;

create function public.revoke_invitation(target_invitation uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.invitations set revoked_at = now()
    where id = target_invitation and accepted_at is null and revoked_at is null
      and app.has_role(business_id, array['owner']::public.member_role[]);
  if not found then
    raise exception 'Undangan tidak ditemukan' using errcode = '42501';
  end if;
end
$$;

create function public.my_invitations()
returns table (id uuid, business_name text, role public.member_role)
language sql stable security definer set search_path = '' as $$
  select i.id, b.name, i.role
  from public.invitations i join public.businesses b on b.id = i.business_id
  where i.email = app.confirmed_email()
    and i.accepted_at is null and i.revoked_at is null and i.expires_at > now()
  order by i.created_at
$$;

create function public.accept_invitation(target_invitation uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  invitation public.invitations;
begin
  select * into invitation from public.invitations
    where id = target_invitation and email = app.confirmed_email()
      and accepted_at is null and revoked_at is null and expires_at > now()
    for update;
  if not found then
    raise exception 'Undangan tidak berlaku' using errcode = '42501';
  end if;
  if exists (
    select 1 from public.memberships
    where business_id = invitation.business_id and user_id = auth.uid() and active
  ) then
    raise exception 'Anda sudah menjadi anggota';
  end if;

  insert into public.memberships (business_id, user_id, role)
    values (invitation.business_id, auth.uid(), invitation.role)
    on conflict (business_id, user_id) do update set role = excluded.role, active = true;
  delete from public.membership_outlets where business_id = invitation.business_id and user_id = auth.uid();
  insert into public.membership_outlets (business_id, user_id, outlet_id)
    select invitation.business_id, auth.uid(), unnest(invitation.outlet_ids);
  update public.invitations set accepted_at = now() where id = invitation.id;
  return invitation.business_id;
end
$$;

create function public.set_member_active(target_business uuid, target_user uuid, make_active boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not app.has_role(target_business, array['owner']::public.member_role[]) then
    raise exception 'Hanya pemilik yang bisa mengubah anggota' using errcode = '42501';
  end if;
  -- Kunci semua pemilik agar dua permintaan bersamaan tidak menghabiskannya.
  perform 1 from public.memberships where business_id = target_business and role = 'owner' for update;
  if not make_active and not exists (
    select 1 from public.memberships
    where business_id = target_business and role = 'owner' and active and user_id <> target_user
  ) then
    raise exception 'Usaha harus punya minimal satu pemilik aktif';
  end if;
  update public.memberships set active = make_active
    where business_id = target_business and user_id = target_user;
  if not found then
    raise exception 'Anggota tidak ditemukan';
  end if;
end
$$;

-- Usaha baru dibuat tim Kontinu; pemiliknya masuk dengan menerima undangan.
create function public.create_business(
  business_name text, outlet_name text, outlet_code text, outlet_timezone text, owner_email text
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  new_business uuid;
begin
  if not app.is_platform_admin() then
    raise exception 'Hanya super admin Kontinu' using errcode = '42501';
  end if;
  insert into public.businesses (name) values (btrim(business_name)) returning id into new_business;
  insert into public.outlets (business_id, name, code, timezone)
    values (new_business, btrim(outlet_name), upper(btrim(outlet_code)), outlet_timezone);
  insert into public.subscriptions (business_id, product) values (new_business, 'pos');
  perform app.open_invitation(new_business, owner_email, 'owner', '{}');
  return new_business;
end
$$;

create function public.am_i_platform_admin()
returns boolean language sql stable security definer set search_path = '' as $$
  select app.is_platform_admin()
$$;

-- Langganan berakhir: data tetap terbaca, perubahan ditolak.
alter policy add on public.menu_categories
  with check (app.has_role(business_id, array['owner', 'manager']::public.member_role[]) and app.has_any_product(business_id));
alter policy change on public.menu_categories
  using (app.has_role(business_id, array['owner', 'manager']::public.member_role[]) and app.has_any_product(business_id));
alter policy add on public.menu_items
  with check (app.has_role(business_id, array['owner', 'manager']::public.member_role[]) and app.has_any_product(business_id));
alter policy change on public.menu_items
  using (app.has_role(business_id, array['owner', 'manager']::public.member_role[]) and app.has_any_product(business_id));
alter policy add on public.outlet_menu_items
  with check (app.can_manage_outlet(business_id, outlet_id) and app.has_any_product(business_id));
alter policy change on public.outlet_menu_items
  using (app.can_manage_outlet(business_id, outlet_id) and app.has_any_product(business_id));
alter policy add on public.dining_tables
  with check (app.can_manage_outlet(business_id, outlet_id) and app.has_product(business_id, 'pos'));
alter policy change on public.dining_tables
  using (app.can_manage_outlet(business_id, outlet_id) and app.has_product(business_id, 'pos'));

-- Hak jalankan: cabut semua, lalu beri satu per satu.
revoke execute on all functions in schema app from public, anon, authenticated;
grant execute on function
  app.has_role(uuid, public.member_role[]), app.is_member(uuid), app.can_access_outlet(uuid, uuid),
  app.can_manage_outlet(uuid, uuid), app.shares_business(uuid),
  app.has_product(uuid, public.product_code), app.has_any_product(uuid)
  to authenticated;

revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on function
  public.invite_member(uuid, text, public.member_role, uuid[]), public.revoke_invitation(uuid),
  public.my_invitations(), public.accept_invitation(uuid), public.set_member_active(uuid, uuid, boolean),
  public.create_business(text, text, text, text, text), public.am_i_platform_admin()
  to authenticated;
