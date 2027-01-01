-- Tahap P2c-2 (docs/instruksi-pos-v3.md, butir 48, 53-58, 68-69): petty cash per outlet.
--
-- petty_entries adalah mutasi petty cash satu outlet dan hanya bertambah: saldo Petty Cash = jumlah
-- cash_delta, saldo AP - PC = jumlah ap_delta. Koreksi dicatat sebagai baris 'void', bukan mengubah angka.
-- AP - PC memakai akun "AP - Employee Reimbursement" dan Selisih Kas memakai "Cash Over / Short".

-- Bawaan: pemegang = pemilik dan manager; menyetujui (juga menyetujui ajuan sendiri) hanya pemilik.
create or replace function app.default_permission(target_role public.member_role, target_permission public.permission_code)
returns boolean language sql immutable set search_path = '' as $$
  select case target_permission
    when 'manage_tables' then target_role = any (array['owner', 'manager']::public.member_role[])
    when 'manage_menu' then target_role = any (array['owner', 'manager']::public.member_role[])
    when 'manage_charges' then target_role = 'owner'
    when 'manage_devices' then target_role = any (array['owner', 'manager']::public.member_role[])
    when 'run_shift' then target_role = any (array['owner', 'manager', 'cashier']::public.member_role[])
    when 'close_day' then target_role = any (array['owner', 'manager', 'cashier']::public.member_role[])
    when 'take_payment' then target_role = any (array['owner', 'manager', 'cashier']::public.member_role[])
    when 'view_sales' then target_role = any (array['owner', 'manager', 'cashier']::public.member_role[])
    when 'view_revenue' then target_role = any (array['owner', 'manager']::public.member_role[])
    when 'give_discount' then target_role = any (array['owner', 'manager']::public.member_role[])
    when 'give_compliment' then target_role = any (array['owner', 'manager']::public.member_role[])
    when 'void_sale' then target_role = any (array['owner', 'manager']::public.member_role[])
    when 'reopen_day' then target_role = 'owner'
    when 'manage_receipt' then target_role = any (array['owner', 'manager']::public.member_role[])
    when 'manage_seating' then target_role = any (array['owner', 'manager', 'cashier', 'waiter']::public.member_role[])
    when 'take_order' then target_role = any (array['owner', 'manager', 'cashier', 'waiter']::public.member_role[])
    when 'manage_items' then target_role = any (array['owner', 'manager']::public.member_role[])
    when 'manage_stock' then target_role = any (array['owner', 'manager']::public.member_role[])
    when 'approve_count' then target_role = any (array['owner', 'manager']::public.member_role[])
    when 'manage_accounting' then target_role = 'owner'
    when 'create_request' then target_role = any (array['owner', 'manager']::public.member_role[])
    when 'approve_request' then target_role = any (array['owner', 'manager']::public.member_role[])
    when 'manage_purchasing' then target_role = 'owner'
    when 'receive_goods' then target_role = any (array['owner', 'manager']::public.member_role[])
    when 'verify_invoice' then target_role = 'owner'
    when 'pay_vendor' then target_role = 'owner'
    when 'petty_cash' then target_role = any (array['owner', 'manager']::public.member_role[])
    when 'approve_petty_cash' then target_role = 'owner'
    when 'approve_own_petty_cash' then target_role = 'owner'
    else false
  end
$$;

-- ---------------------------------------------------------------------------
-- 1) Jurnal petty cash
-- ---------------------------------------------------------------------------

alter table public.journals drop constraint journals_source_check;
alter table public.journals add constraint journals_source_check
  check (source in ('manual', 'reclass', 'settlement', 'reversal', 'adjusting', 'allocation', 'purchase', 'payment', 'petty'));
alter table public.journals drop constraint journals_ref_kind_check;
alter table public.journals add constraint journals_ref_kind_check
  check (ref_kind in ('goods_receipt', 'purchase_invoice', 'vendor_payment', 'vendor_refund', 'petty_entry', 'petty_topup'));

-- ---------------------------------------------------------------------------
-- 2) Tabel; baca dan tulis hanya lewat fungsi
-- ---------------------------------------------------------------------------

-- Batas nominal pengeluaran tanpa foto nota, per usaha (butir 69).
alter table public.businesses
  add column petty_no_photo_limit numeric(16, 2) not null default 50000 check (petty_no_photo_limit >= 0);

create table public.petty_funds (
  outlet_id uuid primary key,
  business_id uuid not null references public.businesses (id),
  float_amount numeric(16, 2) not null check (float_amount > 0 and float_amount < 1e12),
  -- Kosong = sama dengan modal (butir 55).
  ap_limit numeric(16, 2) check (ap_limit >= 0 and ap_limit < 1e12),
  foreign key (business_id, outlet_id) references public.outlets (business_id, id)
);
create index on public.petty_funds (business_id);

create table public.petty_categories (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id),
  name text not null check (char_length(name) between 1 and 60),
  account_id uuid,
  is_other boolean not null default false,
  active boolean not null default true,
  unique (business_id, id),
  foreign key (business_id, account_id) references public.coa_accounts (business_id, id)
);
create unique index on public.petty_categories (business_id, lower(name));

create table public.petty_topups (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id),
  outlet_id uuid not null,
  number text not null,
  -- Dikunci saat diajukan (butir 56).
  amount numeric(16, 2) not null check (amount > 0 and amount < 1e12),
  ap_part numeric(16, 2) not null check (ap_part >= 0),
  note text check (char_length(note) <= 280),
  status text not null default 'requested' check (status in ('requested', 'approved', 'rejected', 'cancelled', 'void')),
  requested_by uuid not null default auth.uid() references auth.users (id),
  requested_at timestamptz not null default now(),
  decided_by uuid references auth.users (id),
  decided_at timestamptz,
  decision_reason text check (char_length(decision_reason) <= 280),
  -- Pengaju menyetujui sendiri (butir 68).
  self_approved boolean not null default false,
  account_id uuid,
  proof_path text check (char_length(proof_path) <= 300),
  transferred_on date,
  unique (business_id, id),
  unique (outlet_id, number),
  foreign key (business_id, outlet_id) references public.outlets (business_id, id),
  foreign key (business_id, account_id) references public.coa_accounts (business_id, id)
);
create unique index petty_topups_one_open on public.petty_topups (outlet_id) where status = 'requested';
create index on public.petty_topups (business_id, outlet_id);

create table public.petty_entries (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity,
  business_id uuid not null references public.businesses (id),
  outlet_id uuid not null,
  number text not null,
  kind text not null check (kind in ('opening', 'expense', 'payment', 'topup', 'count', 'void')),
  entry_date date not null,
  amount numeric(16, 2) not null check (amount >= 0 and amount < 1e12),
  cash_delta numeric(16, 2) not null default 0,
  ap_delta numeric(16, 2) not null default 0,
  category_id uuid,
  note text check (char_length(note) <= 280),
  photo_path text check (char_length(photo_path) <= 300),
  counted_cash numeric(16, 2),
  counted_digital numeric(16, 2),
  -- 'pending' = melewati Batas AP - PC. Status hanya penanda; uangnya sudah keluar.
  status text not null default 'posted' check (status in ('posted', 'pending', 'approved', 'rejected', 'cancelled')),
  decided_by uuid references auth.users (id),
  decided_at timestamptz,
  decision_reason text check (char_length(decision_reason) <= 280),
  -- Pembayaran vendor, isi ulang, atau baris yang dikoreksi.
  ref_id uuid,
  created_by uuid not null default auth.uid() references auth.users (id),
  created_at timestamptz not null default now(),
  unique (business_id, id),
  unique (outlet_id, number),
  foreign key (business_id, outlet_id) references public.outlets (business_id, id),
  foreign key (business_id, category_id) references public.petty_categories (business_id, id)
);
create index on public.petty_entries (business_id, outlet_id, seq);
create index on public.petty_entries (ref_id) where ref_id is not null;
create unique index petty_entries_one_opening on public.petty_entries (outlet_id) where kind = 'opening' and status <> 'cancelled';

create trigger audit after insert or update or delete on public.petty_funds for each row execute function app.write_audit();
create trigger audit after insert or update or delete on public.petty_categories for each row execute function app.write_audit();
create trigger audit after insert or update or delete on public.petty_topups for each row execute function app.write_audit();
create trigger audit after insert or update or delete on public.petty_entries for each row execute function app.write_audit();

create function app.can_view_petty(target_business uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select app.has_product(target_business, 'purchasing_inventory')
    and (app.has_permission(target_business, 'petty_cash') or app.has_permission(target_business, 'approve_petty_cash')
      or app.has_permission(target_business, 'view_revenue'))
$$;

alter table public.petty_funds enable row level security;
alter table public.petty_categories enable row level security;
alter table public.petty_topups enable row level security;
alter table public.petty_entries enable row level security;
revoke all on public.petty_funds, public.petty_categories, public.petty_topups, public.petty_entries from anon, authenticated;
grant all on public.petty_funds, public.petty_categories, public.petty_topups, public.petty_entries to service_role;
grant select on public.petty_funds, public.petty_categories, public.petty_topups, public.petty_entries to authenticated;
create policy read on public.petty_funds for select to authenticated
  using (app.can_view_petty(business_id) and app.can_access_outlet(business_id, outlet_id));
create policy read on public.petty_categories for select to authenticated using (app.can_view_petty(business_id));
create policy read on public.petty_topups for select to authenticated
  using (app.can_view_petty(business_id) and app.can_access_outlet(business_id, outlet_id));
create policy read on public.petty_entries for select to authenticated
  using (app.can_view_petty(business_id) and app.can_access_outlet(business_id, outlet_id));

-- ---------------------------------------------------------------------------
-- 3) Berkas: business_id/outlet_id/petty/<nama>.jpg|pdf (foto nota, saldo, bukti transfer)
-- ---------------------------------------------------------------------------

create or replace function app.purchase_doc_access(path text, for_write boolean)
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare
  parts text[] := string_to_array(path, '/');
  uuid_re constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
  r public.goods_receipts;
  biz uuid;
begin
  if auth.uid() is null or cardinality(parts) not in (4, 5) or parts[1] !~ uuid_re or parts[2] !~ uuid_re
      or parts[cardinality(parts)] !~ '^[0-9a-z-]{8,60}\.(jpg|pdf)$' then
    return false;
  end if;
  select o.business_id into biz from public.outlets o where o.id = parts[2]::uuid and o.business_id = parts[1]::uuid;
  if biz is null or not app.can_access_outlet(biz, parts[2]::uuid) then
    return false;
  end if;
  if parts[3] = 'gr' and cardinality(parts) = 5 and parts[4] ~ uuid_re then
    select * into r from public.goods_receipts g where g.id = parts[4]::uuid and g.business_id = biz and g.outlet_id = parts[2]::uuid;
    if r.id is null then
      return false;
    end if;
    if for_write then
      return r.status = 'draft' and r.created_by = auth.uid() and app.has_permission(biz, 'receive_goods')
        and app.has_product(biz, 'purchasing_inventory');
    end if;
    return app.can_view_receipts(biz);
  elsif parts[3] = 'inv' and cardinality(parts) = 4 then
    if for_write then
      return app.has_permission(biz, 'verify_invoice') and app.has_product(biz, 'purchasing_inventory');
    end if;
    return app.can_view_invoices(biz);
  elsif parts[3] = 'pay' and cardinality(parts) = 4 then
    if for_write then
      return app.has_permission(biz, 'pay_vendor') and app.has_product(biz, 'purchasing_inventory');
    end if;
    return app.can_view_payments(biz);
  elsif parts[3] = 'petty' and cardinality(parts) = 4 then
    if for_write then
      return (app.has_permission(biz, 'petty_cash') or app.has_permission(biz, 'approve_petty_cash'))
        and app.has_product(biz, 'purchasing_inventory');
    end if;
    return app.can_view_petty(biz);
  end if;
  return false;
end
$$;

-- ---------------------------------------------------------------------------
-- 4) Pembantu
-- ---------------------------------------------------------------------------

create function app.petty_cash(target_outlet uuid)
returns numeric language sql stable security definer set search_path = '' as $$
  select coalesce(sum(cash_delta), 0) from public.petty_entries where outlet_id = target_outlet
$$;

create function app.petty_ap(target_outlet uuid)
returns numeric language sql stable security definer set search_path = '' as $$
  select coalesce(sum(ap_delta), 0) from public.petty_entries where outlet_id = target_outlet
$$;

create function app.uploaded_petty(target_business uuid, target_outlet uuid, path text)
returns boolean language sql stable security definer set search_path = '' as $$
  select path like target_business || '/' || target_outlet || '/petty/%'
    and exists (select 1 from storage.objects s where s.bucket_id = 'purchase-docs' and s.name = path)
$$;

-- Satu pengguna salah satu dari dua izin, di outlet yang boleh diakses.
create function app.petty_outlet_business(target_outlet uuid, allow_holder boolean, allow_approver boolean)
returns uuid language plpgsql stable security definer set search_path = '' as $$
declare
  biz uuid;
begin
  select business_id into biz from public.outlets where id = target_outlet;
  if biz is null or not (app.has_product(biz, 'purchasing_inventory') and app.can_access_outlet(biz, target_outlet)
      and ((allow_holder and app.has_permission(biz, 'petty_cash'))
        or (allow_approver and app.has_permission(biz, 'approve_petty_cash')))) then
    raise exception 'Anda tidak punya izin untuk ini di outlet tersebut, atau Inventory tidak aktif.' using errcode = '42501';
  end if;
  return biz;
end
$$;

create function app.petty_unit(target_outlet uuid)
returns uuid language sql stable security definer set search_path = '' as $$
  select id from public.ledger_units where outlet_id = target_outlet
$$;

-- Akun beban bawaan satu kategori; untuk Bagan Akun ringkas jatuh ke akun kelompoknya.
create function app.petty_expense_account(target_business uuid, wanted text)
returns uuid language sql stable security definer set search_path = '' as $$
  select a.id from public.coa_accounts a
  where a.business_id = target_business and a.account_type = 'expense' and not a.is_header and a.active
  order by (a.template_code = wanted) desc nulls last,
    (a.template_code = substr(wanted, 1, 3) || '.00.000') desc nulls last, a.code
  limit 1
$$;

create function app.ensure_petty_categories(target_business uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.petty_categories where business_id = target_business) then
    return;
  end if;
  perform app.seed_coa(target_business);
  perform app.ensure_system_accounts(target_business);
  insert into public.petty_categories (business_id, name, account_id, is_other)
    select target_business, d.name, app.petty_expense_account(target_business, d.code), d.other
    from (values
      ('Parkir', '6.6.01.004', false),
      ('Ongkos Kirim', '6.6.01.004', false),
      ('Gas', '6.2.01.004', false),
      ('ATK dan Fotokopi', '6.2.01.005', false),
      ('Kebersihan', '6.2.01.002', false),
      ('Transportasi', '6.6.01.004', false),
      ('Lain-lain', '6.6.01.009', true)
    ) d(name, code, other);
end
$$;

-- Memecah pengeluaran: Petty Cash sampai nol, sisanya AP - PC (butir 54-55). Pemanggil sudah mengunci outlet.
create function app.petty_split(target_outlet uuid, value numeric, out cash_part numeric, out ap_part numeric, out over_limit boolean)
language plpgsql stable security definer set search_path = '' as $$
declare
  f public.petty_funds;
begin
  select * into f from public.petty_funds where outlet_id = target_outlet;
  if f.outlet_id is null then
    raise exception 'Modal Petty Cash outlet ini belum diisi pemilik.';
  end if;
  cash_part := least(value, greatest(app.petty_cash(target_outlet), 0));
  ap_part := value - cash_part;
  over_limit := ap_part > 0 and app.petty_ap(target_outlet) + ap_part > coalesce(f.ap_limit, f.float_amount);
end
$$;

-- ---------------------------------------------------------------------------
-- 5) Pengaturan: modal, batas, saldo awal, dan kategori
-- ---------------------------------------------------------------------------

create function public.save_petty_settings(target_outlet uuid, float_amount numeric, ap_limit numeric, no_photo_limit numeric)
returns void language plpgsql security definer set search_path = '' as $$
declare
  biz uuid;
begin
  select business_id into biz from public.outlets where id = target_outlet;
  if biz is null or not (app.has_role(biz, array['owner']::public.member_role[]) and app.has_product(biz, 'purchasing_inventory')) then
    raise exception 'Hanya pemilik yang mengatur Petty Cash, dan Inventory harus aktif.' using errcode = '42501';
  end if;
  if float_amount is null or float_amount <= 0 or float_amount >= 1e12 then
    raise exception 'Isi modal Petty Cash lebih dari nol.';
  end if;
  if ap_limit < 0 or ap_limit >= 1e12 or no_photo_limit is null or no_photo_limit < 0 or no_photo_limit >= 1e12 then
    raise exception 'Batas tidak boleh kurang dari nol.';
  end if;
  insert into public.petty_funds as f (outlet_id, business_id, float_amount, ap_limit)
    values (target_outlet, biz, round(save_petty_settings.float_amount, 2), round(save_petty_settings.ap_limit, 2))
    on conflict (outlet_id) do update set float_amount = excluded.float_amount, ap_limit = excluded.ap_limit;
  update public.businesses set petty_no_photo_limit = round(no_photo_limit, 2) where id = biz;
  perform app.ensure_petty_categories(biz);
end
$$;

-- Uang petty cash yang sudah ada saat fitur mulai dipakai; sekali per outlet.
create function public.set_petty_opening(target_outlet uuid, value numeric)
returns void language plpgsql security definer set search_path = '' as $$
declare
  biz uuid;
  clean numeric := round(value, 2);
  new_id uuid;
  today date;
begin
  select business_id into biz from public.outlets where id = target_outlet;
  if biz is null or not (app.has_role(biz, array['owner']::public.member_role[]) and app.has_product(biz, 'purchasing_inventory')) then
    raise exception 'Hanya pemilik yang mengisi saldo awal, dan Inventory harus aktif.' using errcode = '42501';
  end if;
  if clean is null or clean <= 0 or clean >= 1e12 then
    raise exception 'Isi saldo awal lebih dari nol.';
  end if;
  perform 1 from public.outlets where id = target_outlet for update;
  if not exists (select 1 from public.petty_funds where outlet_id = target_outlet) then
    raise exception 'Isi modal Petty Cash dulu.';
  end if;
  if exists (select 1 from public.petty_entries where outlet_id = target_outlet) then
    raise exception 'Saldo awal hanya bisa diisi sebelum ada mutasi. Koreksi sesudahnya lewat Hitung Fisik.';
  end if;
  today := app.business_date_now(target_outlet);
  insert into public.petty_entries (business_id, outlet_id, number, kind, entry_date, amount, cash_delta)
    values (biz, target_outlet, app.next_document(target_outlet, 'PC'), 'opening', today, clean, clean)
    returning id into new_id;
  perform app.post_system_journal(biz, app.petty_unit(target_outlet), 'petty', today, 'Saldo awal Petty Cash',
    jsonb_build_array(jsonb_build_object('a', app.purchase_account(biz, 'petty_cash'), 'v', clean),
      jsonb_build_object('a', app.purchase_account(biz, 'opening_balance_equity'), 'v', -clean)),
    'petty_entry', new_id);
end
$$;

create function public.save_petty_category(target_business uuid, target_category uuid, name text, account uuid, active boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare
  c public.petty_categories;
  clean text := btrim(coalesce(name, ''));
begin
  if not (app.has_permission(target_business, 'manage_accounting') and app.has_product(target_business, 'purchasing_inventory')) then
    raise exception 'Anda tidak punya izin mengatur kategori Petty Cash.' using errcode = '42501';
  end if;
  if clean = '' or char_length(clean) > 60 then
    raise exception 'Isi nama kategori, maksimal 60 huruf.';
  end if;
  if not exists (select 1 from public.coa_accounts a where a.id = account and a.business_id = target_business
      and a.account_type in ('expense', 'cogs') and not a.is_header and a.active) then
    raise exception 'Pilih akun beban.';
  end if;
  if exists (select 1 from public.petty_categories o where o.business_id = target_business and lower(o.name) = lower(clean)
      and o.id is distinct from target_category) then
    raise exception 'Nama kategori ini sudah ada.';
  end if;
  if target_category is null then
    insert into public.petty_categories (business_id, name, account_id) values (target_business, clean, account);
    return;
  end if;
  select * into c from public.petty_categories where id = target_category and business_id = target_business;
  if c.id is null then
    raise exception 'Kategori tidak ditemukan.';
  end if;
  update public.petty_categories k set name = case when c.is_other then k.name else clean end,
    account_id = account, active = c.is_other or coalesce(save_petty_category.active, true)
    where k.id = c.id;
end
$$;

-- ---------------------------------------------------------------------------
-- 6) Pengeluaran
-- ---------------------------------------------------------------------------

-- header: {date, category_id, amount, note, photo_path}.
create function public.record_petty_expense(target_outlet uuid, header jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  biz uuid := app.petty_outlet_business(target_outlet, true, false);
  today date := app.business_date_now(target_outlet);
  spent date := coalesce(nullif(header ->> 'date', '')::date, today);
  value numeric := round(nullif(header ->> 'amount', '')::numeric, 2);
  memo text := nullif(btrim(coalesce(header ->> 'note', '')), '');
  photo text := nullif(header ->> 'photo_path', '');
  c public.petty_categories;
  free_limit numeric;
  s record;
  new_id uuid;
  account uuid;
begin
  if spent > today or spent < date '2000-01-01' then
    raise exception 'Tanggal pengeluaran tidak boleh lewat dari hari ini.';
  end if;
  if value is null or value <= 0 or value >= 1e12 then
    raise exception 'Isi nominal lebih dari nol.';
  end if;
  select * into c from public.petty_categories where id = nullif(header ->> 'category_id', '')::uuid and business_id = biz and active;
  if c.id is null then
    raise exception 'Pilih kategori.';
  end if;
  if c.is_other and memo is null then
    raise exception 'Kategori Lain-lain wajib diberi keterangan.';
  end if;
  select petty_no_photo_limit into free_limit from public.businesses where id = biz;
  if photo is null then
    if value > free_limit then
      raise exception 'Nominal di atas % wajib foto nota.', to_char(free_limit, 'FM999999999990');
    end if;
    if memo is null then
      raise exception 'Tanpa foto nota, keterangan wajib diisi.';
    end if;
  elsif not app.uploaded_petty(biz, target_outlet, photo) then
    raise exception 'Foto nota belum terunggah.';
  end if;

  perform 1 from public.outlets where id = target_outlet for update;
  s := app.petty_split(target_outlet, value);
  insert into public.petty_entries (business_id, outlet_id, number, kind, entry_date, amount, cash_delta, ap_delta,
      category_id, note, photo_path, status)
    values (biz, target_outlet, app.next_document(target_outlet, 'PC'), 'expense', spent, value, -s.cash_part, s.ap_part,
      c.id, memo, photo, case when s.over_limit then 'pending' else 'posted' end)
    returning id into new_id;
  account := coalesce(c.account_id, app.petty_expense_account(biz, '6.6.01.009'));
  perform app.post_system_journal(biz, app.petty_unit(target_outlet), 'petty', spent, 'Petty Cash: ' || c.name || coalesce(' - ' || memo, ''),
    jsonb_build_array(jsonb_build_object('a', account, 'v', value),
      jsonb_build_object('a', app.purchase_account(biz, 'petty_cash'), 'v', -s.cash_part),
      jsonb_build_object('a', app.purchase_account(biz, 'ap_reimbursement'), 'v', -s.ap_part)),
    'petty_entry', new_id);
  return new_id;
end
$$;

-- Menyetujui atau menolak pengeluaran di atas batas. Hanya penanda (butir 55): jurnal tidak berubah.
create function public.decide_petty_expense(target_entry uuid, approve boolean, reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  e public.petty_entries;
  clean text := nullif(btrim(coalesce(reason, '')), '');
begin
  select * into e from public.petty_entries where id = target_entry for update;
  if e.id is null then
    raise exception 'Anda tidak punya izin untuk pengeluaran ini.' using errcode = '42501';
  end if;
  perform app.petty_outlet_business(e.outlet_id, false, true);
  if e.status <> 'pending' then
    raise exception 'Pengeluaran ini tidak sedang menunggu persetujuan.';
  end if;
  if e.created_by = auth.uid() and not app.has_permission(e.business_id, 'approve_own_petty_cash') then
    raise exception 'Anda tidak bisa menyetujui catatan Anda sendiri.' using errcode = '42501';
  end if;
  if not approve and clean is null then
    raise exception 'Isi alasan penolakan.';
  end if;
  update public.petty_entries set status = case when approve then 'approved' else 'rejected' end,
    decided_by = auth.uid(), decided_at = now(), decision_reason = clean
    where id = e.id;
end
$$;

-- Baris koreksi untuk satu pengeluaran: AP - PC dikurangi dulu (paling banyak saldonya), sisanya kembali ke Petty Cash.
create function app.void_petty_entry(target_entry uuid, reason text, out cash_back numeric, out ap_back numeric, out void_id uuid)
language plpgsql security definer set search_path = '' as $$
declare
  e public.petty_entries;
begin
  select * into e from public.petty_entries where id = target_entry for update;
  ap_back := least(e.ap_delta, greatest(app.petty_ap(e.outlet_id), 0));
  cash_back := e.amount - ap_back;
  update public.petty_entries set status = 'cancelled', decided_by = auth.uid(), decided_at = now(), decision_reason = reason
    where id = e.id;
  insert into public.petty_entries (business_id, outlet_id, number, kind, entry_date, amount, cash_delta, ap_delta, category_id, note, ref_id)
    values (e.business_id, e.outlet_id, app.next_document(e.outlet_id, 'PC'), 'void', app.business_date_now(e.outlet_id), e.amount,
      cash_back, -ap_back, e.category_id, 'Batal ' || e.number || ': ' || left(reason, 200), e.id)
    returning id into void_id;
end
$$;

create function public.cancel_petty_expense(target_entry uuid, reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  e public.petty_entries;
  clean text := nullif(btrim(coalesce(reason, '')), '');
  v record;
  account uuid;
begin
  select * into e from public.petty_entries where id = target_entry;
  if e.id is null then
    raise exception 'Anda tidak punya izin untuk pengeluaran ini.' using errcode = '42501';
  end if;
  perform app.petty_outlet_business(e.outlet_id, true, true);
  perform 1 from public.outlets where id = e.outlet_id for update;
  select * into e from public.petty_entries where id = target_entry for update;
  if e.kind <> 'expense' or e.status = 'cancelled' then
    raise exception 'Hanya pengeluaran yang belum dibatalkan yang bisa dibatalkan.';
  end if;
  if clean is null then
    raise exception 'Isi alasan pembatalan.';
  end if;
  v := app.void_petty_entry(e.id, clean);
  -- Akun yang dipakai jurnal asalnya, supaya pemetaan kategori yang diubah tidak menggeser saldo.
  select l.account_id into account from public.journals j
    join public.journal_lines l on l.journal_id = j.id and not l.auto and l.debit = e.amount
    where j.business_id = e.business_id and j.ref_kind = 'petty_entry' and j.ref_id = e.id
    limit 1;
  perform app.post_system_journal(e.business_id, app.petty_unit(e.outlet_id), 'petty', app.business_date_now(e.outlet_id),
    'Batal Petty Cash ' || e.number,
    jsonb_build_array(jsonb_build_object('a', account, 'v', -e.amount),
      jsonb_build_object('a', app.purchase_account(e.business_id, 'petty_cash'), 'v', v.cash_back),
      jsonb_build_object('a', app.purchase_account(e.business_id, 'ap_reimbursement'), 'v', v.ap_back)),
    'petty_entry', v.void_id);
end
$$;

-- ---------------------------------------------------------------------------
-- 7) Isi ulang (butir 56 dan 68)
-- ---------------------------------------------------------------------------

create function public.request_petty_topup(target_outlet uuid, note text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  biz uuid := app.petty_outlet_business(target_outlet, true, false);
  f public.petty_funds;
  owed numeric;
  value numeric;
  new_id uuid;
begin
  perform 1 from public.outlets where id = target_outlet for update;
  select * into f from public.petty_funds where outlet_id = target_outlet;
  if f.outlet_id is null then
    raise exception 'Modal Petty Cash outlet ini belum diisi pemilik.';
  end if;
  if exists (select 1 from public.petty_topups where outlet_id = target_outlet and status = 'requested') then
    raise exception 'Masih ada pengajuan isi ulang yang menunggu. Tunggu diputuskan atau batalkan dulu.';
  end if;
  owed := greatest(app.petty_ap(target_outlet), 0);
  value := owed + greatest(f.float_amount - app.petty_cash(target_outlet), 0);
  if value <= 0 then
    raise exception 'Petty Cash masih penuh; tidak ada yang perlu diisi.';
  end if;
  insert into public.petty_topups (business_id, outlet_id, number, amount, ap_part, note)
    values (biz, target_outlet, app.next_document(target_outlet, 'PCT'), value, owed, nullif(btrim(coalesce(note, '')), ''))
    returning id into new_id;
  return new_id;
end
$$;

-- action: 'approve' | 'reject' | 'cancel' (oleh pengaju) | 'void' (salah catat transfer).
-- header: {account_id, proof_path, transferred_on, reason}.
create function public.decide_petty_topup(target_topup uuid, action text, header jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare
  t public.petty_topups;
  why text := nullif(btrim(coalesce(header ->> 'reason', '')), '');
  account uuid := nullif(header ->> 'account_id', '')::uuid;
  proof text := nullif(header ->> 'proof_path', '');
  moved date := nullif(header ->> 'transferred_on', '')::date;
  today date;
  ap_paid numeric;
  added numeric;
  e public.petty_entries;
begin
  select * into t from public.petty_topups where id = target_topup;
  if t.id is null then
    raise exception 'Anda tidak punya izin untuk pengajuan ini.' using errcode = '42501';
  end if;
  perform app.petty_outlet_business(t.outlet_id, action = 'cancel', action <> 'cancel');
  perform 1 from public.outlets where id = t.outlet_id for update;
  select * into t from public.petty_topups where id = target_topup for update;
  today := app.business_date_now(t.outlet_id);

  if action = 'void' then
    if t.status <> 'approved' then
      raise exception 'Hanya isi ulang yang sudah disetujui yang bisa dibatalkan.';
    end if;
    if why is null then
      raise exception 'Isi alasan pembatalan.';
    end if;
    select * into e from public.petty_entries where outlet_id = t.outlet_id and kind = 'topup' and ref_id = t.id;
    if app.petty_cash(t.outlet_id) < e.cash_delta then
      raise exception 'Uang isi ulang ini sudah terpakai. Koreksi lewat Hitung Fisik.';
    end if;
    update public.petty_topups set status = 'void', decided_by = auth.uid(), decided_at = now(), decision_reason = why where id = t.id;
    insert into public.petty_entries (business_id, outlet_id, number, kind, entry_date, amount, cash_delta, ap_delta, note, ref_id)
      values (t.business_id, t.outlet_id, app.next_document(t.outlet_id, 'PC'), 'void', today, t.amount, -e.cash_delta, -e.ap_delta,
        'Batal ' || t.number || ': ' || left(why, 200), t.id);
    perform app.reverse_system_journals('petty_topup', t.id, today, 'Batal ' || t.number);
    return;
  end if;

  if t.status <> 'requested' then
    raise exception 'Pengajuan ini sudah diputuskan.';
  end if;
  if action = 'cancel' then
    if t.requested_by <> auth.uid() then
      raise exception 'Hanya pengaju yang bisa membatalkan pengajuannya.' using errcode = '42501';
    end if;
    update public.petty_topups set status = 'cancelled', decided_by = auth.uid(), decided_at = now(), decision_reason = why where id = t.id;
    return;
  end if;
  if action = 'reject' then
    if why is null then
      raise exception 'Isi alasan penolakan.';
    end if;
    update public.petty_topups set status = 'rejected', decided_by = auth.uid(), decided_at = now(), decision_reason = why where id = t.id;
    return;
  end if;
  if action is distinct from 'approve' then
    raise exception 'Tindakan tidak dikenal.';
  end if;
  if t.requested_by = auth.uid() and not app.has_permission(t.business_id, 'approve_own_petty_cash') then
    raise exception 'Anda tidak bisa menyetujui pengajuan Anda sendiri.' using errcode = '42501';
  end if;
  if not app.bank_account(t.business_id, account) then
    raise exception 'Pilih rekening bank atau e-wallet sumber transfer.';
  end if;
  if moved is null or moved > today or moved < date '2000-01-01' then
    raise exception 'Isi tanggal transfer, tidak boleh lewat dari hari ini.';
  end if;
  if proof is null or not app.uploaded_petty(t.business_id, t.outlet_id, proof) then
    raise exception 'Unggah bukti transfer dulu.';
  end if;
  -- AP - PC yang dilunasi hanya sebesar yang diajukan (butir 56), dan tidak melebihi saldonya sekarang.
  ap_paid := least(t.ap_part, greatest(app.petty_ap(t.outlet_id), 0));
  added := t.amount - ap_paid;
  update public.petty_topups set status = 'approved', decided_by = auth.uid(), decided_at = now(), decision_reason = why,
    self_approved = t.requested_by = auth.uid(), account_id = account, proof_path = proof, transferred_on = moved
    where id = t.id;
  insert into public.petty_entries (business_id, outlet_id, number, kind, entry_date, amount, cash_delta, ap_delta, note, ref_id)
    values (t.business_id, t.outlet_id, app.next_document(t.outlet_id, 'PC'), 'topup', moved, t.amount, added, -ap_paid,
      'Isi ulang ' || t.number, t.id);
  perform app.post_system_journal(t.business_id, app.petty_unit(t.outlet_id), 'petty', moved, 'Isi ulang Petty Cash ' || t.number,
    jsonb_build_array(jsonb_build_object('a', app.purchase_account(t.business_id, 'ap_reimbursement'), 'v', ap_paid),
      jsonb_build_object('a', app.purchase_account(t.business_id, 'petty_cash'), 'v', added),
      jsonb_build_object('a', account, 'v', -t.amount)),
    'petty_topup', t.id);
end
$$;

-- ---------------------------------------------------------------------------
-- 8) Hitung fisik (butir 57)
-- ---------------------------------------------------------------------------

create function public.record_petty_count(target_outlet uuid, cash numeric, digital numeric, photo_path text, note text)
returns numeric language plpgsql security definer set search_path = '' as $$
declare
  biz uuid := app.petty_outlet_business(target_outlet, true, true);
  in_cash numeric := round(cash, 2);
  in_digital numeric := round(coalesce(digital, 0), 2);
  photo text := nullif(photo_path, '');
  today date := app.business_date_now(target_outlet);
  diff numeric;
  new_id uuid;
begin
  if in_cash is null or in_cash < 0 or in_digital < 0 or in_cash + in_digital >= 1e12 then
    raise exception 'Isi uang tunai dan saldo digital, tidak boleh kurang dari nol.';
  end if;
  if in_digital > 0 and photo is null then
    raise exception 'Foto saldo rekening digital wajib.';
  end if;
  if photo is not null and not app.uploaded_petty(biz, target_outlet, photo) then
    raise exception 'Foto saldo belum terunggah.';
  end if;
  perform 1 from public.outlets where id = target_outlet for update;
  if not exists (select 1 from public.petty_funds where outlet_id = target_outlet) then
    raise exception 'Modal Petty Cash outlet ini belum diisi pemilik.';
  end if;
  diff := in_cash + in_digital - app.petty_cash(target_outlet);
  insert into public.petty_entries (business_id, outlet_id, number, kind, entry_date, amount, cash_delta, counted_cash,
      counted_digital, photo_path, note)
    values (biz, target_outlet, app.next_document(target_outlet, 'PC'), 'count', today, in_cash + in_digital, diff, in_cash,
      in_digital, photo, nullif(btrim(coalesce(note, '')), ''))
    returning id into new_id;
  if diff <> 0 then
    perform app.post_system_journal(biz, app.petty_unit(target_outlet), 'petty', today, 'Selisih hitung fisik Petty Cash',
      jsonb_build_array(jsonb_build_object('a', app.purchase_account(biz, 'petty_cash'), 'v', diff),
        jsonb_build_object('a', app.purchase_account(biz, 'cash_over_short'), 'v', -diff)),
      'petty_entry', new_id);
  end if;
  return diff;
end
$$;

-- ---------------------------------------------------------------------------
-- 9) Data layar (butir 54, 57, 58)
-- ---------------------------------------------------------------------------

-- Nama anggota; email hanya bila namanya belum diisi.
create function app.person_name(target_user uuid)
returns text language sql stable security definer set search_path = '' as $$
  select coalesce(nullif((select p.full_name from public.profiles p where p.user_id = target_user), ''),
    (select u.email from auth.users u where u.id = target_user))
$$;

create function public.petty_cash_view(target_outlet uuid, from_date date, to_date date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  biz uuid;
  me uuid := auth.uid();
  holder boolean;
  approver boolean;
  owner boolean;
  mapper boolean;
  today date;
  month_start date;
  f public.petty_funds;
begin
  select business_id into biz from public.outlets where id = target_outlet;
  if biz is null or not (app.can_view_petty(biz) and app.can_access_outlet(biz, target_outlet)) then
    raise exception 'Anda tidak punya izin untuk ini di outlet tersebut, atau Inventory tidak aktif.' using errcode = '42501';
  end if;
  holder := app.has_permission(biz, 'petty_cash');
  approver := app.has_permission(biz, 'approve_petty_cash');
  owner := app.has_role(biz, array['owner']::public.member_role[]);
  mapper := app.has_permission(biz, 'manage_accounting');
  today := app.business_date_now(target_outlet);
  month_start := date_trunc('month', today)::date;
  select * into f from public.petty_funds where outlet_id = target_outlet;

  return jsonb_build_object(
    'today', today,
    'can', jsonb_build_object('hold', holder, 'approve', approver, 'own', app.has_permission(biz, 'approve_own_petty_cash'),
      'owner', owner, 'map', mapper),
    'fund', case when f.outlet_id is null then null else jsonb_build_object('float', f.float_amount, 'ap_limit', f.ap_limit) end,
    'no_photo_limit', (select petty_no_photo_limit from public.businesses where id = biz),
    'cash', app.petty_cash(target_outlet),
    'ap', app.petty_ap(target_outlet),
    'has_entries', exists (select 1 from public.petty_entries where outlet_id = target_outlet),
    'counted_this_month', exists (select 1 from public.petty_entries where outlet_id = target_outlet and kind = 'count' and entry_date >= month_start),
    'uncounted', coalesce((select jsonb_agg(o.name order by o.code) from public.petty_funds p join public.outlets o on o.id = p.outlet_id
      where p.business_id = biz and o.active and app.can_access_outlet(biz, o.id)
        and not exists (select 1 from public.petty_entries e where e.outlet_id = o.id and e.kind = 'count' and e.entry_date >= month_start)), '[]'::jsonb),
    'categories', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'account_id', c.account_id,
        'other', c.is_other, 'active', c.active) order by c.is_other, c.name)
      from public.petty_categories c where c.business_id = biz), '[]'::jsonb),
    'expense_accounts', case when mapper then coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'name', a.code || ' ' || a.name) order by a.code)
      from public.coa_accounts a where a.business_id = biz and a.account_type in ('expense', 'cogs') and not a.is_header and a.active), '[]'::jsonb)
      else '[]'::jsonb end,
    'bank_accounts', case when approver then coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'name', a.name) order by a.code)
      from public.coa_accounts a where a.business_id = biz and a.cash_kind is not null and a.active and not a.is_header), '[]'::jsonb)
      else '[]'::jsonb end,
    'topups', coalesce((select jsonb_agg(x.j order by x.requested_at desc) from (
        select t.requested_at, jsonb_build_object('id', t.id, 'number', t.number, 'amount', t.amount, 'ap_part', t.ap_part,
          'note', t.note, 'status', t.status, 'at', t.requested_at, 'by', app.person_name(t.requested_by),
          'mine', t.requested_by = me, 'decided_by', app.person_name(t.decided_by),
          'reason', t.decision_reason, 'self', t.self_approved, 'proof_path', t.proof_path) as j
        from public.petty_topups t where t.outlet_id = target_outlet
        order by t.requested_at desc limit 20) x), '[]'::jsonb),
    'pending', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'number', e.number, 'date', e.entry_date, 'amount', e.amount,
        'ap', e.ap_delta, 'category', c.name, 'note', e.note, 'photo_path', e.photo_path, 'mine', e.created_by = me,
        'by', app.person_name(e.created_by)) order by e.seq)
      from public.petty_entries e left join public.petty_categories c on c.id = e.category_id
      where e.outlet_id = target_outlet and e.status = 'pending'), '[]'::jsonb),
    'entries', coalesce((select jsonb_agg(x.j order by x.seq desc) from (
        select r.seq, jsonb_build_object('id', r.id, 'number', r.number, 'kind', r.kind, 'date', r.entry_date, 'amount', r.amount,
          'cash_delta', r.cash_delta, 'ap_delta', r.ap_delta, 'cash', r.cash_after, 'ap', r.ap_after,
          'category', c.name, 'note', r.note, 'photo_path', r.photo_path, 'status', r.status, 'reason', r.decision_reason,
          'counted_cash', r.counted_cash, 'counted_digital', r.counted_digital, 'at', r.created_at,
          'by', app.person_name(r.created_by)) as j
        from (select e.*, sum(e.cash_delta) over (order by e.seq) as cash_after, sum(e.ap_delta) over (order by e.seq) as ap_after
          from public.petty_entries e where e.outlet_id = target_outlet) r
        left join public.petty_categories c on c.id = r.category_id
        where r.entry_date between coalesce(from_date, month_start) and coalesce(to_date, today)
        order by r.seq desc limit 1000) x), '[]'::jsonb));
end
$$;

revoke all on function app.can_view_petty(uuid), app.petty_cash(uuid), app.petty_ap(uuid), app.uploaded_petty(uuid, uuid, text),
  app.petty_outlet_business(uuid, boolean, boolean), app.petty_unit(uuid), app.petty_expense_account(uuid, text),
  app.ensure_petty_categories(uuid), app.petty_split(uuid, numeric), app.void_petty_entry(uuid, text), app.person_name(uuid)
  from public, anon, authenticated;
grant execute on function app.can_view_petty(uuid) to authenticated;
revoke all on function public.save_petty_settings(uuid, numeric, numeric, numeric), public.set_petty_opening(uuid, numeric),
  public.save_petty_category(uuid, uuid, text, uuid, boolean), public.record_petty_expense(uuid, jsonb),
  public.decide_petty_expense(uuid, boolean, text), public.cancel_petty_expense(uuid, text),
  public.request_petty_topup(uuid, text), public.decide_petty_topup(uuid, text, jsonb),
  public.record_petty_count(uuid, numeric, numeric, text, text), public.petty_cash_view(uuid, date, date)
  from public, anon;
grant execute on function public.save_petty_settings(uuid, numeric, numeric, numeric), public.set_petty_opening(uuid, numeric),
  public.save_petty_category(uuid, uuid, text, uuid, boolean), public.record_petty_expense(uuid, jsonb),
  public.decide_petty_expense(uuid, boolean, text), public.cancel_petty_expense(uuid, text),
  public.request_petty_topup(uuid, text), public.decide_petty_topup(uuid, text, jsonb),
  public.record_petty_count(uuid, numeric, numeric, text, text), public.petty_cash_view(uuid, date, date)
  to authenticated;

-- ---------------------------------------------------------------------------
-- 10) Petty cash sebagai sumber pembayaran vendor (butir 48). Sama dengan versi P2c-1
-- (20261231170200), ditambah sumber {petty: true, amount}.
-- ---------------------------------------------------------------------------

create or replace function public.pay_vendor(
  target_outlet uuid, target_vendor uuid, header jsonb, sources jsonb, allocations jsonb, confirm_duplicate boolean
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  biz uuid := app.purchase_outlet_business(target_outlet, 'pay_vendor');
  paid date := nullif(header ->> 'paid_on', '')::date;
  proof text := nullif(header ->> 'proof_path', '');
  why text := nullif(btrim(coalesce(header ->> 'excess_reason', '')), '');
  x jsonb;
  n integer := 0;
  account uuid;
  value numeric;
  bank numeric := 0;
  credit numeric := 0;
  allocated numeric := 0;
  v public.purchase_invoices;
  unit uuid;
  p public.vendor_payments;
  entries jsonb := '[]';
  vendor_name text;
  petty numeric := 0;
  petty_account uuid;
  parts record;
begin
  select name into vendor_name from public.vendors where id = target_vendor and business_id = biz;
  if vendor_name is null then
    raise exception 'Pilih vendor.';
  end if;
  if paid is null or paid > app.business_date_now(target_outlet) or paid < date '2000-01-01' then
    raise exception 'Isi tanggal bayar, tidak boleh lewat dari hari ini.';
  end if;
  if jsonb_typeof(sources) is distinct from 'array' or jsonb_array_length(sources) not between 1 and 10 then
    raise exception 'Pilih 1 sampai 10 sumber pembayaran.';
  end if;
  if jsonb_typeof(allocations) is distinct from 'array' or jsonb_array_length(allocations) > 100 then
    raise exception 'Paling banyak 100 invoice per pembayaran.';
  end if;
  -- Satu outlet diproses bergantian, supaya satu invoice tidak dibayar dua kali bersamaan.
  perform 1 from public.outlets where id = target_outlet for update;

  for x in select * from jsonb_array_elements(sources) loop
    n := n + 1;
    account := nullif(x ->> 'account_id', '')::uuid;
    value := round(nullif(x ->> 'amount', '')::numeric, 2);
    if value is null or value <= 0 or value >= 1e12 then
      raise exception 'Sumber %: isi nominal lebih dari nol.', n;
    end if;
    if coalesce((x ->> 'petty')::boolean, false) then
      petty := petty + value;
    elsif account is null then
      credit := credit + value;
    elsif app.bank_account(biz, account) then
      bank := bank + value;
    else
      raise exception 'Sumber %: pilih rekening bank atau e-wallet.', n;
    end if;
  end loop;

  n := 0;
  for x in select * from jsonb_array_elements(allocations) loop
    n := n + 1;
    value := round(nullif(x ->> 'amount', '')::numeric, 2);
    select * into v from public.purchase_invoices i
      where i.id = nullif(x ->> 'invoice_id', '')::uuid and i.outlet_id = target_outlet and i.vendor_id = target_vendor
        and i.status = 'verified';
    if v.id is null then
      raise exception 'Invoice %: tidak tersedia untuk dibayar.', n;
    end if;
    if value is null or value <= 0 then
      raise exception 'Invoice %: isi nominal lebih dari nol.', v.number;
    end if;
    if value > v.payable - app.invoice_paid(v.id) then
      raise exception 'Invoice %: melebihi sisa tagihan.', v.number;
    end if;
    allocated := allocated + value;
  end loop;

  if credit > 0 and credit > app.vendor_credit(target_outlet, target_vendor) then
    raise exception 'Saldo Lebih Bayar vendor ini tidak cukup.';
  end if;
  if petty > 0 then
    -- Petty cash sebagai sumber (butir 48): juga perlu izin pemegang.
    perform app.petty_outlet_business(target_outlet, true, false);
    petty_account := app.purchase_account(biz, 'petty_cash');
    if bank + credit + petty <> allocated then
      raise exception 'Dengan sumber Petty Cash, total sumber harus sama dengan total invoice.';
    end if;
  end if;
  if bank + credit + petty < allocated then
    raise exception 'Total sumber kurang dari total invoice yang dibayar.';
  end if;
  if bank + credit + petty > allocated then
    if credit > 0 then
      raise exception 'Saldo Lebih Bayar hanya dipakai sebesar yang dibutuhkan.';
    end if;
    if why is null then
      raise exception 'Total transfer lebih besar dari invoice yang dipilih. Isi alasan lebih bayar.';
    end if;
  end if;
  if bank > 0 and (proof is null or not app.uploaded_proof(biz, target_outlet, proof)) then
    raise exception 'Unggah bukti transfer dulu.';
  end if;
  if bank > 0 and not coalesce(confirm_duplicate, false) and exists (
      select 1 from public.vendor_payments o
      where o.business_id = biz and o.vendor_id = target_vendor and o.status = 'posted' and o.paid_on between paid - 30 and paid + 30
        and (select sum(s.amount) from public.vendor_payment_sources s where s.payment_id = o.id and s.account_id is not null
          and s.account_id is distinct from app.coa_account(biz, 'petty_cash')) = bank) then
    raise exception 'Sudah ada pembayaran ke vendor ini dengan nominal yang sama dalam 30 hari. Periksa lagi, lalu konfirmasi bila benar.'
      using errcode = 'P0002';
  end if;

  insert into public.vendor_payments (business_id, outlet_id, vendor_id, number, paid_on, excess, excess_reason, proof_path, note)
    values (biz, target_outlet, target_vendor, app.next_document(target_outlet, 'PAY'), paid, bank + credit + petty - allocated,
      case when bank + credit + petty > allocated then why end, case when bank > 0 then proof end,
      nullif(btrim(coalesce(header ->> 'note', '')), ''))
    returning * into p;

  for x in select * from jsonb_array_elements(sources) loop
    account := nullif(x ->> 'account_id', '')::uuid;
    value := round((x ->> 'amount')::numeric, 2);
    if coalesce((x ->> 'petty')::boolean, false) then
      insert into public.vendor_payment_sources (payment_id, business_id, account_id, amount) values (p.id, biz, petty_account, value);
      parts := app.petty_split(target_outlet, value);
      insert into public.petty_entries (business_id, outlet_id, number, kind, entry_date, amount, cash_delta, ap_delta, note, status, ref_id)
        values (biz, target_outlet, app.next_document(target_outlet, 'PC'), 'payment', paid, value, -parts.cash_part, parts.ap_part,
          left('Bayar ' || vendor_name || ' ' || p.number, 280), case when parts.over_limit then 'pending' else 'posted' end, p.id);
      entries := entries || jsonb_build_object('a', petty_account, 'v', -parts.cash_part)
        || jsonb_build_object('a', app.purchase_account(biz, 'ap_reimbursement'), 'v', -parts.ap_part);
      continue;
    end if;
    insert into public.vendor_payment_sources (payment_id, business_id, account_id, amount) values (p.id, biz, account, value);
    entries := entries || jsonb_build_object('a', coalesce(account, app.purchase_account(biz, 'vendor_overpayment')), 'v', -value);
  end loop;
  -- Invoice yang sama dua kali ditolak oleh kunci utama.
  insert into public.vendor_payment_allocations (payment_id, business_id, invoice_id, amount)
    select p.id, biz, (a ->> 'invoice_id')::uuid, round((a ->> 'amount')::numeric, 2) from jsonb_array_elements(allocations) a;
  if exists (select 1 from public.vendor_payment_allocations a join public.purchase_invoices i on i.id = a.invoice_id
      where a.payment_id = p.id and app.invoice_paid(i.id) > i.payable) then
    raise exception 'Pembayaran melebihi sisa tagihan.';
  end if;

  if allocated > 0 then
    entries := entries || jsonb_build_object('a', app.purchase_account(biz, 'ap_trade'), 'v', allocated);
  end if;
  if p.excess > 0 then
    entries := entries || jsonb_build_object('a', app.purchase_account(biz, 'vendor_overpayment'), 'v', p.excess);
  end if;
  select id into unit from public.ledger_units where outlet_id = target_outlet;
  perform app.post_system_journal(biz, unit, 'payment', paid, 'Bayar ' || vendor_name || ' ' || p.number, entries,
    'vendor_payment', p.id);
  return p.id;
end
$$;

create or replace function public.cancel_vendor_payment(target_payment uuid, reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  p public.vendor_payments;
  clean text := nullif(btrim(coalesce(reason, '')), '');
  e public.petty_entries;
  v record;
begin
  select * into p from public.vendor_payments where id = target_payment;
  if p.id is null then
    raise exception 'Anda tidak punya izin untuk pembayaran ini.' using errcode = '42501';
  end if;
  perform app.purchase_outlet_business(p.outlet_id, 'pay_vendor');
  perform 1 from public.outlets where id = p.outlet_id for update;
  select * into p from public.vendor_payments where id = target_payment for update;
  if p.status <> 'posted' then
    raise exception 'Pembayaran ini sudah dibatalkan.';
  end if;
  if clean is null then
    raise exception 'Isi alasan pembatalan.';
  end if;
  update public.vendor_payments set status = 'cancelled', cancelled_by = auth.uid(), cancelled_at = now(), cancel_reason = clean
    where id = p.id;
  if app.vendor_credit(p.outlet_id, p.vendor_id) < 0 then
    raise exception 'Saldo Lebih Bayar dari pembayaran ini sudah dipakai atau dikembalikan. Batalkan itu dulu.';
  end if;
  perform app.reverse_system_journals('vendor_payment', p.id, app.business_date_now(p.outlet_id), 'Batal ' || p.number);
  for e in select * from public.petty_entries where ref_id = p.id and kind = 'payment' and status <> 'cancelled' order by seq loop
    v := app.void_petty_entry(e.id, clean);
    -- AP - PC yang sudah dilunasi isi ulang tidak bisa dikurangi lagi: bagiannya kembali ke Petty Cash.
    if v.ap_back < e.ap_delta then
      perform app.post_system_journal(p.business_id, app.petty_unit(p.outlet_id), 'petty', app.business_date_now(p.outlet_id),
        'Koreksi AP - PC ' || p.number,
        jsonb_build_array(jsonb_build_object('a', app.purchase_account(p.business_id, 'petty_cash'), 'v', e.ap_delta - v.ap_back),
          jsonb_build_object('a', app.purchase_account(p.business_id, 'ap_reimbursement'), 'v', v.ap_back - e.ap_delta)),
        'petty_entry', v.void_id);
    end if;
  end loop;
end
$$;

create or replace function public.vendor_payables(target_outlet uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  biz uuid;
  payer boolean;
begin
  select business_id into biz from public.outlets where id = target_outlet;
  if biz is null or not (app.can_view_payments(biz) and app.can_access_outlet(biz, target_outlet)) then
    raise exception 'Anda tidak punya izin untuk ini di outlet tersebut, atau Inventory tidak aktif.' using errcode = '42501';
  end if;
  payer := app.has_permission(biz, 'pay_vendor');
  return jsonb_build_object(
    'today', app.business_date_now(target_outlet),
    'invoices', coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'vendor_id', i.vendor_id, 'number', i.number,
        'invoice_date', i.invoice_date, 'payable', i.payable, 'paid', app.invoice_paid(i.id)) order by i.invoice_date, i.number)
      from public.purchase_invoices i
      where i.outlet_id = target_outlet and i.status = 'verified' and i.payable > app.invoice_paid(i.id)), '[]'::jsonb),
    'vendors', coalesce((select jsonb_agg(jsonb_build_object('id', v.id, 'name', v.name,
        'credit', app.vendor_credit(target_outlet, v.id)) order by v.name)
      from public.vendors v where v.business_id = biz), '[]'::jsonb),
    'accounts', case when payer then coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'name', a.name) order by a.code)
      from public.coa_accounts a
      where a.business_id = biz and a.cash_kind is not null and a.active and not a.is_header), '[]'::jsonb) else '[]'::jsonb end,
    'petty', case when payer and app.has_permission(biz, 'petty_cash')
        and exists (select 1 from public.petty_funds f where f.outlet_id = target_outlet)
      then jsonb_build_object('cash', app.petty_cash(target_outlet), 'ap', app.petty_ap(target_outlet)) end,
    'payments', coalesce((select jsonb_agg(x.j order by x.created_at desc) from (
        select p.created_at, jsonb_build_object('id', p.id, 'kind', 'payment', 'number', p.number, 'vendor_id', p.vendor_id,
          'date', p.paid_on, 'status', p.status, 'excess', p.excess, 'proof_path', p.proof_path, 'cancel_reason', p.cancel_reason,
          'note', coalesce(p.excess_reason, p.note),
          'amount', (select sum(s.amount) from public.vendor_payment_sources s where s.payment_id = p.id),
          'invoices', (select jsonb_agg(i.number order by i.number) from public.vendor_payment_allocations a
            join public.purchase_invoices i on i.id = a.invoice_id where a.payment_id = p.id),
          'sources', (select jsonb_agg(jsonb_build_object('name', coalesce(c.name, 'Lebih Bayar Vendor'), 'amount', s.amount))
            from public.vendor_payment_sources s left join public.coa_accounts c on c.id = s.account_id
            where s.payment_id = p.id)) as j
        from public.vendor_payments p where p.outlet_id = target_outlet
        union all
        select f.created_at, jsonb_build_object('id', f.id, 'kind', 'refund', 'number', null, 'vendor_id', f.vendor_id,
          'date', f.received_on, 'status', f.status, 'excess', 0, 'proof_path', f.proof_path, 'cancel_reason', f.cancel_reason,
          'note', f.note, 'amount', f.amount, 'invoices', null,
          'sources', jsonb_build_array(jsonb_build_object('name', c.name, 'amount', f.amount)))
        from public.vendor_refunds f join public.coa_accounts c on c.id = f.account_id where f.outlet_id = target_outlet
        order by 1 desc limit 100) x), '[]'::jsonb));
end
$$;

