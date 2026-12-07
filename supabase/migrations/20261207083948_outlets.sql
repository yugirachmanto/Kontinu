-- Pengaturan outlet oleh pemilik.
-- Kode outlet tetap setelah dibuat, karena dipakai di nomor struk dan laporan.

grant insert (business_id, code, name, timezone, day_cutoff_minutes) on public.outlets to authenticated;
grant update (name, timezone, day_cutoff_minutes, active) on public.outlets to authenticated;

create policy add on public.outlets for insert to authenticated
  with check (app.has_role(business_id, array['owner']::public.member_role[]) and app.has_any_product(business_id));
create policy change on public.outlets for update to authenticated
  using (app.has_role(business_id, array['owner']::public.member_role[]) and app.has_any_product(business_id))
  with check (app.has_role(business_id, array['owner']::public.member_role[]) and app.has_any_product(business_id));

-- Outlet baru selalu aktif, dan usaha tidak boleh kehilangan outlet aktif terakhirnya.
create function app.guard_outlet()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    new.active := true;
    return new;
  end if;
  if old.active and not new.active then
    -- Kunci usaha supaya dua penonaktifan bersamaan tidak sama-sama lolos.
    perform 1 from public.businesses where id = new.business_id for update;
  end if;
  if old.active and not new.active and not exists (
    select 1 from public.outlets o
    where o.business_id = new.business_id and o.id <> new.id and o.active
  ) then
    raise exception 'Outlet aktif terakhir tidak bisa dinonaktifkan';
  end if;
  return new;
end
$$;

create trigger guard before insert or update on public.outlets
  for each row execute function app.guard_outlet();
create trigger audit after insert or update or delete on public.outlets
  for each row execute function app.write_audit();

revoke execute on function app.guard_outlet() from public, anon, authenticated;
