-- Perangkat kasir per outlet. Didaftarkan di back office oleh pemegang izin
-- manage_devices, lalu dipasang di tablet kasir dengan kode pasangan 6 karakter yang
-- berlaku 15 menit. Setelah dipasang, tablet memegang token rahasia; server hanya
-- menyimpan hash-nya. Perangkat bisa dicabut. HP pelayan tidak didaftarkan.

create or replace function app.default_permission(target_role public.member_role, target_permission public.permission_code)
returns boolean language sql immutable set search_path = '' as $$
  select case target_permission
    when 'manage_tables' then target_role = any (array['owner', 'manager']::public.member_role[])
    when 'manage_menu' then target_role = any (array['owner', 'manager']::public.member_role[])
    when 'manage_charges' then target_role = 'owner'
    when 'manage_devices' then target_role = any (array['owner', 'manager']::public.member_role[])
    else false
  end
$$;

-- ---------------------------------------------------------------------------
-- Perangkat. Nomor (K1, K2, …) dipakai di nomor struk, jadi tidak pernah dipakai
-- ulang setelah perangkat dipasang: perangkat yang dicabut tetap disimpan.
-- Kasir utama menerima pesanan dari HP pelayan dan mencetak tiket dapur.
-- ---------------------------------------------------------------------------

create table public.devices (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null,
  outlet_id uuid not null,
  number int not null check (number between 1 and 99),
  name text not null check (btrim(name) <> '' and char_length(name) <= 40),
  is_primary boolean not null default false,
  token_hash bytea,
  paired_at timestamptz,
  paired_by uuid references auth.users (id),
  last_seen_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  unique (business_id, id),
  unique (outlet_id, number),
  foreign key (business_id, outlet_id) references public.outlets (business_id, id),
  check (token_hash is null or (paired_at is not null and revoked_at is null)),
  check (not is_primary or (paired_at is not null and revoked_at is null))
);
create unique index devices_one_primary_per_outlet on public.devices (outlet_id) where is_primary;
create unique index devices_token on public.devices (token_hash) where token_hash is not null;

-- Kode pasangan disimpan terpisah supaya hanya pengelola perangkat yang bisa membacanya,
-- bukan semua orang yang boleh melihat daftar perangkat outlet.
create table public.device_pair_codes (
  device_id uuid primary key,
  business_id uuid not null,
  outlet_id uuid not null,
  code text not null unique check (code ~ '^[A-HJ-NP-Z2-9]{6}$'),
  expires_at timestamptz not null,
  foreign key (business_id, device_id) references public.devices (business_id, id) on delete cascade,
  foreign key (business_id, outlet_id) references public.outlets (business_id, id)
);

-- ---------------------------------------------------------------------------
-- Fungsi bantu (tidak bisa dipanggil pengguna).
-- ---------------------------------------------------------------------------

-- Boleh mengelola perangkat di outlet ini: izin, akses outlet, dan langganan POS.
create function app.can_manage_devices(target_business uuid, target_outlet uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select app.has_permission(target_business, 'manage_devices')
    and app.can_access_outlet(target_business, target_outlet)
    and app.has_product(target_business, 'pos')
$$;

-- Kode 6 karakter tanpa yang mudah tertukar (0/O, 1/I). 32 simbol dari byte acak
-- gen_random_uuid (v4), sehingga tidak berat sebelah.
create function app.issue_pair_code(target_device uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare
  alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  bytes bytea;
  new_code text;
  d record;
begin
  select business_id, outlet_id into d from public.devices where id = target_device;
  delete from public.device_pair_codes where device_id = target_device or expires_at < now() - interval '1 day';
  loop
    bytes := uuid_send(gen_random_uuid());
    new_code := '';
    for i in 0..5 loop
      new_code := new_code || substr(alphabet, get_byte(bytes, i) % 32 + 1, 1);
    end loop;
    begin
      insert into public.device_pair_codes (device_id, business_id, outlet_id, code, expires_at)
        values (target_device, d.business_id, d.outlet_id, new_code, now() + interval '15 minutes');
      return new_code;
    exception when unique_violation then
      -- Kode kebetulan sama dengan kode lain; coba lagi.
    end;
  end loop;
end
$$;

-- ---------------------------------------------------------------------------
-- Perintah untuk back office.
-- ---------------------------------------------------------------------------

create function public.add_device(target_outlet uuid, device_name text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  target_business uuid;
  next_number int;
  new_id uuid;
begin
  select business_id into target_business from public.outlets where id = target_outlet;
  if target_business is null or not app.can_manage_devices(target_business, target_outlet) then
    raise exception 'Anda tidak punya izin kelola perangkat di outlet ini, atau langganan POS tidak aktif.';
  end if;
  -- Kunci outlet supaya dua penambahan bersamaan tidak mendapat nomor yang sama.
  perform 1 from public.outlets where id = target_outlet for update;
  select coalesce(max(number), 0) + 1 into next_number from public.devices where outlet_id = target_outlet;
  if next_number > 99 then
    raise exception 'Outlet ini sudah mencapai 99 perangkat.';
  end if;
  insert into public.devices (business_id, outlet_id, number, name)
    values (target_business, target_outlet, next_number, coalesce(nullif(btrim(device_name), ''), 'Kasir ' || next_number))
    returning id into new_id;
  perform app.issue_pair_code(new_id);
  return new_id;
end
$$;

create function public.renew_pair_code(target_device uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  d record;
begin
  select business_id, outlet_id, paired_at, revoked_at into d from public.devices where id = target_device for update;
  if d.business_id is null or not app.can_manage_devices(d.business_id, d.outlet_id) then
    raise exception 'Anda tidak punya izin kelola perangkat di outlet ini, atau langganan POS tidak aktif.';
  end if;
  if d.paired_at is not null or d.revoked_at is not null then
    raise exception 'Perangkat ini sudah dipasang. Tambah perangkat baru untuk tablet lain.';
  end if;
  perform app.issue_pair_code(target_device);
end
$$;

create function public.set_primary_device(target_device uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  d record;
begin
  select business_id, outlet_id, paired_at, revoked_at into d from public.devices where id = target_device;
  if d.business_id is null or not app.can_manage_devices(d.business_id, d.outlet_id) then
    raise exception 'Anda tidak punya izin kelola perangkat di outlet ini, atau langganan POS tidak aktif.';
  end if;
  if d.paired_at is null or d.revoked_at is not null then
    raise exception 'Hanya perangkat yang sudah dipasang dan belum dicabut yang bisa menjadi kasir utama.';
  end if;
  perform 1 from public.outlets where id = d.outlet_id for update;
  update public.devices set is_primary = false where outlet_id = d.outlet_id and is_primary and id <> target_device;
  update public.devices set is_primary = true where id = target_device;
end
$$;

-- Mencabut: token tidak berlaku lagi. Perangkat tetap tercatat untuk riwayat struk.
create function public.revoke_device(target_device uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  d record;
begin
  select business_id, outlet_id, paired_at, revoked_at into d from public.devices where id = target_device for update;
  if d.business_id is null or not app.can_manage_devices(d.business_id, d.outlet_id) then
    raise exception 'Anda tidak punya izin kelola perangkat di outlet ini, atau langganan POS tidak aktif.';
  end if;
  if d.paired_at is null then
    raise exception 'Perangkat ini belum dipasang. Hapus saja dari daftar.';
  end if;
  if d.revoked_at is not null then
    raise exception 'Perangkat ini sudah dicabut.';
  end if;
  update public.devices set revoked_at = now(), token_hash = null, is_primary = false where id = target_device;
end
$$;

-- ---------------------------------------------------------------------------
-- Memasang di tablet kasir: orang yang masuk dan boleh mengakses outlet itu
-- mengetik kode. Token dikembalikan sekali dan disimpan tablet.
-- ---------------------------------------------------------------------------

create function public.claim_device(pair_code text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  clean text := upper(regexp_replace(coalesce(pair_code, ''), '[^A-Za-z0-9]', '', 'g'));
  c record;
  d record;
  token text;
  primary_now boolean;
begin
  if auth.uid() is null then
    raise exception 'Masuk dulu sebelum memasang perangkat.';
  end if;
  select device_id, business_id, outlet_id, expires_at into c
    from public.device_pair_codes where code = clean for update;
  if c.device_id is null or c.expires_at < now() then
    raise exception 'Kode salah atau sudah kedaluwarsa. Minta kode baru di back office.';
  end if;
  if not (app.can_access_outlet(c.business_id, c.outlet_id) and app.has_product(c.business_id, 'pos')) then
    raise exception 'Akun Anda tidak punya akses ke outlet perangkat ini, atau langganan POS tidak aktif.';
  end if;

  -- Kunci outlet supaya hanya satu perangkat yang otomatis menjadi kasir utama.
  perform 1 from public.outlets where id = c.outlet_id for update;
  primary_now := not exists (select 1 from public.devices where outlet_id = c.outlet_id and is_primary);
  token := encode(uuid_send(gen_random_uuid()) || uuid_send(gen_random_uuid()), 'hex');

  update public.devices
    set token_hash = sha256(convert_to(token, 'UTF8')), paired_at = now(), paired_by = auth.uid(), is_primary = primary_now
    where id = c.device_id and paired_at is null and revoked_at is null
    returning id, number, name, is_primary into d;
  delete from public.device_pair_codes where device_id = c.device_id;
  if d.id is null then
    raise exception 'Kode salah atau sudah kedaluwarsa. Minta kode baru di back office.';
  end if;

  return jsonb_build_object(
    'device_id', d.id,
    'token', token,
    'business_id', c.business_id,
    'outlet_id', c.outlet_id,
    'outlet_code', (select code from public.outlets where id = c.outlet_id),
    'outlet_name', (select name from public.outlets where id = c.outlet_id),
    'number', d.number,
    'name', d.name,
    'is_primary', d.is_primary
  );
end
$$;

-- ---------------------------------------------------------------------------
-- Hak akses. Yang boleh mengakses outlet melihat daftar perangkat (tanpa hash token);
-- kode pasangan hanya untuk pengelola perangkat. Klien hanya boleh mengganti nama
-- dan menghapus perangkat yang belum dipasang; sisanya lewat fungsi di atas.
-- ---------------------------------------------------------------------------

alter table public.devices enable row level security;
alter table public.device_pair_codes enable row level security;

grant select (id, business_id, outlet_id, number, name, is_primary, paired_at, paired_by, last_seen_at, revoked_at, created_at)
  on public.devices to authenticated;
grant update (name), delete on public.devices to authenticated;
grant select on public.device_pair_codes to authenticated;

create policy read on public.devices for select to authenticated
  using (app.can_access_outlet(business_id, outlet_id));
create policy change on public.devices for update to authenticated
  using (app.can_manage_devices(business_id, outlet_id))
  with check (app.can_manage_devices(business_id, outlet_id));
create policy remove on public.devices for delete to authenticated
  using (paired_at is null and app.can_manage_devices(business_id, outlet_id));

create policy read on public.device_pair_codes for select to authenticated
  using (app.can_manage_devices(business_id, outlet_id));

create trigger audit after insert or update or delete on public.devices
  for each row execute function app.write_audit();

-- ---------------------------------------------------------------------------
-- Hak jalankan: cabut semua, lalu beri satu per satu.
-- ---------------------------------------------------------------------------

revoke execute on all functions in schema app from public, anon, authenticated;
grant execute on function
  app.has_role(uuid, public.member_role[]), app.is_member(uuid), app.can_access_outlet(uuid, uuid),
  app.can_manage_outlet(uuid, uuid), app.shares_business(uuid),
  app.has_product(uuid, public.product_code), app.has_any_product(uuid),
  app.has_permission(uuid, public.permission_code), app.default_permission(public.member_role, public.permission_code),
  app.can_manage_devices(uuid, uuid)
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
  public.revoke_device(uuid), public.claim_device(text)
  to authenticated;
