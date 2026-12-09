-- Struk per outlet (Tahap B).
--
-- Setiap outlet punya kepala dan kaki struk sendiri: logo, alamat, telepon, NPWP, dan teks
-- penutup. Diatur di back office oleh yang berizin Atur Struk (bawaan: pemilik dan manager),
-- dibaca tablet kasir dan disimpan di salinan offline-nya.
--
-- Logo disimpan sudah jadi gambar hitam-putih siap cetak (1 bit per titik, baris demi baris,
-- bit tertinggi di kiri; sama dengan data GS v 0 ESC/POS), dalam base64. Pengubahan dari
-- gambar asli dilakukan di browser saat diunggah. Lebar kelipatan 8, paling lebar 384 titik
-- (selebar kertas 58 mm), paling tinggi 240 titik; jadi paling besar 11.520 byte.

create or replace function app.default_permission(target_role public.member_role, target_permission public.permission_code)
returns boolean language sql immutable set search_path = '' as $$
  select case target_permission
    when 'manage_tables' then target_role = any (array['owner', 'manager']::public.member_role[])
    when 'manage_menu' then target_role = any (array['owner', 'manager']::public.member_role[])
    when 'manage_charges' then target_role = 'owner'
    when 'manage_devices' then target_role = any (array['owner', 'manager']::public.member_role[])
    when 'run_shift' then target_role = any (array['owner', 'manager', 'cashier']::public.member_role[])
    when 'close_day' then target_role = any (array['owner', 'manager']::public.member_role[])
    when 'take_payment' then target_role = any (array['owner', 'manager', 'cashier']::public.member_role[])
    when 'view_sales' then target_role = any (array['owner', 'manager', 'cashier']::public.member_role[])
    when 'give_discount' then target_role = any (array['owner', 'manager']::public.member_role[])
    when 'give_compliment' then target_role = any (array['owner', 'manager']::public.member_role[])
    when 'void_sale' then target_role = any (array['owner', 'manager']::public.member_role[])
    when 'reopen_day' then target_role = 'owner'
    when 'manage_receipt' then target_role = any (array['owner', 'manager']::public.member_role[])
    else false
  end
$$;

-- ---------------------------------------------------------------------------
-- Satu baris per outlet, dibuat otomatis dan tidak bisa dihapus.
-- ---------------------------------------------------------------------------

create function app.valid_receipt_logo(logo text, width int, height int)
returns boolean language plpgsql immutable set search_path = '' as $$
begin
  if logo is null and width is null and height is null then
    return true;
  end if;
  if logo is null or width is null or height is null
      or width % 8 <> 0 or width not between 8 and 384 or height not between 1 and 240
      or logo !~ '^[A-Za-z0-9+/]+={0,2}$' then
    return false;
  end if;
  return length(decode(logo, 'base64')) = width / 8 * height;
exception when others then
  return false;
end
$$;

create table public.receipt_settings (
  outlet_id uuid primary key,
  business_id uuid not null,
  address text not null default '' check (char_length(address) <= 160),
  phone text not null default '' check (char_length(phone) <= 30),
  tax_id text not null default '' check (char_length(tax_id) <= 30),
  footer text not null default '' check (char_length(footer) <= 160),
  logo text,
  logo_width int,
  logo_height int,
  check (app.valid_receipt_logo(logo, logo_width, logo_height)),
  foreign key (business_id, outlet_id) references public.outlets (business_id, id)
);

create function app.create_receipt_settings()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.receipt_settings (business_id, outlet_id) values (new.business_id, new.id);
  return new;
end
$$;

create trigger default_receipt after insert on public.outlets
  for each row execute function app.create_receipt_settings();

insert into public.receipt_settings (business_id, outlet_id) select business_id, id from public.outlets;

-- ---------------------------------------------------------------------------
-- Hak akses. Semua yang boleh mengakses outlet membaca (kasir mencetaknya). Mengubah butuh
-- izin manage_receipt, akses outlet, dan langganan POS. Klien tidak menambah atau menghapus.
-- ---------------------------------------------------------------------------

alter table public.receipt_settings enable row level security;
grant select on public.receipt_settings to authenticated;
grant update (address, phone, tax_id, footer, logo, logo_width, logo_height) on public.receipt_settings to authenticated;

create policy read on public.receipt_settings for select to authenticated
  using (app.can_access_outlet(business_id, outlet_id));
create policy change on public.receipt_settings for update to authenticated
  using (app.has_permission(business_id, 'manage_receipt') and app.can_access_outlet(business_id, outlet_id)
    and app.has_product(business_id, 'pos'))
  with check (app.has_permission(business_id, 'manage_receipt') and app.can_access_outlet(business_id, outlet_id)
    and app.has_product(business_id, 'pos'));

create trigger audit after insert or update or delete on public.receipt_settings
  for each row execute function app.write_audit();

revoke execute on function app.create_receipt_settings() from public, anon, authenticated;
revoke execute on function app.valid_receipt_logo(text, int, int) from public, anon;
-- Dipakai pemeriksaan tabel saat pengguna menyimpan.
grant execute on function app.valid_receipt_logo(text, int, int) to authenticated;
