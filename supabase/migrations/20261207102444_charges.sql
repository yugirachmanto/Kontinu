-- Pajak, service charge, dan pembulatan tunai per outlet.
-- Pesanan nanti menyalin pengaturan ini, sehingga perubahan hanya berlaku untuk pesanan baru.

-- ---------------------------------------------------------------------------
-- Bawaan izin: atur pajak & service hanya pemilik, sampai pemilik memberikannya.
-- ---------------------------------------------------------------------------

create or replace function app.default_permission(target_role public.member_role, target_permission public.permission_code)
returns boolean language sql immutable set search_path = '' as $$
  select case target_permission
    when 'manage_tables' then target_role = any (array['owner', 'manager']::public.member_role[])
    when 'manage_menu' then target_role = any (array['owner', 'manager']::public.member_role[])
    when 'manage_charges' then target_role = 'owner'
    else false
  end
$$;

-- ---------------------------------------------------------------------------
-- Satu baris per outlet, dibuat otomatis dan tidak bisa dihapus.
-- Tarif dalam basis poin: 10% = 1000. Pembulatan tunai selalu ke bawah;
-- kelipatan 1 berarti tanpa pembulatan.
-- ---------------------------------------------------------------------------

create table public.charge_settings (
  outlet_id uuid primary key,
  business_id uuid not null,
  tax_enabled boolean not null default false,
  tax_bps int not null default 0 check (tax_bps between 0 and 10000),
  tax_included boolean not null default false,
  service_enabled boolean not null default false,
  service_bps int not null default 0 check (service_bps between 0 and 10000),
  service_included boolean not null default false,
  service_taxable boolean not null default true,
  cash_rounding_step int not null default 100 check (cash_rounding_step in (1, 100, 500, 1000)),
  check (not tax_enabled or tax_bps > 0),
  check (not service_enabled or service_bps > 0),
  foreign key (business_id, outlet_id) references public.outlets (business_id, id)
);

create function app.create_charge_settings()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.charge_settings (business_id, outlet_id) values (new.business_id, new.id);
  return new;
end
$$;

create trigger default_charges after insert on public.outlets
  for each row execute function app.create_charge_settings();

insert into public.charge_settings (business_id, outlet_id) select business_id, id from public.outlets;

-- ---------------------------------------------------------------------------
-- Hak akses. Semua yang boleh mengakses outlet membaca (kasir butuh untuk
-- menghitung). Mengubah butuh izin manage_charges, akses outlet, dan langganan POS.
-- Klien tidak pernah menambah atau menghapus baris.
-- ---------------------------------------------------------------------------

alter table public.charge_settings enable row level security;
grant select on public.charge_settings to authenticated;
grant update (tax_enabled, tax_bps, tax_included, service_enabled, service_bps, service_included,
  service_taxable, cash_rounding_step) on public.charge_settings to authenticated;

create policy read on public.charge_settings for select to authenticated
  using (app.can_access_outlet(business_id, outlet_id));
create policy change on public.charge_settings for update to authenticated
  using (app.has_permission(business_id, 'manage_charges') and app.can_access_outlet(business_id, outlet_id)
    and app.has_product(business_id, 'pos'))
  with check (app.has_permission(business_id, 'manage_charges') and app.can_access_outlet(business_id, outlet_id)
    and app.has_product(business_id, 'pos'));

create trigger audit after insert or update or delete on public.charge_settings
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
