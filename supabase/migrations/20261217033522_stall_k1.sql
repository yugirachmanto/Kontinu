-- Tahap K1 (docs/instruksi-pos-v3.md): stall dan tiket CO per stall.
-- Stall hanya tempat cetak CO di dalam satu outlet; tidak ada laporan penjualan per stall.
-- Stall satu item: pengecualian menu di outlet, kalau tidak ada stall kategori di outlet,
-- kalau tidak ada stall aktif pertama outlet.

-- ---------------------------------------------------------------------------
-- 1) Stall per outlet. Outlet lama dan baru otomatis punya satu stall "Dapur".
-- ---------------------------------------------------------------------------

create table public.stations (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null,
  outlet_id uuid not null,
  name text not null check (btrim(name) <> '' and char_length(name) <= 40),
  position integer not null default 0,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (business_id, outlet_id, id),
  foreign key (business_id, outlet_id) references public.outlets (business_id, id)
);
create unique index stations_name_per_outlet on public.stations (outlet_id, lower(btrim(name)));

create function app.create_default_station()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.stations (business_id, outlet_id, name, position) values (new.business_id, new.id, 'Dapur', 1);
  return new;
end
$$;

create trigger default_station after insert on public.outlets
  for each row execute function app.create_default_station();

insert into public.stations (business_id, outlet_id, name, position)
  select o.business_id, o.id, 'Dapur', 1 from public.outlets o;

-- Stall bawaan per kategori per outlet (stall berbeda antar outlet).
create table public.outlet_category_stations (
  business_id uuid not null,
  outlet_id uuid not null,
  category_id uuid not null,
  station_id uuid not null,
  primary key (outlet_id, category_id),
  foreign key (business_id, outlet_id, station_id) references public.stations (business_id, outlet_id, id),
  foreign key (business_id, category_id) references public.menu_categories (business_id, id) on delete cascade
);
create index on public.outlet_category_stations (station_id);

-- Pengecualian per menu per outlet: kosong berarti ikut stall kategori.
alter table public.outlet_menu_items add column station_id uuid;
alter table public.outlet_menu_items add foreign key (business_id, outlet_id, station_id)
  references public.stations (business_id, outlet_id, id);
comment on column public.outlet_menu_items.station_id is 'Stall cetak CO khusus menu ini di outlet ini; kosong berarti ikut stall kategori';

-- Stall yang masih dipakai kategori aktif tidak bisa dinonaktifkan, dan outlet selalu punya
-- minimal satu stall aktif (menu tanpa stall dicetak di stall pertama).
create function app.guard_station_change()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if old.active and not new.active then
    if exists (
      select 1 from public.outlet_category_stations ocs
      join public.menu_categories c on c.id = ocs.category_id
      where ocs.station_id = old.id and c.active
    ) then
      raise exception 'Stall % masih dipakai kategori aktif. Pindahkan kategorinya ke stall lain dulu.', old.name;
    end if;
    if not exists (select 1 from public.stations s where s.outlet_id = old.outlet_id and s.active and s.id <> old.id) then
      raise exception 'Outlet harus punya minimal satu stall aktif.';
    end if;
  end if;
  return new;
end
$$;

create trigger guard before update on public.stations
  for each row execute function app.guard_station_change();

-- ---------------------------------------------------------------------------
-- 2) Hak akses: semua yang boleh mengakses outlet membaca (kasir butuh untuk cetak);
--    mengubah butuh izin ubah menu di outlet itu dan langganan POS aktif.
-- ---------------------------------------------------------------------------

alter table public.stations enable row level security;
alter table public.outlet_category_stations enable row level security;
grant select on public.stations, public.outlet_category_stations to authenticated;
grant insert (business_id, outlet_id, name, position), update (name, position, active) on public.stations to authenticated;
grant insert (business_id, outlet_id, category_id, station_id), update (station_id), delete
  on public.outlet_category_stations to authenticated;
grant insert (station_id), update (station_id) on public.outlet_menu_items to authenticated;

create policy read on public.stations for select to authenticated
  using (app.can_access_outlet(business_id, outlet_id));
create policy add on public.stations for insert to authenticated
  with check (app.has_permission(business_id, 'manage_menu') and app.can_access_outlet(business_id, outlet_id)
    and app.has_product(business_id, 'pos'));
create policy change on public.stations for update to authenticated
  using (app.has_permission(business_id, 'manage_menu') and app.can_access_outlet(business_id, outlet_id)
    and app.has_product(business_id, 'pos'))
  with check (app.has_permission(business_id, 'manage_menu') and app.can_access_outlet(business_id, outlet_id)
    and app.has_product(business_id, 'pos'));

create policy read on public.outlet_category_stations for select to authenticated
  using (app.can_access_outlet(business_id, outlet_id));
create policy add on public.outlet_category_stations for insert to authenticated
  with check (app.has_permission(business_id, 'manage_menu') and app.can_access_outlet(business_id, outlet_id)
    and app.has_product(business_id, 'pos'));
create policy change on public.outlet_category_stations for update to authenticated
  using (app.has_permission(business_id, 'manage_menu') and app.can_access_outlet(business_id, outlet_id)
    and app.has_product(business_id, 'pos'))
  with check (app.has_permission(business_id, 'manage_menu') and app.can_access_outlet(business_id, outlet_id)
    and app.has_product(business_id, 'pos'));
create policy remove on public.outlet_category_stations for delete to authenticated
  using (app.has_permission(business_id, 'manage_menu') and app.can_access_outlet(business_id, outlet_id)
    and app.has_product(business_id, 'pos'));

create trigger audit after insert or update or delete on public.stations
  for each row execute function app.write_audit();
create trigger audit after insert or update or delete on public.outlet_category_stations
  for each row execute function app.write_audit();

-- ---------------------------------------------------------------------------
-- 3) Tiket CO: setiap item tiket dapur menyimpan stall-nya (station_id, station_name), supaya
--    cetak ulang memakai stall yang sama walau pengaturan stall berubah. Ditentukan server saat
--    tiket disimpan, jadi tablet yang belum memuat ulang aplikasi tetap mendapat stall.
-- ---------------------------------------------------------------------------

create function app.item_station(target_outlet uuid, target_item uuid)
returns table (id uuid, name text) language sql stable security definer set search_path = '' as $$
  select s.id, s.name
  from public.stations s
  where s.outlet_id = target_outlet and s.active
  order by
    coalesce(s.id = (select omi.station_id from public.outlet_menu_items omi
      where omi.outlet_id = target_outlet and omi.menu_item_id = target_item), false) desc,
    coalesce(s.id = (select ocs.station_id from public.outlet_category_stations ocs
      join public.menu_items m on m.category_id = ocs.category_id
      where ocs.outlet_id = target_outlet and m.id = target_item), false) desc,
    s.position, s.name
  limit 1
$$;
revoke all on function app.item_station(uuid, uuid) from public, anon, authenticated;

create function app.kitchen_ticket_stations()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if jsonb_typeof(new.items) = 'array' then
    new.items := coalesce((
      select jsonb_agg(
        case when x ? 'station_id' then x
          else x || coalesce((
            select jsonb_build_object('station_id', st.id, 'station_name', st.name)
            from app.item_station(new.outlet_id, (x ->> 'menu_item_id')::uuid) st), '{}'::jsonb)
        end order by n)
      from jsonb_array_elements(new.items) with ordinality as e (x, n)), '[]'::jsonb);
  end if;
  return new;
end
$$;

create trigger stations before insert on public.kitchen_tickets
  for each row execute function app.kitchen_ticket_stations();
