-- Kanal online (GoFood, GrabFood, ShopeeFood, dan kanal lain) per usaha,
-- aktif per outlet, dengan kenaikan harga persen dan harga khusus per menu.
-- Semua diatur dengan izin manage_menu, karena isinya harga menu.

-- ---------------------------------------------------------------------------
-- Kanal. Harga kanal = harga khusus bila ada; bila tidak, harga outlet (atau harga
-- dasar) dinaikkan markup_bps lalu dibulatkan ke atas ke kelipatan rounding_step.
-- ---------------------------------------------------------------------------

create table public.sales_channels (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id),
  name text not null check (btrim(name) <> '' and char_length(name) <= 40),
  -- Logo bawaan di /public/kanal; kanal buatan sendiri memakai huruf awal.
  logo text check (logo in ('gofood', 'grabfood', 'shopeefood')),
  markup_bps int not null default 0 check (markup_bps between 0 and 10000),
  rounding_step int not null default 1 check (rounding_step in (1, 100, 500, 1000)),
  unique (business_id, id)
);
create unique index sales_channels_name_per_business on public.sales_channels (business_id, lower(btrim(name)));

-- Ada baris = kanal dipakai di outlet itu.
create table public.outlet_sales_channels (
  business_id uuid not null,
  outlet_id uuid not null,
  channel_id uuid not null,
  primary key (outlet_id, channel_id),
  foreign key (business_id, outlet_id) references public.outlets (business_id, id),
  foreign key (business_id, channel_id) references public.sales_channels (business_id, id)
);
create index on public.outlet_sales_channels (channel_id);

-- Kanal yang masih aktif di outlet mana pun tidak bisa dihapus; nonaktifkan dulu di
-- tiap outlet. Dengan begitu orang yang hanya memegang sebagian outlet tidak bisa
-- ikut mencabut kanal di outlet lain lewat penghapusan.
create function app.guard_channel_delete()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.outlet_sales_channels c where c.channel_id = old.id) then
    raise exception 'Kanal masih aktif di outlet. Nonaktifkan di semua outlet dulu.';
  end if;
  return old;
end
$$;

create trigger guard before delete on public.sales_channels
  for each row execute function app.guard_channel_delete();

-- Harga khusus tidak dibulatkan dan sama di semua outlet.
create table public.channel_item_prices (
  business_id uuid not null,
  channel_id uuid not null,
  menu_item_id uuid not null,
  price bigint not null check (price > 0),
  primary key (channel_id, menu_item_id),
  foreign key (business_id, channel_id) references public.sales_channels (business_id, id) on delete cascade,
  foreign key (business_id, menu_item_id) references public.menu_items (business_id, id)
);
create index on public.channel_item_prices (menu_item_id);

-- Tiga kanal umum disiapkan untuk setiap usaha, belum aktif di outlet mana pun.
create function app.create_default_channels()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.sales_channels (business_id, name, logo)
    values (new.id, 'GoFood', 'gofood'), (new.id, 'GrabFood', 'grabfood'), (new.id, 'ShopeeFood', 'shopeefood');
  return new;
end
$$;

create trigger default_channels after insert on public.businesses
  for each row execute function app.create_default_channels();

insert into public.sales_channels (business_id, name, logo)
  select b.id, v.name, v.logo from public.businesses b
  cross join (values ('GoFood', 'gofood'), ('GrabFood', 'grabfood'), ('ShopeeFood', 'shopeefood')) v (name, logo);

-- ---------------------------------------------------------------------------
-- Hak akses. Anggota membaca (kasir butuh); mengubah butuh izin manage_menu dan
-- langganan POS aktif; aktif per outlet juga butuh akses outlet itu.
-- ---------------------------------------------------------------------------

alter table public.sales_channels enable row level security;
alter table public.outlet_sales_channels enable row level security;
alter table public.channel_item_prices enable row level security;

grant select on public.sales_channels, public.outlet_sales_channels, public.channel_item_prices to authenticated;
grant insert (business_id, name, markup_bps, rounding_step), update (name, markup_bps, rounding_step), delete
  on public.sales_channels to authenticated;
grant insert (business_id, outlet_id, channel_id), delete on public.outlet_sales_channels to authenticated;
grant insert (business_id, channel_id, menu_item_id, price), update (price), delete
  on public.channel_item_prices to authenticated;

create policy read on public.sales_channels for select to authenticated using (app.is_member(business_id));
create policy add on public.sales_channels for insert to authenticated
  with check (app.has_permission(business_id, 'manage_menu') and app.has_product(business_id, 'pos'));
create policy change on public.sales_channels for update to authenticated
  using (app.has_permission(business_id, 'manage_menu') and app.has_product(business_id, 'pos'))
  with check (app.has_permission(business_id, 'manage_menu') and app.has_product(business_id, 'pos'));
create policy remove on public.sales_channels for delete to authenticated
  using (app.has_permission(business_id, 'manage_menu') and app.has_product(business_id, 'pos'));

create policy read on public.outlet_sales_channels for select to authenticated
  using (app.can_access_outlet(business_id, outlet_id));
create policy add on public.outlet_sales_channels for insert to authenticated
  with check (app.has_permission(business_id, 'manage_menu') and app.can_access_outlet(business_id, outlet_id)
    and app.has_product(business_id, 'pos'));
create policy remove on public.outlet_sales_channels for delete to authenticated
  using (app.has_permission(business_id, 'manage_menu') and app.can_access_outlet(business_id, outlet_id)
    and app.has_product(business_id, 'pos'));

create policy read on public.channel_item_prices for select to authenticated using (app.is_member(business_id));
create policy add on public.channel_item_prices for insert to authenticated
  with check (app.has_permission(business_id, 'manage_menu') and app.has_product(business_id, 'pos'));
create policy change on public.channel_item_prices for update to authenticated
  using (app.has_permission(business_id, 'manage_menu') and app.has_product(business_id, 'pos'))
  with check (app.has_permission(business_id, 'manage_menu') and app.has_product(business_id, 'pos'));
create policy remove on public.channel_item_prices for delete to authenticated
  using (app.has_permission(business_id, 'manage_menu') and app.has_product(business_id, 'pos'));

create trigger audit after insert or update or delete on public.sales_channels
  for each row execute function app.write_audit();
create trigger audit after insert or update or delete on public.outlet_sales_channels
  for each row execute function app.write_audit();
create trigger audit after insert or update or delete on public.channel_item_prices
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
