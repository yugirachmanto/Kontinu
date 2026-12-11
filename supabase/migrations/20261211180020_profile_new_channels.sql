-- Profil keuangan: kanal online tidak lagi terbatas pada tiga kanal bawaan.
--
-- set_business_profile menerima kunci baru new_channels: [nama kanal]. Kanal dibuat di
-- sales_channels (sama seperti Menu > Kanal Online, harga dan outlet diatur di sana),
-- mendapat akun piutang sendiri, dan langsung aktif. Kunci lain tidak berubah.
-- Additive: hanya fungsi ini yang diganti; tabel dan data tidak berubah.

create or replace function public.set_business_profile(target_business uuid, profile jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare
  entry jsonb;
  kept uuid[] := '{}';
  acc public.coa_accounts;
  parent uuid;
  first_bank uuid;
  entry_id uuid;
  entry_kind text;
  entry_name text;
  new_ids uuid[] := '{}';
  found_channel uuid;
begin
  if not (app.is_platform_admin()
          or (app.has_role(target_business, array['owner']::public.member_role[]) and app.has_any_product(target_business))) then
    raise exception 'Hanya pemilik usaha yang bisa mengubah profil keuangan.' using errcode = '42501';
  end if;
  if not exists (select 1 from public.businesses where id = target_business) then
    raise exception 'Usaha tidak ditemukan.';
  end if;
  perform app.seed_coa(target_business);
  profile := coalesce(profile, '{}');

  if profile ? 'legal_form' and profile ->> 'legal_form' not in ('pt', 'cv', 'perorangan') then
    raise exception 'Pilih bentuk usaha: PT, CV, atau perorangan.';
  end if;
  update public.businesses set
    legal_form = coalesce(profile ->> 'legal_form', legal_form),
    pkp = coalesce((profile ->> 'pkp')::boolean, pkp),
    finance_profile_at = now()
    where id = target_business;

  if jsonb_typeof(profile -> 'cash_accounts') = 'array' then
    if jsonb_array_length(profile -> 'cash_accounts') > 30 then
      raise exception 'Maksimal 30 rekening.';
    end if;
    for entry in select value from jsonb_array_elements(profile -> 'cash_accounts') loop
      entry_name := btrim(coalesce(entry ->> 'name', ''));
      entry_kind := entry ->> 'kind';
      entry_id := nullif(entry ->> 'id', '')::uuid;
      if entry_name = '' then
        raise exception 'Isi nama setiap rekening.';
      end if;
      if char_length(entry_name) > 80 then
        raise exception 'Nama rekening terlalu panjang: %', left(entry_name, 40);
      end if;
      if entry_id is not null then
        select * into acc from public.coa_accounts
          where id = entry_id and business_id = target_business and cash_kind is not null;
        if acc.id is null then
          raise exception 'Rekening tidak ditemukan.';
        end if;
        update public.coa_accounts set name = entry_name, active = true where id = acc.id;
      else
        if entry_kind not in ('bank', 'ewallet') then
          raise exception 'Pilih jenis rekening: bank atau e-wallet.';
        end if;
        select id into parent from public.coa_accounts
          where business_id = target_business and template_code = case entry_kind when 'bank' then '1.1.02.000' else '1.1.03.000' end;
        insert into public.coa_accounts (business_id, code, name, parent_id, account_type, normal_balance, cash_kind)
          values (target_business, app.next_coa_code(target_business, parent), entry_name, parent, 'asset', 'debit', entry_kind)
          returning * into acc;
      end if;
      kept := kept || acc.id;
      if acc.cash_kind = 'bank' and first_bank is null then
        first_bank := acc.id;
      end if;
    end loop;

    -- Rekening utama untuk transfer bank; tanpa rekening, kembali ke akun bank bawaan.
    if first_bank is null then
      select id into first_bank from public.coa_accounts where business_id = target_business and template_code = '1.1.02.001';
      update public.coa_accounts set active = true where id = first_bank and not active;
    end if;
    update public.coa_roles set account_id = first_bank
      where business_id = target_business and role = 'bank_default' and account_id <> first_bank;

    -- Rekening yang dihapus dari daftar dinonaktifkan (riwayat jurnal tetap utuh).
    update public.coa_accounts set active = false
      where business_id = target_business and cash_kind is not null and active and id <> all (kept);
  end if;

  -- Kanal baru dari profil: dibuat seperti kanal di Menu, langsung dianggap dipakai.
  -- Nama yang sudah ada (tanpa beda huruf besar kecil) memakai kanal yang ada.
  if jsonb_typeof(profile -> 'new_channels') = 'array' then
    if jsonb_array_length(profile -> 'new_channels') > 20 then
      raise exception 'Maksimal 20 kanal baru sekaligus.';
    end if;
    for entry in select value from jsonb_array_elements(profile -> 'new_channels') loop
      entry_name := btrim(coalesce(entry #>> '{}', ''));
      continue when entry_name = '';
      if char_length(entry_name) > 40 then
        raise exception 'Nama kanal terlalu panjang: %', left(entry_name, 40);
      end if;
      select id into found_channel from public.sales_channels
        where business_id = target_business and lower(btrim(name)) = lower(entry_name);
      if found_channel is null then
        insert into public.sales_channels (business_id, name) values (target_business, entry_name) returning id into found_channel;
      end if;
      perform app.ensure_channel_account(found_channel);
      new_ids := new_ids || found_channel;
    end loop;
    update public.coa_accounts set active = true
      where business_id = target_business and sales_channel_id = any (new_ids) and not active;
  end if;

  if jsonb_typeof(profile -> 'channels') = 'array' then
    update public.coa_accounts a set active = (
        a.sales_channel_id in (
          select c.id from public.sales_channels c
          where c.business_id = target_business
            and (c.id::text in (select value #>> '{}' from jsonb_array_elements(profile -> 'channels'))
                 or c.logo in (select value #>> '{}' from jsonb_array_elements(profile -> 'channels'))))
        or exists (select 1 from public.outlet_sales_channels o where o.channel_id = a.sales_channel_id)
        or a.sales_channel_id = any (new_ids)
      )
      where a.business_id = target_business and a.sales_channel_id is not null;
  end if;

  perform app.apply_finance_profile(target_business);
end
$$;

