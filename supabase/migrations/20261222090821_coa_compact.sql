-- Tahap A2a: CoA bawaan level 1 dan 2, akun sistem di level 3, dan bertambah level sampai 4.
--
-- Keputusan pemilik (16 Desember, 22 Desember):
-- - Usaha baru hanya mendapat 34 akun template (9 level 1 dan 25 level 2). Akun tanpa anak dipakai
--   untuk mencatat; akun yang punya anak menjadi judul.
-- - Akun yang dipakai jurnal otomatis dibuat sebagai level 3, sesuai produk yang aktif.
-- - Akun yang mendapat anak pertama menjadi judul; sistem membuat anak "<nama> - Umum" dan memindahkan
--   peran akun, pemetaan metode bayar, dan akun persediaan yang menunjuk ke akun itu.
-- - Kontinu, Elearn3, dan Y Coffee tetap memakai CoA lama (coa_layout = 'legacy'). Tidak ada akun
--   lama yang diubah atau dipindah.
--
-- Tabel jurnal belum ada, jadi reklasifikasi saldo lama ke anak "- Umum" menunggu tahap A2b.
-- Hierarki dibaca dari parent_id dan kolom level, bukan dari kode: akun sistem memakai kode template
-- (G.S.CC.NNN) walau berada di level 3.

-- ---------------------------------------------------------------------------
-- 1) Tata letak CoA per usaha dan level per akun
-- ---------------------------------------------------------------------------

alter table public.businesses
  add column coa_layout text not null default 'legacy' check (coa_layout in ('legacy', 'compact'));
alter table public.businesses alter column coa_layout set default 'compact';
comment on column public.businesses.coa_layout is
  'legacy: 257 akun template 4 level (usaha lama). compact: level 1 dan 2 saja, akun sistem level 3 per produk (tahap A2a).';

alter table public.coa_accounts add column level smallint;
select set_config('app.coa_seed', 'on', true);
update public.coa_accounts set level = case
  when code ~ '^[1-9]\.0\.00\.000$' then 1
  when code ~ '\.00\.000$' then 2
  when code ~ '\.000$' then 3
  else 4 end;
select set_config('app.coa_seed', '', true);
alter table public.coa_accounts
  alter column level set not null,
  add constraint coa_accounts_level check (level between 1 and 4);
comment on column public.coa_accounts.level is 'Tingkat akun 1 sampai 4, dari parent_id; akun sistem level 3 memakai kode template.';

-- Akun yang dibuat sistem tanpa level (salinan template lama, akun kanal, rekening): dari kodenya.
create function app.coa_fill_level()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.level is null then
    new.level := case
      when new.code ~ '^[1-9]\.0\.00\.000$' then 1
      when new.code ~ '\.00\.000$' then 2
      when new.code ~ '\.000$' then 3
      else 4 end;
  end if;
  return new;
end
$$;
-- Nama "level" berjalan sesudah "guard" (urut nama), jadi kode dan level dari guard dipakai.
create trigger level before insert on public.coa_accounts
  for each row execute function app.coa_fill_level();

-- ---------------------------------------------------------------------------
-- 2) Produk pemilik akun sistem
-- ---------------------------------------------------------------------------

alter table app.coa_template add column system_product public.product_code;

update app.coa_template set system_product = 'pos' where system_role in (
  'cash_drawer', 'petty_cash', 'cash_clearing', 'bank_default',
  'ar_delivery_platform', 'ar_payment_gateway', 'ar_city_ledger', 'ar_other',
  'pb1_payable', 'vat_output', 'service_charge_payable', 'service_charge_revenue',
  'sales_food', 'sales_beverage', 'sales_catering', 'sales_merchandise',
  'discount_item', 'discount_bill', 'discount_promo', 'discount_member', 'discount_other',
  'sales_return', 'rounding', 'mdr_fee', 'platform_commission', 'cash_over_short');

update app.coa_template set system_product = 'purchasing_inventory' where system_role in (
  'inv_dry_goods', 'inv_dairy_eggs', 'inv_sauce_condiment', 'inv_frozen', 'inv_protein',
  'inv_fruit_veg', 'inv_rtd', 'inv_packaging', 'inv_other', 'inv_wip_kitchen', 'inv_wip_bar',
  'inv_merch_apparel', 'inv_merch_accessories', 'inv_merch_other', 'inv_in_transit', 'inv_consumables',
  'vat_input', 'supplier_advance', 'ap_trade', 'grni',
  'cogs_food', 'cogs_food_fruitveg', 'waste_food', 'cogs_beverage', 'cogs_beverage_fruitveg', 'waste_beverage',
  'cogs_merchandise', 'cogs_packaging', 'inventory_variance', 'ppv', 'cogs_complimentary', 'cogs_indirect',
  'overhead_applied');

update app.coa_template set system_product = 'accounting' where system_role is not null and system_product is null;

-- ---------------------------------------------------------------------------
-- 3) Kode akun berikutnya
-- ---------------------------------------------------------------------------

-- Usaha lama: sama seperti sebelumnya (hanya di bawah kelompok rinci G.S.CC.000).
-- Usaha baru: level 1 -> G.S.00.000, level 2 -> G.S.CC.000, level 3 -> G.S.CC.NNN. Nomor yang sudah
-- dipakai template ikut dihitung, supaya akun sistem yang dibuat belakangan tidak bentrok kodenya.
create or replace function app.next_coa_code(target_business uuid, parent uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare
  p record;
  n int;
begin
  select a.code, a.is_header, a.level, b.coa_layout into p
    from public.coa_accounts a join public.businesses b on b.id = a.business_id
    where a.id = parent and a.business_id = target_business;
  if p.code is null then
    raise exception 'Akun induk tidak ditemukan.';
  end if;

  if p.coa_layout = 'legacy' then
    if not p.is_header or substr(p.code, 5, 2) = '00' then
      raise exception 'Pilih kelompok akun yang rinci, misalnya 6.6.01.000 Admin & General.';
    end if;
    select coalesce(max(substr(code, 8, 3)::int), 0) + 1 into n
      from public.coa_accounts where business_id = target_business and code like substr(p.code, 1, 7) || '%';
    if n > 999 then
      raise exception 'Kelompok akun ini sudah penuh.';
    end if;
    return substr(p.code, 1, 7) || lpad(n::text, 3, '0');
  end if;

  if p.level = 1 then
    select coalesce(max(substr(c.code, 3, 1)::int), 0) + 1 into n from (
      select code from public.coa_accounts where business_id = target_business and code like substr(p.code, 1, 2) || '%'
      union select code from app.coa_template where code like substr(p.code, 1, 2) || '%') c;
    if n > 9 then
      raise exception 'Kelompok akun ini sudah penuh.';
    end if;
    return substr(p.code, 1, 2) || n::text || '.00.000';
  elsif p.level = 2 then
    select coalesce(max(substr(c.code, 5, 2)::int), 0) + 1 into n from (
      select code from public.coa_accounts where business_id = target_business and code like substr(p.code, 1, 4) || '%'
      union select code from app.coa_template where code like substr(p.code, 1, 4) || '%') c;
    if n > 99 then
      raise exception 'Kelompok akun ini sudah penuh.';
    end if;
    return substr(p.code, 1, 4) || lpad(n::text, 2, '0') || '.000';
  elsif p.level = 3 then
    select coalesce(max(substr(c.code, 8, 3)::int), 0) + 1 into n from (
      select code from public.coa_accounts where business_id = target_business and code like substr(p.code, 1, 7) || '%'
      union select code from app.coa_template where code like substr(p.code, 1, 7) || '%') c;
    if n > 999 then
      raise exception 'Kelompok akun ini sudah penuh.';
    end if;
    return substr(p.code, 1, 7) || lpad(n::text, 3, '0');
  end if;
  raise exception 'Akun level 4 tidak bisa punya akun di bawahnya.';
end
$$;

-- ---------------------------------------------------------------------------
-- 4) Akun yang mendapat anak menjadi judul
-- ---------------------------------------------------------------------------

-- Bila akun masih akun rinci (bukan judul), jadikan judul. Dengan with_general atau bila ada yang
-- menunjuk ke akun itu (peran akun, metode bayar, kategori item, item), buat anak "<nama> - Umum"
-- dan pindahkan semua yang menunjuk ke anak itu. Mengembalikan id anak "- Umum", atau kosong.
create function app.coa_make_header(target_account uuid, with_general boolean)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  p public.coa_accounts;
  g uuid;
  refs boolean;
  was text;
begin
  select * into p from public.coa_accounts where id = target_account for update;
  if p.id is null or p.is_header then
    return null;
  end if;
  if p.level >= 4 then
    raise exception 'Akun level 4 tidak bisa punya akun di bawahnya.';
  end if;
  refs := exists (select 1 from public.coa_roles r where r.account_id = p.id)
    or exists (select 1 from public.payment_method_accounts m where m.account_id = p.id)
    or exists (select 1 from public.item_categories c where c.inventory_account_id = p.id or c.expense_account_id = p.id)
    or exists (select 1 from public.items i where i.inventory_account_id = p.id);
  if not (with_general or refs) then
    update public.coa_accounts set is_header = true where id = p.id;
    return null;
  end if;

  was := coalesce(current_setting('app.coa_apply', true), '');
  perform set_config('app.coa_apply', 'on', true);
  insert into public.coa_accounts (business_id, code, name, parent_id, account_type, normal_balance, is_header, is_contra, level)
    values (p.business_id, app.next_coa_code(p.business_id, p.id), left(p.name, 70) || ' - Umum', p.id,
      p.account_type, p.normal_balance, false, p.is_contra, p.level + 1)
    returning id into g;
  perform set_config('app.coa_apply', was, true);

  update public.coa_accounts set is_header = true where id = p.id;
  update public.coa_roles set account_id = g where business_id = p.business_id and account_id = p.id;
  update public.payment_method_accounts set account_id = g where business_id = p.business_id and account_id = p.id;
  update public.item_categories set
      inventory_account_id = case when inventory_account_id = p.id then g else inventory_account_id end,
      expense_account_id = case when expense_account_id = p.id then g else expense_account_id end
    where business_id = p.business_id and (inventory_account_id = p.id or expense_account_id = p.id);
  update public.items set inventory_account_id = g where business_id = p.business_id and inventory_account_id = p.id;
  return g;
end
$$;

-- Akun baru dari pengguna: cukup nama dan induk; kode, level, jenis, dan saldo normal diambil dari
-- induknya. Perubahan: hanya nama dan status aktif.
create or replace function app.guard_coa_account()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  p public.coa_accounts;
  role_name text;
  layout text;
begin
  if tg_op = 'INSERT' then
    -- Salinan template, rekening, akun kanal, dan akun sistem dibuat fungsi sistem dengan kode sendiri.
    -- Pengguna hanya bisa mengisi usaha, induk, dan nama.
    if new.template_code is not null or new.cash_kind is not null or new.sales_channel_id is not null
       or coalesce(current_setting('app.coa_apply', true), '') = 'on' then
      return new;
    end if;
    select * into p from public.coa_accounts where id = new.parent_id and business_id = new.business_id for update;
    select coa_layout into layout from public.businesses where id = new.business_id;

    if layout = 'compact' then
      if p.id is null then
        raise exception 'Pilih akun induknya.';
      end if;
      if p.cash_kind is not null or p.sales_channel_id is not null then
        raise exception 'Rekening bank, e-wallet, dan piutang kanal tidak bisa punya akun di bawahnya.';
      end if;
      if not p.active then
        raise exception 'Akun induk ini nonaktif.';
      end if;
      if p.level >= 4 then
        raise exception 'Akun level 4 tidak bisa punya akun di bawahnya.';
      end if;
      -- Induk yang masih akun rinci menjadi judul dan mendapat anak "- Umum".
      perform app.coa_make_header(p.id, true);
      new.level := p.level + 1;
      new.code := app.next_coa_code(new.business_id, p.id);
      new.account_type := p.account_type;
      new.normal_balance := p.normal_balance;
      new.is_header := false;
      new.is_contra := p.is_contra;
      new.active := true;
      return new;
    end if;

    if p.id is null or not p.is_header then
      raise exception 'Pilih kelompok akun.';
    end if;
    if not p.active then
      raise exception 'Kelompok akun ini nonaktif.';
    end if;
    new.code := app.next_coa_code(new.business_id, new.parent_id);
    new.account_type := p.account_type;
    new.normal_balance := p.normal_balance;
    new.is_header := false;
    new.is_contra := false;
    new.active := true;
    return new;
  end if;

  -- Menonaktifkan: akun berperan, akun metode bayar, dan kelompok yang masih punya
  -- akun aktif tidak boleh. Penyesuaian otomatis dari profil keuangan dikecualikan.
  if old.active and not new.active and coalesce(current_setting('app.coa_apply', true), '') <> 'on' then
    select r.role into role_name from public.coa_roles r where r.account_id = old.id limit 1;
    if role_name is not null then
      raise exception 'Akun % dipakai jurnal otomatis (peran %). Pindahkan perannya ke akun lain dulu.', old.code, role_name;
    end if;
    if exists (select 1 from public.payment_method_accounts m where m.account_id = old.id) then
      raise exception 'Akun % dipakai metode bayar. Pindahkan metode bayarnya dulu.', old.code;
    end if;
    if exists (select 1 from public.coa_accounts c where c.parent_id = old.id and c.active) then
      raise exception 'Kelompok % masih punya akun aktif.', old.code;
    end if;
  end if;
  if new.active and not old.active and old.parent_id is not null
     and exists (select 1 from public.coa_accounts c where c.id = old.parent_id and not c.active) then
    raise exception 'Aktifkan kelompok akunnya dulu.';
  end if;
  return new;
end
$$;

-- ---------------------------------------------------------------------------
-- 5) Penyalinan template dan akun sistem per produk
-- ---------------------------------------------------------------------------

create or replace function app.ensure_channel_account(target_channel uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  ch public.sales_channels;
  parent uuid;
  layout text;
begin
  select * into ch from public.sales_channels where id = target_channel;
  if ch.id is null or exists (select 1 from public.coa_accounts where sales_channel_id = ch.id) then
    return;
  end if;
  select coa_layout into layout from public.businesses where id = ch.business_id;
  select id into parent from public.coa_accounts
    where business_id = ch.business_id and template_code = case layout when 'compact' then '1.2.00.000' else '1.2.01.000' end;
  if parent is null then
    return; -- CoA belum ada; disalin nanti bersama kanal yang sudah ada.
  end if;
  if layout = 'compact' then
    perform app.coa_make_header(parent, false);
  end if;
  insert into public.coa_accounts (business_id, code, name, parent_id, account_type, normal_balance, sales_channel_id, active)
    values (ch.business_id, app.next_coa_code(ch.business_id, parent), left('AR - ' || ch.name, 80), parent, 'asset', 'debit', ch.id,
      exists (select 1 from public.outlet_sales_channels o where o.channel_id = ch.id));
end
$$;

-- Usaha lama: salin 257 akun template (seperti sebelumnya). Usaha baru: hanya level 1 dan 2;
-- akun sistem menyusul lewat app.ensure_system_accounts saat produknya aktif.
create or replace function app.seed_coa(target_business uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  layout text;
begin
  if exists (select 1 from public.coa_accounts where business_id = target_business) then
    return;
  end if;
  select coa_layout into layout from public.businesses where id = target_business;
  -- Ratusan akun salinan tidak perlu satu per satu di jejak audit.
  perform set_config('app.coa_seed', 'on', true);

  if layout = 'compact' then
    insert into public.coa_accounts (business_id, code, name, account_type, normal_balance, is_header, is_contra, template_code, level)
      select target_business, t.code, t.name, t.account_type, t.normal_balance, true, t.is_contra, t.code, 1
      from app.coa_template t where t.code ~ '^[1-9]\.0\.00\.000$';
    insert into public.coa_accounts (business_id, code, name, parent_id, account_type, normal_balance, is_header, is_contra, template_code, level)
      select target_business, t.code, t.name, p.id, t.account_type, t.normal_balance, false, t.is_contra, t.code, 2
      from app.coa_template t
      join public.coa_accounts p on p.business_id = target_business and p.template_code = substr(t.code, 1, 1) || '.0.00.000'
      where t.code ~ '^[1-9]\.[1-9]\.00\.000$';
    perform set_config('app.coa_seed', '', true);
    perform app.ensure_channel_account(c.id) from public.sales_channels c where c.business_id = target_business;
    perform app.apply_finance_profile(target_business);
    return;
  end if;

  -- Kode tetap dari template, tidak melewati penomoran otomatis.
  insert into public.coa_accounts (business_id, code, name, account_type, normal_balance, is_header, is_contra, template_code)
    select target_business, t.code, t.name, t.account_type, t.normal_balance, t.is_header, t.is_contra, t.code
    from app.coa_template t where t.parent_code is null;
  -- Turunan per tingkat, supaya kelompok induknya sudah ada.
  for lvl in 1..3 loop
    insert into public.coa_accounts (business_id, code, name, parent_id, account_type, normal_balance, is_header, is_contra, template_code)
      select target_business, t.code, t.name, p.id, t.account_type, t.normal_balance, t.is_header, t.is_contra, t.code
      from app.coa_template t
      join public.coa_accounts p on p.business_id = target_business and p.template_code = t.parent_code
      where not exists (select 1 from public.coa_accounts x where x.business_id = target_business and x.template_code = t.code);
  end loop;
  insert into public.coa_roles (business_id, role, account_id)
    select target_business, t.system_role, a.id
    from app.coa_template t join public.coa_accounts a on a.business_id = target_business and a.template_code = t.code
    where t.system_role is not null;
  perform set_config('app.coa_seed', '', true);
  perform app.ensure_channel_account(c.id) from public.sales_channels c where c.business_id = target_business;
  perform app.apply_finance_profile(target_business);
end
$$;

-- Produk aktif tanpa memeriksa anggota (app.has_product bergantung pada pemanggil); untuk pemicu dan fungsi sistem.
create function app.product_active(target_business uuid, target_product public.product_code)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.subscriptions s
    where s.business_id = target_business and s.product = target_product
      and (s.active_until is null or s.active_until >= app.today()))
$$;

-- Akun sistem level 3 untuk produk yang aktif, beserta peran akunnya. Aman dijalankan berulang;
-- akun yang sudah ada tidak diubah. Akun produk yang berhenti tidak dihapus.
create function app.ensure_system_accounts(target_business uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  layout text;
  t record;
  parent public.coa_accounts;
  acc uuid;
  had_inventory boolean;
begin
  select coa_layout into layout from public.businesses where id = target_business;
  if layout is distinct from 'compact' then
    return;
  end if;
  perform app.seed_coa(target_business);
  perform set_config('app.coa_seed', 'on', true);
  perform set_config('app.coa_apply', 'on', true);

  for t in
    select * from app.coa_template
    where system_role is not null and app.product_active(target_business, system_product)
    order by code
  loop
    if exists (select 1 from public.coa_roles r where r.business_id = target_business and r.role = t.system_role) then
      continue;
    end if;
    select * into parent from public.coa_accounts
      where business_id = target_business and template_code = substr(t.code, 1, 3) || '.00.000';
    if parent.id is null then
      continue;
    end if;
    perform app.coa_make_header(parent.id, false);
    insert into public.coa_accounts (business_id, code, name, parent_id, account_type, normal_balance, is_header, is_contra, template_code, level)
      values (target_business, t.code, t.name, parent.id, t.account_type, t.normal_balance, false, t.is_contra, t.code, 3)
      on conflict (business_id, code) do nothing;
    select id into acc from public.coa_accounts where business_id = target_business and template_code = t.code;
    if acc is not null then
      insert into public.coa_roles (business_id, role, account_id) values (target_business, t.system_role, acc)
        on conflict (business_id, role) do nothing;
    end if;
  end loop;

  -- Kategori item bawaan memakai akun persediaan sistem yang baru dibuat.
  if app.product_active(target_business, 'purchasing_inventory') then
    update public.item_categories ic set inventory_account_id = a.id
      from (values
        ('Bahan Kering', '1.3.01.001'), ('Susu & Telur', '1.3.01.002'), ('Saus, Sirup & Bumbu', '1.3.01.003'),
        ('Bahan Beku', '1.3.01.004'), ('Protein', '1.3.01.005'), ('Buah & Sayur', '1.3.01.006'),
        ('Minuman Kemasan', '1.3.01.007'), ('Kemasan & Sekali Pakai', '1.3.01.008'), ('Bahan Lain', '1.3.01.009')
      ) as c (name, code)
      join public.coa_accounts a on a.business_id = target_business and a.template_code = c.code
      where ic.business_id = target_business and ic.parent_id is null and ic.name = c.name
        and ic.cost_treatment = 'inventory' and ic.inventory_account_id is null;
  end if;

  perform set_config('app.coa_apply', '', true);
  perform set_config('app.coa_seed', '', true);
  perform app.apply_finance_profile(target_business);
end
$$;

create function app.trg_subscription_coa()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform app.ensure_system_accounts(new.business_id);
  return new;
end
$$;

create trigger coa_system_accounts after insert or update of active_until on public.subscriptions
  for each row execute function app.trg_subscription_coa();

-- ---------------------------------------------------------------------------
-- 6) Profil keuangan: rekening bank dan e-wallet di level 3
-- ---------------------------------------------------------------------------

-- Sama dengan versi sebelumnya; hanya induk rekening yang berbeda untuk usaha baru
-- (level 2 Cash & Bank, bukan kelompok Bank atau E-Wallet).
create or replace function public.set_business_profile(target_business uuid, profile jsonb)
returns void
language plpgsql security definer set search_path = '' as $$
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
  layout text;
begin
  if not (app.is_platform_admin()
          or (app.has_role(target_business, array['owner']::public.member_role[]) and app.has_any_product(target_business))) then
    raise exception 'Hanya pemilik usaha yang bisa mengubah profil keuangan.' using errcode = '42501';
  end if;
  if not exists (select 1 from public.businesses where id = target_business) then
    raise exception 'Usaha tidak ditemukan.';
  end if;
  perform app.seed_coa(target_business);
  select coa_layout into layout from public.businesses where id = target_business;
  profile := coalesce(profile, '{}');

  if profile ? 'legal_form' and profile ->> 'legal_form' not in ('pt', 'cv', 'perorangan') then
    raise exception 'Pilih bentuk usaha: PT, CV, atau perorangan.';
  end if;
  if profile ? 'service_charge_treatment' and profile ->> 'service_charge_treatment' not in ('payable', 'revenue') then
    raise exception 'Pilih pencatatan service charge: titipan untuk karyawan atau pendapatan usaha.';
  end if;
  update public.businesses set
    legal_form = coalesce(profile ->> 'legal_form', legal_form),
    pkp = coalesce((profile ->> 'pkp')::boolean, pkp),
    service_charge_treatment = coalesce(profile ->> 'service_charge_treatment', service_charge_treatment),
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
          where business_id = target_business
            and template_code = case when layout = 'compact' then '1.1.00.000'
              when entry_kind = 'bank' then '1.1.02.000' else '1.1.03.000' end;
        if layout = 'compact' then
          perform app.coa_make_header(parent, false);
        end if;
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

-- ---------------------------------------------------------------------------
-- 7) Hak akses fungsi baru
-- ---------------------------------------------------------------------------

revoke all on function app.coa_fill_level(), app.coa_make_header(uuid, boolean), app.ensure_system_accounts(uuid),
  app.product_active(uuid, public.product_code), app.trg_subscription_coa() from public, anon, authenticated;
