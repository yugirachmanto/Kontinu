-- Tahap P2c-1 (docs/instruksi-pos-v3.md, butir 16-17 dan 64-67): jurnal GR, invoice, dan selisih harga,
-- tanggal dokumen dan tanggal posting, dan GR Susulan.
--
-- Jurnal dipasang lewat pemicu pada perubahan status GR dan invoice, supaya fungsi P2a tidak disalin.
-- Jurnal dibuat juga untuk usaha tanpa Accounting; hanya tidak terlihat (app.can_view_ledger).
-- journals.journal_date = tanggal posting; journals.document_date = tanggal dokumen.

-- ---------------------------------------------------------------------------
-- 1) Jurnal: tanggal dokumen dan asalnya
-- ---------------------------------------------------------------------------

alter table public.journals
  add column document_date date,
  add column ref_kind text check (ref_kind in ('goods_receipt', 'purchase_invoice', 'vendor_payment', 'vendor_refund')),
  add column ref_id uuid,
  add column reverses uuid;
create index on public.journals (business_id, ref_kind, ref_id) where ref_id is not null;

alter table public.journals drop constraint journals_source_check;
alter table public.journals add constraint journals_source_check
  check (source in ('manual', 'reclass', 'settlement', 'reversal', 'adjusting', 'allocation', 'purchase', 'payment'));

-- Diisi dari pengaturan transaksi, supaya pencatat jurnal yang sama dipakai.
create function app.stamp_journal()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.document_date := nullif(current_setting('app.journal_document_date', true), '')::date;
  new.ref_kind := nullif(current_setting('app.journal_ref_kind', true), '');
  new.ref_id := nullif(current_setting('app.journal_ref_id', true), '')::uuid;
  new.reverses := nullif(current_setting('app.journal_reverses', true), '')::uuid;
  return new;
end
$$;
create trigger stamp before insert on public.journals for each row execute function app.stamp_journal();

-- ---------------------------------------------------------------------------
-- 2) Akun yang dipakai jurnal pembelian
-- ---------------------------------------------------------------------------

insert into app.coa_template (code, name, parent_code, account_type, normal_balance, is_header, is_postable, is_contra, system_role, system_product)
  values ('1.4.03.005', 'Vendor Overpayment', '1.4.03.000', 'asset', 'debit', false, true, false, 'vendor_overpayment', 'purchasing_inventory');

-- Akun untuk satu peran; dibuat bila usaha lama belum memilikinya (butir 17).
create function app.purchase_account(target_business uuid, target_role text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  found uuid;
  t app.coa_template;
  parent public.coa_accounts;
  layout text;
  was_seed text;
  was_apply text;
begin
  found := app.coa_account(target_business, target_role);
  if found is not null then
    return found;
  end if;
  select * into t from app.coa_template where system_role = target_role;
  if t.code is null then
    raise exception 'Peran akun % tidak dikenal.', target_role;
  end if;
  perform app.seed_coa(target_business);
  perform app.ensure_system_accounts(target_business);
  found := app.coa_account(target_business, target_role);
  if found is not null then
    return found;
  end if;

  select coa_layout into layout from public.businesses where id = target_business;
  select id into found from public.coa_accounts
    where business_id = target_business and template_code = t.code and not is_header;
  if found is null then
    select * into parent from public.coa_accounts
      where business_id = target_business
        and template_code = case when layout = 'compact' then substr(t.code, 1, 3) || '.00.000' else t.parent_code end;
    if parent.id is null then
      raise exception 'Kelompok akun untuk % tidak ada di Bagan Akun.', t.name;
    end if;
    was_seed := coalesce(current_setting('app.coa_seed', true), '');
    was_apply := coalesce(current_setting('app.coa_apply', true), '');
    perform set_config('app.coa_seed', 'on', true);
    perform set_config('app.coa_apply', 'on', true);
    if layout = 'compact' then
      perform app.coa_make_header(parent.id, false);
    end if;
    insert into public.coa_accounts (business_id, code, name, parent_id, account_type, normal_balance, is_header, is_contra, template_code, level)
      values (target_business, t.code, t.name, parent.id, t.account_type, t.normal_balance, false, t.is_contra, t.code,
        case when layout = 'compact' then 3 end)
      on conflict (business_id, code) do nothing;
    perform set_config('app.coa_seed', was_seed, true);
    perform set_config('app.coa_apply', was_apply, true);
    select id into found from public.coa_accounts where business_id = target_business and template_code = t.code;
  end if;
  insert into public.coa_roles (business_id, role, account_id) values (target_business, target_role, found)
    on conflict (business_id, role) do nothing;
  return found;
end
$$;

-- Akun debit saat barang diterima: persediaan, atau beban untuk yang langsung dibebankan.
create function app.item_purchase_account(target_item uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  i record;
begin
  select it.business_id, it.inventory_account_id as own_account, c.inventory_account_id, c.expense_account_id, c.cost_treatment
    into i from public.items it join public.item_categories c on c.id = it.category_id where it.id = target_item;
  if i.cost_treatment = 'expense' then
    return coalesce(i.expense_account_id, app.purchase_account(i.business_id, 'cogs_food'));
  end if;
  return coalesce(i.own_account, i.inventory_account_id, app.purchase_account(i.business_id, 'inv_other'));
end
$$;

-- ---------------------------------------------------------------------------
-- 3) Mencatat dan membalik jurnal sistem
-- ---------------------------------------------------------------------------

-- Bulan tanggal dokumen sudah Final: diposting tanggal 1 bulan terbuka berikutnya (butir 64).
create function app.open_posting_date(target_business uuid, document date)
returns date language plpgsql stable security definer set search_path = '' as $$
declare
  d date := least(document, app.today());
begin
  while app.period_locked(target_business, d) loop
    d := (date_trunc('month', d) + interval '1 month')::date;
  end loop;
  return least(d, app.today());
end
$$;

-- entries: [{a: akun, v: nilai; positif debit, negatif kredit}]. Digabung per akun.
create function app.post_system_journal(target_business uuid, target_unit uuid, journal_source text, document date,
  journal_memo text, entries jsonb, ref_kind text, ref_id uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  lines jsonb;
  j uuid;
begin
  select jsonb_agg(jsonb_build_object('account_id', a, 'unit_id', target_unit,
      'debit', greatest(v, 0), 'credit', greatest(-v, 0)) order by v desc, a)
    into lines
    from (select (e ->> 'a')::uuid as a, round(sum((e ->> 'v')::numeric), 2) as v
          from jsonb_array_elements(entries) e group by 1) s
    where v <> 0;
  if lines is null then
    return null;
  end if;
  perform set_config('app.journal_source', journal_source, true);
  perform set_config('app.journal_document_date', document::text, true);
  perform set_config('app.journal_ref_kind', ref_kind, true);
  perform set_config('app.journal_ref_id', ref_id::text, true);
  j := app.post_journal_core(target_business, app.open_posting_date(target_business, document), left(journal_memo, 280), lines);
  perform set_config('app.journal_source', '', true);
  perform set_config('app.journal_document_date', '', true);
  perform set_config('app.journal_ref_kind', '', true);
  perform set_config('app.journal_ref_id', '', true);
  return j;
end
$$;

-- Membalik semua jurnal satu dokumen yang belum dibalik.
create function app.reverse_system_journals(target_kind text, target_ref uuid, document date, journal_memo text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  j public.journals;
begin
  for j in
    select * from public.journals o
    where o.ref_kind = target_kind and o.ref_id = target_ref and o.reverses is null
      and not exists (select 1 from public.journals r where r.business_id = o.business_id and r.reverses = o.id)
    order by o.created_at
  loop
    perform set_config('app.journal_source', 'reversal', true);
    perform set_config('app.journal_document_date', document::text, true);
    perform set_config('app.journal_ref_kind', target_kind, true);
    perform set_config('app.journal_ref_id', target_ref::text, true);
    perform set_config('app.journal_reverses', j.id::text, true);
    perform app.post_journal_core(j.business_id, app.open_posting_date(j.business_id, document), left(journal_memo, 280), (
      select jsonb_agg(jsonb_build_object('account_id', l.account_id, 'unit_id', l.unit_id, 'debit', l.credit, 'credit', l.debit))
      from public.journal_lines l where l.journal_id = j.id and not l.auto));
    perform set_config('app.journal_source', '', true);
    perform set_config('app.journal_document_date', '', true);
    perform set_config('app.journal_ref_kind', '', true);
    perform set_config('app.journal_ref_id', '', true);
    perform set_config('app.journal_reverses', '', true);
  end loop;
end
$$;

-- ---------------------------------------------------------------------------
-- 4) GR: tanggal dokumen dan GR Susulan (butir 65-66)
-- ---------------------------------------------------------------------------

alter table public.goods_receipts
  -- Kosong di draf = hari dicatat.
  add column document_date date,
  add column late_reason text check (char_length(late_reason) <= 280);
alter table public.goods_receipt_lines
  -- Opname yang sudah menghitung barang ini sesudah tanggal dokumen GR.
  add column late_count_id uuid references public.stock_counts (id);

create function public.set_receipt_date(target_receipt uuid, document_date date, late_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  r public.goods_receipts;
begin
  select * into r from public.goods_receipts where id = target_receipt for update;
  if r.id is null or r.created_by <> auth.uid() or r.status <> 'draft' then
    raise exception 'Tanggal hanya bisa diubah di draf GR milik Anda.' using errcode = '42501';
  end if;
  perform app.purchase_outlet_business(r.outlet_id, 'receive_goods');
  if document_date is not null and (document_date > app.business_date_now(r.outlet_id) or document_date < date '2000-01-01') then
    raise exception 'Tanggal penerimaan tidak boleh lewat dari hari ini.';
  end if;
  update public.goods_receipts g set document_date = set_receipt_date.document_date,
    late_reason = nullif(btrim(coalesce(set_receipt_date.late_reason, '')), '')
    where g.id = r.id;
end
$$;

alter table public.stock_movements drop constraint stock_movements_kind_check;
alter table public.stock_movements add constraint stock_movements_kind_check
  check (kind in ('opening', 'in', 'usage', 'count', 'receipt', 'receipt_void', 'revalue', 'receipt_late', 'late_correction'));

-- Sama dengan versi P2a (20261231160000), ditambah: GR bertanggal mundur yang barangnya sudah dihitung
-- opname menjadi receipt_late, dan Koreksi GR Susulan tidak mengubah harga.
create or replace function app.price_movement()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  bal numeric := app.stock_balance(new.outlet_id, new.item_id);
  prev numeric := app.item_cost(new.outlet_id, new.item_id, new.occurred_on);
  rest numeric;
  earlier record;
  document date;
  counted uuid;
begin
  new.avg_after := null;
  if new.kind = 'receipt' then
    select r.document_date into document from public.goods_receipts r where r.id = new.ref_id;
    if document < new.occurred_on then
      select c.id into counted from public.stock_counts c
        join public.stock_count_lines l on l.count_id = c.id
        where c.outlet_id = new.outlet_id and l.item_id = new.item_id and c.status = 'approved' and c.count_date >= document
        order by c.count_date desc, c.decided_at desc limit 1;
    end if;
    if counted is not null then
      new.kind := 'receipt_late';
      update public.goods_receipt_lines g set late_count_id = counted where g.receipt_id = new.ref_id and g.item_id = new.item_id;
    end if;
  end if;

  if new.kind = 'receipt' then
    new.avg_after := case when bal <= 0 or prev is null then new.unit_cost
      else (bal * prev + new.qty * new.unit_cost) / (bal + new.qty) end;
  elsif new.kind = 'receipt_void' then
    rest := bal + new.qty;
    if rest > 0 and prev is not null then
      new.avg_after := greatest((bal * prev + new.qty * new.unit_cost) / rest, 0);
    else
      select m.unit_cost, m.seq into earlier from public.stock_movements m
        join public.goods_receipts r on r.id = m.ref_id
        where m.outlet_id = new.outlet_id and m.item_id = new.item_id and m.kind = 'receipt'
          and m.ref_id <> new.ref_id and r.status = 'submitted' and m.unit_cost > 0
          and m.seq > (select min(x.seq) from public.stock_movements x
                       where x.ref_id = new.ref_id and x.kind = 'receipt' and x.item_id = new.item_id)
        order by m.seq desc limit 1;
      if earlier.seq is not null then
        new.avg_after := earlier.unit_cost;
      else
        select m.avg_after into new.avg_after from public.stock_movements m
          where m.outlet_id = new.outlet_id and m.item_id = new.item_id and m.avg_after is not null
            and m.seq < (select min(x.seq) from public.stock_movements x
                         where x.ref_id = new.ref_id and x.kind = 'receipt' and x.item_id = new.item_id)
          order by m.seq desc limit 1;
      end if;
    end if;
  elsif new.kind = 'revalue' then
    new.avg_after := case when bal > 0 then greatest(coalesce(prev, 0) + coalesce(new.amount, 0) / bal, 0) else prev end;
  elsif new.kind = 'opening' and new.unit_cost is not null then
    new.avg_after := new.unit_cost;
  elsif new.kind not in ('receipt_late', 'late_correction') then
    new.unit_cost := prev;
  end if;
  return new;
end
$$;

create function app.late_correction()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.stock_movements (business_id, outlet_id, item_id, kind, qty, occurred_on, ref_id, unit_cost, note)
    values (new.business_id, new.outlet_id, new.item_id, 'late_correction', -new.qty, new.occurred_on, new.ref_id, new.unit_cost,
      'Sudah terhitung di opname ' || (select to_char(c.count_date, 'DD-MM-YYYY') from public.goods_receipt_lines g
        join public.stock_counts c on c.id = g.late_count_id
        where g.receipt_id = new.ref_id and g.item_id = new.item_id limit 1));
  return null;
end
$$;
create trigger late_correction after insert on public.stock_movements
  for each row when (new.kind = 'receipt_late') execute function app.late_correction();

-- Kartu stok: sama dengan 20261231160000, baris GR Susulan juga membawa nomor GR.
create or replace function public.stock_card(target_outlet uuid, target_item uuid)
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
          'average', case when costs then
            case when m.kind = 'receipt_void' then coalesce(m.avg_after, app.item_unit_price(target_item, m.occurred_on))
              else coalesce(m.avg_after, m.unit_cost) end
          end,
          'source', coalesce(g.number, i.number)) as row
      from public.stock_movements m
      left join public.goods_receipts g on g.id = m.ref_id and m.kind in ('receipt', 'receipt_void', 'receipt_late', 'late_correction')
      left join public.purchase_invoices i on i.id = m.ref_id and m.kind = 'revalue'
      where m.outlet_id = target_outlet and m.item_id = target_item
      order by m.seq desc limit 300
    ) s), '[]'::jsonb);
end
$$;

create function app.journal_receipt(target_receipt uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  r public.goods_receipts;
  unit uuid;
  l record;
  value numeric;
  total numeric := 0;
  account uuid;
  entries jsonb := '[]';
  late jsonb := '[]';
  late_total numeric := 0;
  outlet_code text;
begin
  select * into r from public.goods_receipts where id = target_receipt;
  select id into unit from public.ledger_units where outlet_id = r.outlet_id;
  for l in select * from public.goods_receipt_lines where receipt_id = r.id order by position loop
    value := round(l.qty * l.factor * coalesce(l.unit_cost, 0), 2);
    continue when value = 0;
    account := app.item_purchase_account(l.item_id);
    entries := entries || jsonb_build_object('a', account, 'v', value);
    total := total + value;
    if l.late_count_id is not null then
      late := late || jsonb_build_object('a', account, 'v', -value);
      late_total := late_total + value;
    end if;
  end loop;
  if total = 0 then
    return;
  end if;
  entries := entries || jsonb_build_object('a', app.purchase_account(r.business_id, 'grni'), 'v', -total);
  perform app.post_system_journal(r.business_id, unit, 'purchase', coalesce(r.document_date, r.received_on),
    'Penerimaan ' || r.number, entries, 'goods_receipt', r.id);
  if late_total > 0 then
    late := late || jsonb_build_object('a', app.purchase_account(r.business_id, 'inventory_variance'), 'v', late_total);
    perform app.post_system_journal(r.business_id, unit, 'purchase', coalesce(r.document_date, r.received_on),
      'Koreksi GR Susulan ' || r.number, late, 'goods_receipt', r.id);
  end if;
end
$$;

create function app.before_receipt_status()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if old.status = 'draft' and new.status = 'submitted' then
    new.document_date := coalesce(new.document_date, new.received_on);
    if new.late_reason is null and exists (
        select 1 from public.goods_receipt_lines g where g.receipt_id = new.id and g.late_count_id is not null) then
      raise exception 'Ada barang yang sudah dihitung opname sesudah tanggal itu. Isi alasan GR Susulan.';
    end if;
  end if;
  return new;
end
$$;
create trigger before_status before update of status on public.goods_receipts
  for each row execute function app.before_receipt_status();

create function app.after_receipt_status()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if old.status = 'draft' and new.status = 'submitted' then
    perform app.journal_receipt(new.id);
  elsif old.status = 'submitted' and new.status = 'cancelled' then
    perform app.reverse_system_journals('goods_receipt', new.id, app.business_date_now(new.outlet_id), 'Batal ' || new.number);
  end if;
  return null;
end
$$;
create trigger journal after update of status on public.goods_receipts
  for each row execute function app.after_receipt_status();

-- ---------------------------------------------------------------------------
-- 5) Invoice: hutang dan selisih harga
-- ---------------------------------------------------------------------------

alter table public.purchase_invoices
  -- Yang dibayar ke vendor: bagian jumlah yang diakui (butir 43).
  add column payable numeric(16, 2) not null default 0;
alter table public.purchase_invoice_lines
  -- Nilai Barang Diterima Belum Ditagih yang dipindahkan baris ini.
  add column grni_amount numeric(18, 2) not null default 0;

-- Sama dengan versi P2a; baris GR Susulan: seluruh selisih ke Selisih Persediaan, stok tidak dinilai ulang.
create or replace function app.apply_invoice(target_invoice uuid)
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
    select il.id, il.accepted_qty, il.net_unit_cost, g.item_id, g.qty, g.factor, g.unit_cost, g.receipt_id, g.late_count_id
    from public.purchase_invoice_lines il join public.goods_receipt_lines g on g.id = il.receipt_line_id
    where il.invoice_id = v.id order by g.receipt_id, g.position
  loop
    continue when l.accepted_qty = 0 or app.item_expensed(l.item_id);
    gr_qty := l.qty * l.factor;
    diff := round((l.net_unit_cost - coalesce(l.unit_cost, 0)) * l.accepted_qty * l.factor, 2);
    share := case when l.late_count_id is null
      then greatest(least(app.stock_balance(v.outlet_id, l.item_id), gr_qty), 0) / gr_qty else 0 end;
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

-- Dr Barang Diterima Belum Ditagih, PPN Masukan, selisih harga; Cr Hutang Usaha.
create function app.journal_invoice(target_invoice uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v public.purchase_invoices;
  unit uuid;
  l record;
  goods numeric;
  count_lines integer;
  share numeric;
  gross numeric;
  vat_part numeric;
  relieved numeric;
  owed numeric := 0;
  vat_total numeric := 0;
  grni_total numeric := 0;
  stock_total numeric := 0;
  late_total numeric := 0;
  spent_total numeric := 0;
  entries jsonb := '[]';
  separate boolean;
begin
  select * into v from public.purchase_invoices where id = target_invoice;
  select id into unit from public.ledger_units where outlet_id = v.outlet_id;
  separate := app.input_vat_rate(v.outlet_id) > 0;
  select sum(billed_qty * price), count(*) into goods, count_lines from public.purchase_invoice_lines where invoice_id = v.id;
  for l in
    select il.*, g.item_id, g.qty as gr_qty, g.factor, g.unit_cost as gr_cost, g.late_count_id
    from public.purchase_invoice_lines il join public.goods_receipt_lines g on g.id = il.receipt_line_id
    where il.invoice_id = v.id order by g.receipt_id, g.position
  loop
    continue when l.accepted_qty = 0;
    share := case when goods > 0 then l.billed_qty * l.price / goods else 1.0 / count_lines end;
    gross := l.billed_qty * l.price + (v.freight + v.other_cost - v.discount) * share
      + case when v.prices_include_tax then 0 else v.tax * share end;
    gross := greatest(gross, 0) * l.accepted_qty / l.billed_qty;
    vat_part := case when separate then least(v.tax * share * l.accepted_qty / l.billed_qty, gross) else 0 end;
    -- Baris GR yang habis ditagih memindahkan sisa nilainya, supaya tidak tertinggal selisih pembulatan.
    -- Hanya invoice terverifikasi sampai invoice ini; yang masih menunggu belum memindahkan apa pun.
    if (select sum(o.accepted_qty) from public.purchase_invoice_lines o join public.purchase_invoices i on i.id = o.invoice_id
        where o.receipt_line_id = l.receipt_line_id and i.status = 'verified' and i.verified_at <= v.verified_at) >= l.gr_qty then
      relieved := round(l.gr_qty * l.factor * coalesce(l.gr_cost, 0), 2) - coalesce((
        select sum(o.grni_amount) from public.purchase_invoice_lines o join public.purchase_invoices i on i.id = o.invoice_id
        where o.receipt_line_id = l.receipt_line_id and i.status = 'verified' and i.id <> v.id
          and i.verified_at <= v.verified_at), 0);
    else
      relieved := round(l.accepted_qty * l.factor * coalesce(l.gr_cost, 0), 2);
    end if;
    update public.purchase_invoice_lines set grni_amount = relieved where id = l.id;
    owed := owed + gross;
    vat_total := vat_total + vat_part;
    grni_total := grni_total + relieved;
    if app.item_expensed(l.item_id) then
      entries := entries || jsonb_build_object('a', app.item_purchase_account(l.item_id), 'v', round(gross - vat_part, 2) - relieved);
      spent_total := spent_total + round(gross - vat_part, 2) - relieved;
    elsif l.late_count_id is not null then
      late_total := late_total + l.to_variance;
    elsif l.to_stock <> 0 then
      entries := entries || jsonb_build_object('a', app.item_purchase_account(l.item_id), 'v', l.to_stock);
      stock_total := stock_total + l.to_stock;
    end if;
  end loop;
  owed := round(owed, 2);
  vat_total := round(vat_total, 2);
  update public.purchase_invoices set payable = owed where id = v.id;

  if grni_total <> 0 then
    entries := entries || jsonb_build_object('a', app.purchase_account(v.business_id, 'grni'), 'v', grni_total);
  end if;
  if owed <> 0 then
    entries := entries || jsonb_build_object('a', app.purchase_account(v.business_id, 'ap_trade'), 'v', -owed);
  end if;
  if vat_total <> 0 then
    entries := entries || jsonb_build_object('a', app.purchase_account(v.business_id, 'vat_input'), 'v', vat_total);
  end if;
  if late_total <> 0 then
    entries := entries || jsonb_build_object('a', app.purchase_account(v.business_id, 'inventory_variance'), 'v', late_total);
  end if;
  -- Sisanya Selisih Harga Beli, termasuk pembulatan.
  if owed - vat_total - grni_total - stock_total - late_total - spent_total <> 0 then
    entries := entries || jsonb_build_object('a', app.purchase_account(v.business_id, 'ppv'),
      'v', owed - vat_total - grni_total - stock_total - late_total - spent_total);
  end if;
  perform app.post_system_journal(v.business_id, unit, 'purchase', v.invoice_date, 'Invoice ' || v.number, entries,
    'purchase_invoice', v.id);
end
$$;

create function app.after_invoice_status()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'verified' and old.status <> 'verified' then
    perform app.journal_invoice(new.id);
  elsif old.status = 'verified' and new.status = 'cancelled' then
    perform app.reverse_system_journals('purchase_invoice', new.id, app.business_date_now(new.outlet_id),
      'Batal invoice ' || new.number);
  end if;
  return null;
end
$$;
create trigger journal after update of status on public.purchase_invoices
  for each row execute function app.after_invoice_status();

-- ---------------------------------------------------------------------------
-- 6) Susulan jurnal untuk GR dan invoice sejak P2a
-- ---------------------------------------------------------------------------

do $$
declare
  x record;
begin
  update public.goods_receipts set document_date = received_on where status = 'submitted' and document_date is null;
  for x in select id from public.goods_receipts where status = 'submitted' order by submitted_at loop
    perform app.journal_receipt(x.id);
  end loop;
  for x in select id from public.purchase_invoices where status = 'verified' order by verified_at loop
    perform app.journal_invoice(x.id);
  end loop;
end
$$;

-- ---------------------------------------------------------------------------
-- 7) Pemeriksaan: persediaan di buku dibanding jumlah x Moving Average per outlet
-- ---------------------------------------------------------------------------

create function public.inventory_check(target_business uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not app.can_view_ledger(target_business) then
    raise exception 'Hanya pemilik usaha dengan Accounting aktif, atau yang berizin Kelola Accounting, yang bisa membaca laporan.' using errcode = '42501';
  end if;
  return coalesce((
    with accounts as (
      select account_id as id from public.coa_roles where business_id = target_business and role like 'inv\_%'
      union select inventory_account_id from public.item_categories where business_id = target_business and inventory_account_id is not null
      union select inventory_account_id from public.items where business_id = target_business and inventory_account_id is not null
    )
    select jsonb_agg(jsonb_build_object('outlet_id', o.id, 'outlet', o.name,
      'book', coalesce((select sum(l.debit - l.credit) from public.journal_lines l
        join public.ledger_units u on u.id = l.unit_id
        where l.business_id = target_business and u.outlet_id = o.id and l.account_id in (select id from accounts)), 0),
      'stock', coalesce((select round(sum(s.qty * coalesce(app.item_cost(o.id, s.item_id, app.today() + 1), 0)), 2)
        from (select m.item_id, sum(m.qty) as qty from public.stock_movements m where m.outlet_id = o.id group by 1) s
        where not app.item_expensed(s.item_id)), 0)) order by o.name)
    from public.outlets o where o.business_id = target_business
  ), '[]'::jsonb);
end
$$;

-- ---------------------------------------------------------------------------
-- 8) Hak jalankan
-- ---------------------------------------------------------------------------

revoke all on function app.stamp_journal(), app.purchase_account(uuid, text), app.item_purchase_account(uuid),
  app.open_posting_date(uuid, date), app.post_system_journal(uuid, uuid, text, date, text, jsonb, text, uuid),
  app.reverse_system_journals(text, uuid, date, text), app.late_correction(), app.journal_receipt(uuid),
  app.before_receipt_status(), app.after_receipt_status(), app.journal_invoice(uuid), app.after_invoice_status()
  from public, anon, authenticated;
revoke all on function public.set_receipt_date(uuid, date, text), public.inventory_check(uuid) from public, anon;
grant execute on function public.set_receipt_date(uuid, date, text), public.inventory_check(uuid) to authenticated;
