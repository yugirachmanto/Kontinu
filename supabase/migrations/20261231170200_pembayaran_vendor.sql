-- Tahap P2c-1 (docs/instruksi-pos-v3.md, butir 49-52): pembayaran invoice dari bank atau e-wallet,
-- Lebih Bayar Vendor, dan Terima Pengembalian Vendor.
--
-- Satu pembayaran: satu vendor di satu outlet, beberapa invoice (boleh sebagian), beberapa sumber.
-- Sumber = rekening bank atau e-wallet, atau saldo Lebih Bayar vendor itu. Kelebihan transfer di atas
-- invoice yang dipilih menjadi saldo Lebih Bayar.

-- Bawaan: hanya pemilik (lewat cabang else).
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
    else false
  end
$$;

-- Pembayar juga perlu membaca invoice.
create or replace function app.can_view_invoices(target_business uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select app.has_product(target_business, 'purchasing_inventory')
    and (app.has_permission(target_business, 'verify_invoice') or app.has_permission(target_business, 'manage_purchasing')
      or app.has_permission(target_business, 'view_revenue') or app.has_permission(target_business, 'pay_vendor'))
$$;

-- ---------------------------------------------------------------------------
-- 1) Tabel; baca dan tulis hanya lewat fungsi
-- ---------------------------------------------------------------------------

create table public.vendor_payments (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id),
  outlet_id uuid not null,
  vendor_id uuid not null,
  number text not null,
  paid_on date not null,
  -- Bagian yang menjadi saldo Lebih Bayar.
  excess numeric(16, 2) not null default 0 check (excess >= 0),
  excess_reason text check (char_length(excess_reason) <= 280),
  proof_path text check (char_length(proof_path) <= 300),
  note text check (char_length(note) <= 280),
  status text not null default 'posted' check (status in ('posted', 'cancelled')),
  created_by uuid not null default auth.uid() references auth.users (id),
  created_at timestamptz not null default now(),
  cancelled_by uuid references auth.users (id),
  cancelled_at timestamptz,
  cancel_reason text check (char_length(cancel_reason) <= 280),
  unique (business_id, id),
  unique (outlet_id, number),
  foreign key (business_id, outlet_id) references public.outlets (business_id, id),
  foreign key (business_id, vendor_id) references public.vendors (business_id, id)
);
create index on public.vendor_payments (business_id, vendor_id, outlet_id);

create table public.vendor_payment_sources (
  id uuid primary key default gen_random_uuid(),
  payment_id uuid not null,
  business_id uuid not null,
  -- Kosong = saldo Lebih Bayar vendor.
  account_id uuid,
  amount numeric(16, 2) not null check (amount > 0 and amount < 1e12),
  foreign key (business_id, payment_id) references public.vendor_payments (business_id, id),
  foreign key (business_id, account_id) references public.coa_accounts (business_id, id)
);
create index on public.vendor_payment_sources (payment_id);

create table public.vendor_payment_allocations (
  payment_id uuid not null,
  business_id uuid not null,
  invoice_id uuid not null,
  amount numeric(16, 2) not null check (amount > 0 and amount < 1e12),
  primary key (payment_id, invoice_id),
  foreign key (business_id, payment_id) references public.vendor_payments (business_id, id),
  foreign key (business_id, invoice_id) references public.purchase_invoices (business_id, id)
);
create index on public.vendor_payment_allocations (business_id, invoice_id);

create table public.vendor_refunds (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id),
  outlet_id uuid not null,
  vendor_id uuid not null,
  account_id uuid not null,
  amount numeric(16, 2) not null check (amount > 0 and amount < 1e12),
  received_on date not null,
  proof_path text not null check (char_length(proof_path) <= 300),
  note text check (char_length(note) <= 280),
  status text not null default 'posted' check (status in ('posted', 'cancelled')),
  created_by uuid not null default auth.uid() references auth.users (id),
  created_at timestamptz not null default now(),
  cancelled_by uuid references auth.users (id),
  cancelled_at timestamptz,
  cancel_reason text check (char_length(cancel_reason) <= 280),
  unique (business_id, id),
  foreign key (business_id, outlet_id) references public.outlets (business_id, id),
  foreign key (business_id, vendor_id) references public.vendors (business_id, id),
  foreign key (business_id, account_id) references public.coa_accounts (business_id, id)
);
create index on public.vendor_refunds (business_id, vendor_id, outlet_id);

create trigger audit after insert or update or delete on public.vendor_payments
  for each row execute function app.write_audit();
create trigger audit after insert or update or delete on public.vendor_refunds
  for each row execute function app.write_audit();

create function app.can_view_payments(target_business uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select app.has_product(target_business, 'purchasing_inventory')
    and (app.has_permission(target_business, 'pay_vendor') or app.has_permission(target_business, 'view_revenue'))
$$;

alter table public.vendor_payments enable row level security;
alter table public.vendor_payment_sources enable row level security;
alter table public.vendor_payment_allocations enable row level security;
alter table public.vendor_refunds enable row level security;
revoke all on public.vendor_payments, public.vendor_payment_sources, public.vendor_payment_allocations,
  public.vendor_refunds from anon, authenticated;
grant all on public.vendor_payments, public.vendor_payment_sources, public.vendor_payment_allocations,
  public.vendor_refunds to service_role;
grant select on public.vendor_payments, public.vendor_payment_sources, public.vendor_payment_allocations,
  public.vendor_refunds to authenticated;
create policy read on public.vendor_payments for select to authenticated
  using (app.can_view_payments(business_id) and app.can_access_outlet(business_id, outlet_id));
create policy read on public.vendor_payment_sources for select to authenticated
  using (exists (select 1 from public.vendor_payments p where p.id = payment_id));
create policy read on public.vendor_payment_allocations for select to authenticated
  using (exists (select 1 from public.vendor_payments p where p.id = payment_id));
create policy read on public.vendor_refunds for select to authenticated
  using (app.can_view_payments(business_id) and app.can_access_outlet(business_id, outlet_id));

-- ---------------------------------------------------------------------------
-- 2) Bukti transfer: business_id/outlet_id/pay/<nama>.jpg|pdf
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
  end if;
  return false;
end
$$;

-- ---------------------------------------------------------------------------
-- 3) Pembantu
-- ---------------------------------------------------------------------------

create function app.invoice_paid(target_invoice uuid)
returns numeric language sql stable security definer set search_path = '' as $$
  select coalesce(sum(a.amount), 0) from public.vendor_payment_allocations a
  join public.vendor_payments p on p.id = a.payment_id
  where a.invoice_id = target_invoice and p.status = 'posted'
$$;

create function app.vendor_credit(target_outlet uuid, target_vendor uuid)
returns numeric language sql stable security definer set search_path = '' as $$
  select coalesce((select sum(p.excess) from public.vendor_payments p
      where p.outlet_id = target_outlet and p.vendor_id = target_vendor and p.status = 'posted'), 0)
    - coalesce((select sum(s.amount) from public.vendor_payment_sources s join public.vendor_payments p on p.id = s.payment_id
      where p.outlet_id = target_outlet and p.vendor_id = target_vendor and p.status = 'posted' and s.account_id is null), 0)
    - coalesce((select sum(f.amount) from public.vendor_refunds f
      where f.outlet_id = target_outlet and f.vendor_id = target_vendor and f.status = 'posted'), 0)
$$;

create function app.bank_account(target_business uuid, target_account uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.coa_accounts a
    where a.id = target_account and a.business_id = target_business and a.cash_kind is not null and a.active and not a.is_header)
$$;

create function app.uploaded_proof(target_business uuid, target_outlet uuid, path text)
returns boolean language sql stable security definer set search_path = '' as $$
  select path like target_business || '/' || target_outlet || '/pay/%'
    and exists (select 1 from storage.objects s where s.bucket_id = 'purchase-docs' and s.name = path)
$$;

-- Invoice yang masih punya pembayaran tidak bisa dibatalkan (butir 52).
create function app.guard_paid_invoice()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'cancelled' and old.status <> 'cancelled' and app.invoice_paid(new.id) > 0 then
    raise exception 'Invoice ini sudah dibayar. Batalkan pembayarannya dulu. Retur barang yang sudah dibayar belum tersedia.';
  end if;
  return new;
end
$$;
create trigger guard_paid before update of status on public.purchase_invoices
  for each row execute function app.guard_paid_invoice();

-- ---------------------------------------------------------------------------
-- 4) Membayar, membatalkan, dan menerima pengembalian
-- ---------------------------------------------------------------------------

-- header: {paid_on, proof_path, note, excess_reason}. sources: [{account_id | null, amount}].
-- allocations: [{invoice_id, amount}].
create function public.pay_vendor(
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
    if account is null then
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
  if bank + credit < allocated then
    raise exception 'Total sumber kurang dari total invoice yang dibayar.';
  end if;
  if bank + credit > allocated then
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
        and (select sum(s.amount) from public.vendor_payment_sources s where s.payment_id = o.id and s.account_id is not null) = bank) then
    raise exception 'Sudah ada pembayaran ke vendor ini dengan nominal yang sama dalam 30 hari. Periksa lagi, lalu konfirmasi bila benar.'
      using errcode = 'P0002';
  end if;

  insert into public.vendor_payments (business_id, outlet_id, vendor_id, number, paid_on, excess, excess_reason, proof_path, note)
    values (biz, target_outlet, target_vendor, app.next_document(target_outlet, 'PAY'), paid, bank + credit - allocated,
      case when bank + credit > allocated then why end, case when bank > 0 then proof end,
      nullif(btrim(coalesce(header ->> 'note', '')), ''))
    returning * into p;

  for x in select * from jsonb_array_elements(sources) loop
    account := nullif(x ->> 'account_id', '')::uuid;
    value := round((x ->> 'amount')::numeric, 2);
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

create function public.cancel_vendor_payment(target_payment uuid, reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  p public.vendor_payments;
  clean text := nullif(btrim(coalesce(reason, '')), '');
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
end
$$;

-- header: {received_on, account_id, amount, proof_path, note}.
create function public.receive_vendor_refund(target_outlet uuid, target_vendor uuid, header jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  biz uuid := app.purchase_outlet_business(target_outlet, 'pay_vendor');
  received date := nullif(header ->> 'received_on', '')::date;
  account uuid := nullif(header ->> 'account_id', '')::uuid;
  value numeric := round(nullif(header ->> 'amount', '')::numeric, 2);
  proof text := nullif(header ->> 'proof_path', '');
  vendor_name text;
  unit uuid;
  new_id uuid;
begin
  select name into vendor_name from public.vendors where id = target_vendor and business_id = biz;
  if vendor_name is null then
    raise exception 'Pilih vendor.';
  end if;
  if received is null or received > app.business_date_now(target_outlet) or received < date '2000-01-01' then
    raise exception 'Isi tanggal terima, tidak boleh lewat dari hari ini.';
  end if;
  if not app.bank_account(biz, account) then
    raise exception 'Pilih rekening bank atau e-wallet penerima.';
  end if;
  if value is null or value <= 0 then
    raise exception 'Isi nominal lebih dari nol.';
  end if;
  perform 1 from public.outlets where id = target_outlet for update;
  if value > app.vendor_credit(target_outlet, target_vendor) then
    raise exception 'Nominal melebihi saldo Lebih Bayar vendor ini.';
  end if;
  if proof is null or not app.uploaded_proof(biz, target_outlet, proof) then
    raise exception 'Unggah bukti pengembalian dulu.';
  end if;
  insert into public.vendor_refunds (business_id, outlet_id, vendor_id, account_id, amount, received_on, proof_path, note)
    values (biz, target_outlet, target_vendor, account, value, received, proof, nullif(btrim(coalesce(header ->> 'note', '')), ''))
    returning id into new_id;
  select id into unit from public.ledger_units where outlet_id = target_outlet;
  perform app.post_system_journal(biz, unit, 'payment', received, 'Pengembalian dari ' || vendor_name,
    jsonb_build_array(jsonb_build_object('a', account, 'v', value),
      jsonb_build_object('a', app.purchase_account(biz, 'vendor_overpayment'), 'v', -value)),
    'vendor_refund', new_id);
  return new_id;
end
$$;

create function public.cancel_vendor_refund(target_refund uuid, reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  f public.vendor_refunds;
  clean text := nullif(btrim(coalesce(reason, '')), '');
begin
  select * into f from public.vendor_refunds where id = target_refund for update;
  if f.id is null then
    raise exception 'Anda tidak punya izin untuk pengembalian ini.' using errcode = '42501';
  end if;
  perform app.purchase_outlet_business(f.outlet_id, 'pay_vendor');
  if f.status <> 'posted' then
    raise exception 'Pengembalian ini sudah dibatalkan.';
  end if;
  if clean is null then
    raise exception 'Isi alasan pembatalan.';
  end if;
  update public.vendor_refunds set status = 'cancelled', cancelled_by = auth.uid(), cancelled_at = now(), cancel_reason = clean
    where id = f.id;
  perform app.reverse_system_journals('vendor_refund', f.id, app.business_date_now(f.outlet_id), 'Batal pengembalian vendor');
end
$$;

-- Layar Pembayaran satu outlet: invoice belum lunas, saldo Lebih Bayar, rekening, dan riwayat.
create function public.vendor_payables(target_outlet uuid)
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

revoke all on function app.can_view_payments(uuid), app.invoice_paid(uuid), app.vendor_credit(uuid, uuid),
  app.bank_account(uuid, uuid), app.uploaded_proof(uuid, uuid, text), app.guard_paid_invoice() from public, anon, authenticated;
grant execute on function app.can_view_payments(uuid) to authenticated;
revoke all on function public.pay_vendor(uuid, uuid, jsonb, jsonb, jsonb, boolean), public.cancel_vendor_payment(uuid, text),
  public.receive_vendor_refund(uuid, uuid, jsonb), public.cancel_vendor_refund(uuid, text), public.vendor_payables(uuid)
  from public, anon;
grant execute on function public.pay_vendor(uuid, uuid, jsonb, jsonb, jsonb, boolean), public.cancel_vendor_payment(uuid, text),
  public.receive_vendor_refund(uuid, uuid, jsonb), public.cancel_vendor_refund(uuid, text), public.vendor_payables(uuid)
  to authenticated;
