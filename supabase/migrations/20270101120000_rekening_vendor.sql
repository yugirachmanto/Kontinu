-- Rekening vendor dan jatuh tempo.
-- Cara bayar (bank atau petty cash) dipisah dari tempo: tempo boleh untuk keduanya, kosong = langsung.
-- Jatuh tempo invoice = yang tertulis di invoice; kalau kosong, tanggal invoice + tempo vendor saat diverifikasi.

alter table public.vendors
  drop constraint vendors_check,
  drop constraint vendors_payment_method_check,
  add column bank_name text check (btrim(bank_name) <> '' and char_length(bank_name) <= 60),
  add column bank_account text check (bank_account ~ '^[0-9]{5,34}$'),
  add column bank_holder text check (btrim(bank_holder) <> '' and char_length(bank_holder) <= 80);
update public.vendors set payment_method = 'bank' where payment_method = 'term';
alter table public.vendors add constraint vendors_payment_method_check check (payment_method in ('bank', 'petty_cash'));
grant insert (bank_name, bank_account, bank_holder), update (bank_name, bank_account, bank_holder)
  on public.vendors to authenticated;

alter table public.purchase_invoices add column due_date date;
update public.purchase_invoices i set due_date = i.invoice_date + v.term_days
  from public.vendors v where v.id = i.vendor_id and v.term_days is not null;

-- Rekening tujuan saat pembayaran dicatat, agar riwayat tidak ikut berubah bila rekening vendor diganti.
alter table public.vendor_payments add column payee text;

create function app.note_payee()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.coa_accounts a where a.id = new.account_id and a.cash_kind is not null) then
    update public.vendor_payments p
      set payee = (select nullif(concat_ws(' · ', v.bank_name, v.bank_account, v.bank_holder), '') from public.vendors v where v.id = p.vendor_id)
      where p.id = new.payment_id and p.payee is null;
  end if;
  return null;
end
$$;
revoke all on function app.note_payee() from public;
create trigger payee after insert on public.vendor_payment_sources
  for each row execute function app.note_payee();

create or replace function public.verify_invoice(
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
  due date := nullif(header ->> 'due_date', '')::date;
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
  if due is not null and (due < issued or due > issued + 365) then
    raise exception 'Jatuh tempo paling cepat tanggal invoice dan paling lama setahun sesudahnya.';
  end if;
  if due is null then
    select issued + v.term_days into due from public.vendors v where v.id = target_vendor and v.business_id = biz;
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
      tax, discount, freight, other_cost, total, file_path, status, due_date)
    values (biz, target_outlet, target_vendor, clean_number, issued, included, vat, cut, ship, extra,
      round(goods - cut + ship + extra + case when included then 0 else vat end, 2), file, 'pending_approval', due)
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
        'invoice_date', i.invoice_date, 'due_date', i.due_date, 'payable', i.payable, 'paid', app.invoice_paid(i.id)) order by i.invoice_date, i.number)
      from public.purchase_invoices i
      where i.outlet_id = target_outlet and i.status = 'verified' and i.payable > app.invoice_paid(i.id)), '[]'::jsonb),
    'vendors', coalesce((select jsonb_agg(jsonb_build_object('id', v.id, 'name', v.name,
        'credit', app.vendor_credit(target_outlet, v.id),
        'bank_name', case when payer then v.bank_name end, 'bank_account', case when payer then v.bank_account end,
        'bank_holder', case when payer then v.bank_holder end) order by v.name)
      from public.vendors v where v.business_id = biz), '[]'::jsonb),
    'accounts', case when payer then coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'name', a.name) order by a.code)
      from public.coa_accounts a
      where a.business_id = biz and a.cash_kind is not null and a.active and not a.is_header), '[]'::jsonb) else '[]'::jsonb end,
    'petty', case when payer and app.has_permission(biz, 'petty_cash')
        and exists (select 1 from public.petty_funds f where f.outlet_id = target_outlet)
      then jsonb_build_object('cash', app.petty_cash(target_outlet), 'ap', app.petty_ap(target_outlet)) end,
    'payments', coalesce((select jsonb_agg(x.j order by x.created_at desc) from (
        select p.created_at, jsonb_build_object('id', p.id, 'kind', 'payment', 'number', p.number, 'vendor_id', p.vendor_id,
          'date', p.paid_on, 'status', p.status, 'excess', p.excess, 'proof_path', p.proof_path, 'cancel_reason', p.cancel_reason, 'payee', p.payee,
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

create or replace function public.direct_purchase_view(target_outlet uuid)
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
    'vendors', case when buyer then coalesce((select jsonb_agg(jsonb_build_object('id', v.id, 'name', v.name,
        'bank_name', case when app.has_permission(biz, 'pay_vendor') then v.bank_name end,
        'bank_account', case when app.has_permission(biz, 'pay_vendor') then v.bank_account end,
        'bank_holder', case when app.has_permission(biz, 'pay_vendor') then v.bank_holder end) order by v.name)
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
