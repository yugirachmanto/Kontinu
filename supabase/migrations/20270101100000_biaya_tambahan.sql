-- Tahap P2c-2 (docs/instruksi-pos-v3.md, butir 10, 44, 59-60, 70): biaya tambahan pembelian.
--
-- Parkir atau ongkir yang dibayar dari Petty Cash dan menempel ke satu GR. Dibagi ke barang menurut
-- nilai: bagian yang stoknya masih ada menambah nilai persediaan (Moving Average), sisanya ke
-- Selisih Harga Beli. Yang langsung dibebankan tetap beban; baris GR Susulan ke Selisih Persediaan.

insert into app.coa_template (code, name, parent_code, account_type, normal_balance, is_header, is_postable, is_contra, system_role, system_product)
  values ('5.4.01.006', 'Purchase Freight Expense', '5.4.01.000', 'cogs', 'debit', false, true, false, 'freight_expense', 'purchasing_inventory');

alter table public.petty_entries add column receipt_id uuid,
  add foreign key (business_id, receipt_id) references public.goods_receipts (business_id, id);
create index on public.petty_entries (business_id, receipt_id) where receipt_id is not null;

create table public.goods_receipt_extra_costs (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id),
  outlet_id uuid not null,
  receipt_id uuid not null,
  entry_id uuid not null,
  item_id uuid not null,
  amount numeric(18, 2) not null check (amount >= 0),
  -- Bagian yang masuk nilai persediaan; sisanya didebit ke other_account_id.
  to_stock numeric(18, 2) not null default 0 check (to_stock >= 0 and to_stock <= amount),
  stock_account_id uuid,
  other_account_id uuid not null,
  foreign key (business_id, outlet_id) references public.outlets (business_id, id),
  foreign key (business_id, receipt_id) references public.goods_receipts (business_id, id),
  foreign key (business_id, entry_id) references public.petty_entries (business_id, id),
  foreign key (business_id, item_id) references public.items (business_id, id)
);
create index on public.goods_receipt_extra_costs (business_id, receipt_id);
create index on public.goods_receipt_extra_costs (entry_id);
create trigger audit after insert or update or delete on public.goods_receipt_extra_costs for each row execute function app.write_audit();
alter table public.goods_receipt_extra_costs enable row level security;
revoke all on public.goods_receipt_extra_costs from anon, authenticated;
grant all on public.goods_receipt_extra_costs to service_role;
grant select on public.goods_receipt_extra_costs to authenticated;
create policy read on public.goods_receipt_extra_costs for select to authenticated
  using (app.can_view_petty(business_id) and app.can_access_outlet(business_id, outlet_id));

-- Membagi satu pengeluaran ke barang GR menurut nilai; mengembalikan baris debit jurnalnya.
create function app.allocate_extra_cost(target_entry uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  e public.petty_entries;
  r public.goods_receipts;
  l record;
  total numeric;
  lines integer;
  n integer := 0;
  rest numeric;
  part numeric;
  base numeric;
  stocked numeric;
  stock_account uuid;
  other_account uuid;
  entries jsonb := '[]';
begin
  select * into e from public.petty_entries where id = target_entry;
  select * into r from public.goods_receipts where id = e.receipt_id;
  select coalesce(sum(round(g.qty * g.factor * g.unit_cost, 2)), 0), count(*) into total, lines
    from public.goods_receipt_lines g where g.receipt_id = r.id and round(g.qty * g.factor * g.unit_cost, 2) > 0;
  if total <= 0 then
    raise exception 'GR ini tidak punya nilai barang, jadi biaya tambahan tidak bisa dibagi.';
  end if;
  rest := e.amount;
  for l in
    select g.item_id, g.qty * g.factor as qty, round(g.qty * g.factor * g.unit_cost, 2) as value, g.late_count_id
    from public.goods_receipt_lines g where g.receipt_id = r.id and round(g.qty * g.factor * g.unit_cost, 2) > 0
    order by g.position
  loop
    n := n + 1;
    part := case when n = lines then rest else least(round(e.amount * l.value / total, 2), rest) end;
    rest := rest - part;
    stocked := 0;
    stock_account := null;
    if app.item_expensed(l.item_id) then
      other_account := app.item_purchase_account(l.item_id);
    elsif l.late_count_id is not null then
      other_account := app.purchase_account(e.business_id, 'inventory_variance');
    else
      base := l.qty;
      stocked := round(part * greatest(least(app.stock_balance(e.outlet_id, l.item_id), base), 0) / base, 2);
      stock_account := app.item_purchase_account(l.item_id);
      other_account := app.purchase_account(e.business_id, 'ppv');
    end if;
    insert into public.goods_receipt_extra_costs (business_id, outlet_id, receipt_id, entry_id, item_id, amount, to_stock,
        stock_account_id, other_account_id)
      values (e.business_id, e.outlet_id, r.id, e.id, l.item_id, part, stocked, stock_account, other_account);
    if stocked <> 0 then
      insert into public.stock_movements (business_id, outlet_id, item_id, kind, qty, occurred_on, ref_id, amount)
        values (e.business_id, e.outlet_id, l.item_id, 'revalue', 0, app.business_date_now(e.outlet_id), e.id, stocked);
      entries := entries || jsonb_build_object('a', stock_account, 'v', stocked);
    end if;
    entries := entries || jsonb_build_object('a', other_account, 'v', part - stocked);
  end loop;
  return entries;
end
$$;

-- Salah catat: nilai persediaan dikeluarkan sebatas stok GR itu yang masih ada; sisanya ke akun lawannya.
create function app.reverse_extra_cost(target_entry uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  x record;
  back numeric;
  entries jsonb := '[]';
begin
  for x in
    select c.*, g.qty * g.factor as base from public.goods_receipt_extra_costs c
    join public.goods_receipt_lines g on g.receipt_id = c.receipt_id and g.item_id = c.item_id and not g.bonus
    where c.entry_id = target_entry
  loop
    back := 0;
    if x.to_stock > 0 then
      back := least(x.to_stock, round(x.amount * greatest(least(app.stock_balance(x.outlet_id, x.item_id), x.base), 0) / x.base, 2));
      if back <> 0 then
        insert into public.stock_movements (business_id, outlet_id, item_id, kind, qty, occurred_on, ref_id, amount)
          values (x.business_id, x.outlet_id, x.item_id, 'revalue', 0, app.business_date_now(x.outlet_id), x.entry_id, -back);
        entries := entries || jsonb_build_object('a', x.stock_account_id, 'v', -back);
      end if;
    end if;
    entries := entries || jsonb_build_object('a', x.other_account_id, 'v', back - x.amount);
  end loop;
  return entries;
end
$$;

-- ---------------------------------------------------------------------------
-- Pengeluaran Petty Cash: header boleh membawa receipt_id sebagai ganti kategori
-- ---------------------------------------------------------------------------

create or replace function public.record_petty_expense(target_outlet uuid, header jsonb)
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
  gr public.goods_receipts;
  label text;
  debits jsonb;
begin
  if spent > today or spent < date '2000-01-01' then
    raise exception 'Tanggal pengeluaran tidak boleh lewat dari hari ini.';
  end if;
  if value is null or value <= 0 or value >= 1e12 then
    raise exception 'Isi nominal lebih dari nol.';
  end if;
  if nullif(header ->> 'receipt_id', '') is not null then
    select * into gr from public.goods_receipts g
      where g.id = (header ->> 'receipt_id')::uuid and g.business_id = biz and g.outlet_id = target_outlet and g.status = 'submitted';
    if gr.id is null then
      raise exception 'Penerimaan barang tidak tersedia untuk biaya tambahan.';
    end if;
  else
    select * into c from public.petty_categories where id = nullif(header ->> 'category_id', '')::uuid and business_id = biz and active;
    if c.id is null then
      raise exception 'Pilih kategori.';
    end if;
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
  -- GR bisa dibatalkan selagi menunggu giliran.
  if gr.id is not null and not exists (select 1 from public.goods_receipts g where g.id = gr.id and g.status = 'submitted') then
    raise exception 'Penerimaan barang tidak tersedia untuk biaya tambahan.';
  end if;
  s := app.petty_split(target_outlet, value);
  insert into public.petty_entries (business_id, outlet_id, number, kind, entry_date, amount, cash_delta, ap_delta,
      category_id, note, photo_path, status, receipt_id)
    values (biz, target_outlet, app.next_document(target_outlet, 'PC'), 'expense', spent, value, -s.cash_part, s.ap_part,
      c.id, memo, photo, case when s.over_limit then 'pending' else 'posted' end, gr.id)
    returning id into new_id;
  if gr.id is not null then
    debits := app.allocate_extra_cost(new_id);
    label := 'Biaya tambahan ' || gr.number;
  else
    account := coalesce(c.account_id, app.petty_expense_account(biz, '6.6.01.009'));
    debits := jsonb_build_array(jsonb_build_object('a', account, 'v', value));
    label := 'Petty Cash: ' || c.name;
  end if;
  perform app.post_system_journal(biz, app.petty_unit(target_outlet), 'petty', spent, label || coalesce(' - ' || memo, ''),
    debits || jsonb_build_array(jsonb_build_object('a', app.purchase_account(biz, 'petty_cash'), 'v', -s.cash_part),
      jsonb_build_object('a', app.purchase_account(biz, 'ap_reimbursement'), 'v', -s.ap_part)),
    'petty_entry', new_id);
  return new_id;
end
$$;

create or replace function public.cancel_petty_expense(target_entry uuid, reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  e public.petty_entries;
  clean text := nullif(btrim(coalesce(reason, '')), '');
  v record;
  account uuid;
  credits jsonb;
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
  if e.receipt_id is not null and not exists (select 1 from public.goods_receipts g where g.id = e.receipt_id and g.status = 'submitted') then
    raise exception 'GR-nya sudah dibatalkan; pembayaran biaya tambahan tidak dibatalkan.';
  end if;
  v := app.void_petty_entry(e.id, clean);
  -- Akun yang dipakai jurnal asalnya, supaya pemetaan kategori yang diubah tidak menggeser saldo.
  select l.account_id into account from public.journals j
    join public.journal_lines l on l.journal_id = j.id and not l.auto and l.debit = e.amount
    where j.business_id = e.business_id and j.ref_kind = 'petty_entry' and j.ref_id = e.id
    limit 1;
  if e.receipt_id is not null then
    credits := app.reverse_extra_cost(e.id);
  else
    credits := jsonb_build_array(jsonb_build_object('a', account, 'v', -e.amount));
  end if;
  perform app.post_system_journal(e.business_id, app.petty_unit(e.outlet_id), 'petty', app.business_date_now(e.outlet_id),
    'Batal Petty Cash ' || e.number,
    credits || jsonb_build_array(jsonb_build_object('a', app.purchase_account(e.business_id, 'petty_cash'), 'v', v.cash_back),
      jsonb_build_object('a', app.purchase_account(e.business_id, 'ap_reimbursement'), 'v', v.ap_back)),
    'petty_entry', v.void_id);
end
$$;

-- Batal GR dan jurnalnya ikut memperhitungkan biaya tambahan.

create or replace function public.cancel_goods_receipt(target_receipt uuid, reason text)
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
        values (r.business_id, r.outlet_id, l.item_id, 'receipt_void', -l.qty, today, r.id,
          -- Stok keluar senilai GR termasuk biaya tambahannya (butir 44).
          l.unit_cost + case when l.unit_cost > 0 then coalesce((select sum(c.to_stock) from public.goods_receipt_extra_costs c
            join public.petty_entries p on p.id = c.entry_id and p.status <> 'cancelled'
            where c.receipt_id = r.id and c.item_id = l.item_id), 0) / l.qty else 0 end,
          clean);
    end loop;
  end if;
  update public.goods_receipts set status = 'cancelled', cancelled_by = auth.uid(), cancelled_at = now(), cancel_reason = clean
    where id = r.id;
end
$$;

create or replace function app.after_receipt_status()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  extra jsonb;
  spent numeric;
begin
  if old.status = 'draft' and new.status = 'submitted' then
    perform app.journal_receipt(new.id);
  elsif old.status = 'submitted' and new.status = 'cancelled' then
    perform app.reverse_system_journals('goods_receipt', new.id, app.business_date_now(new.outlet_id), 'Batal ' || new.number);
    -- Biaya tambahan yang sudah dibayar tidak dibatalkan: nilainya pindah dari persediaan ke beban (butir 60).
    select jsonb_agg(jsonb_build_object('a', c.stock_account_id, 'v', -c.to_stock)), sum(c.to_stock) into extra, spent
      from public.goods_receipt_extra_costs c join public.petty_entries p on p.id = c.entry_id and p.status <> 'cancelled'
      where c.receipt_id = new.id and c.to_stock > 0;
    if spent > 0 then
      perform app.post_system_journal(new.business_id, app.petty_unit(new.outlet_id), 'purchase', app.business_date_now(new.outlet_id),
        'Biaya tambahan ' || new.number || ' dibebankan',
        extra || jsonb_build_object('a', app.purchase_account(new.business_id, 'freight_expense'), 'v', spent),
        'goods_receipt', new.id);
    end if;
  end if;
  return null;
end
$$;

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
          'source', coalesce(g.number, i.number, pe.number),
          -- Revalue dari biaya tambahan merujuk GR-nya, bukan invoice.
          'extra_receipt_id', p.receipt_id) as row
      from public.stock_movements m
      left join public.goods_receipts g on g.id = m.ref_id and m.kind in ('receipt', 'receipt_void', 'receipt_late', 'late_correction')
      left join public.purchase_invoices i on i.id = m.ref_id and m.kind = 'revalue'
      left join public.petty_entries p on p.id = m.ref_id and m.kind = 'revalue'
      left join public.goods_receipts pe on pe.id = p.receipt_id
      where m.outlet_id = target_outlet and m.item_id = target_item
      order by m.seq desc limit 300
    ) s), '[]'::jsonb);
end
$$;

create or replace function public.petty_cash_view(target_outlet uuid, from_date date, to_date date)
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
    -- Penerimaan 90 hari terakhir yang bisa diberi biaya tambahan, tanpa harga.
    'receipts', case when holder then coalesce((select jsonb_agg(jsonb_build_object('id', g.id, 'number', g.number,
        'date', g.received_on, 'vendor', d.name) order by g.received_on desc, g.number desc)
      from public.goods_receipts g join public.vendors d on d.id = g.vendor_id
      where g.outlet_id = target_outlet and g.status = 'submitted' and g.received_on >= today - 90), '[]'::jsonb)
      else '[]'::jsonb end,
    'topups', coalesce((select jsonb_agg(x.j order by x.requested_at desc) from (
        select t.requested_at, jsonb_build_object('id', t.id, 'number', t.number, 'amount', t.amount, 'ap_part', t.ap_part,
          'note', t.note, 'status', t.status, 'at', t.requested_at, 'by', app.person_name(t.requested_by),
          'mine', t.requested_by = me, 'decided_by', app.person_name(t.decided_by),
          'reason', t.decision_reason, 'self', t.self_approved, 'proof_path', t.proof_path) as j
        from public.petty_topups t where t.outlet_id = target_outlet
        order by t.requested_at desc limit 20) x), '[]'::jsonb),
    'pending', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'number', e.number, 'date', e.entry_date, 'amount', e.amount,
        'ap', e.ap_delta, 'category', c.name,
        'receipt', (select g.number from public.goods_receipts g where g.id = e.receipt_id), 'note', e.note, 'photo_path', e.photo_path, 'mine', e.created_by = me,
        'by', app.person_name(e.created_by)) order by e.seq)
      from public.petty_entries e left join public.petty_categories c on c.id = e.category_id
      where e.outlet_id = target_outlet and e.status = 'pending'), '[]'::jsonb),
    'entries', coalesce((select jsonb_agg(x.j order by x.seq desc) from (
        select r.seq, jsonb_build_object('id', r.id, 'number', r.number, 'kind', r.kind, 'date', r.entry_date, 'amount', r.amount,
          'cash_delta', r.cash_delta, 'ap_delta', r.ap_delta, 'cash', r.cash_after, 'ap', r.ap_after,
          'category', c.name, 'note', r.note,
          'receipt', (select g.number from public.goods_receipts g where g.id = r.receipt_id), 'photo_path', r.photo_path, 'status', r.status, 'reason', r.decision_reason,
          'counted_cash', r.counted_cash, 'counted_digital', r.counted_digital, 'at', r.created_at,
          'by', app.person_name(r.created_by)) as j
        from (select e.*, sum(e.cash_delta) over (order by e.seq) as cash_after, sum(e.ap_delta) over (order by e.seq) as ap_after
          from public.petty_entries e where e.outlet_id = target_outlet) r
        left join public.petty_categories c on c.id = r.category_id
        where r.entry_date between coalesce(from_date, month_start) and coalesce(to_date, today)
        order by r.seq desc limit 1000) x), '[]'::jsonb));
end
$$;

revoke all on function app.allocate_extra_cost(uuid), app.reverse_extra_cost(uuid) from public, anon, authenticated;
