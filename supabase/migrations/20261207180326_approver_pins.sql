-- PIN persetujuan: diskon, compliment, dan void yang dilakukan kasir tanpa izin disetujui
-- oleh orang yang berizin dengan PIN 6 angka di tablet, juga saat offline.
--
-- - PIN diatur sendiri oleh pemiliknya di back office, per usaha. Yang disimpan hanya hasil
--   PBKDF2-SHA256 (garam acak, ratusan ribu putaran), dihitung di server aplikasi.
-- - Tablet kasir mengambil daftar penyetuju di outletnya beserta hash PIN, supaya bisa
--   memeriksa PIN tanpa internet. Batasan yang disepakati: PIN pendek bisa ditebak oleh
--   orang yang menguasai tablet dan paham teknis; salah berulang mengunci di tablet.
-- - Server memeriksa ulang saat transaksi terkirim bahwa penyetuju memang berhak.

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
    when 'view_sales' then target_role = any (array['owner', 'manager', 'cashier']::public.member_role[])
    when 'give_discount' then target_role = any (array['owner', 'manager']::public.member_role[])
    when 'give_compliment' then target_role = any (array['owner', 'manager']::public.member_role[])
    when 'void_sale' then target_role = any (array['owner', 'manager']::public.member_role[])
    else false
  end
$$;

-- Izin orang tertentu (bukan hanya pemanggil), untuk memeriksa penyetuju.
create function app.member_has_permission(target_business uuid, target_user uuid, target_permission public.permission_code)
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
    where m.business_id = target_business and m.user_id = target_user and m.active
  ), false)
$$;

create or replace function app.has_permission(target_business uuid, target_permission public.permission_code)
returns boolean language sql stable security definer set search_path = '' as $$
  select app.member_has_permission(target_business, auth.uid(), target_permission)
$$;

-- Penyetuju sah: anggota aktif yang berizin dan boleh mengakses outlet itu.
create function app.can_approve(target_business uuid, target_outlet uuid, target_user uuid, target_permission public.permission_code)
returns boolean language sql stable security definer set search_path = '' as $$
  select target_permission = any (array['give_discount', 'give_compliment', 'void_sale']::public.permission_code[])
    and app.member_has_permission(target_business, target_user, target_permission)
    and exists (
      select 1 from public.memberships m
      where m.business_id = target_business and m.user_id = target_user and m.active
        and (m.role = 'owner' or exists (
          select 1 from public.membership_outlets mo
          where mo.business_id = target_business and mo.user_id = target_user and mo.outlet_id = target_outlet)))
$$;

create table public.approver_pins (
  business_id uuid not null,
  user_id uuid not null,
  salt text not null check (salt ~ '^[0-9a-f]{32}$'),
  hash text not null check (hash ~ '^[0-9a-f]{64}$'),
  iterations int not null check (iterations between 100000 and 1000000),
  updated_at timestamptz not null default now(),
  primary key (business_id, user_id),
  foreign key (business_id, user_id) references public.memberships (business_id, user_id) on delete cascade
);

-- Pemilik PIN hanya bisa melihat kapan PIN-nya diatur; hash tidak pernah terbaca lewat tabel.
alter table public.approver_pins enable row level security;
grant select (business_id, user_id, updated_at) on public.approver_pins to authenticated;
create policy read_own on public.approver_pins for select to authenticated using (user_id = auth.uid());

-- Atur atau ganti PIN sendiri. Hash dihitung server aplikasi dari PIN 6 angka.
create function public.set_my_pin(target_business uuid, pin_salt text, pin_hash text, pin_iterations int)
returns timestamptz language plpgsql security definer set search_path = '' as $$
declare
  saved timestamptz;
begin
  if auth.uid() is null then
    raise exception 'Masuk dulu sebelum mengatur PIN.';
  end if;
  if not (app.has_permission(target_business, 'give_discount') or app.has_permission(target_business, 'give_compliment')
      or app.has_permission(target_business, 'void_sale')) then
    raise exception 'Anda tidak punya izin menyetujui diskon, compliment, atau void di usaha ini.';
  end if;
  if pin_salt !~ '^[0-9a-f]{32}$' or pin_hash !~ '^[0-9a-f]{64}$' or pin_iterations not between 100000 and 1000000 then
    raise exception 'Data PIN tidak sah.';
  end if;
  insert into public.approver_pins (business_id, user_id, salt, hash, iterations)
    values (target_business, auth.uid(), pin_salt, pin_hash, pin_iterations)
    on conflict (business_id, user_id) do update
      set salt = excluded.salt, hash = excluded.hash, iterations = excluded.iterations, updated_at = now()
    returning updated_at into saved;
  -- Jejak tanpa isi PIN.
  insert into public.audit_log (business_id, actor_id, action, table_name)
    values (target_business, auth.uid(), 'SET_PIN', 'approver_pins');
  return saved;
end
$$;

create function public.remove_my_pin(target_business uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then
    raise exception 'Masuk dulu sebelum menghapus PIN.';
  end if;
  delete from public.approver_pins where business_id = target_business and user_id = auth.uid();
  if found then
    insert into public.audit_log (business_id, actor_id, action, table_name)
      values (target_business, auth.uid(), 'REMOVE_PIN', 'approver_pins');
  end if;
end
$$;

-- Penyetuju untuk outlet perangkat ini, untuk disimpan di tablet. Hanya untuk yang boleh
-- berjualan di perangkat itu.
create function public.device_approvers(device_token text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  d public.devices;
begin
  if auth.uid() is null then
    raise exception 'Masuk dulu sebelum berjualan.';
  end if;
  d := app.device_by_token(device_token);
  if not (app.has_permission(d.business_id, 'take_payment') and app.can_access_outlet(d.business_id, d.outlet_id)
      and app.has_product(d.business_id, 'pos')) then
    raise exception 'Anda tidak punya izin terima pembayaran di outlet ini, atau langganan POS tidak aktif.';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
        'user_id', a.user_id,
        'name', a.name,
        'salt', a.salt,
        'hash', a.hash,
        'iterations', a.iterations,
        'permissions', a.permissions
      ) order by a.name)
    from (
      select p.user_id, coalesce(nullif(btrim(pr.full_name), ''), u.email, 'Tanpa Nama') as name, p.salt, p.hash, p.iterations,
        array(select x from unnest(array['give_discount', 'give_compliment', 'void_sale']::public.permission_code[]) x
          where app.can_approve(d.business_id, d.outlet_id, p.user_id, x)) as permissions
      from public.approver_pins p
      join auth.users u on u.id = p.user_id
      left join public.profiles pr on pr.user_id = p.user_id
      where p.business_id = d.business_id
    ) a
    where cardinality(a.permissions) > 0
  ), '[]'::jsonb);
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
