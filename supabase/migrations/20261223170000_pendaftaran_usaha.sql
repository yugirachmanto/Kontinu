-- Tahap O1 (docs/instruksi-pos-v3.md): pendaftaran usaha 5 langkah oleh super admin Kontinu, dan
-- aturan outlet baru.
--
-- - Outlet baru hanya dibuat super admin Kontinu (admin_add_outlet), bersama Mode POS-nya, karena
--   setup perangkat dan printer tiap mode berbeda. Pemilik tidak lagi bisa menambah outlet sendiri:
--   hak insert dan kebijakan add di outlets dicabut. Pemilik tetap bisa mengubah nama, zona waktu,
--   jam ganti hari, dan menonaktifkan outlet.
-- - admin_register_business membuat usaha, outlet pertama (dengan Mode POS), produk tambahan, profil
--   keuangan, dan undangan pemilik dalam satu transaksi: gagal di satu langkah, tidak ada yang jadi.

drop policy add on public.outlets;
revoke insert on public.outlets from authenticated;

create function public.admin_add_outlet(
  target_business uuid, outlet_name text, outlet_code text, outlet_timezone text, outlet_pos_mode text default 'full'
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  new_outlet uuid;
begin
  if not app.is_platform_admin() then
    raise exception 'Hanya super admin Kontinu' using errcode = '42501';
  end if;
  if not exists (select 1 from public.businesses where id = target_business) then
    raise exception 'Usaha tidak ditemukan' using errcode = '22023';
  end if;
  if outlet_pos_mode is null or outlet_pos_mode not in ('simple', 'full') then
    raise exception 'Pilih Mode Sederhana atau Mode Lengkap' using errcode = '22023';
  end if;
  if btrim(coalesce(outlet_name, '')) = '' then
    raise exception 'Isi nama outlet' using errcode = '22023';
  end if;
  if upper(btrim(coalesce(outlet_code, ''))) !~ '^[A-Z0-9]{2,8}$' then
    raise exception 'Kode outlet 2–8 huruf atau angka, tanpa spasi' using errcode = '22023';
  end if;
  insert into public.outlets (business_id, name, code, timezone, pos_mode)
    values (target_business, btrim(outlet_name), upper(btrim(outlet_code)), outlet_timezone, outlet_pos_mode)
    returning id into new_outlet;
  return new_outlet;
end
$$;

create function public.admin_register_business(
  business_name text, outlet_name text, outlet_code text, outlet_timezone text, owner_email text,
  outlet_pos_mode text default 'full', extra_products text[] default '{}', profile jsonb default null
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  new_business uuid;
  first_outlet uuid;
  code text;
begin
  if not app.is_platform_admin() then
    raise exception 'Hanya super admin Kontinu' using errcode = '42501';
  end if;
  if outlet_pos_mode is null or outlet_pos_mode not in ('simple', 'full') then
    raise exception 'Pilih Mode Sederhana atau Mode Lengkap' using errcode = '22023';
  end if;
  if exists (select 1 from unnest(coalesce(extra_products, '{}')) x
      where x is null or x not in ('pos', 'purchasing_inventory', 'accounting', 'crm', 'hris')) then
    raise exception 'Produk tidak dikenal' using errcode = '22023';
  end if;
  if btrim(coalesce(business_name, '')) = '' or btrim(coalesce(outlet_name, '')) = '' then
    raise exception 'Isi nama usaha dan nama outlet' using errcode = '22023';
  end if;

  new_business := public.create_business(business_name, outlet_name, outlet_code, outlet_timezone, owner_email);
  if outlet_pos_mode = 'simple' then
    select id into first_outlet from public.outlets where business_id = new_business;
    update public.outlets set pos_mode = 'simple' where id = first_outlet;
  end if;
  foreach code in array coalesce(extra_products, '{}') loop
    if code <> 'pos' then
      insert into public.subscriptions (business_id, product) values (new_business, code::public.product_code)
        on conflict (business_id, product) do nothing;
    end if;
  end loop;
  if profile is not null then
    perform public.set_business_profile(new_business, profile);
  end if;
  return new_business;
end
$$;

revoke all on function public.admin_add_outlet(uuid, text, text, text, text),
  public.admin_register_business(text, text, text, text, text, text, text[], jsonb) from public, anon;
grant execute on function public.admin_add_outlet(uuid, text, text, text, text),
  public.admin_register_business(text, text, text, text, text, text, text[], jsonb) to authenticated;

-- Pengaturan Usaha: pemilik (atau super admin) mengganti nama usaha. Tabel businesses tidak punya
-- hak update untuk pengguna, jadi lewat fungsi yang memeriksa peran.
create function public.rename_business(target_business uuid, new_name text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not (app.is_platform_admin() or (app.has_role(target_business, array['owner']::public.member_role[])
      and app.has_any_product(target_business))) then
    raise exception 'Hanya pemilik usaha atau super admin Kontinu' using errcode = '42501';
  end if;
  if btrim(coalesce(new_name, '')) = '' then
    raise exception 'Isi nama usaha' using errcode = '22023';
  end if;
  update public.businesses set name = btrim(new_name) where id = target_business;
end
$$;

revoke all on function public.rename_business(uuid, text) from public, anon;
grant execute on function public.rename_business(uuid, text) to authenticated;
