-- Hari bisnis dan shift kasir.
--
-- Hari bisnis: tanggalnya ditetapkan saat shift pertama dibuka, yaitu tanggal di zona
-- waktu outlet setelah dikurangi jam ganti hari, lalu berlaku sampai hari ditutup.
-- Penjualan lewat tengah malam tetap masuk hari yang sedang terbuka. Satu hari terbuka
-- per outlet. Tutup Hari di sini versi sederhana; laporan Settlement menyusul.
--
-- Shift: satu shift terbuka per outlet (satu kasir per outlet di versi pertama).
-- Dibuka dan ditutup dari perangkat kasir yang terpasang (token perangkat), oleh orang
-- yang berizin run_shift. Hitung kas buta: kas seharusnya baru dihitung dan disimpan
-- saat shift ditutup, setelah kasir mengisi hasil hitungnya.

create or replace function app.default_permission(target_role public.member_role, target_permission public.permission_code)
returns boolean language sql immutable set search_path = '' as $$
  select case target_permission
    when 'manage_tables' then target_role = any (array['owner', 'manager']::public.member_role[])
    when 'manage_menu' then target_role = any (array['owner', 'manager']::public.member_role[])
    when 'manage_charges' then target_role = 'owner'
    when 'manage_devices' then target_role = any (array['owner', 'manager']::public.member_role[])
    when 'run_shift' then target_role = any (array['owner', 'manager', 'cashier']::public.member_role[])
    when 'close_day' then target_role = any (array['owner', 'manager']::public.member_role[])
    else false
  end
$$;

-- Modal awal bawaan per outlet: terisi otomatis saat buka shift, kasir boleh mengubah.
alter table public.charge_settings
  add column opening_cash bigint not null default 0 check (opening_cash between 0 and 100000000);
grant update (opening_cash) on public.charge_settings to authenticated;

create table public.business_days (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null,
  outlet_id uuid not null,
  business_date date not null,
  opened_at timestamptz not null default now(),
  opened_by uuid not null references auth.users (id),
  closed_at timestamptz,
  closed_by uuid references auth.users (id),
  unique (business_id, id),
  unique (outlet_id, id),
  unique (outlet_id, business_date),
  foreign key (business_id, outlet_id) references public.outlets (business_id, id),
  check ((closed_at is null) = (closed_by is null))
);
create unique index business_days_one_open on public.business_days (outlet_id) where closed_at is null;

create table public.shifts (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null,
  outlet_id uuid not null,
  business_day_id uuid not null,
  device_id uuid not null,
  number int not null check (number between 1 and 99),
  opened_at timestamptz not null default now(),
  opened_by uuid not null references auth.users (id),
  opening_cash bigint not null check (opening_cash between 0 and 100000000),
  closed_at timestamptz,
  closed_by uuid references auth.users (id),
  counted_cash bigint check (counted_cash between 0 and 1000000000),
  expected_cash bigint,
  unique (business_id, id),
  unique (business_day_id, number),
  foreign key (business_id, outlet_id) references public.outlets (business_id, id),
  foreign key (outlet_id, business_day_id) references public.business_days (outlet_id, id),
  foreign key (business_id, device_id) references public.devices (business_id, id),
  check ((closed_at is null) = (closed_by is null)),
  check ((closed_at is null) = (counted_cash is null)),
  check ((closed_at is null) = (expected_cash is null))
);
create unique index shifts_one_open on public.shifts (outlet_id) where closed_at is null;
create index on public.shifts (device_id);

-- ---------------------------------------------------------------------------
-- Fungsi bantu (tidak bisa dipanggil pengguna).
-- ---------------------------------------------------------------------------

-- Perangkat dari tokennya; hanya yang terpasang dan belum dicabut.
create function app.device_by_token(device_token text)
returns public.devices language plpgsql stable security definer set search_path = '' as $$
declare
  d public.devices;
begin
  select * into d from public.devices
    where token_hash = sha256(convert_to(coalesce(device_token, ''), 'UTF8')) and revoked_at is null;
  if d.id is null then
    raise exception 'Perangkat ini belum terpasang atau sudah dicabut. Pasang ulang dengan kode dari back office.';
  end if;
  return d;
end
$$;

create function app.can_run_shift(target_business uuid, target_outlet uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select app.has_permission(target_business, 'run_shift')
    and app.can_access_outlet(target_business, target_outlet)
    and app.has_product(target_business, 'pos')
$$;

-- Tanggal bisnis untuk hari yang dibuka sekarang: tanggal di zona waktu outlet setelah
-- dikurangi jam ganti hari (bawaan 00.00, sama dengan tanggal kalender).
create function app.business_date_now(target_outlet uuid)
returns date language sql stable security definer set search_path = '' as $$
  select ((now() at time zone o.timezone) - make_interval(mins => o.day_cutoff_minutes))::date
  from public.outlets o where o.id = target_outlet
$$;

-- Kas seharusnya di laci. Belum ada penjualan, jadi sama dengan modal awal; migrasi
-- penjualan mengganti fungsi ini (ditambah pembayaran tunai dikurangi kembalian).
create function app.shift_expected_cash(target_shift uuid)
returns bigint language sql stable security definer set search_path = '' as $$
  select s.opening_cash from public.shifts s where s.id = target_shift
$$;

-- ---------------------------------------------------------------------------
-- Fungsi yang dipanggil aplikasi kasir dan back office.
-- ---------------------------------------------------------------------------

create function public.open_shift(device_token text, opening_cash bigint)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  d public.devices;
  o record;
  day_id uuid;
  day_date date;
  next_number int;
  s record;
begin
  if auth.uid() is null then
    raise exception 'Masuk dulu sebelum membuka shift.';
  end if;
  d := app.device_by_token(device_token);
  if not app.can_run_shift(d.business_id, d.outlet_id) then
    raise exception 'Anda tidak punya izin buka dan tutup shift di outlet ini, atau langganan POS tidak aktif.';
  end if;
  if opening_cash is null or opening_cash not between 0 and 100000000 then
    raise exception 'Modal awal harus antara Rp0 dan Rp100.000.000.';
  end if;

  -- Kunci outlet: buka shift, buka hari, dan tutup hari tidak boleh berbarengan.
  select id, active into o from public.outlets where id = d.outlet_id for update;
  if not o.active then
    raise exception 'Outlet ini nonaktif.';
  end if;
  if exists (select 1 from public.shifts where outlet_id = d.outlet_id and closed_at is null) then
    raise exception 'Masih ada shift terbuka di outlet ini. Tutup dulu sebelum membuka shift baru.';
  end if;

  select id, business_date into day_id, day_date from public.business_days
    where outlet_id = d.outlet_id and closed_at is null;
  if day_id is null then
    day_date := app.business_date_now(d.outlet_id);
    if exists (select 1 from public.business_days where outlet_id = d.outlet_id and business_date = day_date) then
      raise exception 'Hari bisnis % sudah ditutup. Shift baru bisa dibuka setelah jam ganti hari.', to_char(day_date, 'DD-MM-YYYY');
    end if;
    insert into public.business_days (business_id, outlet_id, business_date, opened_by)
      values (d.business_id, d.outlet_id, day_date, auth.uid())
      returning id into day_id;
  end if;

  select coalesce(max(number), 0) + 1 into next_number from public.shifts where business_day_id = day_id;
  if next_number > 99 then
    raise exception 'Sudah 99 shift di hari bisnis ini. Tutup hari dulu.';
  end if;

  insert into public.shifts (business_id, outlet_id, business_day_id, device_id, number, opened_by, opening_cash)
    values (d.business_id, d.outlet_id, day_id, d.id, next_number, auth.uid(), open_shift.opening_cash)
    returning id, number, opened_at into s;
  update public.devices set last_seen_at = now() where id = d.id;

  return jsonb_build_object(
    'shift_id', s.id,
    'number', s.number,
    'business_date', day_date,
    'opening_cash', open_shift.opening_cash,
    'opened_at', s.opened_at
  );
end
$$;

-- Hitung kas buta: kasir mengirim hasil hitungnya; kas seharusnya dan selisih baru
-- dikembalikan setelah tersimpan. Hanya dari perangkat yang membuka shift (lacinya di sana).
create function public.close_shift(device_token text, counted_cash bigint)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  d public.devices;
  s record;
  expected bigint;
begin
  if auth.uid() is null then
    raise exception 'Masuk dulu sebelum menutup shift.';
  end if;
  d := app.device_by_token(device_token);
  if not app.can_run_shift(d.business_id, d.outlet_id) then
    raise exception 'Anda tidak punya izin buka dan tutup shift di outlet ini, atau langganan POS tidak aktif.';
  end if;
  if counted_cash is null or counted_cash not between 0 and 1000000000 then
    raise exception 'Isi hasil hitung kas antara Rp0 dan Rp1.000.000.000.';
  end if;

  perform 1 from public.outlets where id = d.outlet_id for update;
  select sh.id, sh.number, sh.device_id, sh.opening_cash, dv.number as device_number into s
    from public.shifts sh join public.devices dv on dv.id = sh.device_id
    where sh.outlet_id = d.outlet_id and sh.closed_at is null;
  if s.id is null then
    raise exception 'Tidak ada shift terbuka di outlet ini.';
  end if;
  -- Perangkat yang membuka shift sudah dicabut: boleh ditutup dari perangkat lain di outlet ini.
  if s.device_id <> d.id and exists (select 1 from public.devices where id = s.device_id and revoked_at is null) then
    raise exception 'Shift ini dibuka di perangkat K%. Tutup dari perangkat itu.', s.device_number;
  end if;

  expected := app.shift_expected_cash(s.id);
  update public.shifts
    set closed_at = now(), closed_by = auth.uid(), counted_cash = close_shift.counted_cash, expected_cash = expected
    where id = s.id;
  update public.devices set last_seen_at = now() where id = d.id;

  return jsonb_build_object(
    'shift_id', s.id,
    'number', s.number,
    'opening_cash', s.opening_cash,
    'expected_cash', expected,
    'counted_cash', close_shift.counted_cash,
    'difference', close_shift.counted_cash - expected
  );
end
$$;

create function public.close_business_day(target_outlet uuid)
returns date language plpgsql security definer set search_path = '' as $$
declare
  o record;
  closed date;
begin
  select id, business_id into o from public.outlets where id = target_outlet;
  if o.id is null or not (app.has_permission(o.business_id, 'close_day')
      and app.can_access_outlet(o.business_id, o.id) and app.has_product(o.business_id, 'pos')) then
    raise exception 'Anda tidak punya izin tutup hari di outlet ini, atau langganan POS tidak aktif.';
  end if;

  perform 1 from public.outlets where id = target_outlet for update;
  if exists (select 1 from public.shifts where outlet_id = target_outlet and closed_at is null) then
    raise exception 'Masih ada shift terbuka. Tutup shift dulu sebelum menutup hari.';
  end if;
  update public.business_days set closed_at = now(), closed_by = auth.uid()
    where outlet_id = target_outlet and closed_at is null
    returning business_date into closed;
  if closed is null then
    raise exception 'Tidak ada hari bisnis yang terbuka di outlet ini.';
  end if;
  return closed;
end
$$;

-- ---------------------------------------------------------------------------
-- Hak akses. Yang boleh mengakses outlet membaca hari bisnis dan shift-nya.
-- Klien tidak pernah menulis langsung; semuanya lewat fungsi di atas.
-- ---------------------------------------------------------------------------

alter table public.business_days enable row level security;
alter table public.shifts enable row level security;

grant select on public.business_days, public.shifts to authenticated;

create policy read on public.business_days for select to authenticated
  using (app.can_access_outlet(business_id, outlet_id));
create policy read on public.shifts for select to authenticated
  using (app.can_access_outlet(business_id, outlet_id));

create trigger audit after insert or update or delete on public.business_days
  for each row execute function app.write_audit();
create trigger audit after insert or update or delete on public.shifts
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
  public.revoke_device(uuid), public.claim_device(text),
  public.open_shift(text, bigint), public.close_shift(text, bigint), public.close_business_day(uuid)
  to authenticated;
