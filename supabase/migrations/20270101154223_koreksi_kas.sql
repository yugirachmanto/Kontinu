-- Koreksi hitungan kas sesudah shift ditutup (salah ketik).
--
-- Dari halaman Shift di back office, oleh yang berizin close_day (termasuk kasir yang
-- punya izin itu; keputusan pemilik 1 Jan 2027). Alasan wajib, angka lama dan pengoreksinya
-- disimpan, dan hanya selama hari bisnisnya belum di-Settlement (boleh lagi bila hari dibuka
-- ulang). Kas seharusnya tetap.

create table public.shift_cash_corrections (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null,
  outlet_id uuid not null,
  shift_id uuid not null,
  old_counted bigint not null,
  new_counted bigint not null check (new_counted between 0 and 1000000000),
  reason text not null check (char_length(reason) between 1 and 280),
  corrected_by uuid not null references auth.users (id),
  corrected_at timestamptz not null default now(),
  foreign key (business_id, outlet_id) references public.outlets (business_id, id),
  foreign key (business_id, shift_id) references public.shifts (business_id, id)
);
create index on public.shift_cash_corrections (shift_id);
create index on public.shift_cash_corrections (outlet_id, corrected_at);

alter table public.shift_cash_corrections enable row level security;
revoke all on public.shift_cash_corrections from anon, authenticated;
grant all on public.shift_cash_corrections to service_role;
grant select on public.shift_cash_corrections to authenticated;
create policy read on public.shift_cash_corrections for select to authenticated
  using (app.can_access_outlet(business_id, outlet_id));

create trigger audit after insert or update or delete on public.shift_cash_corrections
  for each row execute function app.write_audit();

create function public.correct_shift_cash(target_shift uuid, new_counted bigint, reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  s record;
  bd record;
  note text;
begin
  if auth.uid() is null then
    raise exception 'Masuk dulu sebelum mengoreksi kas.';
  end if;
  select id, business_id, outlet_id into s from public.shifts where id = target_shift;
  if s.id is null or not app.can_close_day(s.business_id, s.outlet_id) then
    raise exception 'Anda tidak punya izin Settlement di outlet ini, atau langganan POS tidak aktif.';
  end if;

  -- Kunci yang sama dengan Settlement, jadi tidak bisa berbarengan.
  perform 1 from public.outlets where id = s.outlet_id for update;
  select id, business_id, outlet_id, business_day_id, closed_at, counted_cash into s
    from public.shifts where id = target_shift;
  if s.closed_at is null then
    raise exception 'Shift ini masih terbuka. Kas dihitung saat shift ditutup.';
  end if;
  select closed_at, reopened_at into bd from public.business_days where id = s.business_day_id;
  if app.day_state(bd.closed_at, bd.reopened_at) = 'settled' then
    raise exception 'Hari bisnis shift ini sudah di-Settlement. Buka ulang harinya dulu.';
  end if;
  if new_counted is null or new_counted not between 0 and 1000000000 then
    raise exception 'Isi hasil hitung kas antara Rp0 dan Rp1.000.000.000.';
  end if;
  note := nullif(btrim(coalesce(reason, '')), '');
  if note is null then
    raise exception 'Isi alasan koreksi.';
  end if;
  if char_length(note) > 280 then
    raise exception 'Alasan koreksi paling banyak 280 karakter.';
  end if;
  if new_counted = s.counted_cash then
    raise exception 'Angkanya sama dengan hitungan yang tersimpan.';
  end if;

  insert into public.shift_cash_corrections (business_id, outlet_id, shift_id, old_counted, new_counted, reason, corrected_by)
    values (s.business_id, s.outlet_id, s.id, s.counted_cash, new_counted, note, auth.uid());
  update public.shifts set counted_cash = new_counted where id = s.id;
end
$$;

revoke execute on function public.correct_shift_cash(uuid, bigint, text) from public, anon;
grant execute on function public.correct_shift_cash(uuid, bigint, text) to authenticated;
