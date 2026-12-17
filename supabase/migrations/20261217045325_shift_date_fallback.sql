-- Shift susulan dengan tanggal bisnis basi tidak lagi ditolak.
-- Kasus: hari bisnis ditutup di back office, lalu tablet yang offline membuka shift dengan
-- tanggal hari lama yang masih tersimpan. Server dulu menolak ("Tanggal bisnis shift tidak
-- cocok dengan jam bukanya"), sehingga shift dan semua penjualannya macet di antrean tablet.
-- Sekarang tanggal yang terlalu jauh dari jam buka diganti tanggal menurut jam buka; aturan
-- lain (hari terbuka di server dipakai, hari tertutup ditandai ada data susulan) tetap.
-- Hanya badan fungsi yang berubah; hak akses tetap.

create or replace function public.open_shift(device_token text, shift jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  d public.devices;
  o record;
  sid uuid;
  cash bigint;
  opened timestamptz;
  wanted date;
  natural_date date;
  late boolean;
  actor uuid;
  day_id uuid;
  day_date date;
  found_id uuid;
  found_closed boolean;
  next_number int;
  clash boolean := false;
begin
  if auth.uid() is null then
    raise exception 'Masuk dulu sebelum membuka shift.';
  end if;
  d := app.device_by_token(device_token);
  if not app.can_run_shift(d.business_id, d.outlet_id) then
    raise exception 'Anda tidak punya izin buka dan tutup shift di outlet ini, atau langganan POS tidak aktif.';
  end if;
  begin
    sid := (shift ->> 'id')::uuid;
    cash := (shift ->> 'opening_cash')::bigint;
    opened := coalesce((shift ->> 'opened_at')::timestamptz, now());
    wanted := (shift ->> 'business_date')::date;
    late := coalesce((shift ->> 'offline')::boolean, false);
    actor := (shift ->> 'opened_by')::uuid;
  exception when others then
    raise exception 'Data shift tidak sah.';
  end;
  if sid is null then
    raise exception 'Data shift tidak lengkap.';
  end if;
  if cash is null or cash not between 0 and 100000000 then
    raise exception 'Modal awal harus antara Rp0 dan Rp100.000.000.';
  end if;
  if opened > now() + interval '5 minutes' or opened < now() - interval '7 days' then
    raise exception 'Jam buka shift tidak cocok dengan jam server. Periksa pengaturan jam perangkat.';
  end if;
  late := late or opened < now() - interval '2 minutes';

  -- Kunci outlet: buka shift, buka hari, dan tutup hari tidak boleh berbarengan.
  select id, active into o from public.outlets where id = d.outlet_id for update;

  -- Kiriman ulang: shift yang sama sudah tersimpan.
  if exists (select 1 from public.shifts where id = sid) then
    if not exists (select 1 from public.shifts where id = sid and device_id = d.id) then
      raise exception 'ID shift sudah dipakai.';
    end if;
    return app.shift_result(sid) || jsonb_build_object('repeated', true);
  end if;

  if not o.active then
    raise exception 'Outlet ini nonaktif.';
  end if;
  if exists (select 1 from public.shifts where device_id = d.id and closed_at is null) then
    raise exception 'Perangkat ini masih punya shift terbuka. Tutup dulu sebelum membuka shift baru.';
  end if;
  if exists (select 1 from public.shifts where outlet_id = d.outlet_id and closed_at is null and not conflict) then
    if not late then
      raise exception 'Masih ada shift terbuka di outlet ini. Tutup dulu sebelum membuka shift baru.';
    end if;
    clash := true;
  end if;

  select id, business_date into day_id, day_date from public.business_days
    where outlet_id = d.outlet_id and closed_at is null;
  if late then
    natural_date := app.business_date_at(d.outlet_id, opened);
    wanted := coalesce(wanted, natural_date);
    -- Tanggal dari tablet basi (hari itu sudah lama ditutup saat tablet offline) atau terlalu
    -- jauh: pakai tanggal menurut jam bukanya. Shift dan penjualannya tetap tercatat, bukan ditolak.
    if wanted not between natural_date - 2 and natural_date + 1 then
      wanted := natural_date;
    end if;
    if day_id is null or day_date <> wanted then
      select id, closed_at is not null into found_id, found_closed from public.business_days
        where outlet_id = d.outlet_id and business_date = wanted;
      if found_id is not null then
        -- Hari yang dimaksud tablet sudah ada (biasanya sudah ditutup): masukkan ke sana.
        day_id := found_id;
        day_date := wanted;
        if found_closed then
          update public.business_days set late_data = true where id = found_id;
        end if;
      elsif day_id is null then
        insert into public.business_days (business_id, outlet_id, business_date, opened_at, opened_by)
          values (d.business_id, d.outlet_id, wanted, opened, app.acting_user(d.business_id, d.outlet_id, actor))
          returning id, business_date into day_id, day_date;
      end if;
      -- Selain itu: ada hari terbuka dengan tanggal lain; hari di server yang dipakai.
    end if;
  elsif day_id is null then
    day_date := app.business_date_at(d.outlet_id, now());
    if exists (select 1 from public.business_days where outlet_id = d.outlet_id and business_date = day_date) then
      raise exception 'Hari bisnis % sudah ditutup. Shift baru bisa dibuka setelah jam ganti hari.', to_char(day_date, 'DD-MM-YYYY');
    end if;
    insert into public.business_days (business_id, outlet_id, business_date, opened_by)
      values (d.business_id, d.outlet_id, day_date, app.acting_user(d.business_id, d.outlet_id, actor))
      returning id into day_id;
  end if;

  select coalesce(max(number), 0) + 1 into next_number from public.shifts where business_day_id = day_id;
  if next_number > 99 then
    raise exception 'Sudah 99 shift di hari bisnis ini. Tutup hari dulu.';
  end if;

  insert into public.shifts (id, business_id, outlet_id, business_day_id, device_id, number, opened_at, opened_by,
      opening_cash, offline, conflict)
    values (sid, d.business_id, d.outlet_id, day_id, d.id, next_number, opened,
      app.acting_user(d.business_id, d.outlet_id, actor), cash, late, clash);
  update public.devices set last_seen_at = now() where id = d.id;

  return app.shift_result(sid) || jsonb_build_object('repeated', false);
end
$$;
