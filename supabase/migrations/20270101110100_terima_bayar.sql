-- Tahap P2c-2 (docs/instruksi-pos-v3.md, butir 24, 61-63): Terima dan Bayar (beli langsung).
--
-- Satu layar: penerimaan barang, dan bila sudah dibayar, invoice serta pembayarannya sekaligus dalam
-- satu transaksi. Stok, Moving Average, dan jurnal memakai alur GR, invoice, dan Bayar Vendor yang
-- sudah ada. Di atas batas hanya ditandai Menunggu Persetujuan; ditolak pun stok dan jurnal tetap.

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
    when 'direct_purchase' then target_role = any (array['owner', 'manager']::public.member_role[])
    else false
  end
$$;

alter table public.purchase_settings
  -- Kosong: tidak ada batas.
  add column direct_limit numeric(16, 2) check (direct_limit > 0),
  add column direct_daily_limit numeric(16, 2) check (direct_daily_limit > 0);

create table public.direct_purchases (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id),
  outlet_id uuid not null,
  receipt_id uuid not null,
  invoice_id uuid,
  payment_id uuid,
  purchase_date date not null,
  paid boolean not null,
  source text check (source in ('petty', 'bank')),
  total numeric(16, 2) not null default 0,
  reason text not null check (btrim(reason) <> '' and char_length(reason) <= 280),
  photo_path text not null check (char_length(photo_path) <= 300),
  over_limit boolean not null default false,
  status text not null default 'recorded' check (status in ('recorded', 'pending', 'approved', 'rejected')),
  decided_by uuid references auth.users (id),
  decided_at timestamptz,
  decision_reason text check (char_length(decision_reason) <= 280),
  reviewed_by uuid references auth.users (id),
  reviewed_at timestamptz,
  created_by uuid not null default auth.uid() references auth.users (id),
  created_at timestamptz not null default now(),
  unique (business_id, id),
  unique (receipt_id),
  foreign key (business_id, outlet_id) references public.outlets (business_id, id),
  foreign key (business_id, receipt_id) references public.goods_receipts (business_id, id),
  foreign key (business_id, invoice_id) references public.purchase_invoices (business_id, id),
  foreign key (business_id, payment_id) references public.vendor_payments (business_id, id)
);
create index on public.direct_purchases (outlet_id, purchase_date);

create function app.in_direct_purchase(target_business uuid, target_outlet uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(current_setting('app.direct_purchase', true), '') = target_outlet::text
    and app.has_permission(target_business, 'direct_purchase')
$$;

create function app.can_view_direct(target_business uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select app.has_product(target_business, 'purchasing_inventory')
    and (app.has_permission(target_business, 'direct_purchase') or app.has_permission(target_business, 'approve_petty_cash')
      or app.has_role(target_business, array['owner', 'manager']::public.member_role[]))
$$;

create trigger audit after insert or update or delete on public.direct_purchases for each row execute function app.write_audit();
alter table public.direct_purchases enable row level security;
revoke all on public.direct_purchases from anon, authenticated;
grant all on public.direct_purchases to service_role;
grant select on public.direct_purchases to authenticated;
create policy read on public.direct_purchases for select to authenticated
  using (app.can_view_direct(business_id) and app.can_access_outlet(business_id, outlet_id));

create or replace function app.purchase_outlet_business(target_outlet uuid, target_permission public.permission_code)
returns uuid language plpgsql stable security definer set search_path = '' as $$
declare
  biz uuid;
begin
  select business_id into biz from public.outlets where id = target_outlet;
  if biz is null or not ((app.has_permission(biz, target_permission)
        -- Di dalam Terima dan Bayar saja: penerimaan dan pembayarannya memakai izin layar itu.
        or (target_permission in ('receive_goods', 'pay_vendor') and app.in_direct_purchase(biz, target_outlet))) and app.has_product(biz, 'purchasing_inventory')
      and app.can_access_outlet(biz, target_outlet)) then
    raise exception 'Anda tidak punya izin untuk ini di outlet tersebut, atau Inventory tidak aktif.' using errcode = '42501';
  end if;
  return biz;
end
$$;

create or replace function app.petty_outlet_business(target_outlet uuid, allow_holder boolean, allow_approver boolean)
returns uuid language plpgsql stable security definer set search_path = '' as $$
declare
  biz uuid;
begin
  select business_id into biz from public.outlets where id = target_outlet;
  if biz is null or not (app.has_product(biz, 'purchasing_inventory') and app.can_access_outlet(biz, target_outlet)
      and ((allow_holder and (app.has_permission(biz, 'petty_cash') or app.in_direct_purchase(biz, target_outlet)))
        or (allow_approver and app.has_permission(biz, 'approve_petty_cash')))) then
    raise exception 'Anda tidak punya izin untuk ini di outlet tersebut, atau Inventory tidak aktif.' using errcode = '42501';
  end if;
  return biz;
end
$$;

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
  elsif parts[3] = 'direct' and cardinality(parts) = 4 then
    -- Foto nota Terima dan Bayar: diunggah sebelum GR-nya ada.
    if for_write then
      return app.has_permission(biz, 'direct_purchase') and app.has_product(biz, 'purchasing_inventory');
    end if;
    return app.can_view_direct(biz) or app.can_view_receipts(biz) or app.can_view_invoices(biz);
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

create or replace function public.submit_goods_receipt(target_receipt uuid)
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
    elsif app.in_direct_purchase(r.business_id, r.outlet_id) then
      -- Harga nota sudah diketahui saat itu juga; belanja pasar tanpa faktur pajak.
      cost := l.total_price / stock_qty;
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

-- header: {vendor_id, reason, photo_path, invoice_number, paid, source: petty|bank, account_id, proof_path}
-- lines: [{item_id, uom_id, qty, total_price}] dengan total sesuai nota.
create function public.direct_purchase(target_outlet uuid, header jsonb, lines jsonb, confirm_duplicate boolean)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  biz uuid := app.purchase_outlet_business(target_outlet, 'direct_purchase');
  today date := app.business_date_now(target_outlet);
  vendor uuid := nullif(header ->> 'vendor_id', '')::uuid;
  why text := nullif(btrim(coalesce(header ->> 'reason', '')), '');
  photo text := nullif(header ->> 'photo_path', '');
  already boolean := coalesce((header ->> 'paid')::boolean, false);
  origin text := nullif(header ->> 'source', '');
  account uuid := nullif(header ->> 'account_id', '')::uuid;
  x jsonb;
  clean jsonb := '[]';
  n integer := 0;
  amount numeric;
  price numeric;
  gr public.goods_receipts;
  receipt uuid;
  new_id uuid;
  sum_total numeric;
  goods numeric;
  invoice uuid;
  payment uuid;
  payable numeric;
  per numeric;
  daily numeric;
  spent numeric;
  over boolean := false;
begin
  if why is null or char_length(why) > 280 then
    raise exception 'Isi alasan belanja.';
  end if;
  if photo is null or photo not like biz || '/' || target_outlet || '/direct/%'
      or not exists (select 1 from storage.objects s where s.bucket_id = 'purchase-docs' and s.name = photo) then
    raise exception 'Unggah foto nota dulu.';
  end if;
  if already then
    if origin is null or origin not in ('petty', 'bank') then
      raise exception 'Pilih sumber pembayaran.';
    end if;
    if origin = 'bank' then
      if not app.has_permission(biz, 'pay_vendor') then
        raise exception 'Membayar dari bank perlu izin Bayar Vendor.' using errcode = '42501';
      end if;
      if account is null or not app.bank_account(biz, account) then
        raise exception 'Pilih rekening bank atau e-wallet.';
      end if;
    end if;
  else
    origin := null;
  end if;
  if jsonb_typeof(lines) is distinct from 'array' or jsonb_array_length(lines) not between 1 and 200 then
    raise exception 'Isi 1 sampai 200 barang.';
  end if;
  for x in select * from jsonb_array_elements(lines) loop
    n := n + 1;
    amount := round(nullif(x ->> 'qty', '')::numeric, 4);
    price := round(nullif(x ->> 'total_price', '')::numeric, 2);
    if amount is null or amount <= 0 or price is null or price <= 0 then
      raise exception 'Baris %: isi jumlah dan total harga lebih dari nol.', n;
    end if;
    clean := clean || jsonb_build_object('item_id', x ->> 'item_id', 'uom_id', x ->> 'uom_id', 'qty', amount, 'total_price', price);
  end loop;

  perform set_config('app.direct_purchase', target_outlet::text, true);
  -- Dipanggil sekali lalu dibaca: fungsi volatile di WHERE akan dijalankan per baris tabel.
  receipt := public.save_goods_receipt(target_outlet, null, null, vendor, why, null, clean);
  select * into gr from public.goods_receipts where id = receipt;
  insert into public.goods_receipt_photos (receipt_id, business_id, kind, path) values (gr.id, biz, 'nota', photo);
  perform public.submit_goods_receipt(gr.id);
  select round(sum(l.total_price), 2) into sum_total from public.goods_receipt_lines l where l.receipt_id = gr.id;

  if already then
    -- Submit sudah mengunci outlet, jadi total hari ini tidak bisa dihitung bersamaan.
    select s.direct_limit, s.direct_daily_limit into per, daily from public.purchase_settings s where s.business_id = biz;
    select coalesce(sum(d.total), 0) into spent from public.direct_purchases d
      join public.goods_receipts r on r.id = d.receipt_id and r.status = 'submitted'
      where d.outlet_id = target_outlet and d.purchase_date = today and d.paid;
    over := coalesce(sum_total > per, false) or coalesce(spent + sum_total > daily, false);

    select sum(l.qty * trunc(l.total_price / l.qty, 2)) into goods from public.goods_receipt_lines l where l.receipt_id = gr.id;
    -- Harga per satuan dibulatkan ke bawah; sisa sennya masuk biaya lain supaya totalnya persis nota.
    insert into public.purchase_invoices (business_id, outlet_id, vendor_id, number, invoice_date, other_cost, total, file_path, status)
      values (biz, target_outlet, gr.vendor_id,
        left(coalesce(nullif(btrim(coalesce(header ->> 'invoice_number', '')), ''), gr.number), 60), today,
        round(sum_total - goods, 2), sum_total, photo, 'pending_approval')
      returning id into invoice;
    insert into public.purchase_invoice_lines (invoice_id, business_id, receipt_line_id, billed_qty, accepted_qty, price, net_unit_cost, over_tolerance)
      select invoice, biz, l.id, l.qty, l.qty, trunc(l.total_price / l.qty, 2), l.unit_cost, false
      from public.goods_receipt_lines l where l.receipt_id = gr.id order by l.position;
    perform app.apply_invoice(invoice);
    select i.payable into payable from public.purchase_invoices i where i.id = invoice;
    payment := public.pay_vendor(target_outlet, gr.vendor_id,
      jsonb_build_object('paid_on', today, 'proof_path', header ->> 'proof_path', 'note', 'Terima dan Bayar ' || gr.number),
      jsonb_build_array(case when origin = 'petty' then jsonb_build_object('petty', true, 'amount', payable)
        else jsonb_build_object('account_id', account, 'amount', payable) end),
      jsonb_build_array(jsonb_build_object('invoice_id', invoice, 'amount', payable)),
      confirm_duplicate);
  end if;
  perform set_config('app.direct_purchase', '', true);

  insert into public.direct_purchases (business_id, outlet_id, receipt_id, invoice_id, payment_id, purchase_date, paid, source,
      total, reason, photo_path, over_limit, status)
    values (biz, target_outlet, gr.id, invoice, payment, today, already, origin, sum_total, why, photo, over,
      case when over then 'pending' else 'recorded' end)
    returning id into new_id;
  return new_id;
end
$$;

-- Hanya menandai: stok dan jurnal tidak berubah (butir 62).
create function public.decide_direct_purchase(target_purchase uuid, approve boolean, reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  d public.direct_purchases;
  clean text := nullif(btrim(coalesce(reason, '')), '');
begin
  select * into d from public.direct_purchases where id = target_purchase for update;
  if d.id is null or not (app.has_product(d.business_id, 'purchasing_inventory') and app.can_access_outlet(d.business_id, d.outlet_id)
      and app.has_permission(d.business_id, 'approve_petty_cash')) then
    raise exception 'Anda tidak punya izin menyetujui pembelian ini.' using errcode = '42501';
  end if;
  if d.status <> 'pending' then
    raise exception 'Pembelian ini tidak menunggu persetujuan.';
  end if;
  if d.created_by = auth.uid() and not app.has_permission(d.business_id, 'approve_own_petty_cash') then
    raise exception 'Anda tidak bisa menyetujui catatan Anda sendiri.' using errcode = '42501';
  end if;
  if not approve and clean is null then
    raise exception 'Isi alasan penolakan.';
  end if;
  update public.direct_purchases set status = case when approve then 'approved' else 'rejected' end,
    decided_by = auth.uid(), decided_at = now(), decision_reason = clean where id = d.id;
end
$$;

-- Tinjauan sesudahnya oleh Manager atau pemilik (butir 24).
create function public.review_direct_purchase(target_purchase uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  d public.direct_purchases;
begin
  select * into d from public.direct_purchases where id = target_purchase for update;
  if d.id is null or not (app.has_product(d.business_id, 'purchasing_inventory') and app.can_access_outlet(d.business_id, d.outlet_id)
      and app.has_role(d.business_id, array['owner', 'manager']::public.member_role[])) then
    raise exception 'Hanya Manager atau pemilik yang bisa meninjau.' using errcode = '42501';
  end if;
  if d.reviewed_at is not null then
    raise exception 'Pembelian ini sudah ditinjau.';
  end if;
  if d.created_by = auth.uid() and not app.has_role(d.business_id, array['owner']::public.member_role[]) then
    raise exception 'Anda tidak bisa meninjau catatan Anda sendiri.' using errcode = '42501';
  end if;
  update public.direct_purchases set reviewed_by = auth.uid(), reviewed_at = now() where id = d.id;
end
$$;

create function public.save_direct_limits(target_business uuid, per_purchase numeric, per_day numeric)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not (app.has_role(target_business, array['owner']::public.member_role[])
      and app.has_product(target_business, 'purchasing_inventory')) then
    raise exception 'Hanya pemilik yang bisa mengatur batas.' using errcode = '42501';
  end if;
  if coalesce(per_purchase <= 0 or per_purchase >= 1e12, false) or coalesce(per_day <= 0 or per_day >= 1e12, false) then
    raise exception 'Batas harus lebih dari nol, atau dikosongkan.';
  end if;
  insert into public.purchase_settings (business_id, direct_limit, direct_daily_limit)
    values (target_business, per_purchase, per_day)
    on conflict (business_id) do update set direct_limit = excluded.direct_limit,
      direct_daily_limit = excluded.direct_daily_limit, updated_at = now();
end
$$;

create function public.direct_purchase_view(target_outlet uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  biz uuid;
  today date;
  buyer boolean;
  s public.purchase_settings;
begin
  select business_id into biz from public.outlets where id = target_outlet;
  if biz is null or not (app.can_view_direct(biz) and app.can_access_outlet(biz, target_outlet)) then
    raise exception 'Anda tidak punya izin untuk ini di outlet tersebut, atau Inventory tidak aktif.' using errcode = '42501';
  end if;
  today := app.business_date_now(target_outlet);
  buyer := app.has_permission(biz, 'direct_purchase');
  select * into s from public.purchase_settings where business_id = biz;
  return jsonb_build_object(
    'today', today,
    'can', jsonb_build_object('buy', buyer, 'bank', buyer and app.has_permission(biz, 'pay_vendor'),
      'approve', app.has_permission(biz, 'approve_petty_cash'), 'own', app.has_permission(biz, 'approve_own_petty_cash'),
      'review', app.has_role(biz, array['owner', 'manager']::public.member_role[]),
      'owner', app.has_role(biz, array['owner']::public.member_role[])),
    'limit', s.direct_limit, 'daily_limit', s.direct_daily_limit,
    'vendors', case when buyer then coalesce((select jsonb_agg(jsonb_build_object('id', v.id, 'name', v.name) order by v.name)
      from public.vendors v where v.business_id = biz and v.active), '[]'::jsonb) else '[]'::jsonb end,
    'bank_accounts', case when buyer and app.has_permission(biz, 'pay_vendor') then coalesce((
        select jsonb_agg(jsonb_build_object('id', a.id, 'name', a.name) order by a.code)
        from public.coa_accounts a where a.business_id = biz and a.cash_kind is not null and a.active and not a.is_header
          and a.id is distinct from app.coa_account(biz, 'petty_cash')), '[]'::jsonb) else '[]'::jsonb end,
    'rows', coalesce((select jsonb_agg(x.j order by x.at desc) from (
        select d.created_at as at, jsonb_build_object('id', d.id, 'number', r.number, 'receipt_id', r.id, 'date', d.purchase_date,
          'vendor', v.name, 'total', d.total, 'paid', d.paid, 'source', d.source, 'status', d.status, 'reason', d.reason,
          'photo_path', d.photo_path, 'over', d.over_limit, 'cancelled', r.status = 'cancelled',
          'by', app.person_name(d.created_by), 'mine', d.created_by = auth.uid(),
          'decided_by', app.person_name(d.decided_by), 'decision_reason', d.decision_reason,
          'reviewed_by', app.person_name(d.reviewed_by)) as j
        from public.direct_purchases d
        join public.goods_receipts r on r.id = d.receipt_id
        join public.vendors v on v.id = r.vendor_id
        where d.outlet_id = target_outlet
        -- Yang masih perlu tindakan tidak boleh terpotong batas 200.
        order by d.status = 'pending' or (d.reviewed_at is null and r.status <> 'cancelled') desc, d.created_at desc limit 200) x), '[]'::jsonb));
end
$$;

-- Laporan Pengecualian Pembelian (butir 63): transaksi di atas batas per outlet dan per staf. GR yang
-- dibatalkan tidak dihitung.
create function public.direct_purchase_report(target_business uuid, month date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  first date := date_trunc('month', month)::date;
begin
  if not (app.has_role(target_business, array['owner']::public.member_role[])
      and app.has_product(target_business, 'purchasing_inventory')) then
    raise exception 'Hanya pemilik yang bisa membaca laporan ini.' using errcode = '42501';
  end if;
  return coalesce((select jsonb_agg(x.j order by x.outlet, x.person) from (
      select o.name as outlet, app.person_name(d.created_by) as person, jsonb_build_object(
        'outlet', o.name, 'by', app.person_name(d.created_by), 'count', count(*), 'total', sum(d.total),
        'approved', count(*) filter (where d.status = 'approved'), 'rejected', count(*) filter (where d.status = 'rejected'),
        'rejected_total', coalesce(sum(d.total) filter (where d.status = 'rejected'), 0),
        'pending', count(*) filter (where d.status = 'pending')) as j
      from public.direct_purchases d
      join public.outlets o on o.id = d.outlet_id
      join public.goods_receipts r on r.id = d.receipt_id and r.status = 'submitted'
      where d.business_id = target_business and d.over_limit and d.purchase_date >= first
        and d.purchase_date < first + interval '1 month'
      group by o.name, d.created_by) x), '[]'::jsonb);
end
$$;

revoke all on function app.in_direct_purchase(uuid, uuid), app.can_view_direct(uuid) from public, anon;
revoke all on function app.in_direct_purchase(uuid, uuid) from authenticated;
-- Dipakai aturan baca tabel.
grant execute on function app.can_view_direct(uuid) to authenticated;
revoke all on function public.direct_purchase(uuid, jsonb, jsonb, boolean), public.decide_direct_purchase(uuid, boolean, text),
  public.review_direct_purchase(uuid), public.save_direct_limits(uuid, numeric, numeric), public.direct_purchase_view(uuid),
  public.direct_purchase_report(uuid, date) from public, anon;
grant execute on function public.direct_purchase(uuid, jsonb, jsonb, boolean), public.decide_direct_purchase(uuid, boolean, text),
  public.review_direct_purchase(uuid), public.save_direct_limits(uuid, numeric, numeric), public.direct_purchase_view(uuid),
  public.direct_purchase_report(uuid, date) to authenticated;
