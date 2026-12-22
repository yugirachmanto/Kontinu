-- Tahap A2e: draf jurnal penjualan dan HPP dari Settlement.
--
-- Settlement sebuah hari (usaha dengan Accounting aktif) membuat satu DRAF jurnal untuk outlet itu:
-- pembayaran, penjualan, diskon, pajak, service, pembulatan, dan HPP. Draf belum masuk Neraca Saldo.
-- Pemilik memeriksanya lalu memposting (jadi jurnal tetap) atau menolaknya. Buka ulang hari:
-- draf yang belum diposting diganti; jurnal yang sudah diposting dibalik dengan jurnal pembalik.
-- Tidak mengubah Settlement: bila draf gagal dibuat, Settlement tetap berhasil dan drafnya tercatat gagal.

alter table public.journals drop constraint journals_source_check;
alter table public.journals add constraint journals_source_check
  check (source in ('manual', 'reclass', 'settlement', 'reversal'));

-- Sumber jurnal dibaca dari pengaturan transaksi supaya fungsi pencatat yang sama dipakai untuk semuanya.
create or replace function app.post_journal_core(target_business uuid, on_date date, journal_memo text, lines jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  j uuid;
  x jsonb;
  n integer := 0;
  acc public.coa_accounts;
  unit_ref uuid;
  amount_debit numeric;
  amount_credit numeric;
  total_debit numeric := 0;
  total_credit numeric := 0;
  pay_account uuid;
  rec_account uuid;
  pu uuid[]; pa numeric[]; nu uuid[]; na numeric[];
  i integer := 1;
  k integer := 1;
  m numeric;
begin
  if on_date is null or on_date > app.today() or on_date < date '2000-01-01' then
    raise exception 'Isi tanggal jurnal, tidak boleh lewat dari hari ini.';
  end if;
  if btrim(coalesce(journal_memo, '')) = '' or char_length(journal_memo) > 280 then
    raise exception 'Isi keterangan jurnal, maksimal 280 huruf.';
  end if;
  if jsonb_typeof(lines) <> 'array' or jsonb_array_length(lines) not between 2 and 200 then
    raise exception 'Jurnal berisi 2 sampai 200 baris.';
  end if;

  insert into public.journals (business_id, journal_date, memo, source)
    values (target_business, on_date, btrim(journal_memo),
      coalesce(nullif(current_setting('app.journal_source', true), ''), 'manual')) returning id into j;

  for x in select * from jsonb_array_elements(lines) loop
    n := n + 1;
    select * into acc from public.coa_accounts
      where id = nullif(x ->> 'account_id', '')::uuid and business_id = target_business;
    if acc.id is null then
      raise exception 'Baris %: pilih akun.', n;
    end if;
    if acc.is_header or not acc.active then
      raise exception 'Baris %: akun % tidak bisa dijurnal (judul atau nonaktif).', n, acc.code;
    end if;
    unit_ref := nullif(x ->> 'unit_id', '')::uuid;
    if unit_ref is null or not exists (select 1 from public.ledger_units where id = unit_ref and business_id = target_business) then
      raise exception 'Baris %: pilih outlet atau Pusat.', n;
    end if;
    if exists (select 1 from public.coa_account_outlets where account_id = acc.id)
       and not exists (select 1 from public.coa_account_outlets where account_id = acc.id and unit_id = unit_ref) then
      raise exception 'Baris %: akun % dibatasi untuk outlet tertentu dan tidak bisa dipakai di outlet ini.', n, acc.code;
    end if;
    amount_debit := coalesce(nullif(x ->> 'debit', '')::numeric, 0);
    amount_credit := coalesce(nullif(x ->> 'credit', '')::numeric, 0);
    if amount_debit < 0 or amount_credit < 0 or (amount_debit > 0) = (amount_credit > 0)
       or amount_debit >= 1e13 or amount_credit >= 1e13 then
      raise exception 'Baris %: isi debit atau kredit saja, lebih dari nol.', n;
    end if;
    total_debit := total_debit + amount_debit;
    total_credit := total_credit + amount_credit;
    insert into public.journal_lines (journal_id, business_id, unit_id, account_id, debit, credit, memo)
      values (j, target_business, unit_ref, acc.id, amount_debit, amount_credit, left(nullif(btrim(coalesce(x ->> 'memo', '')), ''), 280));
  end loop;

  if total_debit <> total_credit then
    raise exception 'Jurnal tidak seimbang: debit % dan kredit %.', total_debit, total_credit;
  end if;

  select coalesce(array_agg(unit_id order by unit_id), '{}'), coalesce(array_agg(net order by unit_id), '{}') into pu, pa
    from (select unit_id, sum(debit - credit) as net from public.journal_lines where journal_id = j
          group by unit_id having sum(debit - credit) > 0) s;
  select coalesce(array_agg(unit_id order by unit_id), '{}'), coalesce(array_agg(net order by unit_id), '{}') into nu, na
    from (select unit_id, -sum(debit - credit) as net from public.journal_lines where journal_id = j
          group by unit_id having sum(debit - credit) < 0) s;

  if cardinality(pu) > 0 then
    pay_account := app.coa_account(target_business, 'ic_payable');
    rec_account := app.coa_account(target_business, 'ic_receivable');
    if pay_account is null or rec_account is null then
      raise exception 'Akun Hutang antar outlet dan Piutang antar outlet belum ada di Bagan Akun.';
    end if;
    while i <= cardinality(pu) and k <= cardinality(nu) loop
      m := least(pa[i], na[k]);
      insert into public.journal_lines (journal_id, business_id, unit_id, account_id, credit, counterpart_unit_id, auto, memo)
        values (j, target_business, pu[i], pay_account, m, nu[k], true, 'Hutang antar outlet');
      insert into public.journal_lines (journal_id, business_id, unit_id, account_id, debit, counterpart_unit_id, auto, memo)
        values (j, target_business, nu[k], rec_account, m, pu[i], true, 'Piutang antar outlet');
      pa[i] := pa[i] - m;
      na[k] := na[k] - m;
      if pa[i] = 0 then i := i + 1; end if;
      if na[k] = 0 then k := k + 1; end if;
    end loop;
  end if;
  return j;
end
$$;

create table public.journal_drafts (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id),
  unit_id uuid not null,
  business_day_id uuid not null references public.business_days (id),
  settlement_id uuid not null unique references public.settlements (id),
  version integer not null,
  journal_date date not null,
  memo text not null check (char_length(memo) <= 280),
  status text not null default 'draft' check (status in ('draft', 'posted', 'rejected', 'superseded', 'failed')),
  error text check (char_length(error) <= 500),
  -- Selisih yang ditutup otomatis: pembulatan tunai (penjualan) dan selisih nilai pemakaian bahan (HPP).
  rounding numeric(18, 2) not null default 0,
  cost_variance numeric(18, 2) not null default 0,
  journal_id uuid,
  reversal_id uuid,
  reason text check (char_length(reason) <= 280),
  decided_by uuid references auth.users (id),
  decided_at timestamptz,
  created_at timestamptz not null default now(),
  unique (business_id, id),
  foreign key (business_id, unit_id) references public.ledger_units (business_id, id),
  foreign key (business_id, journal_id) references public.journals (business_id, id),
  foreign key (business_id, reversal_id) references public.journals (business_id, id)
);
create index on public.journal_drafts (business_id, journal_date);
create index on public.journal_drafts (business_day_id);

create table public.journal_draft_lines (
  id uuid primary key default gen_random_uuid(),
  draft_id uuid not null,
  business_id uuid not null,
  account_id uuid not null,
  debit numeric(18, 2) not null default 0 check (debit >= 0),
  credit numeric(18, 2) not null default 0 check (credit >= 0),
  memo text check (char_length(memo) <= 280),
  check ((debit > 0) <> (credit > 0)),
  foreign key (business_id, draft_id) references public.journal_drafts (business_id, id),
  foreign key (business_id, account_id) references public.coa_accounts (business_id, id)
);
create index on public.journal_draft_lines (draft_id);

create trigger immutable before update or delete on public.journal_draft_lines
  for each row execute function app.reject_journal_change();

alter table public.journal_drafts enable row level security;
alter table public.journal_draft_lines enable row level security;
revoke all on public.journal_drafts, public.journal_draft_lines from anon, authenticated;
grant all on public.journal_drafts, public.journal_draft_lines to service_role;
grant select on public.journal_drafts, public.journal_draft_lines to authenticated;
create policy read on public.journal_drafts for select to authenticated using (app.can_view_ledger(business_id));
create policy read on public.journal_draft_lines for select to authenticated using (app.can_view_ledger(business_id));

-- Menambah satu baris draf; nol dilewati, akun kosong ditolak dengan nama perannya.
create function app.draft_line(target_draft uuid, target_business uuid, account uuid, role_name text,
  debit_amount numeric, credit_amount numeric, line_memo text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if coalesce(debit_amount, 0) = 0 and coalesce(credit_amount, 0) = 0 then
    return;
  end if;
  if account is null then
    raise exception 'Akun untuk % belum diatur di Bagan Akun.', role_name;
  end if;
  insert into public.journal_draft_lines (draft_id, business_id, account_id, debit, credit, memo)
    values (target_draft, target_business, account, coalesce(debit_amount, 0), coalesce(credit_amount, 0), line_memo);
end
$$;

-- Isi draf satu hari. Dipanggil di dalam app.build_day_draft; gagal di sini = draf gagal.
create function app.build_day_draft_core(target_day uuid, target_settlement uuid)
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
        round(sum(-sm.qty * coalesce(app.item_unit_price(sm.item_id, bd.business_date), 0)), 2) as value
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

-- Bungkus: kegagalan membuat draf tidak boleh menggagalkan Settlement; dicatat sebagai draf gagal.
create function app.build_day_draft(target_day uuid, target_settlement uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  bd record;
  s record;
  unit uuid;
begin
  select d.id, d.business_id, d.outlet_id, d.business_date into bd from public.business_days d where d.id = target_day;
  if bd.id is null or not app.product_active(bd.business_id, 'accounting') then
    return;
  end if;
  begin
    perform app.build_day_draft_core(target_day, target_settlement);
  exception when others then
    select * into s from public.settlements where id = target_settlement;
    select id into unit from public.ledger_units where outlet_id = bd.outlet_id;
    insert into public.journal_drafts (business_id, unit_id, business_day_id, settlement_id, version, journal_date, memo, status, error)
      values (bd.business_id, unit, bd.id, s.id, s.version, bd.business_date,
        'Draf gagal dibuat (Settlement v' || s.version || ')', 'failed', left(sqlerrm, 500));
  end;
end
$$;

-- Hari dibuka ulang: draf yang belum diposting diganti; yang sudah diposting dibalik.
create function app.supersede_day_drafts(target_day uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  d public.journal_drafts;
  rev uuid;
begin
  for d in select * from public.journal_drafts where business_day_id = target_day and status in ('draft', 'posted', 'failed') for update loop
    rev := null;
    if d.status = 'posted' then
      perform set_config('app.journal_source', 'reversal', true);
      rev := app.post_journal_core(d.business_id, d.journal_date, left('Pembalik: ' || d.memo, 280), (
        select jsonb_agg(jsonb_build_object('account_id', l.account_id, 'unit_id', d.unit_id,
          'debit', l.credit, 'credit', l.debit, 'memo', l.memo))
        from public.journal_draft_lines l where l.draft_id = d.id));
      perform set_config('app.journal_source', '', true);
    end if;
    update public.journal_drafts set status = 'superseded', reversal_id = rev where id = d.id;
  end loop;
end
$$;

-- Pemilik memposting draf menjadi jurnal tetap.
create function public.post_journal_draft(target_draft uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  d public.journal_drafts;
  j uuid;
begin
  select * into d from public.journal_drafts where id = target_draft for update;
  if d.id is null or not app.can_view_ledger(d.business_id) then
    raise exception 'Hanya pemilik usaha dengan Accounting aktif yang bisa memposting draf jurnal.' using errcode = '42501';
  end if;
  if d.status <> 'draft' then
    raise exception 'Draf ini sudah diproses.';
  end if;
  perform set_config('app.journal_source', 'settlement', true);
  j := app.post_journal_core(d.business_id, d.journal_date, d.memo, (
    select jsonb_agg(jsonb_build_object('account_id', l.account_id, 'unit_id', d.unit_id,
      'debit', l.debit, 'credit', l.credit, 'memo', l.memo))
    from public.journal_draft_lines l where l.draft_id = d.id));
  perform set_config('app.journal_source', '', true);
  update public.journal_drafts set status = 'posted', journal_id = j, decided_by = auth.uid(), decided_at = now() where id = d.id;
  return j;
end
$$;

-- Pemilik menolak draf (misalnya angkanya perlu diperiksa); jurnal tidak terbentuk.
create function public.reject_journal_draft(target_draft uuid, why text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  d public.journal_drafts;
begin
  select * into d from public.journal_drafts where id = target_draft for update;
  if d.id is null or not app.can_view_ledger(d.business_id) then
    raise exception 'Hanya pemilik usaha dengan Accounting aktif yang bisa menolak draf jurnal.' using errcode = '42501';
  end if;
  if d.status <> 'draft' then
    raise exception 'Draf ini sudah diproses.';
  end if;
  if btrim(coalesce(why, '')) = '' or char_length(why) > 280 then
    raise exception 'Isi alasan penolakan, maksimal 280 huruf.';
  end if;
  update public.journal_drafts set status = 'rejected', reason = btrim(why), decided_by = auth.uid(), decided_at = now() where id = d.id;
end
$$;

-- Settlement: setelah berhasil, buat draf jurnalnya.
create or replace function public.settle_day(target_day uuid, cash_note text, confirm_unknown boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  bd record;
  r jsonb;
begin
  select id, business_id, outlet_id into bd from public.business_days where id = target_day;
  if bd.id is not null and auth.uid() is not null and app.can_close_day(bd.business_id, bd.outlet_id)
      and app.has_product(bd.business_id, 'purchasing_inventory') then
    perform app.cost_day(bd.id);
    perform app.post_usage(bd.id);
  end if;
  r := app.settle_day_photo(target_day, cash_note, confirm_unknown);
  perform app.build_day_draft(target_day, (r ->> 'settlement_id')::uuid);
  return r;
end
$$;

-- Buka ulang hari: pemakaian dibuang (seperti sebelumnya) dan draf atau jurnal hari itu diganti.
create or replace function public.reopen_day(target_day uuid, reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  result jsonb;
begin
  result := app.reopen_day_core(target_day, reason);
  delete from public.stock_movements where kind = 'usage' and ref_id = target_day;
  perform app.supersede_day_drafts(target_day);
  return result;
end
$$;

revoke all on function app.draft_line(uuid, uuid, uuid, text, numeric, numeric, text),
  app.build_day_draft_core(uuid, uuid), app.build_day_draft(uuid, uuid), app.supersede_day_drafts(uuid)
  from public, anon, authenticated;
revoke all on function public.post_journal_draft(uuid), public.reject_journal_draft(uuid, text) from public, anon;
grant execute on function public.post_journal_draft(uuid), public.reject_journal_draft(uuid, text) to authenticated;
