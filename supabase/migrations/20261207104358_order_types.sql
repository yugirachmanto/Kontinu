-- Jenis pesanan per outlet: makan di tempat, bawa pulang, online.
-- Diatur oleh pemegang izin manage_charges, karena "kena service" ikut menentukan tagihan.

create type public.order_type as enum ('dine_in', 'takeaway', 'online');

-- ---------------------------------------------------------------------------
-- Tiga baris per outlet, dibuat otomatis dan tidak bisa ditambah atau dihapus klien.
-- Nomor antrean mulai dari 1 tiap hari bisnis dan diberikan perangkat kasir (tahap 4).
-- ---------------------------------------------------------------------------

create table public.order_type_settings (
  outlet_id uuid not null,
  order_type public.order_type not null,
  business_id uuid not null,
  enabled boolean not null,
  queue_number boolean not null,
  service_charge boolean not null,
  primary key (outlet_id, order_type),
  foreign key (business_id, outlet_id) references public.outlets (business_id, id)
);

create function app.create_order_type_settings()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.order_type_settings (business_id, outlet_id, order_type, enabled, queue_number, service_charge)
    values
      (new.business_id, new.id, 'dine_in', true, false, true),
      (new.business_id, new.id, 'takeaway', true, true, false),
      (new.business_id, new.id, 'online', false, true, false);
  return new;
end
$$;

create trigger default_order_types after insert on public.outlets
  for each row execute function app.create_order_type_settings();

insert into public.order_type_settings (business_id, outlet_id, order_type, enabled, queue_number, service_charge)
  select o.business_id, o.id, v.order_type::public.order_type, v.enabled, v.queue_number, v.service_charge
  from public.outlets o
  cross join (values ('dine_in', true, false, true), ('takeaway', true, true, false), ('online', false, true, false))
    v (order_type, enabled, queue_number, service_charge);

-- Outlet harus selalu punya minimal satu jenis pesanan aktif.
create function app.guard_order_types()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if old.enabled and not new.enabled then
    -- Kunci outlet supaya dua penonaktifan bersamaan tidak sama-sama lolos.
    perform 1 from public.outlets where id = new.outlet_id for update;
    if not exists (
      select 1 from public.order_type_settings s where s.outlet_id = new.outlet_id and s.enabled
    ) then
      raise exception 'Minimal satu jenis pesanan harus aktif';
    end if;
  end if;
  return null;
end
$$;

create trigger guard after update on public.order_type_settings
  for each row execute function app.guard_order_types();

-- ---------------------------------------------------------------------------
-- Hak akses: yang boleh mengakses outlet membaca; mengubah butuh izin
-- manage_charges, akses outlet, dan langganan POS aktif.
-- ---------------------------------------------------------------------------

alter table public.order_type_settings enable row level security;
grant select on public.order_type_settings to authenticated;
grant update (enabled, queue_number, service_charge) on public.order_type_settings to authenticated;

create policy read on public.order_type_settings for select to authenticated
  using (app.can_access_outlet(business_id, outlet_id));
create policy change on public.order_type_settings for update to authenticated
  using (app.has_permission(business_id, 'manage_charges') and app.can_access_outlet(business_id, outlet_id)
    and app.has_product(business_id, 'pos'))
  with check (app.has_permission(business_id, 'manage_charges') and app.can_access_outlet(business_id, outlet_id)
    and app.has_product(business_id, 'pos'));

create trigger audit after insert or update or delete on public.order_type_settings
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
