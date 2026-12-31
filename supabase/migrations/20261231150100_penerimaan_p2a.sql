-- Tahap P2a (docs/instruksi-pos-v3.md, butir 10-15 dan 36-47): penerimaan barang (GR), verifikasi
-- invoice, Moving Average per outlet, kartu stok, dan Saldo Awal.
--
-- Moving Average disimpan di riwayat stok: hanya pergerakan yang mengubah harga (receipt,
-- receipt_void, revalue, dan Saldo Awal) mengisi avg_after. Harga rata-rata pada suatu tanggal =
-- avg_after terakhir sampai tanggal itu; bila belum ada, harga awal (item_prices).
-- Jurnal untuk GR dan invoice menyusul di P2c.

-- ---------------------------------------------------------------------------
-- 1) Riwayat stok bernilai
-- ---------------------------------------------------------------------------

alter table public.stock_movements
  add column seq bigint generated always as identity,
  -- Harga per satuan stok yang dipakai pergerakan ini.
  add column unit_cost numeric(18, 6) check (unit_cost >= 0),
  add column avg_after numeric(18, 6) check (avg_after >= 0),
  -- revalue: nilai yang ditambahkan ke persediaan (boleh negatif).
  add column amount numeric(18, 2);
alter table public.stock_movements drop constraint stock_movements_kind_check;
alter table public.stock_movements add constraint stock_movements_kind_check
  check (kind in ('opening', 'in', 'usage', 'count', 'receipt', 'receipt_void', 'revalue'));
alter table public.stock_movements drop constraint stock_movements_qty_check;
alter table public.stock_movements add constraint stock_movements_qty_check
  check (qty <> 0 or kind in ('revalue', 'opening'));
create index on public.stock_movements (outlet_id, item_id, seq desc) where avg_after is not null;
-- Harga hanya keluar lewat fungsi yang memeriksa izin melihat biaya.
revoke select on public.stock_movements from authenticated;
grant select (id, business_id, outlet_id, item_id, kind, qty, occurred_on, ref_id, note, created_by, created_at, seq)
  on public.stock_movements to authenticated;

create function app.item_cost(target_outlet uuid, target_item uuid, at date)
returns numeric language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select m.avg_after from public.stock_movements m
      where m.outlet_id = target_outlet and m.item_id = target_item and m.avg_after is not null and m.occurred_on <= at
      order by m.seq desc limit 1),
    app.item_unit_price(target_item, at))
$$;

create function app.price_movement()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  bal numeric := app.stock_balance(new.outlet_id, new.item_id);
  prev numeric := app.item_cost(new.outlet_id, new.item_id, new.occurred_on);
  rest numeric;
begin
  new.avg_after := null;
  if new.kind = 'receipt' then
    new.avg_after := case when bal <= 0 or prev is null then new.unit_cost
      else (bal * prev + new.qty * new.unit_cost) / (bal + new.qty) end;
  elsif new.kind = 'receipt_void' then
    rest := bal + new.qty;
    new.avg_after := case when rest > 0 and prev is not null then greatest((bal * prev + new.qty * new.unit_cost) / rest, 0)
      else coalesce(prev, new.unit_cost) end;
  elsif new.kind = 'revalue' then
    new.avg_after := case when bal > 0 then greatest(coalesce(prev, 0) + coalesce(new.amount, 0) / bal, 0) else prev end;
  elsif new.kind = 'opening' and new.unit_cost is not null then
    new.avg_after := new.unit_cost;
  else
    new.unit_cost := prev;
  end if;
  return new;
end
$$;
create trigger price before insert on public.stock_movements
  for each row execute function app.price_movement();

-- ---------------------------------------------------------------------------
-- 2) Izin bawaan: Penerima = pemilik dan manager; Verifikator = pemilik.
-- ---------------------------------------------------------------------------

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
    -- Peran proses Purchasing bawaan dipegang pemilik.
    when 'manage_purchasing' then target_role = 'owner'
    when 'receive_goods' then target_role = any (array['owner', 'manager']::public.member_role[])
    when 'verify_invoice' then target_role = 'owner'
    else false
  end
$$;

-- ---------------------------------------------------------------------------
-- 3) Tabel
-- ---------------------------------------------------------------------------

alter table public.purchase_settings
  add column tolerance_bps integer not null default 1000 check (tolerance_bps between 0 and 10000);

alter table public.purchase_orders
  add column prices_include_tax boolean not null default false,
  -- Sisa yang belum datang ditutup Purchasing.
  add column closed_at timestamptz,
  add column closed_by uuid references auth.users (id),
  add column closed_reason text check (char_length(closed_reason) <= 280);
alter table public.purchase_order_lines add constraint purchase_order_lines_business_id_key unique (business_id, id);

create table public.goods_receipts (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id),
  outlet_id uuid not null,
  vendor_id uuid not null,
  order_id uuid,
  number text not null,
  status text not null default 'draft' check (status in ('draft', 'submitted', 'cancelled')),
  -- Alasan belanja tanpa PO.
  reason text check (char_length(reason) <= 280),
  note text check (char_length(note) <= 280),
  -- Hanya foto barang, tanpa nota atau surat jalan.
  no_document boolean not null default false,
  -- Hari bisnis saat Submit; stok masuk pada tanggal ini.
  received_on date,
  created_by uuid not null default auth.uid() references auth.users (id),
  created_at timestamptz not null default now(),
  submitted_at timestamptz,
  cancelled_by uuid references auth.users (id),
  cancelled_at timestamptz,
  cancel_reason text check (char_length(cancel_reason) <= 280),
  unique (business_id, id),
  unique (outlet_id, number),
  foreign key (business_id, outlet_id) references public.outlets (business_id, id),
  foreign key (business_id, vendor_id) references public.vendors (business_id, id),
  foreign key (business_id, order_id) references public.purchase_orders (business_id, id)
);
create index on public.goods_receipts (business_id, outlet_id, created_at desc);
create index on public.goods_receipts (business_id, order_id);
comment on table public.goods_receipts is 'Penerimaan barang (tahap P2a)';

create table public.goods_receipt_lines (
  id uuid primary key default gen_random_uuid(),
  receipt_id uuid not null,
  business_id uuid not null,
  position integer not null,
  item_id uuid not null,
  uom_id uuid not null,
  factor numeric(14, 4) not null check (factor > 0),
  order_line_id uuid,
  qty numeric(18, 4) not null check (qty >= 0 and qty < 1e9),
  bonus boolean not null default false,
  rejected_qty numeric(18, 4) not null default 0 check (rejected_qty >= 0 and rejected_qty < 1e9),
  reject_reason text check (char_length(reject_reason) <= 140),
  over_reason text check (char_length(over_reason) <= 140),
  -- Total sesuai nota, hanya untuk item yang belum pernah dibeli di outlet itu (tanpa PO).
  total_price numeric(16, 2) check (total_price > 0 and total_price < 1e12),
  -- Harga sementara per satuan stok, diisi saat Submit.
  unit_cost numeric(18, 6) check (unit_cost >= 0),
  check (qty > 0 or rejected_qty > 0),
  unique (business_id, id),
  unique (receipt_id, item_id, bonus),
  foreign key (business_id, receipt_id) references public.goods_receipts (business_id, id) on delete cascade,
  foreign key (business_id, item_id) references public.items (business_id, id),
  foreign key (business_id, uom_id) references public.uoms (business_id, id),
  foreign key (business_id, order_line_id) references public.purchase_order_lines (business_id, id)
);
create index on public.goods_receipt_lines (business_id, item_id);
create index on public.goods_receipt_lines (business_id, order_line_id);

create table public.goods_receipt_photos (
  id uuid primary key default gen_random_uuid(),
  receipt_id uuid not null,
  business_id uuid not null,
  kind text not null check (kind in ('nota', 'invoice', 'surat_jalan', 'barang', 'ditolak')),
  -- ditolak: item yang ditolak.
  item_id uuid,
  path text not null unique check (char_length(path) <= 300),
  created_at timestamptz not null default now(),
  foreign key (business_id, receipt_id) references public.goods_receipts (business_id, id) on delete cascade,
  foreign key (business_id, item_id) references public.items (business_id, id),
  check ((kind = 'ditolak') = (item_id is not null))
);
create index on public.goods_receipt_photos (business_id, receipt_id);

create table public.purchase_invoices (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id),
  outlet_id uuid not null,
  vendor_id uuid not null,
  number text not null check (btrim(number) <> '' and char_length(number) <= 60),
  invoice_date date not null,
  prices_include_tax boolean not null default false,
  tax numeric(16, 2) not null default 0 check (tax >= 0),
  discount numeric(16, 2) not null default 0 check (discount >= 0),
  freight numeric(16, 2) not null default 0 check (freight >= 0),
  other_cost numeric(16, 2) not null default 0 check (other_cost >= 0),
  total numeric(16, 2) not null default 0,
  file_path text not null check (char_length(file_path) <= 300),
  status text not null check (status in ('pending_approval', 'verified', 'cancelled')),
  created_by uuid not null default auth.uid() references auth.users (id),
  created_at timestamptz not null default now(),
  verified_at timestamptz,
  approved_by uuid references auth.users (id),
  cancelled_by uuid references auth.users (id),
  cancelled_at timestamptz,
  cancel_reason text check (char_length(cancel_reason) <= 280),
  unique (business_id, id),
  foreign key (business_id, outlet_id) references public.outlets (business_id, id),
  foreign key (business_id, vendor_id) references public.vendors (business_id, id)
);
create index on public.purchase_invoices (business_id, outlet_id, created_at desc);
comment on table public.purchase_invoices is 'Invoice pembelian yang diverifikasi terhadap GR (tahap P2a)';

create table public.purchase_invoice_lines (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null,
  business_id uuid not null,
  receipt_line_id uuid not null,
  billed_qty numeric(18, 4) not null check (billed_qty > 0 and billed_qty < 1e9),
  -- Yang diakui: paling banyak sisa jumlah GR yang belum ditagih.
  accepted_qty numeric(18, 4) not null check (accepted_qty >= 0),
  price numeric(16, 2) not null check (price >= 0 and price < 1e12),
  -- Per satuan stok, setelah diskon, ongkir, dan pajak.
  net_unit_cost numeric(18, 6) not null check (net_unit_cost >= 0),
  over_tolerance boolean not null default false,
  to_stock numeric(18, 2) not null default 0,
  to_variance numeric(18, 2) not null default 0,
  unique (invoice_id, receipt_line_id),
  foreign key (business_id, invoice_id) references public.purchase_invoices (business_id, id) on delete cascade,
  foreign key (business_id, receipt_line_id) references public.goods_receipt_lines (business_id, id)
);
create index on public.purchase_invoice_lines (business_id, receipt_line_id);

create trigger audit after insert or update or delete on public.goods_receipts
  for each row execute function app.write_audit();
create trigger audit after insert or update or delete on public.purchase_invoices
  for each row execute function app.write_audit();

-- ---------------------------------------------------------------------------
-- 4) Hak baca; tulis hanya lewat fungsi
-- ---------------------------------------------------------------------------

create function app.can_view_receipts(target_business uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select app.has_product(target_business, 'purchasing_inventory')
    and (app.has_permission(target_business, 'receive_goods') or app.has_permission(target_business, 'verify_invoice')
      or app.has_permission(target_business, 'manage_purchasing') or app.has_permission(target_business, 'view_revenue'))
$$;

create function app.can_view_invoices(target_business uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select app.has_product(target_business, 'purchasing_inventory')
    and (app.has_permission(target_business, 'verify_invoice') or app.has_permission(target_business, 'manage_purchasing')
      or app.has_permission(target_business, 'view_revenue'))
$$;

alter table public.goods_receipts enable row level security;
alter table public.goods_receipt_lines enable row level security;
alter table public.goods_receipt_photos enable row level security;
alter table public.purchase_invoices enable row level security;
alter table public.purchase_invoice_lines enable row level security;

revoke all on public.goods_receipts, public.goods_receipt_lines, public.goods_receipt_photos,
  public.purchase_invoices, public.purchase_invoice_lines from anon, authenticated;
grant all on public.goods_receipts, public.goods_receipt_lines, public.goods_receipt_photos,
  public.purchase_invoices, public.purchase_invoice_lines to service_role;
grant select on public.goods_receipts, public.goods_receipt_photos, public.purchase_invoices,
  public.purchase_invoice_lines to authenticated;
-- Penerima tidak melihat harga.
grant select (id, receipt_id, business_id, position, item_id, uom_id, factor, order_line_id, qty, bonus,
  rejected_qty, reject_reason, over_reason, total_price) on public.goods_receipt_lines to authenticated;

create policy read on public.goods_receipts for select to authenticated
  using (app.can_view_receipts(business_id) and app.can_access_outlet(business_id, outlet_id));
create policy read on public.goods_receipt_lines for select to authenticated
  using (exists (select 1 from public.goods_receipts r where r.id = receipt_id));
create policy read on public.goods_receipt_photos for select to authenticated
  using (exists (select 1 from public.goods_receipts r where r.id = receipt_id));
create policy read on public.purchase_invoices for select to authenticated
  using (app.can_view_invoices(business_id) and app.can_access_outlet(business_id, outlet_id));
create policy read on public.purchase_invoice_lines for select to authenticated
  using (exists (select 1 from public.purchase_invoices i where i.id = invoice_id));

drop policy read on public.vendors;
create policy read on public.vendors for select to authenticated
  using (app.can_view_requests(business_id) or app.can_view_orders(business_id) or app.can_view_receipts(business_id));

-- Foto bukti dan berkas invoice: business_id/outlet_id/gr/<gr>/<nama>.jpg atau
-- business_id/outlet_id/inv/<nama>.jpg|pdf.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('purchase-docs', 'purchase-docs', false, 5242880, array['image/jpeg', 'application/pdf'])
  on conflict (id) do nothing;

create function app.purchase_doc_access(path text, for_write boolean)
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
  end if;
  return false;
end
$$;

create policy purchase_docs_read on storage.objects for select to authenticated
  using (bucket_id = 'purchase-docs' and app.purchase_doc_access(name, false));
create policy purchase_docs_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'purchase-docs' and app.purchase_doc_access(name, true));

-- ---------------------------------------------------------------------------
-- 5) Pembantu
-- ---------------------------------------------------------------------------

-- Tarif PPN masukan yang dipisahkan dari harga barang: usaha PKP dan outlet memungut PPN.
create function app.input_vat_rate(target_outlet uuid)
returns numeric language sql stable security definer set search_path = '' as $$
  select coalesce((
    select case when b.pkp and c.tax_enabled and c.tax_type = 'ppn' then c.tax_bps / 10000.0 else 0 end
    from public.outlets o
    join public.businesses b on b.id = o.business_id
    join public.charge_settings c on c.outlet_id = o.id
    where o.id = target_outlet
  ), 0)
$$;

-- Harga beli terakhir per satuan stok di outlet: invoice terverifikasi bila ada, kalau tidak harga GR.
create function app.last_purchase_cost(target_outlet uuid, target_item uuid)
returns numeric language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select il.net_unit_cost from public.purchase_invoice_lines il
      join public.purchase_invoices i on i.id = il.invoice_id
      where il.receipt_line_id = l.id and i.status = 'verified' order by i.verified_at desc limit 1),
    l.unit_cost)
  from public.goods_receipt_lines l join public.goods_receipts r on r.id = l.receipt_id
  where r.outlet_id = target_outlet and r.status = 'submitted' and l.item_id = target_item and not l.bonus and l.qty > 0
  order by r.submitted_at desc, r.number desc limit 1
$$;

create function app.billed_qty(target_line uuid)
returns numeric language sql stable security definer set search_path = '' as $$
  select coalesce(sum(il.accepted_qty), 0) from public.purchase_invoice_lines il
  join public.purchase_invoices i on i.id = il.invoice_id
  where il.receipt_line_id = target_line and i.status <> 'cancelled'
$$;

create function app.received_qty(target_order_line uuid)
returns numeric language sql stable security definer set search_path = '' as $$
  select coalesce(sum(l.qty), 0) from public.goods_receipt_lines l
  join public.goods_receipts r on r.id = l.receipt_id
  where l.order_line_id = target_order_line and r.status = 'submitted' and not l.bonus
$$;

-- ---------------------------------------------------------------------------
-- 6) Penerimaan barang
-- ---------------------------------------------------------------------------

-- Simpan draf GR (membuat bila target_receipt kosong; mengganti semua baris).
-- Baris: [{item_id, uom_id, qty, rejected_qty, reject_reason, over_reason, order_line_id, total_price, bonus}].
-- Baris dari PO memakai satuan PO.
create function public.save_goods_receipt(
  target_outlet uuid, target_receipt uuid, target_order uuid, target_vendor uuid, reason text, note text, lines jsonb
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  biz uuid := app.purchase_outlet_business(target_outlet, 'receive_goods');
  today date := app.business_date_now(target_outlet);
  r public.goods_receipts;
  o public.purchase_orders;
  pl public.purchase_order_lines;
  it public.items;
  x jsonb;
  n integer := 0;
  uom_ref uuid;
  line_ref uuid;
  amount numeric;
  refused numeric;
  total numeric;
  free boolean;
  f numeric;
  vendor_ref uuid := target_vendor;
begin
  if jsonb_typeof(lines) is distinct from 'array' or jsonb_array_length(lines) not between 1 and 200 then
    raise exception 'GR berisi 1 sampai 200 baris.';
  end if;
  if target_order is not null then
    select * into o from public.purchase_orders where id = target_order and outlet_id = target_outlet;
    if o.id is null or o.status not in ('open', 'sent') or o.closed_at is not null then
      raise exception 'PO itu tidak bisa diterima: belum disetujui, dibatalkan, atau sudah ditutup.';
    end if;
    vendor_ref := o.vendor_id;
  elsif not exists (select 1 from public.vendors v where v.id = vendor_ref and v.business_id = biz and v.active) then
    raise exception 'Pilih vendor yang aktif.';
  end if;

  if target_receipt is null then
    insert into public.goods_receipts (business_id, outlet_id, vendor_id, order_id, number)
      values (biz, target_outlet, vendor_ref, target_order, app.next_document(target_outlet, 'GR'))
      returning * into r;
  else
    select * into r from public.goods_receipts where id = target_receipt and outlet_id = target_outlet for update;
    if r.id is null or r.created_by <> auth.uid() then
      raise exception 'Hanya pembuatnya yang bisa mengubah draf GR ini.' using errcode = '42501';
    end if;
    if r.status <> 'draft' then
      raise exception 'GR yang sudah di-Submit tidak bisa diubah.';
    end if;
    if r.order_id is distinct from target_order then
      raise exception 'PO pada draf tidak bisa diganti. Batalkan draf ini lalu buat yang baru.';
    end if;
    delete from public.goods_receipt_lines where receipt_id = r.id;
  end if;
  update public.goods_receipts g set vendor_id = vendor_ref,
    reason = case when target_order is null then nullif(btrim(coalesce(save_goods_receipt.reason, '')), '') end,
    note = nullif(btrim(coalesce(save_goods_receipt.note, '')), '')
    where g.id = r.id;

  for x in select * from jsonb_array_elements(lines) loop
    n := n + 1;
    line_ref := nullif(x ->> 'order_line_id', '')::uuid;
    amount := coalesce(nullif(x ->> 'qty', '')::numeric, 0);
    refused := coalesce(nullif(x ->> 'rejected_qty', '')::numeric, 0);
    total := nullif(x ->> 'total_price', '')::numeric;
    free := coalesce((x ->> 'bonus')::boolean, false);
    if amount < 0 or amount >= 1e9 or refused < 0 or refused >= 1e9 or (amount = 0 and refused = 0) then
      raise exception 'Baris %: isi jumlah diterima atau ditolak.', n;
    end if;
    if total is not null and (total <= 0 or total >= 1e12) then
      raise exception 'Baris %: total harga harus lebih dari nol.', n;
    end if;
    pl := null;
    if line_ref is not null then
      select * into pl from public.purchase_order_lines p where p.id = line_ref and p.order_id = target_order;
      if pl.id is null then
        raise exception 'Baris %: baris PO tidak ditemukan.', n;
      end if;
    end if;
    select * into it from public.items i where i.id = coalesce(pl.item_id, nullif(x ->> 'item_id', '')::uuid) and i.business_id = biz;
    if it.id is null or not it.active then
      raise exception 'Baris %: pilih item aktif dari Item Master.', n;
    end if;
    if target_order is not null and line_ref is null and not free then
      raise exception 'Baris %: barang di luar PO dicatat lewat GR tanpa PO, kecuali bonus.', n;
    end if;
    if pl.id is not null then
      uom_ref := pl.uom_id;
      f := pl.factor;
    else
      uom_ref := coalesce(nullif(x ->> 'uom_id', '')::uuid, it.stock_uom_id);
      f := app.purchase_factor(it.id, uom_ref, today);
    end if;
    if f is null then
      raise exception 'Baris %: satuan itu bukan satuan stok atau satuan beli item.', n;
    end if;
    if exists (select 1 from public.goods_receipt_lines g where g.receipt_id = r.id and g.item_id = it.id and g.bonus = free) then
      raise exception 'Baris %: item % tercatat dua kali. Gabungkan jumlahnya.', n, it.code;
    end if;
    insert into public.goods_receipt_lines (receipt_id, business_id, position, item_id, uom_id, factor, order_line_id,
        qty, bonus, rejected_qty, reject_reason, over_reason, total_price)
      values (r.id, biz, n, it.id, uom_ref, f, pl.id, round(amount, 4), free, round(refused, 4),
        nullif(btrim(coalesce(x ->> 'reject_reason', '')), ''), nullif(btrim(coalesce(x ->> 'over_reason', '')), ''),
        case when target_order is null and not free then round(total, 2) end);
  end loop;
  return r.id;
end
$$;

create function public.add_receipt_photo(target_receipt uuid, kind text, path text, target_item uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  r public.goods_receipts;
  new_id uuid;
begin
  select * into r from public.goods_receipts where id = target_receipt for update;
  if r.id is null or r.created_by <> auth.uid() or r.status <> 'draft' then
    raise exception 'Foto hanya bisa ditambahkan ke draf GR milik Anda.' using errcode = '42501';
  end if;
  perform app.purchase_outlet_business(r.outlet_id, 'receive_goods');
  if path not like r.business_id || '/' || r.outlet_id || '/gr/' || r.id || '/%'
      or not exists (select 1 from storage.objects s where s.bucket_id = 'purchase-docs' and s.name = add_receipt_photo.path) then
    raise exception 'Foto belum terunggah. Coba lagi.';
  end if;
  if (select count(*) from public.goods_receipt_photos p where p.receipt_id = r.id) >= 20 then
    raise exception 'Paling banyak 20 foto per GR.';
  end if;
  insert into public.goods_receipt_photos (receipt_id, business_id, kind, item_id, path)
    values (r.id, r.business_id, add_receipt_photo.kind, case when add_receipt_photo.kind = 'ditolak' then target_item end, add_receipt_photo.path)
    returning id into new_id;
  return new_id;
end
$$;

create function public.remove_receipt_photo(target_photo uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  r public.goods_receipts;
begin
  select g.* into r from public.goods_receipts g join public.goods_receipt_photos p on p.receipt_id = g.id
    where p.id = target_photo for update of g;
  if r.id is null or r.created_by <> auth.uid() or r.status <> 'draft' then
    raise exception 'Foto hanya bisa dihapus dari draf GR milik Anda.' using errcode = '42501';
  end if;
  perform app.purchase_outlet_business(r.outlet_id, 'receive_goods');
  delete from public.goods_receipt_photos where id = target_photo;
end
$$;

-- Submit: stok dan Moving Average naik memakai harga sementara.
create function public.submit_goods_receipt(target_receipt uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  r public.goods_receipts;
  o public.purchase_orders;
  l record;
  today date;
  rate numeric;
  cost numeric;
  stock_qty numeric;
begin
  select * into r from public.goods_receipts where id = target_receipt for update;
  if r.id is null or r.created_by <> auth.uid() then
    raise exception 'Hanya pembuatnya yang bisa men-Submit GR ini.' using errcode = '42501';
  end if;
  perform app.purchase_outlet_business(r.outlet_id, 'receive_goods');
  if r.status <> 'draft' then
    raise exception 'GR ini sudah di-Submit atau dibatalkan.';
  end if;
  -- Satu outlet diproses bergantian, supaya Moving Average dan sisa PO tidak bertabrakan.
  perform 1 from public.outlets where id = r.outlet_id for update;
  if r.order_id is not null then
    select * into o from public.purchase_orders where id = r.order_id;
    if o.status not in ('open', 'sent') or o.closed_at is not null then
      raise exception 'PO sudah dibatalkan atau ditutup.';
    end if;
  elsif r.reason is null then
    raise exception 'Isi alasan belanja tanpa PO.';
  end if;
  if not exists (select 1 from public.goods_receipt_photos p where p.receipt_id = r.id and p.kind <> 'ditolak') then
    raise exception 'Unggah minimal satu foto bukti: nota, invoice, surat jalan, atau foto barang.';
  end if;
  today := app.business_date_now(r.outlet_id);
  rate := app.input_vat_rate(r.outlet_id);

  for l in
    select g.*, i.code, pl.price as po_price, pl.factor as po_factor, pl.qty as po_qty
    from public.goods_receipt_lines g
    join public.items i on i.id = g.item_id
    left join public.purchase_order_lines pl on pl.id = g.order_line_id
    where g.receipt_id = r.id order by g.position
  loop
    if l.rejected_qty > 0 and (l.reject_reason is null or not exists (
        select 1 from public.goods_receipt_photos p where p.receipt_id = r.id and p.kind = 'ditolak' and p.item_id = l.item_id)) then
      raise exception 'Item %: barang ditolak perlu alasan dan foto.', l.code;
    end if;
    if l.order_line_id is not null and not l.bonus and l.over_reason is null
        and app.received_qty(l.order_line_id) + l.qty > l.po_qty then
      raise exception 'Item %: jumlahnya melebihi PO. Isi alasan datang lebih.', l.code;
    end if;
    stock_qty := round(l.qty * l.factor, 4);
    if l.bonus then
      cost := 0;
    elsif l.order_line_id is not null then
      cost := l.po_price / (case when o.prices_include_tax then 1 + rate else 1 end) / l.po_factor;
    else
      cost := app.last_purchase_cost(r.outlet_id, l.item_id);
      if cost is null and l.qty > 0 then
        if l.total_price is null then
          raise exception 'Item % belum pernah dibeli di outlet ini. Isi total harga sesuai nota.', l.code;
        end if;
        cost := l.total_price / (1 + rate) / stock_qty;
      end if;
    end if;
    update public.goods_receipt_lines set unit_cost = round(cost, 6) where id = l.id;
    if stock_qty > 0 and not app.item_expensed(l.item_id) then
      insert into public.stock_movements (business_id, outlet_id, item_id, kind, qty, occurred_on, ref_id, unit_cost)
        values (r.business_id, r.outlet_id, l.item_id, 'receipt', stock_qty, today, r.id, round(cost, 6));
    end if;
  end loop;

  update public.goods_receipts set status = 'submitted', submitted_at = now(), received_on = today,
    no_document = not exists (select 1 from public.goods_receipt_photos p
      where p.receipt_id = r.id and p.kind in ('nota', 'invoice', 'surat_jalan'))
    where id = r.id;
end
$$;

-- Batal GR (tidak dihapus). Draf: pembuatnya. Sudah Submit: pembuatnya sebelum tutup hari, atau
-- Verifikator kapan saja; invoicenya harus sudah dibatalkan.
create function public.cancel_goods_receipt(target_receipt uuid, reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  r public.goods_receipts;
  l record;
  clean text := nullif(btrim(coalesce(reason, '')), '');
  today date;
  verifier boolean;
begin
  select * into r from public.goods_receipts where id = target_receipt for update;
  if r.id is null or not (app.has_product(r.business_id, 'purchasing_inventory')
      and app.can_access_outlet(r.business_id, r.outlet_id)) then
    raise exception 'Anda tidak punya izin untuk GR ini.' using errcode = '42501';
  end if;
  verifier := app.has_permission(r.business_id, 'verify_invoice');
  if r.status = 'cancelled' then
    raise exception 'GR ini sudah dibatalkan.';
  end if;
  if clean is null then
    raise exception 'Isi alasan pembatalan.';
  end if;
  if r.status = 'draft' then
    if r.created_by <> auth.uid() or not app.has_permission(r.business_id, 'receive_goods') then
      raise exception 'Draf GR hanya bisa dibatalkan pembuatnya.' using errcode = '42501';
    end if;
  else
    perform 1 from public.outlets where id = r.outlet_id for update;
    today := app.business_date_now(r.outlet_id);
    if not verifier and not (r.created_by = auth.uid() and app.has_permission(r.business_id, 'receive_goods')
        and r.received_on = today and not exists (select 1 from public.business_days d
          where d.outlet_id = r.outlet_id and d.business_date = today and d.closed_at is not null and d.reopened_at is null)) then
      raise exception 'Sesudah tutup hari, GR hanya bisa dibatalkan Verifikator.' using errcode = '42501';
    end if;
    if exists (select 1 from public.purchase_invoice_lines il
        join public.purchase_invoices i on i.id = il.invoice_id
        join public.goods_receipt_lines g on g.id = il.receipt_line_id
        where g.receipt_id = r.id and i.status <> 'cancelled') then
      raise exception 'GR ini sudah ditagih. Batalkan invoicenya dulu.';
    end if;
    if app.period_locked(r.business_id, r.received_on) then
      raise exception 'Bulan penerimaan sudah ditutup. Koreksi lewat opname.';
    end if;
    for l in
      select m.item_id, m.qty, m.unit_cost, i.code from public.stock_movements m join public.items i on i.id = m.item_id
      where m.ref_id = r.id and m.kind = 'receipt' order by m.seq
    loop
      if app.stock_balance(r.outlet_id, l.item_id) < l.qty then
        raise exception 'Stok item % kurang dari jumlah GR. Koreksi lewat opname.', l.code;
      end if;
      insert into public.stock_movements (business_id, outlet_id, item_id, kind, qty, occurred_on, ref_id, unit_cost, note)
        values (r.business_id, r.outlet_id, l.item_id, 'receipt_void', -l.qty, today, r.id, l.unit_cost, clean);
    end loop;
  end if;
  update public.goods_receipts set status = 'cancelled', cancelled_by = auth.uid(), cancelled_at = now(), cancel_reason = clean
    where id = r.id;
end
$$;

-- PO yang masih bisa diterima, tanpa harga (untuk Penerima).
create function public.receivable_orders(target_outlet uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.purchase_outlet_business(target_outlet, 'receive_goods');
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', o.id, 'number', o.number, 'vendor_id', o.vendor_id, 'vendor', v.name,
        'need_date', o.need_date, 'lines', (
          select jsonb_agg(jsonb_build_object('order_line_id', l.id, 'item_id', l.item_id, 'uom_id', l.uom_id,
              'name', i.name, 'uom', u.name, 'ordered', l.qty, 'received', app.received_qty(l.id)) order by l.position)
          from public.purchase_order_lines l
          join public.items i on i.id = l.item_id
          join public.uoms u on u.id = l.uom_id
          where l.order_id = o.id)) order by o.created_at)
    from public.purchase_orders o join public.vendors v on v.id = o.vendor_id
    where o.outlet_id = target_outlet and o.status in ('open', 'sent') and o.closed_at is null
      and exists (select 1 from public.purchase_order_lines l where l.order_id = o.id and app.received_qty(l.id) < l.qty)
  ), '[]'::jsonb);
end
$$;

-- Item yang sudah punya harga beli di outlet itu (tidak perlu total harga saat GR tanpa PO).
create function public.purchased_items(target_outlet uuid)
returns setof uuid language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.purchase_outlet_business(target_outlet, 'receive_goods');
  return query
    select distinct l.item_id from public.goods_receipt_lines l join public.goods_receipts r on r.id = l.receipt_id
    where r.outlet_id = target_outlet and r.status = 'submitted' and not l.bonus and l.qty > 0;
end
$$;

-- Jumlah draf GR yang lebih lama dari sekian hari, untuk pengingat.
create function public.stale_receipt_drafts(target_outlet uuid, older_than_days integer)
returns integer language plpgsql stable security definer set search_path = '' as $$
declare
  biz uuid;
begin
  select business_id into biz from public.outlets where id = target_outlet;
  if biz is null or not (app.can_access_outlet(biz, target_outlet)
      and (app.can_view_receipts(biz) or app.can_view_requests(biz))) then
    return 0;
  end if;
  return (select count(*) from public.goods_receipts
    where outlet_id = target_outlet and status = 'draft' and created_at < now() - make_interval(days => older_than_days));
end
$$;

-- Purchasing menutup sisa PO yang tidak akan datang.
create function public.close_purchase_order(target_order uuid, reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  o public.purchase_orders;
  clean text := nullif(btrim(coalesce(reason, '')), '');
begin
  select * into o from public.purchase_orders where id = target_order for update;
  if o.id is null or not (app.has_permission(o.business_id, 'manage_purchasing')
      and app.has_product(o.business_id, 'purchasing_inventory') and app.can_access_outlet(o.business_id, o.outlet_id)) then
    raise exception 'Anda tidak punya izin untuk PO ini.' using errcode = '42501';
  end if;
  if o.status not in ('open', 'sent') or o.closed_at is not null then
    raise exception 'PO ini tidak bisa ditutup.';
  end if;
  if clean is null then
    raise exception 'Isi alasan menutup sisa PO.';
  end if;
  update public.purchase_orders set closed_at = now(), closed_by = auth.uid(), closed_reason = clean where id = o.id;
end
$$;

-- PO yang sudah ada barangnya tidak boleh dibatalkan.
create function app.guard_order_cancel()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'cancelled' and old.status <> 'cancelled' and exists (
      select 1 from public.goods_receipts r where r.order_id = new.id and r.status <> 'cancelled') then
    raise exception 'PO ini sudah punya penerimaan barang. Tutup sisanya, jangan dibatalkan.';
  end if;
  return new;
end
$$;
create trigger guard_cancel before update of status on public.purchase_orders
  for each row execute function app.guard_order_cancel();

-- PO mendapat pilihan Harga Termasuk PPN.
drop function public.create_purchase_order(uuid, uuid, jsonb, date, text);
create function public.create_purchase_order(target_outlet uuid, target_vendor uuid, lines jsonb, need_date date, note text, include_tax boolean default false)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  biz uuid := app.purchase_outlet_business(target_outlet, 'manage_purchasing');
  today date := app.business_date_now(target_outlet);
  x jsonb;
  l record;
  n integer := 0;
  line_ref uuid;
  uom_ref uuid;
  amount numeric;
  cost numeric;
  f numeric;
  seen uuid[] := '{}';
  new_id uuid;
  sum_total numeric;
  cap numeric;
begin
  if not exists (select 1 from public.vendors v where v.id = target_vendor and v.business_id = biz and v.active) then
    raise exception 'Pilih vendor yang aktif.';
  end if;
  if jsonb_typeof(lines) is distinct from 'array' or jsonb_array_length(lines) not between 1 and 200 then
    raise exception 'PO berisi 1 sampai 200 baris.';
  end if;
  -- Satu outlet diproses bergantian, supaya baris SR yang sama tidak dipesan dua kali bersamaan.
  perform 1 from public.outlets where id = target_outlet for update;
  insert into public.purchase_orders (business_id, outlet_id, vendor_id, number, need_date, note, prices_include_tax)
    values (biz, target_outlet, target_vendor, app.next_document(target_outlet, 'PO'),
      create_purchase_order.need_date, nullif(btrim(coalesce(create_purchase_order.note, '')), ''), coalesce(include_tax, false))
    returning id into new_id;

  for x in select * from jsonb_array_elements(lines) loop
    n := n + 1;
    line_ref := nullif(x ->> 'request_line_id', '')::uuid;
    amount := nullif(x ->> 'qty', '')::numeric;
    cost := nullif(x ->> 'price', '')::numeric;
    select sl.item_id, sl.uom_id, sl.qty * sl.factor as wanted, i.code into l
      from public.store_request_lines sl
      join public.store_requests r on r.id = sl.request_id
      join public.items i on i.id = sl.item_id
      where sl.id = line_ref and r.outlet_id = target_outlet and r.status = 'approved';
    if l.item_id is null then
      raise exception 'Baris %: baris Store Request tidak tersedia untuk dipesan.', n;
    end if;
    if line_ref = any (seen) then
      raise exception 'Baris %: baris Store Request yang sama dipilih dua kali.', n;
    end if;
    seen := seen || line_ref;
    if (select coalesce(sum(ol.qty * ol.factor), 0) from public.purchase_order_lines ol
          join public.purchase_orders o on o.id = ol.order_id
          where ol.request_line_id = line_ref and o.status <> 'cancelled') >= l.wanted then
      raise exception 'Baris %: item % sudah dipesan seluruhnya.', n, l.code;
    end if;
    if amount is null or amount <= 0 or amount >= 1e9 then
      raise exception 'Baris %: isi jumlah lebih dari nol.', n;
    end if;
    if cost is null or cost <= 0 or cost >= 1e12 then
      raise exception 'Baris %: isi harga lebih dari nol.', n;
    end if;
    uom_ref := coalesce(nullif(x ->> 'uom_id', '')::uuid, l.uom_id);
    f := app.purchase_factor(l.item_id, uom_ref, today);
    if f is null then
      raise exception 'Baris %: satuan itu bukan satuan stok atau satuan beli item.', n;
    end if;
    insert into public.purchase_order_lines (order_id, business_id, position, request_line_id, item_id, uom_id, factor, qty, price)
      values (new_id, biz, n, line_ref, l.item_id, uom_ref, f, round(amount, 4), round(cost, 2));
  end loop;

  select round(sum(qty * price), 2) into sum_total from public.purchase_order_lines where order_id = new_id;
  select po_limit into cap from public.purchase_settings where business_id = biz;
  update public.purchase_orders set total = sum_total,
    status = case when cap is not null and sum_total > cap
      and not app.has_role(biz, array['owner']::public.member_role[]) then 'pending_approval' else 'open' end
    where id = new_id;
  return new_id;
end
$$;

-- ---------------------------------------------------------------------------
-- 7) Verifikasi invoice
-- ---------------------------------------------------------------------------

-- Terapkan selisih harga: bagian persediaan = min(stok, qty GR) / qty GR (tidak kurang dari nol),
-- sisanya Selisih Harga Beli.
create function app.apply_invoice(target_invoice uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v public.purchase_invoices;
  l record;
  today date;
  gr_qty numeric;
  diff numeric;
  share numeric;
  stocked numeric;
begin
  select * into v from public.purchase_invoices where id = target_invoice;
  perform 1 from public.outlets where id = v.outlet_id for update;
  today := app.business_date_now(v.outlet_id);
  for l in
    select il.id, il.accepted_qty, il.net_unit_cost, g.item_id, g.qty, g.factor, g.unit_cost, g.receipt_id
    from public.purchase_invoice_lines il join public.goods_receipt_lines g on g.id = il.receipt_line_id
    where il.invoice_id = v.id order by g.receipt_id, g.position
  loop
    continue when l.accepted_qty = 0 or app.item_expensed(l.item_id);
    gr_qty := l.qty * l.factor;
    diff := round((l.net_unit_cost - coalesce(l.unit_cost, 0)) * l.accepted_qty * l.factor, 2);
    share := greatest(least(app.stock_balance(v.outlet_id, l.item_id), gr_qty), 0) / gr_qty;
    stocked := round(diff * share, 2);
    update public.purchase_invoice_lines set to_stock = stocked, to_variance = diff - stocked where id = l.id;
    if stocked <> 0 then
      insert into public.stock_movements (business_id, outlet_id, item_id, kind, qty, occurred_on, ref_id, amount)
        values (v.business_id, v.outlet_id, l.item_id, 'revalue', 0, today, v.id, stocked);
    end if;
  end loop;
  update public.purchase_invoices set status = 'verified', verified_at = now() where id = v.id;
end
$$;

-- Baris GR yang belum habis ditagih, dengan harga sementara per satuan GR (untuk Verifikator).
create function public.unbilled_receipt_lines(target_outlet uuid)
returns table (line_id uuid, receipt_id uuid, receipt_number text, received_on date, vendor_id uuid, item_id uuid,
  item_name text, uom text, qty numeric, remaining numeric, price numeric, price_includes_tax boolean, no_document boolean)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare
  biz uuid;
begin
  select business_id into biz from public.outlets where id = target_outlet;
  if biz is null or not (app.can_view_invoices(biz) and app.can_access_outlet(biz, target_outlet)) then
    raise exception 'Anda tidak punya izin untuk ini di outlet tersebut, atau Inventory tidak aktif.' using errcode = '42501';
  end if;
  return query
    select l.id, r.id, r.number, r.received_on, r.vendor_id, l.item_id, i.name, u.name, l.qty,
      l.qty - app.billed_qty(l.id),
      -- Harga seperti di PO bila ada, kalau tidak dari harga sementara.
      coalesce(pl.price, round(l.unit_cost * l.factor, 2)),
      coalesce(o.prices_include_tax, false), r.no_document
    from public.goods_receipts r
    join public.goods_receipt_lines l on l.receipt_id = r.id
    join public.items i on i.id = l.item_id
    join public.uoms u on u.id = l.uom_id
    left join public.purchase_order_lines pl on pl.id = l.order_line_id
    left join public.purchase_orders o on o.id = r.order_id
    where r.outlet_id = target_outlet and r.status = 'submitted' and not l.bonus and l.qty > app.billed_qty(l.id)
    order by r.received_on, r.number, l.position;
end
$$;

-- Verifikasi invoice. Baris: [{receipt_line_id, qty, price}] dalam satuan GR. Di atas toleransi,
-- yang bukan pemegang Kelola Purchasing hanya mengajukan; yang memegangnya wajib mengonfirmasi.
create function public.verify_invoice(
  target_outlet uuid, target_vendor uuid, header jsonb, lines jsonb, accept_over boolean
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  biz uuid := app.purchase_outlet_business(target_outlet, 'verify_invoice');
  clean_number text := nullif(btrim(coalesce(header ->> 'number', '')), '');
  issued date := nullif(header ->> 'invoice_date', '')::date;
  included boolean := coalesce((header ->> 'prices_include_tax')::boolean, false);
  vat numeric := coalesce(nullif(header ->> 'tax', '')::numeric, 0);
  cut numeric := coalesce(nullif(header ->> 'discount', '')::numeric, 0);
  ship numeric := coalesce(nullif(header ->> 'freight', '')::numeric, 0);
  extra numeric := coalesce(nullif(header ->> 'other_cost', '')::numeric, 0);
  file text := header ->> 'file_path';
  separate boolean := app.input_vat_rate(target_outlet) > 0;
  new_id uuid;
  x jsonb;
  g record;
  l record;
  n integer := 0;
  line_ref uuid;
  billed numeric;
  cost numeric;
  room numeric;
  goods numeric;
  share numeric;
  value numeric;
  net numeric;
  cap integer;
  over integer := 0;
  approver boolean;
begin
  if clean_number is null or char_length(clean_number) > 60 then
    raise exception 'Isi nomor invoice.';
  end if;
  if issued is null or issued > app.business_date_now(target_outlet) + 1 then
    raise exception 'Isi tanggal invoice yang benar.';
  end if;
  if least(vat, cut, ship, extra) < 0 or greatest(vat, cut, ship, extra) >= 1e12 then
    raise exception 'Pajak, diskon, ongkir, dan biaya lain tidak boleh negatif.';
  end if;
  if file is null or file not like biz || '/' || target_outlet || '/inv/%'
      or not exists (select 1 from storage.objects s where s.bucket_id = 'purchase-docs' and s.name = file) then
    raise exception 'Unggah foto atau PDF invoice dulu.';
  end if;
  if jsonb_typeof(lines) is distinct from 'array' or jsonb_array_length(lines) not between 1 and 200 then
    raise exception 'Invoice berisi 1 sampai 200 baris.';
  end if;
  perform 1 from public.outlets where id = target_outlet for update;
  select coalesce(sum((y ->> 'qty')::numeric * (y ->> 'price')::numeric), 0) into goods from jsonb_array_elements(lines) y;
  if cut > goods + ship + extra then
    raise exception 'Diskon melebihi nilai invoice.';
  end if;
  insert into public.purchase_invoices (business_id, outlet_id, vendor_id, number, invoice_date, prices_include_tax,
      tax, discount, freight, other_cost, total, file_path, status)
    values (biz, target_outlet, target_vendor, clean_number, issued, included, vat, cut, ship, extra,
      round(goods - cut + ship + extra + case when included then 0 else vat end, 2), file, 'pending_approval')
    returning id into new_id;
  select coalesce((select s.tolerance_bps from public.purchase_settings s where s.business_id = biz), 1000) into cap;

  for x in select * from jsonb_array_elements(lines) loop
    n := n + 1;
    line_ref := nullif(x ->> 'receipt_line_id', '')::uuid;
    billed := nullif(x ->> 'qty', '')::numeric;
    cost := nullif(x ->> 'price', '')::numeric;
    select gl.*, i.code into g from public.goods_receipt_lines gl
      join public.goods_receipts r on r.id = gl.receipt_id
      join public.items i on i.id = gl.item_id
      where gl.id = line_ref and r.outlet_id = target_outlet and r.vendor_id = target_vendor and r.status = 'submitted' and not gl.bonus;
    if g.id is null then
      raise exception 'Baris %: baris GR tidak tersedia untuk ditagih dari vendor ini.', n;
    end if;
    if billed is null or billed <= 0 or billed >= 1e9 or cost is null or cost < 0 or cost >= 1e12 then
      raise exception 'Baris %: isi jumlah dan harga dengan benar.', n;
    end if;
    if exists (select 1 from public.purchase_invoice_lines il where il.invoice_id = new_id and il.receipt_line_id = line_ref) then
      raise exception 'Baris %: baris GR yang sama dipilih dua kali.', n;
    end if;
    room := g.qty - app.billed_qty(line_ref);
    if room <= 0 then
      raise exception 'Baris %: item % sudah ditagih seluruhnya.', n, g.code;
    end if;
    -- Diskon, ongkir, biaya lain, dan PPN dibagi menurut nilai.
    value := billed * cost;
    share := case when goods > 0 then value / goods else 1.0 / jsonb_array_length(lines) end;
    net := value + (ship + extra - cut) * share;
    if included and separate then
      net := net - vat * share;
    elsif not included and not separate then
      net := net + vat * share;
    end if;
    net := greatest(net, 0) / billed / g.factor;
    insert into public.purchase_invoice_lines (invoice_id, business_id, receipt_line_id, billed_qty, accepted_qty, price, net_unit_cost, over_tolerance)
      values (new_id, biz, line_ref, round(billed, 4), round(least(billed, room), 4), round(cost, 2), round(net, 6),
        coalesce(g.unit_cost, 0) > 0 and abs(net - g.unit_cost) * 10000 > g.unit_cost * cap + 0.0001);
  end loop;

  select count(*) into over from public.purchase_invoice_lines where invoice_id = new_id and over_tolerance;
  approver := app.has_permission(biz, 'manage_purchasing');
  if over > 0 and approver and not coalesce(accept_over, false) then
    raise exception 'Selisih harga % baris melebihi toleransi. Periksa lagi, lalu konfirmasi bila benar.', over using errcode = 'P0002';
  end if;
  if over = 0 or approver then
    if over > 0 then
      update public.purchase_invoices set approved_by = auth.uid() where id = new_id;
    end if;
    perform app.apply_invoice(new_id);
    return jsonb_build_object('id', new_id, 'status', 'verified', 'over', over);
  end if;
  return jsonb_build_object('id', new_id, 'status', 'pending_approval', 'over', over);
end
$$;

-- approve: pemegang Kelola Purchasing. cancel: Verifikator, dengan alasan.
create function public.decide_invoice(target_invoice uuid, action text, reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v public.purchase_invoices;
  l record;
  clean text := nullif(btrim(coalesce(reason, '')), '');
begin
  select * into v from public.purchase_invoices where id = target_invoice for update;
  if v.id is null or not (app.has_product(v.business_id, 'purchasing_inventory')
      and app.can_access_outlet(v.business_id, v.outlet_id)) then
    raise exception 'Anda tidak punya izin untuk invoice ini.' using errcode = '42501';
  end if;
  if v.status = 'cancelled' then
    raise exception 'Invoice ini sudah dibatalkan.';
  end if;
  if action = 'approve' then
    if not app.has_permission(v.business_id, 'manage_purchasing') then
      raise exception 'Anda tidak punya izin menyetujui selisih harga.' using errcode = '42501';
    end if;
    if v.status <> 'pending_approval' then
      raise exception 'Invoice ini tidak menunggu persetujuan.';
    end if;
    update public.purchase_invoices set approved_by = auth.uid() where id = v.id;
    perform app.apply_invoice(v.id);
  elsif action = 'cancel' then
    if not app.has_permission(v.business_id, 'verify_invoice') then
      raise exception 'Hanya Verifikator yang bisa membatalkan invoice.' using errcode = '42501';
    end if;
    if clean is null then
      raise exception 'Isi alasan pembatalan.';
    end if;
    perform 1 from public.outlets where id = v.outlet_id for update;
    if v.status = 'verified' then
      if app.period_locked(v.business_id, (v.verified_at at time zone 'Asia/Jakarta')::date) then
        raise exception 'Bulan verifikasi sudah ditutup. Koreksi lewat jurnal penyesuaian.';
      end if;
      for l in
        select m.item_id, m.amount from public.stock_movements m where m.ref_id = v.id and m.kind = 'revalue' order by m.seq
      loop
        insert into public.stock_movements (business_id, outlet_id, item_id, kind, qty, occurred_on, ref_id, amount, note)
          values (v.business_id, v.outlet_id, l.item_id, 'revalue', 0, app.business_date_now(v.outlet_id), v.id, -l.amount, clean);
      end loop;
    end if;
    update public.purchase_invoices set status = 'cancelled', cancelled_by = auth.uid(), cancelled_at = now(), cancel_reason = clean
      where id = v.id;
  else
    raise exception 'Tindakan tidak dikenal.';
  end if;
end
$$;

create function public.save_purchase_tolerance(target_business uuid, tolerance_bps integer)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not (app.has_role(target_business, array['owner']::public.member_role[])
      and app.has_product(target_business, 'purchasing_inventory')) then
    raise exception 'Hanya pemilik yang bisa mengatur toleransi.' using errcode = '42501';
  end if;
  if tolerance_bps is null or tolerance_bps not between 0 and 10000 then
    raise exception 'Toleransi antara 0 dan 100 persen.';
  end if;
  insert into public.purchase_settings (business_id, tolerance_bps)
    values (target_business, save_purchase_tolerance.tolerance_bps)
    on conflict (business_id) do update set tolerance_bps = excluded.tolerance_bps, updated_at = now();
end
$$;

-- ---------------------------------------------------------------------------
-- 8) Kartu stok
-- ---------------------------------------------------------------------------

create function public.stock_card(target_outlet uuid, target_item uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  biz uuid;
  costs boolean;
begin
  select business_id into biz from public.outlets where id = target_outlet;
  if biz is null or not (app.can_view_stock(biz) and app.can_access_outlet(biz, target_outlet))
      or not exists (select 1 from public.items where id = target_item and business_id = biz) then
    raise exception 'Anda tidak punya izin melihat stok outlet ini, atau Inventory tidak aktif.' using errcode = '42501';
  end if;
  costs := app.can_view_costs(biz);
  return coalesce((
    select jsonb_agg(row order by seq desc) from (
      select m.seq, jsonb_build_object(
          'date', m.occurred_on, 'kind', m.kind, 'qty', m.qty, 'note', m.note, 'ref_id', m.ref_id,
          'balance', sum(m.qty) over (order by m.seq),
          'unit_cost', case when costs then m.unit_cost end,
          -- Rata-rata sesudah pergerakan ini.
          'average', case when costs then coalesce(m.avg_after, m.unit_cost) end,
          'source', coalesce(g.number, i.number)) as row
      from public.stock_movements m
      left join public.goods_receipts g on g.id = m.ref_id and m.kind in ('receipt', 'receipt_void')
      left join public.purchase_invoices i on i.id = m.ref_id and m.kind = 'revalue'
      where m.outlet_id = target_outlet and m.item_id = target_item
      order by m.seq desc limit 300
    ) s), '[]'::jsonb);
end
$$;

-- ---------------------------------------------------------------------------
-- 9) Saldo Awal lewat opname pertama; stok masuk manual dihilangkan
-- ---------------------------------------------------------------------------

drop function public.record_stock_in(uuid, jsonb, text);

-- Harga per satuan stok, hanya dipakai opname pertama.
alter table public.stock_count_lines add column unit_price numeric(18, 6) check (unit_price > 0 and unit_price < 1e12);

-- Saldo Awal boleh: belum ada opname disetujui, GR, atau pemakaian di outlet itu.
create function app.opening_price_allowed(target_outlet uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select not exists (select 1 from public.stock_counts c where c.outlet_id = target_outlet and c.status = 'approved')
    and not exists (select 1 from public.stock_movements m where m.outlet_id = target_outlet and m.kind in ('usage', 'receipt'))
$$;

create or replace function public.save_stock_count(target_outlet uuid, target_count uuid, lines jsonb, note text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  biz uuid := app.stock_outlet_business(target_outlet, 'manage_stock');
  c public.stock_counts;
  x jsonb;
  n integer := 0;
  item_ref uuid;
  amount numeric;
  cost numeric;
  priced boolean := app.opening_price_allowed(target_outlet);
  seen uuid[] := '{}';
begin
  if jsonb_typeof(lines) <> 'array' or jsonb_array_length(lines) > 1000 then
    raise exception 'Opname berisi paling banyak 1.000 item.';
  end if;
  perform 1 from public.outlets where id = target_outlet for update;
  if target_count is null then
    if exists (select 1 from public.stock_counts where outlet_id = target_outlet and status in ('draft', 'submitted')) then
      raise exception 'Outlet ini masih punya opname yang belum selesai. Selesaikan atau batalkan dulu.';
    end if;
    insert into public.stock_counts (business_id, outlet_id, count_date, note)
      values (biz, target_outlet, app.business_date_now(target_outlet), nullif(btrim(coalesce(note, '')), ''))
      returning * into c;
  else
    select * into c from public.stock_counts where id = target_count and outlet_id = target_outlet for update;
    if c.id is null then
      raise exception 'Opname tidak ditemukan.';
    end if;
    if c.created_by <> auth.uid() then
      raise exception 'Hanya penghitung yang bisa mengubah draf opname ini.';
    end if;
    if c.status <> 'draft' then
      raise exception 'Opname yang sudah diajukan tidak bisa diubah.';
    end if;
    update public.stock_counts set note = nullif(btrim(coalesce(save_stock_count.note, '')), '') where id = c.id;
    delete from public.stock_count_lines where count_id = c.id;
  end if;
  for x in select * from jsonb_array_elements(lines) loop
    n := n + 1;
    item_ref := nullif(x ->> 'item_id', '')::uuid;
    amount := nullif(x ->> 'qty', '')::numeric;
    if item_ref is null then
      raise exception 'Baris %: pilih item.', n;
    end if;
    if amount is null or amount < 0 or amount >= 1e9 then
      raise exception 'Baris %: isi jumlah hitung, nol atau lebih.', n;
    end if;
    if item_ref = any (seen) then
      raise exception 'Baris %: item tercatat dua kali.', n;
    end if;
    seen := seen || item_ref;
    cost := nullif(x ->> 'price', '')::numeric;
    if cost is not null and (cost <= 0 or cost >= 1e12) then
      raise exception 'Baris %: harga harus lebih dari nol, atau dikosongkan.', n;
    end if;
    begin
      perform app.check_stock_item(biz, item_ref);
    exception when others then
      raise exception 'Baris %: %', n, sqlerrm;
    end;
    insert into public.stock_count_lines (count_id, business_id, item_id, counted_qty, unit_price)
      values (c.id, biz, item_ref, round(amount, 4), case when priced then round(cost, 6) end);
  end loop;
  return c.id;
end
$$;

create or replace function public.approve_stock_count(target_count uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  c public.stock_counts;
  l record;
  system numeric;
  diff numeric;
  opening boolean;
  priced boolean;
  cost numeric;
  changed integer := 0;
  today date;
begin
  select * into c from public.stock_counts where id = target_count for update;
  if c.id is null then
    raise exception 'Opname tidak ditemukan.';
  end if;
  perform app.stock_outlet_business(c.outlet_id, 'approve_count');
  if c.created_by = auth.uid() then
    raise exception 'Opname harus disetujui orang lain, bukan penghitungnya.';
  end if;
  if c.status <> 'submitted' then
    raise exception 'Hanya opname yang sudah diajukan yang bisa disetujui.';
  end if;
  perform 1 from public.outlets where id = c.outlet_id for update;
  today := app.business_date_now(c.outlet_id);
  opening := not exists (select 1 from public.stock_counts where outlet_id = c.outlet_id and status = 'approved');
  priced := app.opening_price_allowed(c.outlet_id);
  for l in select * from public.stock_count_lines where count_id = c.id order by item_id loop
    perform app.check_stock_item(c.business_id, l.item_id);
    system := app.stock_balance(c.outlet_id, l.item_id);
    diff := l.counted_qty - system;
    update public.stock_count_lines set system_qty = system where count_id = c.id and item_id = l.item_id;
    cost := case when priced then l.unit_price end;
    if diff <> 0 or cost is not null then
      insert into public.stock_movements (business_id, outlet_id, item_id, kind, qty, occurred_on, ref_id, unit_cost)
        values (c.business_id, c.outlet_id, l.item_id, case when opening then 'opening' else 'count' end, diff, today, c.id, cost);
      changed := changed + 1;
    end if;
  end loop;
  update public.stock_counts
    set status = 'approved', is_opening = opening, decided_by = auth.uid(), decided_at = now()
    where id = c.id;
  return jsonb_build_object('opening', opening, 'adjusted', changed);
end
$$;

-- ---------------------------------------------------------------------------
-- 10) HPP, nilai stok, dan draf jurnal memakai Moving Average
-- ---------------------------------------------------------------------------

create function app.line_direct_cost_at(target_outlet uuid, target_menu uuid, modifier_ids uuid[], at date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  usage jsonb := app.apply_modifier_usage(app.menu_usage(target_menu, at), modifier_ids, at);
  total numeric := 0;
  k text;
  v numeric;
  price numeric;
begin
  if usage is null then
    return jsonb_build_object('direct', null, 'reason', 'no_bom');
  end if;
  for k, v in select key, value::numeric from jsonb_each_text(usage) loop
    continue when app.item_expensed(k::uuid);
    price := app.item_cost(target_outlet, k::uuid, at);
    if price is null then
      return jsonb_build_object('direct', null, 'reason', 'no_price');
    end if;
    total := total + v * price;
  end loop;
  return jsonb_build_object('direct', total, 'reason', null);
end
$$;

-- HPP saat Settlement.
create or replace function app.cost_day(target_day uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  bd record;
  r record;
  direct numeric;
begin
  select d.id, d.business_id, d.business_date, d.outlet_id, b.indirect_cost_bps into bd
    from public.business_days d join public.businesses b on b.id = d.business_id where d.id = target_day;
  if bd.id is null or not exists (
    select 1 from public.subscriptions s
    where s.business_id = bd.business_id and s.product = 'purchasing_inventory'
      and (s.active_until is null or s.active_until >= app.today())
  ) then
    return;
  end if;
  for r in
    select oi.id, oi.menu_item_id,
      array(select m.modifier_id from public.order_item_modifiers m where m.order_item_id = oi.id order by m.modifier_id) as mods
    from public.order_items oi join public.orders o on o.id = oi.order_id
    where o.business_day_id = target_day and exists (select 1 from public.bills b where b.order_id = o.id)
  loop
    direct := (app.line_direct_cost_at(bd.outlet_id, r.menu_item_id, r.mods, bd.business_date) ->> 'direct')::numeric;
    update public.order_items
      set unit_direct_cost = round(direct)::bigint,
        unit_cost = round(direct * (10000 + bd.indirect_cost_bps) / 10000)::bigint
      where id = r.id;
  end loop;
  -- Biaya compliment mengikuti HPP barisnya.
  update public.sale_adjustments sa set cost = oi.unit_cost * oi.qty
    from public.order_items oi join public.orders o on o.id = oi.order_id
    where sa.kind = 'compliment' and sa.order_item_id = oi.id and o.business_day_id = target_day;
end
$$;

create or replace function public.recalc_cost(target_business uuid, target_outlet uuid, from_date date, to_date date, overwrite boolean, apply boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  floor_date date := app.cost_floor(target_business);
  bps integer;
  d record;
  r record;
  direct numeric;
  new_direct bigint;
  new_cost bigint;
  day_lines integer;
  day_open integer;
  day_changed integer;
  day_before numeric;
  day_after numeric;
  per_day jsonb := '[]'::jsonb;
  tot_changed integer := 0;
  tot_open integer := 0;
  tot_before numeric := 0;
  tot_after numeric := 0;
begin
  if not (app.has_role(target_business, array['owner']::public.member_role[]) and app.has_product(target_business, 'purchasing_inventory')) then
    raise exception 'Hanya pemilik yang bisa Hitung Ulang HPP, dan Inventory harus aktif.' using errcode = '42501';
  end if;
  if from_date is null or to_date is null or to_date < from_date then
    raise exception 'Isi rentang tanggal dari dan sampai.';
  end if;
  if to_date - from_date > 92 then
    raise exception 'Rentang paling lama 93 hari sekali jalan.';
  end if;
  if from_date < floor_date then
    raise exception 'Hitung ulang paling awal %. Tanggal sebelumnya sudah dikunci atau belum ada data usaha.', to_char(floor_date, 'DD-MM-YYYY');
  end if;
  if target_outlet is not null and not exists (select 1 from public.outlets o where o.id = target_outlet and o.business_id = target_business) then
    raise exception 'Outlet tidak ditemukan.';
  end if;
  select b.indirect_cost_bps into bps from public.businesses b where b.id = target_business;

  for d in
    select bd.id, bd.outlet_id, bd.business_date, o.name as outlet_name
    from public.business_days bd join public.outlets o on o.id = bd.outlet_id
    where bd.business_id = target_business and (target_outlet is null or bd.outlet_id = target_outlet)
      and bd.business_date between from_date and to_date
      and bd.closed_at is not null and bd.reopened_at is null
    order by bd.business_date, o.code
  loop
    day_lines := 0; day_open := 0; day_changed := 0; day_before := 0; day_after := 0;
    for r in
      select oi.id, oi.menu_item_id, oi.unit_cost, oi.unit_direct_cost, oi.qty - oi.voided_qty as qty,
        array(select m.modifier_id from public.order_item_modifiers m where m.order_item_id = oi.id order by m.modifier_id) as mods
      from public.order_items oi join public.orders o on o.id = oi.order_id
      where o.business_day_id = d.id and oi.qty > oi.voided_qty and exists (select 1 from public.bills b where b.order_id = o.id)
    loop
      day_lines := day_lines + 1;
      day_before := day_before + coalesce(r.unit_cost, 0) * r.qty;
      direct := (app.line_direct_cost_at(d.outlet_id, r.menu_item_id, r.mods, d.business_date) ->> 'direct')::numeric;
      if direct is null then
        if r.unit_cost is null then day_open := day_open + 1; end if;
        day_after := day_after + coalesce(r.unit_cost, 0) * r.qty;
        continue;
      end if;
      new_direct := round(direct)::bigint;
      new_cost := round(direct * (10000 + bps) / 10000)::bigint;
      if r.unit_cost is null or (overwrite and (r.unit_cost <> new_cost or r.unit_direct_cost is distinct from new_direct)) then
        day_changed := day_changed + 1;
        day_after := day_after + new_cost * r.qty;
        if apply then
          update public.order_items set unit_direct_cost = new_direct, unit_cost = new_cost where id = r.id;
        end if;
      else
        day_after := day_after + r.unit_cost * r.qty;
      end if;
    end loop;

    if apply and day_changed > 0 then
      update public.sale_adjustments sa set cost = oi.unit_cost * oi.qty
        from public.order_items oi join public.orders o on o.id = oi.order_id
        where sa.kind = 'compliment' and sa.order_item_id = oi.id and o.business_day_id = d.id;
      -- Ringkasan Settlement menyimpan HPP hari itu; segarkan supaya sama dengan baris penjualan.
      update public.settlements set summary = app.day_summary(d.id)
        where business_day_id = d.id and reopened_at is null;
    end if;

    tot_changed := tot_changed + day_changed;
    tot_open := tot_open + day_open;
    tot_before := tot_before + day_before;
    tot_after := tot_after + day_after;
    if day_changed > 0 or day_open > 0 then
      per_day := per_day || jsonb_build_array(jsonb_build_object(
        'date', d.business_date, 'outlet_id', d.outlet_id, 'outlet', d.outlet_name, 'lines', day_lines,
        'changed', day_changed, 'still_open', day_open, 'cost_before', day_before, 'cost_after', day_after));
    end if;
  end loop;

  if apply and tot_changed > 0 then
    insert into public.cost_recalcs (business_id, outlet_id, from_date, to_date, overwrite, lines_changed, cost_before, cost_after, days)
      values (target_business, target_outlet, from_date, to_date, overwrite, tot_changed, tot_before, tot_after, per_day);
  end if;
  return jsonb_build_object('applied', apply, 'lines_changed', tot_changed, 'lines_still_open', tot_open,
    'cost_before', tot_before, 'cost_after', tot_after, 'days', per_day, 'earliest', floor_date);
end
$$;

create or replace function public.day_cost_gaps(target_day uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  bd record;
begin
  select id, business_id, outlet_id, business_date into bd from public.business_days where id = target_day;
  if bd.id is null or not app.can_close_day(bd.business_id, bd.outlet_id) then
    raise exception 'Anda tidak punya izin Settlement di outlet ini, atau langganan POS tidak aktif.';
  end if;
  if not app.has_product(bd.business_id, 'purchasing_inventory') then
    return jsonb_build_object('lines', 0, 'lines_without_cost', 0, 'items', '[]'::jsonb);
  end if;
  return (
    with l as (
      select oi.menu_item_id, oi.name, oi.qty - oi.voided_qty as qty,
        (oi.unit_price + oi.modifiers_price) * (oi.qty - oi.voided_qty) as amount,
        array(select m.modifier_id from public.order_item_modifiers m where m.order_item_id = oi.id order by m.modifier_id) as mods
      from public.order_items oi join public.orders o on o.id = oi.order_id
      where o.business_day_id = target_day and oi.qty > oi.voided_qty
        and exists (select 1 from public.bills b where b.order_id = o.id)
    ),
    kinds as (
      select distinct menu_item_id, mods from l
    ),
    costed as (
      select k.menu_item_id, k.mods, app.line_direct_cost_at(bd.outlet_id, k.menu_item_id, k.mods, bd.business_date) ->> 'reason' as reason
      from kinds k
    ),
    gaps as (
      select l.*, c.reason from l join costed c on c.menu_item_id = l.menu_item_id and c.mods = l.mods
      where c.reason is not null
    )
    select jsonb_build_object(
      'lines', (select count(*) from l),
      'lines_without_cost', (select count(*) from gaps),
      'items', coalesce((
        select jsonb_agg(jsonb_build_object('menu_item_id', menu_item_id, 'name', name, 'qty', qty, 'amount', amount, 'reason', reason)
            order by amount desc, name)
        from (select menu_item_id, min(name) as name, sum(qty) as qty, sum(amount) as amount,
                case when bool_or(reason = 'no_bom') then 'no_bom' else 'no_price' end as reason
              from gaps group by menu_item_id) g
      ), '[]'::jsonb)
    )
  );
end $$;

create or replace function public.stock_overview(target_outlet uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  biz uuid;
  today date;
  costs boolean;
begin
  select business_id into biz from public.outlets where id = target_outlet;
  if biz is null or not (app.can_view_stock(biz) and app.can_access_outlet(biz, target_outlet)) then
    raise exception 'Anda tidak punya izin melihat stok outlet ini, atau Inventory tidak aktif.' using errcode = '42501';
  end if;
  today := app.business_date_now(target_outlet);
  costs := app.can_view_costs(biz);
  return jsonb_build_object(
    'price_allowed', app.opening_price_allowed(target_outlet),
    'opening_done', exists (select 1 from public.stock_counts where outlet_id = target_outlet and status = 'approved'),
    'items', coalesce((
      select jsonb_agg(row order by row ->> 'code') from (
        select jsonb_build_object(
          'id', i.id, 'code', i.code, 'name', i.name, 'uom', u.name,
          'qty', coalesce(b.qty, 0),
          'negative', coalesce(b.qty, 0) < 0,
          'unit_price', case when costs then app.item_cost(target_outlet, i.id, today) end,
          'value', case when costs and app.item_cost(target_outlet, i.id, today) is not null then round(coalesce(b.qty, 0) * app.item_cost(target_outlet, i.id, today)) end
        ) as row
        from public.items i
        join public.uoms u on u.id = i.stock_uom_id
        left join (select item_id, sum(qty) as qty from public.stock_movements where outlet_id = target_outlet group by item_id) b on b.item_id = i.id
        where i.business_id = biz and i.active and not app.item_expensed(i.id)
          and (b.item_id is not null or exists (
            select 1 from public.item_outlets o where o.item_id = i.id and o.outlet_id = target_outlet and o.active))
      ) s), '[]'::jsonb)
  );
end
$$;

-- Persediaan keluar bernilai harga yang tercatat pada pergerakan.
create or replace function app.build_day_draft_core(target_day uuid, target_settlement uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  bd record;
  s record;
  d uuid;
  unit uuid;
  biz uuid;
  o_code text;
  m record;
  g record;
  disc bigint;
  disc_item bigint;
  svc bigint;
  tax bigint;
  pb1 bigint;
  inc bigint;
  sales_total bigint;
  alloc bigint;
  given bigint := 0;
  names text[] := '{}';
  vals bigint[] := '{}';
  big integer;
  i integer;
  dr numeric;
  cr numeric;
  plug numeric;
  direct_total numeric := 0;
  inv_total numeric := 0;
  indirect_total numeric := 0;
  role_name text;
  stock boolean;
begin
  select d2.id, d2.business_id, d2.outlet_id, d2.business_date into bd from public.business_days d2 where d2.id = target_day;
  select * into s from public.settlements where id = target_settlement;
  biz := bd.business_id;
  select code into o_code from public.outlets where id = bd.outlet_id;
  select id into unit from public.ledger_units where outlet_id = bd.outlet_id;
  stock := app.product_active(biz, 'purchasing_inventory');

  insert into public.journal_drafts (business_id, unit_id, business_day_id, settlement_id, version, journal_date, memo)
    values (biz, unit, bd.id, s.id, s.version, bd.business_date,
      'Penjualan dan HPP ' || o_code || ' ' || to_char(bd.business_date, 'DD-MM-YYYY') || ' (Settlement v' || s.version || ')')
    returning id into d;

  -- Uang diterima per metode bayar, sesudah refund.
  for m in
    select app.payment_method_account(x.method_id) as account, max(pm.name) as name, sum(x.amount) as net
    from (
      select p.method_id, p.amount from public.payments p join public.bills b on b.id = p.bill_id where b.business_day_id = bd.id
      union all
      select r.method_id, -r.amount from public.refunds r join public.bills b on b.id = r.bill_id where b.business_day_id = bd.id
    ) x join public.payment_methods pm on pm.id = x.method_id
    group by 1
  loop
    perform app.draft_line(d, biz, m.account, 'metode bayar ' || m.name,
      greatest(m.net, 0), greatest(-m.net, 0), m.name);
  end loop;

  -- Angka struk sesudah void: diskon, service, pajak, dan bagian yang sudah termasuk di harga menu.
  select coalesce(sum(bl.discount), 0), coalesce(sum(bl.service), 0), coalesce(sum(bl.tax), 0),
    coalesce(sum(case when o.tax_included then bl.tax else 0 end + case when o.service_included then bl.service else 0 end), 0),
    coalesce(sum(case when b.tax > 0 then round(bl.tax::numeric * b.tax_pb1 / b.tax) else 0 end), 0)
  into disc, svc, tax, inc, pb1
  from app.dashboard_bills(array[bd.outlet_id], bd.business_date, bd.business_date) bl
  join public.bills b on b.id = bl.bill_id
  join public.orders o on o.id = b.order_id;

  -- Penjualan menurut kelompok pendapatan, harga menu sebelum diskon (compliment tidak ikut).
  -- Pajak dan service yang sudah termasuk di harga dikurangkan sebanding nilai kelompok.
  for g in
    select coalesce(oi.revenue_group, 'other') as grp,
      sum((oi.unit_price + oi.modifiers_price) * (oi.qty - oi.voided_qty))::bigint as value
    from public.order_items oi
    join public.orders od on od.id = oi.order_id
    join public.bills b on b.order_id = od.id
    where od.business_day_id = bd.id and not oi.compliment
    group by 1 order by 1
  loop
    names := names || g.grp;
    vals := vals || g.value;
  end loop;
  sales_total := coalesce((select sum(v) from unnest(vals) v), 0);
  big := 1;
  for i in 1 .. coalesce(cardinality(vals), 0) loop
    if vals[i] > vals[big] then
      big := i;
    end if;
  end loop;
  for i in 1 .. coalesce(cardinality(vals), 0) loop
    alloc := case when sales_total > 0 then floor(inc::numeric * vals[i] / sales_total)::bigint else 0 end;
    given := given + alloc;
    vals[i] := vals[i] - alloc;
  end loop;
  if coalesce(cardinality(vals), 0) > 0 then
    vals[big] := vals[big] - (inc - given);
  end if;
  for i in 1 .. coalesce(cardinality(vals), 0) loop
    role_name := case names[i] when 'food' then 'sales_food' when 'beverage' then 'sales_beverage' else 'sales_merchandise' end;
    perform app.draft_line(d, biz, app.coa_account(biz, role_name), role_name, 0, vals[i], 'Penjualan ' || names[i]);
  end loop;

  -- Diskon: bagian diskon baris, sisanya diskon pesanan.
  select coalesce(sum(round(oi.discount::numeric * (oi.qty - oi.voided_qty) / oi.qty)), 0)::bigint into disc_item
  from public.order_items oi
  join public.orders od on od.id = oi.order_id
  join public.bills b on b.order_id = od.id
  where od.business_day_id = bd.id and not oi.compliment and oi.qty > 0;
  disc_item := least(disc_item, disc);
  perform app.draft_line(d, biz, app.coa_account(biz, 'discount_item'), 'discount_item', disc_item, 0, 'Diskon item');
  perform app.draft_line(d, biz, app.coa_account(biz, 'discount_bill'), 'discount_bill', disc - disc_item, 0, 'Diskon pesanan');

  perform app.draft_line(d, biz, app.coa_account(biz, 'pb1_payable'), 'pb1_payable', 0, pb1, 'PB1');
  perform app.draft_line(d, biz, app.coa_account(biz, 'vat_output'), 'vat_output', 0, tax - pb1, 'PPN');
  perform app.draft_line(d, biz, app.coa_account(biz, 'service_charge'), 'service_charge', 0, svc, 'Service charge');

  -- Selisih penjualan = pembulatan tunai.
  select coalesce(sum(debit), 0), coalesce(sum(credit), 0) into dr, cr from public.journal_draft_lines where draft_id = d;
  plug := dr - cr;
  perform app.draft_line(d, biz, app.coa_account(biz, 'rounding'), 'rounding', greatest(-plug, 0), greatest(plug, 0), 'Pembulatan');
  update public.journal_drafts set rounding = plug where id = d;

  -- HPP, bila Inventory aktif: biaya langsung menurut kelompok, compliment, dan biaya tidak langsung.
  if stock then
    for g in
      select coalesce(oi.revenue_group, 'other') as grp, oi.compliment,
        sum(coalesce(oi.unit_direct_cost, 0) * (oi.qty - oi.voided_qty))::bigint as direct,
        sum((coalesce(oi.unit_cost, 0) - coalesce(oi.unit_direct_cost, 0)) * (oi.qty - oi.voided_qty))::bigint as indirect
      from public.order_items oi
      join public.orders od on od.id = oi.order_id
      join public.bills b on b.order_id = od.id
      where od.business_day_id = bd.id
      group by 1, 2 order by 1, 2
    loop
      role_name := case when g.compliment then 'cogs_complimentary'
        when g.grp = 'food' then 'cogs_food' when g.grp = 'beverage' then 'cogs_beverage' else 'cogs_merchandise' end;
      perform app.draft_line(d, biz, app.coa_account(biz, role_name), role_name, g.direct, 0, 'HPP ' || g.grp);
      direct_total := direct_total + g.direct;
      indirect_total := indirect_total + g.indirect;
    end loop;
    perform app.draft_line(d, biz, app.coa_account(biz, 'cogs_indirect'), 'cogs_indirect', indirect_total, 0, 'Biaya tidak langsung');
    perform app.draft_line(d, biz, app.coa_account(biz, 'overhead_applied'), 'overhead_applied', 0, indirect_total, 'Biaya tidak langsung');

    -- Persediaan keluar: pemakaian bahan hari itu, bernilai harga awal per item.
    for g in
      select coalesce(i.inventory_account_id, c.inventory_account_id, app.coa_account(biz, 'inv_other')) as account,
        round(sum(-sm.qty * coalesce(sm.unit_cost, app.item_unit_price(sm.item_id, bd.business_date), 0)), 2) as value
      from public.stock_movements sm
      join public.items i on i.id = sm.item_id
      join public.item_categories c on c.id = i.category_id
      where sm.kind = 'usage' and sm.ref_id = bd.id
      group by 1
    loop
      perform app.draft_line(d, biz, g.account, 'persediaan', 0, g.value, 'Pemakaian bahan');
      inv_total := inv_total + g.value;
    end loop;
    plug := direct_total - inv_total;
    perform app.draft_line(d, biz, app.coa_account(biz, 'inventory_variance'), 'inventory_variance', greatest(-plug, 0), greatest(plug, 0), 'Selisih nilai pemakaian');
    update public.journal_drafts set cost_variance = plug where id = d;
  end if;

  select coalesce(sum(debit), 0), coalesce(sum(credit), 0) into dr, cr from public.journal_draft_lines where draft_id = d;
  if dr <> cr then
    raise exception 'Draf tidak seimbang: debit % dan kredit %.', dr, cr;
  end if;
  if dr = 0 then
    -- Hari tanpa penjualan: tidak ada yang dijurnal.
    delete from public.journal_drafts where id = d;
  end if;
end
$$;

-- ---------------------------------------------------------------------------
-- 11) Hak jalankan
-- ---------------------------------------------------------------------------

revoke all on function app.item_cost(uuid, uuid, date), app.price_movement(), app.input_vat_rate(uuid),
  app.last_purchase_cost(uuid, uuid), app.billed_qty(uuid), app.received_qty(uuid), app.apply_invoice(uuid),
  app.guard_order_cancel(), app.opening_price_allowed(uuid), app.line_direct_cost_at(uuid, uuid, uuid[], date)
  from public, anon, authenticated;
-- Dipakai aturan baca tabel dan Storage.
revoke all on function app.can_view_receipts(uuid), app.can_view_invoices(uuid), app.purchase_doc_access(text, boolean) from public, anon;
grant execute on function app.can_view_receipts(uuid), app.can_view_invoices(uuid), app.purchase_doc_access(text, boolean) to authenticated;
revoke all on function public.save_goods_receipt(uuid, uuid, uuid, uuid, text, text, jsonb),
  public.add_receipt_photo(uuid, text, text, uuid), public.remove_receipt_photo(uuid), public.submit_goods_receipt(uuid),
  public.cancel_goods_receipt(uuid, text), public.receivable_orders(uuid), public.purchased_items(uuid),
  public.stale_receipt_drafts(uuid, integer), public.close_purchase_order(uuid, text),
  public.create_purchase_order(uuid, uuid, jsonb, date, text, boolean), public.unbilled_receipt_lines(uuid),
  public.verify_invoice(uuid, uuid, jsonb, jsonb, boolean), public.decide_invoice(uuid, text, text),
  public.save_purchase_tolerance(uuid, integer), public.stock_card(uuid, uuid) from public, anon;
grant execute on function public.save_goods_receipt(uuid, uuid, uuid, uuid, text, text, jsonb),
  public.add_receipt_photo(uuid, text, text, uuid), public.remove_receipt_photo(uuid), public.submit_goods_receipt(uuid),
  public.cancel_goods_receipt(uuid, text), public.receivable_orders(uuid), public.purchased_items(uuid),
  public.stale_receipt_drafts(uuid, integer), public.close_purchase_order(uuid, text),
  public.create_purchase_order(uuid, uuid, jsonb, date, text, boolean), public.unbilled_receipt_lines(uuid),
  public.verify_invoice(uuid, uuid, jsonb, jsonb, boolean), public.decide_invoice(uuid, text, text),
  public.save_purchase_tolerance(uuid, integer), public.stock_card(uuid, uuid) to authenticated;
