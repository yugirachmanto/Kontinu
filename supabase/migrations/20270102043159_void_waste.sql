-- Void: porsi yang sudah dibuat menjadi Waste; yang belum dibuat dan di-void sesudah opname dikoreksi
-- (keputusan 2 Januari 2027, OP-V1 sampai OP-V4).

alter table public.voids add column made boolean not null default false;

-- Aplikasi mengirim jawabannya; tablet versi lama tidak, jadi hanya Komplain yang dianggap sudah dibuat.
create function app.void_made()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  new.made := coalesce(nullif(current_setting('app.void_made', true), '')::boolean, new.reason = 'complaint');
  return new;
end
$$;
create trigger made before insert on public.voids for each row execute function app.void_made();

alter table public.stock_movements drop constraint stock_movements_kind_check;
alter table public.stock_movements add constraint stock_movements_kind_check
  check (kind in ('opening', 'in', 'usage', 'count', 'receipt', 'receipt_void', 'revalue', 'receipt_late', 'late_correction', 'count_fix', 'waste'));

drop function app.day_usage(uuid, boolean);
create function app.day_usage(target_day uuid, open_tables boolean, known timestamptz default null)
returns table (item_id uuid, qty numeric, at timestamptz, known_at timestamptz)
language sql stable security definer set search_path = '' as $$
  with bd as (
    select id, business_date from public.business_days where id = target_day
  ), sales as (
    select o.id, o.ordered_at, o.created_at from public.orders o
    where o.business_day_id = target_day and exists (select 1 from public.bills b where b.order_id = o.id)
  ), tabled as (
    select t.order_id, t.id from public.table_orders t join sales s on s.id = t.order_id
    union
    select t.order_id, m.id from public.table_orders t
      join sales s on s.id = t.order_id
      join public.table_orders m on m.merged_into = t.id and m.status = 'merged'
  ), ordered as (
    -- Porsi yang di-void sesudah dibuat tetap memakai bahan; hanya yang belum dibuat yang dikurangkan.
    select oi.order_id, oi.menu_item_id, md.mods, sum(oi.qty - coalesce((
        select sum(vl.qty) from public.void_lines vl join public.voids v on v.id = vl.void_id
        where vl.order_item_id = oi.id and not v.made and (day_usage.known is null or v.created_at <= day_usage.known)), 0)) as qty
    from public.order_items oi join sales s on s.id = oi.order_id
    cross join lateral (select coalesce(array_agg(m.modifier_id order by m.modifier_id), '{}') as mods
      from public.order_item_modifiers m where m.order_item_id = oi.id) md
    group by 1, 2, 3
  ), ticket as (
    select coalesce(t.order_id, kt.table_order_id) as order_id, t.order_id is null as unpaid,
      (x.value ->> 'menu_item_id')::uuid as menu_item_id, md.mods, (x.value ->> 'qty')::int as qty,
      kt.sent_at as at, kt.created_at as known_at, kt.id as ticket
    from public.kitchen_tickets kt
    cross join lateral jsonb_array_elements(kt.items) x
    cross join lateral (select coalesce(array_agg((m.value ->> 'id')::uuid order by (m.value ->> 'id')::uuid), '{}') as mods
      from jsonb_array_elements(coalesce(x.value -> 'modifiers', '[]'::jsonb)) m) md
    left join tabled t on t.id = kt.table_order_id
    where t.order_id is not null or (open_tables and exists (
      select 1 from public.table_orders u
      left join public.table_orders d on d.id = u.merged_into
      where u.id = kt.table_order_id and u.business_day_id = target_day
        and coalesce(d.status, u.status) = 'open'))
  ), running as (
    select k.*, coalesce(sum(k.qty) over (partition by k.order_id, k.menu_item_id, k.mods order by k.at, k.ticket
      rows between unbounded preceding and 1 preceding), 0) as prior
    from ticket k
  ), portions as (
    -- Porsi meja yang sudah dibayar, dibagi ke tiket dapur dari yang paling awal.
    select o.menu_item_id, o.mods, least(r.qty, o.qty - r.prior) as qty, r.at, r.known_at
    from running r join ordered o on o.order_id = r.order_id and o.menu_item_id = r.menu_item_id and o.mods = r.mods
    where not r.unpaid and o.qty > r.prior
    union all
    -- Selebihnya (bukan pesanan meja) memakai jam pesanan.
    select o.menu_item_id, o.mods,
      o.qty - coalesce((select sum(r.qty) from running r
        where r.order_id = o.order_id and r.menu_item_id = o.menu_item_id and r.mods = o.mods), 0),
      s.ordered_at, s.created_at
    from ordered o join sales s on s.id = o.order_id
    union all
    select r.menu_item_id, r.mods, r.qty, r.at, r.known_at from running r where r.unpaid
  )
  select u.key::uuid, u.value::numeric * p.qty, p.at, p.known_at
  from portions p cross join bd
  cross join lateral jsonb_each_text(coalesce(
    app.apply_modifier_usage(app.menu_usage(p.menu_item_id, bd.business_date), p.mods, bd.business_date), '{}'::jsonb)) u
  where p.qty > 0
$$;

-- Bahan porsi belum dibuat yang di-void sesudah opname yang menghitungnya disetujui, per jam hitung itu.
create function app.void_fixes(target_day uuid)
returns table (item_id uuid, qty numeric, counted_at timestamptz)
language sql stable security definer set search_path = '' as $$
  with bd as (
    select outlet_id from public.business_days where id = target_day
  ), removed as (
    select v.created_at as voided, u.item_id, u.at, u.known_at, sum(u.qty) as qty
    from public.voids v
    cross join lateral (
      select a.item_id, a.qty, a.at, a.known_at from app.day_usage(target_day, false, v.created_at - interval '1 microsecond') a
      union all
      select b.item_id, -b.qty, b.at, b.known_at from app.day_usage(target_day, false, v.created_at) b
    ) u
    where v.business_day_id = target_day and not v.made
    group by 1, 2, 3, 4 having sum(u.qty) <> 0
  )
  select r.item_id, sum(r.qty), app.absorbed_by(bd.outlet_id, r.item_id, r.at, r.voided)
  from removed r cross join bd
  where app.absorbed_by(bd.outlet_id, r.item_id, r.at, r.voided) is not null
    -- Penjualan yang baru tiba sesudah opname itu tidak pernah dikurangkan olehnya.
    and app.absorbed_by(bd.outlet_id, r.item_id, r.at, r.known_at) is null
  group by 1, 3
$$;

create or replace function app.stock_balance_at(target_outlet uuid, target_item uuid, at timestamptz)
returns numeric language plpgsql stable security definer set search_path = '' as $$
declare
  total numeric;
  d record;
  used numeric;
  local_day date;
begin
  if app.item_expensed(target_item) then
    return app.stock_balance(target_outlet, target_item);
  end if;
  select coalesce(sum(m.qty), 0) into total from public.stock_movements m
    where m.outlet_id = target_outlet and m.item_id = target_item and m.kind not in ('usage', 'waste') and m.effective_at <= at;
  select (at at time zone o.timezone)::date into local_day from public.outlets o where o.id = target_outlet;
  for d in select b.id, b.business_date, app.day_state(b.closed_at, b.reopened_at) = 'settled' as settled,
      (select max(s.settled_at) from public.settlements s where s.business_day_id = b.id and s.reopened_at is null) as settled_at
      from public.business_days b where b.outlet_id = target_outlet loop
    -- Hari yang sudah di-Settlement dan seluruhnya sebelum jam itu: pakai pemakaian yang sudah dicatat.
    if d.settled and (d.business_date < local_day - 1
        or not exists (select 1 from app.day_usage(d.id, false) u where u.at > stock_balance_at.at)) then
      select coalesce(sum(m.qty), 0) into used from public.stock_movements m
        where m.outlet_id = target_outlet and m.item_id = target_item and m.kind in ('usage', 'waste') and m.ref_id = d.id;
      total := total + used;
      -- Transaksi susulan sesudah Settlement belum masuk pemakaian yang tercatat.
      if exists (select 1 from public.orders o where o.business_day_id = d.id and o.created_at > d.settled_at) then
        select coalesce(sum(u.qty), 0) into used from app.day_usage(d.id, false) u
          where u.item_id = target_item and u.known_at > d.settled_at and u.at <= stock_balance_at.at
            and app.absorbed_by(target_outlet, target_item, u.at, u.known_at) is null;
        total := total - used;
      end if;
    else
      select coalesce(sum(u.qty), 0) into used from app.day_usage(d.id, true) u
        where u.item_id = target_item and u.at <= stock_balance_at.at
          and app.absorbed_by(target_outlet, target_item, u.at, u.known_at) is null;
      total := total - used;
      -- Koreksi void yang baru dicatat saat Settlement sudah ikut dihitung.
      select coalesce(sum(f.qty), 0) into used from app.void_fixes(d.id) f
        where f.item_id = target_item and f.counted_at <= stock_balance_at.at;
      total := total - used;
    end if;
  end loop;
  return round(total, 4);
end
$$;

create or replace function app.post_usage(target_day uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  bd record;
  r record;
  usage jsonb;
  total jsonb := '{}'::jsonb;
  k text;
  waste jsonb := '{}'::jsonb;
  v numeric;
begin
  select d.id, d.business_id, d.outlet_id, d.business_date into bd from public.business_days d where d.id = target_day;
  if bd.id is null or not app.has_product(bd.business_id, 'purchasing_inventory') then
    return;
  end if;
  delete from public.stock_movements where kind in ('usage', 'waste', 'count_fix') and ref_id = bd.id;
  for r in
    select oi.menu_item_id, oi.qty - oi.voided_qty as qty,
      array(select m.modifier_id from public.order_item_modifiers m where m.order_item_id = oi.id order by m.modifier_id) as mods
    from public.order_items oi join public.orders o on o.id = oi.order_id
    where o.business_day_id = bd.id and oi.qty > oi.voided_qty
      and exists (select 1 from public.bills b where b.order_id = o.id)
  loop
    usage := app.apply_modifier_usage(app.menu_usage(r.menu_item_id, bd.business_date), r.mods, bd.business_date);
    continue when usage is null;
    for k, v in select key, value::numeric from jsonb_each_text(usage) loop
      total := jsonb_set(total, array[k], to_jsonb(coalesce((total ->> k)::numeric, 0) + v * r.qty));
    end loop;
  end loop;
  for k, v in select key, value::numeric from jsonb_each_text(total) loop
    continue when v = 0 or app.item_expensed(k::uuid);
    insert into public.stock_movements (business_id, outlet_id, item_id, kind, qty, occurred_on, ref_id, created_by)
      values (bd.business_id, bd.outlet_id, k::uuid, 'usage', -round(v, 4), bd.business_date, bd.id, auth.uid());
  end loop;
  -- Porsi yang di-void sesudah dibuat: bahannya terbuang.
  for r in
    select oi.menu_item_id, vl.qty,
      array(select m.modifier_id from public.order_item_modifiers m where m.order_item_id = oi.id order by m.modifier_id) as mods
    from public.voids v
    join public.void_lines vl on vl.void_id = v.id
    join public.order_items oi on oi.id = vl.order_item_id
    where v.business_day_id = bd.id and v.made
  loop
    usage := app.apply_modifier_usage(app.menu_usage(r.menu_item_id, bd.business_date), r.mods, bd.business_date);
    continue when usage is null;
    for k, v in select key, value::numeric from jsonb_each_text(usage) loop
      waste := jsonb_set(waste, array[k], to_jsonb(coalesce((waste ->> k)::numeric, 0) + v * r.qty));
    end loop;
  end loop;
  for k, v in select key, value::numeric from jsonb_each_text(waste) loop
    continue when v = 0 or app.item_expensed(k::uuid);
    insert into public.stock_movements (business_id, outlet_id, item_id, kind, qty, occurred_on, ref_id, created_by, note)
      values (bd.business_id, bd.outlet_id, k::uuid, 'waste', -round(v, 4), bd.business_date, bd.id, auth.uid(), 'Porsi di-void sesudah dibuat');
  end loop;
  -- Porsi belum dibuat yang di-void sesudah opname disetujui: opname itu sudah menganggapnya terpakai.
  insert into public.stock_movements (business_id, outlet_id, item_id, kind, qty, occurred_on, ref_id, created_by, effective_at, note)
    select bd.business_id, bd.outlet_id, f.item_id, 'count_fix', -round(f.qty, 4), bd.business_date, bd.id, auth.uid(), f.counted_at,
      'Porsi di-void sebelum dibuat, sesudah opname'
    from app.void_fixes(bd.id) f
    where round(f.qty, 4) <> 0 and not app.item_expensed(f.item_id);
  -- Penjualan yang baru tiba sesudah opname disetujui, padahal terjadi sebelum jam hitung: rak sudah
  -- dihitung tanpa bahannya, jadi pemakaiannya diimbangi supaya tidak terpotong dua kali.
  insert into public.stock_movements (business_id, outlet_id, item_id, kind, qty, occurred_on, ref_id, created_by, effective_at, note)
    select bd.business_id, bd.outlet_id, u.item_id, 'count_fix', round(sum(u.qty), 4), bd.business_date, bd.id, auth.uid(),
      max(app.absorbed_by(bd.outlet_id, u.item_id, u.at, u.known_at)), 'Penjualan terlambat tercatat, sudah terhitung di opname'
    from app.day_usage(bd.id, false) u
    where app.absorbed_by(bd.outlet_id, u.item_id, u.at, u.known_at) is not null and not app.item_expensed(u.item_id)
    group by u.item_id
    having round(sum(u.qty), 4) <> 0;
end
$$;

create or replace function public.reopen_day(target_day uuid, reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  result jsonb;
begin
  result := app.reopen_day_core(target_day, reason);
  delete from public.stock_movements where kind in ('usage', 'waste', 'count_fix') and ref_id = target_day;
  perform app.supersede_day_drafts(target_day);
  return result;
end
$$;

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

    -- Waste: porsi di-void sesudah dibuat, dengan biaya langsung saat dijual.
    for g in
      select case when oi.revenue_group = 'beverage' then 'waste_beverage' else 'waste_food' end as role,
        sum(coalesce(oi.unit_direct_cost, 0) * vl.qty)::bigint as value
      from public.voids v
      join public.void_lines vl on vl.void_id = v.id
      join public.order_items oi on oi.id = vl.order_item_id
      where v.business_day_id = bd.id and v.made
      group by 1 order by 1
    loop
      perform app.draft_line(d, biz, app.coa_account(biz, g.role), g.role, g.value, 0, 'Waste dari void');
      direct_total := direct_total + g.value;
    end loop;

    -- Persediaan keluar: pemakaian bahan hari itu, bernilai harga awal per item.
    for g in
      select coalesce(i.inventory_account_id, c.inventory_account_id, app.coa_account(biz, 'inv_other')) as account,
        round(sum(-sm.qty * coalesce(sm.unit_cost, app.item_unit_price(sm.item_id, bd.business_date), 0)), 2) as value
      from public.stock_movements sm
      join public.items i on i.id = sm.item_id
      join public.item_categories c on c.id = i.category_id
      where sm.kind in ('usage', 'waste') and sm.ref_id = bd.id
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

create or replace function public.void_sale(device_token text, request jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  d public.devices;
begin
  if auth.uid() is null then
    raise exception 'Masuk dulu sebelum void.';
  end if;
  d := app.device_by_token(device_token);
  if not (app.has_permission(d.business_id, 'take_payment') and app.can_access_outlet(d.business_id, d.outlet_id)
      and app.has_product(d.business_id, 'pos')) then
    raise exception 'Anda tidak punya izin terima pembayaran di outlet ini, atau langganan POS tidak aktif.';
  end if;
  perform set_config('app.void_made', case when request ->> 'made' in ('true', 'false') then request ->> 'made' else '' end, true);
  return app.apply_void(d, request);
end
$$;

create or replace function public.void_sale_office(request jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  o record;
  nobody public.devices;
begin
  if auth.uid() is null then
    raise exception 'Masuk dulu sebelum void.';
  end if;
  select ord.business_id, ord.outlet_id into o
    from public.bills bl join public.orders ord on ord.id = bl.order_id
    where bl.id = (case when request ->> 'bill_id' ~ '^[0-9a-f-]{36}$' then (request ->> 'bill_id')::uuid end);
  if o.business_id is null or not (app.has_permission(o.business_id, 'void_sale') and app.can_view_sales(o.business_id, o.outlet_id)
      and app.has_product(o.business_id, 'pos')) then
    raise exception 'Anda tidak punya izin Void Penjualan di outlet ini, atau langganan POS tidak aktif.';
  end if;
  perform set_config('app.void_made', case when request ->> 'made' in ('true', 'false') then request ->> 'made' else '' end, true);
  return app.apply_void(nobody, request);
end
$$;

revoke all on function app.void_made(), app.day_usage(uuid, boolean, timestamptz), app.void_fixes(uuid) from public, anon, authenticated;
