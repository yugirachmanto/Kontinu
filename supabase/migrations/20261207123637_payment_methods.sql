-- Metode bayar per usaha, aktif per outlet. Diatur dengan izin manage_charges, karena ikut
-- menentukan uang yang diterima (seperti pajak dan pembulatan tunai).
--
-- Dua metode sistem ada di setiap usaha dan tidak bisa dihapus:
--  - Tunai (cash): satu-satunya yang masuk laci kas; selalu tersedia di semua outlet.
--  - Lewat Kanal (channel): dipakai otomatis oleh pesanan dari kanal online; tidak dipilih kasir.
-- Metode lain (QRIS statis, transfer, kartu, lainnya) dicatat manual oleh kasir.

create type public.payment_kind as enum ('cash', 'qris', 'transfer', 'card', 'other', 'channel');

create table public.payment_methods (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id),
  name text not null check (btrim(name) <> '' and char_length(name) <= 40),
  kind public.payment_kind not null,
  created_at timestamptz not null default now(),
  unique (business_id, id)
);
create unique index payment_methods_name_per_business on public.payment_methods (business_id, lower(btrim(name)));
create unique index payment_methods_one_system_kind on public.payment_methods (business_id, kind)
  where kind in ('cash', 'channel');

-- Ada baris = metode bisa dipilih kasir di outlet itu. Tunai dan Lewat Kanal tidak dicatat di sini.
create table public.outlet_payment_methods (
  business_id uuid not null,
  outlet_id uuid not null,
  method_id uuid not null,
  primary key (outlet_id, method_id),
  foreign key (business_id, outlet_id) references public.outlets (business_id, id),
  foreign key (business_id, method_id) references public.payment_methods (business_id, id)
);
create index on public.outlet_payment_methods (method_id);

create function app.guard_outlet_payment_method()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.payment_methods m where m.id = new.method_id and m.kind in ('cash', 'channel')) then
    raise exception 'Tunai dan Lewat Kanal selalu tersedia; tidak perlu diaktifkan per outlet.';
  end if;
  return new;
end
$$;

create trigger guard before insert on public.outlet_payment_methods
  for each row execute function app.guard_outlet_payment_method();

-- Metode sistem tidak bisa dihapus. Metode yang masih aktif di outlet mana pun juga tidak,
-- supaya orang yang hanya memegang sebagian outlet tidak ikut mencabutnya di outlet lain.
create function app.guard_payment_method_delete()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if old.kind in ('cash', 'channel') then
    raise exception 'Tunai dan Lewat Kanal tidak bisa dihapus.';
  end if;
  if exists (select 1 from public.outlet_payment_methods o where o.method_id = old.id) then
    raise exception 'Metode masih aktif di outlet. Nonaktifkan di semua outlet dulu.';
  end if;
  return old;
end
$$;

create trigger guard before delete on public.payment_methods
  for each row execute function app.guard_payment_method_delete();

-- ---------------------------------------------------------------------------
-- Bawaan: lima metode per usaha; metode non-sistem langsung aktif di setiap outlet,
-- tinggal dinonaktifkan yang tidak dipakai.
-- ---------------------------------------------------------------------------

create function app.create_default_payment_methods()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.payment_methods (business_id, name, kind) values
    (new.id, 'Tunai', 'cash'),
    (new.id, 'QRIS', 'qris'),
    (new.id, 'Transfer Bank', 'transfer'),
    (new.id, 'Kartu Debit/Kredit', 'card'),
    (new.id, 'Lewat Kanal', 'channel');
  return new;
end
$$;

create trigger default_payment_methods after insert on public.businesses
  for each row execute function app.create_default_payment_methods();

create function app.activate_payment_methods()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.outlet_payment_methods (business_id, outlet_id, method_id)
    select new.business_id, new.id, m.id from public.payment_methods m
    where m.business_id = new.business_id and m.kind not in ('cash', 'channel');
  return new;
end
$$;

create trigger default_payment_methods after insert on public.outlets
  for each row execute function app.activate_payment_methods();

insert into public.payment_methods (business_id, name, kind)
  select b.id, v.name, v.kind::public.payment_kind from public.businesses b
  cross join (values ('Tunai', 'cash'), ('QRIS', 'qris'), ('Transfer Bank', 'transfer'),
    ('Kartu Debit/Kredit', 'card'), ('Lewat Kanal', 'channel')) v (name, kind);

insert into public.outlet_payment_methods (business_id, outlet_id, method_id)
  select o.business_id, o.id, m.id from public.outlets o
  join public.payment_methods m on m.business_id = o.business_id and m.kind not in ('cash', 'channel');

-- ---------------------------------------------------------------------------
-- Hak akses. Anggota membaca (kasir butuh); mengubah butuh izin manage_charges dan
-- langganan POS; aktif per outlet juga butuh akses outlet itu. Klien hanya bisa
-- menambah metode non-sistem, dan jenisnya tidak bisa diubah setelah dibuat.
-- ---------------------------------------------------------------------------

alter table public.payment_methods enable row level security;
alter table public.outlet_payment_methods enable row level security;

grant select on public.payment_methods, public.outlet_payment_methods to authenticated;
grant insert (business_id, name, kind), update (name), delete on public.payment_methods to authenticated;
grant insert (business_id, outlet_id, method_id), delete on public.outlet_payment_methods to authenticated;

create policy read on public.payment_methods for select to authenticated using (app.is_member(business_id));
create policy add on public.payment_methods for insert to authenticated
  with check (kind not in ('cash', 'channel')
    and app.has_permission(business_id, 'manage_charges') and app.has_product(business_id, 'pos'));
create policy change on public.payment_methods for update to authenticated
  using (app.has_permission(business_id, 'manage_charges') and app.has_product(business_id, 'pos'))
  with check (app.has_permission(business_id, 'manage_charges') and app.has_product(business_id, 'pos'));
create policy remove on public.payment_methods for delete to authenticated
  using (app.has_permission(business_id, 'manage_charges') and app.has_product(business_id, 'pos'));

create policy read on public.outlet_payment_methods for select to authenticated
  using (app.can_access_outlet(business_id, outlet_id));
create policy add on public.outlet_payment_methods for insert to authenticated
  with check (app.has_permission(business_id, 'manage_charges') and app.can_access_outlet(business_id, outlet_id)
    and app.has_product(business_id, 'pos'));
create policy remove on public.outlet_payment_methods for delete to authenticated
  using (app.has_permission(business_id, 'manage_charges') and app.can_access_outlet(business_id, outlet_id)
    and app.has_product(business_id, 'pos'));

create trigger audit after insert or update or delete on public.payment_methods
  for each row execute function app.write_audit();
create trigger audit after insert or update or delete on public.outlet_payment_methods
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
