-- Tahap P1 (docs/instruksi-pos-v3.md, Tahap P): vendor, Store Request (SR), dan Purchase Order (PO).
--
-- SR hanya berisi item dari Item Master. Dibuat dengan izin Buat Store Request, disetujui dengan izin
-- Setujui Store Request (boleh orang yang sama bila punya keduanya). PO dibuat dengan izin Kelola
-- Purchasing dari baris SR yang disetujui, per vendor dan per outlet; satu SR bisa jadi beberapa PO.
-- Batas nilai PO per usaha bawaan mati; bila diisi, PO di atasnya menunggu persetujuan pemilik.
-- P1 belum mengubah stok, HPP, atau jurnal.

-- ---------------------------------------------------------------------------
-- 1) Izin bawaan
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
    else false
  end
$$;

-- ---------------------------------------------------------------------------
-- 2) Tabel
-- ---------------------------------------------------------------------------

create table public.vendors (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id),
  name text not null check (btrim(name) <> '' and char_length(name) <= 80),
  contact_name text check (char_length(contact_name) <= 80),
  -- Angka saja, diawali kode negara (62...), untuk tautan WhatsApp.
  whatsapp text check (whatsapp ~ '^[1-9][0-9]{7,14}$'),
  -- Cara bayar bawaan; dipakai saat Pembayaran (tahap P2c).
  payment_method text not null default 'bank' check (payment_method in ('bank', 'term', 'petty_cash')),
  term_days integer check (term_days between 1 and 180),
  note text check (char_length(note) <= 280),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (business_id, id),
  check ((payment_method = 'term') = (term_days is not null))
);
create unique index vendors_name_per_business on public.vendors (business_id, lower(btrim(name)));
comment on table public.vendors is 'Vendor per usaha (tahap P1)';

create table public.purchase_settings (
  business_id uuid primary key references public.businesses (id),
  -- Kosong: tidak ada batas nilai persetujuan PO.
  po_limit numeric(16, 2) check (po_limit > 0),
  updated_at timestamptz not null default now()
);

-- Nomor urut dokumen per outlet dan bulan.
create table app.document_counters (
  outlet_id uuid not null references public.outlets (id),
  kind text not null,
  period text not null,
  last integer not null,
  primary key (outlet_id, kind, period)
);

create table public.store_requests (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id),
  outlet_id uuid not null,
  number text not null,
  status text not null default 'draft' check (status in ('draft', 'submitted', 'approved', 'rejected', 'cancelled', 'closed')),
  need_date date,
  note text check (char_length(note) <= 280),
  reason text check (char_length(reason) <= 280),
  created_by uuid not null default auth.uid() references auth.users (id),
  created_at timestamptz not null default now(),
  submitted_at timestamptz,
  decided_by uuid references auth.users (id),
  decided_at timestamptz,
  unique (business_id, id),
  unique (outlet_id, number),
  foreign key (business_id, outlet_id) references public.outlets (business_id, id)
);
create index on public.store_requests (business_id, outlet_id, created_at desc);
comment on table public.store_requests is 'Store Request per outlet (tahap P1)';

create table public.store_request_lines (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null,
  business_id uuid not null,
  position integer not null,
  item_id uuid not null,
  uom_id uuid not null,
  -- Isi satuan itu dalam satuan stok pada saat disimpan.
  factor numeric(14, 4) not null check (factor > 0),
  qty numeric(18, 4) not null check (qty > 0 and qty < 1e9),
  note text check (char_length(note) <= 140),
  unique (business_id, id),
  unique (request_id, item_id),
  foreign key (business_id, request_id) references public.store_requests (business_id, id) on delete cascade,
  foreign key (business_id, item_id) references public.items (business_id, id),
  foreign key (business_id, uom_id) references public.uoms (business_id, id)
);
create index on public.store_request_lines (business_id, item_id);

create table public.purchase_orders (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id),
  outlet_id uuid not null,
  vendor_id uuid not null,
  number text not null,
  status text not null default 'open' check (status in ('pending_approval', 'open', 'sent', 'cancelled')),
  need_date date,
  note text check (char_length(note) <= 280),
  total numeric(16, 2) not null default 0,
  reason text check (char_length(reason) <= 280),
  created_by uuid not null default auth.uid() references auth.users (id),
  created_at timestamptz not null default now(),
  approved_by uuid references auth.users (id),
  approved_at timestamptz,
  sent_at timestamptz,
  unique (business_id, id),
  unique (outlet_id, number),
  foreign key (business_id, outlet_id) references public.outlets (business_id, id),
  foreign key (business_id, vendor_id) references public.vendors (business_id, id)
);
create index on public.purchase_orders (business_id, outlet_id, created_at desc);
create index on public.purchase_orders (business_id, vendor_id);
comment on table public.purchase_orders is 'Purchase Order per vendor dan outlet (tahap P1)';

create table public.purchase_order_lines (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null,
  business_id uuid not null,
  position integer not null,
  request_line_id uuid not null,
  item_id uuid not null,
  uom_id uuid not null,
  factor numeric(14, 4) not null check (factor > 0),
  qty numeric(18, 4) not null check (qty > 0 and qty < 1e9),
  -- Harga per satuan beli; menjadi harga sementara saat GR (tahap P2a).
  price numeric(16, 2) not null check (price > 0 and price < 1e12),
  unique (order_id, request_line_id),
  foreign key (business_id, order_id) references public.purchase_orders (business_id, id) on delete cascade,
  foreign key (business_id, request_line_id) references public.store_request_lines (business_id, id),
  foreign key (business_id, item_id) references public.items (business_id, id),
  foreign key (business_id, uom_id) references public.uoms (business_id, id)
);
create index on public.purchase_order_lines (business_id, request_line_id);

create trigger audit after insert or update or delete on public.vendors
  for each row execute function app.write_audit();
create trigger audit after insert or update or delete on public.purchase_settings
  for each row execute function app.write_audit();
create trigger audit after insert or update or delete on public.store_requests
  for each row execute function app.write_audit();
create trigger audit after insert or update or delete on public.purchase_orders
  for each row execute function app.write_audit();

-- ---------------------------------------------------------------------------
-- 3) Hak baca; vendor ditulis langsung, SR dan PO hanya lewat fungsi
-- ---------------------------------------------------------------------------

create function app.can_view_requests(target_business uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select app.has_product(target_business, 'purchasing_inventory')
    and (app.has_permission(target_business, 'create_request') or app.has_permission(target_business, 'approve_request')
      or app.has_permission(target_business, 'manage_purchasing'))
$$;

-- PO memuat harga beli: hanya Purchasing dan yang boleh melihat ringkasan lengkap.
create function app.can_view_orders(target_business uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select app.has_product(target_business, 'purchasing_inventory')
    and (app.has_permission(target_business, 'manage_purchasing') or app.has_permission(target_business, 'view_revenue'))
$$;

alter table public.vendors enable row level security;
alter table public.purchase_settings enable row level security;
alter table public.store_requests enable row level security;
alter table public.store_request_lines enable row level security;
alter table public.purchase_orders enable row level security;
alter table public.purchase_order_lines enable row level security;

revoke all on public.vendors, public.purchase_settings, public.store_requests, public.store_request_lines,
  public.purchase_orders, public.purchase_order_lines from anon, authenticated;
grant all on public.vendors, public.purchase_settings, public.store_requests, public.store_request_lines,
  public.purchase_orders, public.purchase_order_lines to service_role;
grant select on public.vendors, public.purchase_settings, public.store_requests, public.store_request_lines,
  public.purchase_orders, public.purchase_order_lines to authenticated;
grant insert (business_id, name, contact_name, whatsapp, payment_method, term_days, note),
  update (name, contact_name, whatsapp, payment_method, term_days, note, active) on public.vendors to authenticated;

create policy read on public.vendors for select to authenticated
  using (app.can_view_requests(business_id) or app.can_view_orders(business_id));
create policy add on public.vendors for insert to authenticated
  with check (app.has_permission(business_id, 'manage_purchasing') and app.has_product(business_id, 'purchasing_inventory'));
create policy change on public.vendors for update to authenticated
  using (app.has_permission(business_id, 'manage_purchasing') and app.has_product(business_id, 'purchasing_inventory'))
  with check (app.has_permission(business_id, 'manage_purchasing') and app.has_product(business_id, 'purchasing_inventory'));

create policy read on public.purchase_settings for select to authenticated using (app.can_view_orders(business_id));

create policy read on public.store_requests for select to authenticated
  using (app.can_view_requests(business_id) and app.can_access_outlet(business_id, outlet_id));
create policy read on public.store_request_lines for select to authenticated
  using (exists (select 1 from public.store_requests r where r.id = request_id));
create policy read on public.purchase_orders for select to authenticated
  using (app.can_view_orders(business_id) and app.can_access_outlet(business_id, outlet_id));
create policy read on public.purchase_order_lines for select to authenticated
  using (exists (select 1 from public.purchase_orders o where o.id = order_id));

-- ---------------------------------------------------------------------------
-- 4) Pembantu
-- ---------------------------------------------------------------------------

create function app.purchase_outlet_business(target_outlet uuid, target_permission public.permission_code)
returns uuid language plpgsql stable security definer set search_path = '' as $$
declare
  biz uuid;
begin
  select business_id into biz from public.outlets where id = target_outlet;
  if biz is null or not (app.has_permission(biz, target_permission) and app.has_product(biz, 'purchasing_inventory')
      and app.can_access_outlet(biz, target_outlet)) then
    raise exception 'Anda tidak punya izin untuk ini di outlet tersebut, atau Inventory tidak aktif.' using errcode = '42501';
  end if;
  return biz;
end
$$;

create function app.next_document(target_outlet uuid, target_kind text)
returns text language plpgsql security definer set search_path = '' as $$
declare
  month_key text := to_char(app.business_date_now(target_outlet), 'YYMM');
  code text;
  n integer;
begin
  insert into app.document_counters as c (outlet_id, kind, period, last) values (target_outlet, target_kind, month_key, 1)
    on conflict (outlet_id, kind, period) do update set last = c.last + 1
    returning c.last into n;
  select o.code into code from public.outlets o where o.id = target_outlet;
  return format('%s-%s-%s-%s', target_kind, code, month_key, lpad(n::text, greatest(4, length(n::text)), '0'));
end
$$;

-- ---------------------------------------------------------------------------
-- 5) Store Request
-- ---------------------------------------------------------------------------

-- Simpan draf (membuat bila target_request kosong; mengganti semua baris), lalu ajukan bila diminta.
-- Baris: [{item_id, uom_id, qty, note}]; uom_id kosong = satuan stok. Hanya pembuatnya yang mengubah.
create function public.save_store_request(
  target_outlet uuid, target_request uuid, lines jsonb, need_date date, note text, submit boolean
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  biz uuid := app.purchase_outlet_business(target_outlet, 'create_request');
  today date := app.business_date_now(target_outlet);
  r public.store_requests;
  x jsonb;
  it public.items;
  n integer := 0;
  item_ref uuid;
  uom_ref uuid;
  amount numeric;
  f numeric;
  seen uuid[] := '{}';
  clean_note text := nullif(btrim(coalesce(note, '')), '');
begin
  if jsonb_typeof(lines) is distinct from 'array' or jsonb_array_length(lines) not between 1 and 200 then
    raise exception 'Store Request berisi 1 sampai 200 baris.';
  end if;
  if target_request is null then
    insert into public.store_requests (business_id, outlet_id, number)
      values (biz, target_outlet, app.next_document(target_outlet, 'SR'))
      returning * into r;
  else
    select * into r from public.store_requests where id = target_request and outlet_id = target_outlet for update;
    if r.id is null or r.created_by <> auth.uid() then
      raise exception 'Hanya pembuatnya yang bisa mengubah Store Request ini.' using errcode = '42501';
    end if;
    if r.status <> 'draft' then
      raise exception 'Store Request yang sudah diajukan tidak bisa diubah.';
    end if;
    delete from public.store_request_lines where request_id = r.id;
  end if;

  for x in select * from jsonb_array_elements(lines) loop
    n := n + 1;
    item_ref := nullif(x ->> 'item_id', '')::uuid;
    amount := nullif(x ->> 'qty', '')::numeric;
    select * into it from public.items i where i.id = item_ref and i.business_id = biz;
    if it.id is null then
      raise exception 'Baris %: pilih item dari Item Master.', n;
    end if;
    if not it.active or exists (select 1 from public.item_outlets o
        where o.item_id = it.id and o.outlet_id = target_outlet and not o.active) then
      raise exception 'Baris %: item % tidak aktif di outlet ini.', n, it.code;
    end if;
    if amount is null or amount <= 0 or amount >= 1e9 then
      raise exception 'Baris %: isi jumlah lebih dari nol.', n;
    end if;
    if it.id = any (seen) then
      raise exception 'Baris %: item tercatat dua kali. Gabungkan jumlahnya.', n;
    end if;
    seen := seen || it.id;
    uom_ref := coalesce(nullif(x ->> 'uom_id', '')::uuid, it.stock_uom_id);
    f := app.purchase_factor(it.id, uom_ref, today);
    if f is null then
      raise exception 'Baris %: satuan itu bukan satuan stok atau satuan beli item.', n;
    end if;
    insert into public.store_request_lines (request_id, business_id, position, item_id, uom_id, factor, qty, note)
      values (r.id, biz, n, it.id, uom_ref, f, round(amount, 4), nullif(btrim(coalesce(x ->> 'note', '')), ''));
  end loop;

  update public.store_requests s set need_date = save_store_request.need_date, note = clean_note,
    status = case when submit then 'submitted' else 'draft' end,
    submitted_at = case when submit then now() end
    where s.id = r.id;
  return r.id;
end
$$;

-- approve / reject: izin Setujui, hanya yang diajukan. cancel: pembuat (draf atau diajukan).
-- close: Purchasing menutup sisa yang tidak akan dipesan.
create function public.decide_store_request(target_request uuid, action text, reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  r public.store_requests;
  clean text := nullif(btrim(coalesce(reason, '')), '');
begin
  select * into r from public.store_requests where id = target_request for update;
  if r.id is null or not (app.has_product(r.business_id, 'purchasing_inventory')
      and app.can_access_outlet(r.business_id, r.outlet_id)) then
    raise exception 'Anda tidak punya izin untuk Store Request ini.' using errcode = '42501';
  end if;
  if action in ('approve', 'reject') then
    if not app.has_permission(r.business_id, 'approve_request') then
      raise exception 'Anda tidak punya izin menyetujui Store Request.' using errcode = '42501';
    end if;
    if r.status <> 'submitted' then
      raise exception 'Hanya Store Request yang menunggu persetujuan yang bisa diputuskan.';
    end if;
    if action = 'reject' and clean is null then
      raise exception 'Isi alasan penolakan.';
    end if;
    update public.store_requests set status = case when action = 'approve' then 'approved' else 'rejected' end,
      decided_by = auth.uid(), decided_at = now(), reason = clean where id = r.id;
  elsif action = 'cancel' then
    if r.created_by <> auth.uid() or not app.has_permission(r.business_id, 'create_request') then
      raise exception 'Hanya pembuatnya yang bisa membatalkan Store Request ini.' using errcode = '42501';
    end if;
    if r.status not in ('draft', 'submitted') then
      raise exception 'Store Request ini sudah diputuskan.';
    end if;
    update public.store_requests set status = 'cancelled' where id = r.id;
  elsif action = 'close' then
    if not app.has_permission(r.business_id, 'manage_purchasing') then
      raise exception 'Hanya Purchasing yang bisa menutup Store Request.' using errcode = '42501';
    end if;
    if r.status <> 'approved' then
      raise exception 'Hanya Store Request yang disetujui yang bisa ditutup.';
    end if;
    if clean is null then
      raise exception 'Isi alasan menutup.';
    end if;
    update public.store_requests set status = 'closed', reason = clean where id = r.id;
  else
    raise exception 'Tindakan tidak dikenal.';
  end if;
end
$$;

-- Baris SR yang disetujui dan sisa yang belum dipesan (dalam satuan stok), untuk antrean Purchasing.
create function public.open_request_lines(target_outlet uuid)
returns table (line_id uuid, request_id uuid, request_number text, need_date date, item_id uuid, uom_id uuid,
  factor numeric, qty numeric, note text, ordered_stock_qty numeric)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  perform app.purchase_outlet_business(target_outlet, 'manage_purchasing');
  return query
    select l.id, r.id, r.number, r.need_date, l.item_id, l.uom_id, l.factor, l.qty, l.note, coalesce(p.ordered, 0)
    from public.store_requests r
    join public.store_request_lines l on l.request_id = r.id
    left join lateral (
      select sum(ol.qty * ol.factor) as ordered
      from public.purchase_order_lines ol join public.purchase_orders o on o.id = ol.order_id
      where ol.request_line_id = l.id and o.status <> 'cancelled'
    ) p on true
    where r.outlet_id = target_outlet and r.status = 'approved' and coalesce(p.ordered, 0) < l.qty * l.factor
    order by r.need_date nulls last, r.created_at, l.position;
end
$$;

-- ---------------------------------------------------------------------------
-- 6) Purchase Order
-- ---------------------------------------------------------------------------

-- Baris: [{request_line_id, uom_id, qty, price}]; uom_id kosong = satuan di SR.
create function public.create_purchase_order(target_outlet uuid, target_vendor uuid, lines jsonb, need_date date, note text)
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
  insert into public.purchase_orders (business_id, outlet_id, vendor_id, number, need_date, note)
    values (biz, target_outlet, target_vendor, app.next_document(target_outlet, 'PO'),
      create_purchase_order.need_date, nullif(btrim(coalesce(create_purchase_order.note, '')), ''))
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

-- approve: pemilik. sent: Purchasing menandai sudah dikirim ke vendor. cancel: Purchasing, dengan alasan.
create function public.decide_purchase_order(target_order uuid, action text, reason text)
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
  if o.status = 'cancelled' then
    raise exception 'PO ini sudah dibatalkan.';
  end if;
  if action = 'approve' then
    if not app.has_role(o.business_id, array['owner']::public.member_role[]) then
      raise exception 'Hanya pemilik yang bisa menyetujui PO di atas batas.' using errcode = '42501';
    end if;
    if o.status <> 'pending_approval' then
      raise exception 'PO ini tidak menunggu persetujuan.';
    end if;
    update public.purchase_orders set status = 'open', approved_by = auth.uid(), approved_at = now() where id = o.id;
  elsif action = 'sent' then
    if o.status = 'pending_approval' then
      raise exception 'PO ini masih menunggu persetujuan pemilik.';
    end if;
    update public.purchase_orders set status = 'sent', sent_at = coalesce(sent_at, now()) where id = o.id;
  elsif action = 'cancel' then
    if clean is null then
      raise exception 'Isi alasan pembatalan.';
    end if;
    update public.purchase_orders set status = 'cancelled', reason = clean where id = o.id;
  else
    raise exception 'Tindakan tidak dikenal.';
  end if;
end
$$;

-- Batas nilai PO per usaha; kosong = tanpa batas. Hanya pemilik.
create function public.save_purchase_settings(target_business uuid, po_limit numeric)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not (app.has_role(target_business, array['owner']::public.member_role[])
      and app.has_product(target_business, 'purchasing_inventory')) then
    raise exception 'Hanya pemilik yang bisa mengatur batas PO.' using errcode = '42501';
  end if;
  if po_limit is not null and (po_limit <= 0 or po_limit >= 1e12) then
    raise exception 'Batas PO harus lebih dari nol, atau dikosongkan.';
  end if;
  insert into public.purchase_settings (business_id, po_limit)
    values (target_business, save_purchase_settings.po_limit)
    on conflict (business_id) do update set po_limit = excluded.po_limit, updated_at = now();
end
$$;

revoke all on app.document_counters from anon, authenticated;
revoke all on function app.purchase_outlet_business(uuid, public.permission_code), app.next_document(uuid, text)
  from public, anon, authenticated;
revoke all on function public.save_store_request(uuid, uuid, jsonb, date, text, boolean),
  public.decide_store_request(uuid, text, text), public.open_request_lines(uuid),
  public.create_purchase_order(uuid, uuid, jsonb, date, text), public.decide_purchase_order(uuid, text, text),
  public.save_purchase_settings(uuid, numeric) from public, anon;
grant execute on function public.save_store_request(uuid, uuid, jsonb, date, text, boolean),
  public.decide_store_request(uuid, text, text), public.open_request_lines(uuid),
  public.create_purchase_order(uuid, uuid, jsonb, date, text), public.decide_purchase_order(uuid, text, text),
  public.save_purchase_settings(uuid, numeric) to authenticated;
-- Dipakai aturan baca tabel, jadi pengguna masuk harus boleh menjalankannya.
revoke all on function app.can_view_requests(uuid), app.can_view_orders(uuid) from public, anon;
grant execute on function app.can_view_requests(uuid), app.can_view_orders(uuid) to authenticated;
