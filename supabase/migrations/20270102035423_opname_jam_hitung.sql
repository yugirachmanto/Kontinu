-- Opname sebagai saldo pada jam hitung (keputusan 2 Januari 2027, OP-1 sampai OP-3).

-- 1) Jam kejadian di setiap baris stok, jam hitung per baris opname, jam diterima di GR.
alter table public.stock_movements add column effective_at timestamptz;
update public.stock_movements set effective_at = created_at;
alter table public.stock_movements alter column effective_at set not null;
alter table public.stock_movements drop constraint stock_movements_kind_check;
alter table public.stock_movements add constraint stock_movements_kind_check
  check (kind in ('opening', 'in', 'usage', 'count', 'receipt', 'receipt_void', 'revalue', 'receipt_late', 'late_correction', 'count_fix'));
alter table public.stock_count_lines add column counted_at timestamptz;
update public.stock_count_lines l set counted_at = coalesce(c.submitted_at, c.created_at)
  from public.stock_counts c where c.id = l.count_id;
alter table public.goods_receipts add column received_at timestamptz;

-- Nama diawali zz supaya berjalan sesudah trigger harga, yang menentukan jenis barisnya.
create function app.movement_effective()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  r record;
begin
  if new.effective_at is not null then
    return new;
  end if;
  if new.kind in ('receipt', 'receipt_late') then
    select g.received_at, g.document_date, o.timezone into r from public.goods_receipts g
      join public.outlets o on o.id = g.outlet_id where g.id = new.ref_id;
    new.effective_at := coalesce(r.received_at,
      case when r.document_date < new.occurred_on then r.document_date::timestamp at time zone r.timezone end);
  elsif new.kind = 'receipt_void' then
    -- Batal GR berarti catatannya salah: berlaku sejak jam GR yang dibatalkan.
    select m.effective_at into new.effective_at from public.stock_movements m
      where m.ref_id = new.ref_id and m.item_id = new.item_id and m.kind in ('receipt', 'receipt_late')
      order by m.seq limit 1;
  end if;
  new.effective_at := coalesce(new.effective_at, now());
  return new;
end
$$;
create trigger zz_effective before insert on public.stock_movements
  for each row execute function app.movement_effective();

create function public.set_receipt_time(target_receipt uuid, received_local timestamp)
returns void language plpgsql security definer set search_path = '' as $$
declare
  r public.goods_receipts;
  tz text;
  at timestamptz;
begin
  select * into r from public.goods_receipts where id = target_receipt for update;
  if r.id is null or r.created_by <> auth.uid() or r.status <> 'draft' then
    raise exception 'Jam hanya bisa diubah di draf GR milik Anda.' using errcode = '42501';
  end if;
  perform app.purchase_outlet_business(r.outlet_id, 'receive_goods');
  select timezone into tz from public.outlets where id = r.outlet_id;
  at := received_local at time zone tz;
  if at > now() + interval '1 minute' then
    raise exception 'Jam diterima tidak boleh di masa depan.';
  end if;
  update public.goods_receipts set received_at = at where id = r.id;
end
$$;

-- 2) Bahan yang terpakai oleh satu hari bisnis, per porsi, dengan jam kejadian dan jam diketahui server.
-- Meja memakai jam kirim ke dapur. open_tables: ikutkan meja yang belum dibayar.
create function app.day_usage(target_day uuid, open_tables boolean)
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
    select oi.order_id, oi.menu_item_id, md.mods, sum(oi.qty - oi.voided_qty) as qty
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

-- Jam hitung opname disetujui yang sudah "menyerap" pemakaian ini sebelum penjualannya diketahui.
create function app.absorbed_by(target_outlet uuid, target_item uuid, at timestamptz, known_at timestamptz)
returns timestamptz language sql stable security definer set search_path = '' as $$
  select min(l.counted_at) from public.stock_count_lines l join public.stock_counts c on c.id = l.count_id
  where c.outlet_id = target_outlet and l.item_id = target_item and c.status = 'approved'
    and l.counted_at >= at and c.decided_at < known_at
$$;

-- 3) Stok pada suatu jam: pergerakan sampai jam itu, dikurangi penjualan sampai jam itu, sudah di-Settlement atau belum.
create function app.stock_balance_at(target_outlet uuid, target_item uuid, at timestamptz)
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
    where m.outlet_id = target_outlet and m.item_id = target_item and m.kind <> 'usage' and m.effective_at <= at;
  select (at at time zone o.timezone)::date into local_day from public.outlets o where o.id = target_outlet;
  for d in select b.id, b.business_date, app.day_state(b.closed_at, b.reopened_at) = 'settled' as settled,
      (select max(s.settled_at) from public.settlements s where s.business_day_id = b.id and s.reopened_at is null) as settled_at
      from public.business_days b where b.outlet_id = target_outlet loop
    -- Hari yang sudah di-Settlement dan seluruhnya sebelum jam itu: pakai pemakaian yang sudah dicatat.
    if d.settled and (d.business_date < local_day - 1
        or not exists (select 1 from app.day_usage(d.id, false) u where u.at > stock_balance_at.at)) then
      select coalesce(sum(m.qty), 0) into used from public.stock_movements m
        where m.outlet_id = target_outlet and m.item_id = target_item and m.kind = 'usage' and m.ref_id = d.id;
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
    end if;
  end loop;
  return round(total, 4);
end
$$;

-- 4) Yang dilihat penyetuju sebelum memutuskan.
create function public.stock_count_preview(target_count uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  c public.stock_counts;
begin
  select * into c from public.stock_counts where id = target_count;
  if c.id is null then
    raise exception 'Opname tidak ditemukan.';
  end if;
  perform app.stock_outlet_business(c.outlet_id, 'approve_count');
  return coalesce((
    select jsonb_agg(jsonb_build_object('item_id', l.item_id,
      'system', app.stock_balance_at(c.outlet_id, l.item_id, coalesce(l.counted_at, c.submitted_at, now()))))
    from public.stock_count_lines l where l.count_id = c.id), '[]'::jsonb);
end
$$;

create or replace function app.price_movement()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  bal numeric := app.stock_balance(new.outlet_id, new.item_id);
  prev numeric := app.item_cost(new.outlet_id, new.item_id, new.occurred_on);
  rest numeric;
  earlier record;
  document date;
  counted uuid;
  received timestamptz;
begin
  new.avg_after := null;
  if new.kind = 'receipt' then
    select r.document_date, r.received_at into document, received from public.goods_receipts r where r.id = new.ref_id;
    -- Jam diterima yang diisi dibandingkan dengan jam hitung; tanpa jam, berlaku aturan tanggal.
    if received is not null or document < new.occurred_on then
      select c.id into counted from public.stock_counts c
        join public.stock_count_lines l on l.count_id = c.id
        where c.outlet_id = new.outlet_id and l.item_id = new.item_id and c.status = 'approved'
          and case when received is not null then l.counted_at >= received else c.count_date >= document end
        order by l.counted_at desc, c.decided_at desc limit 1;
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

create or replace function app.late_correction()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.stock_movements (business_id, outlet_id, item_id, kind, qty, occurred_on, ref_id, unit_cost, note, effective_at)
    values (new.business_id, new.outlet_id, new.item_id, 'late_correction', -new.qty, new.occurred_on, new.ref_id, new.unit_cost,
      'Sudah terhitung di opname ' || (select to_char(c.count_date, 'DD-MM-YYYY') from public.goods_receipt_lines g
        join public.stock_counts c on c.id = g.late_count_id
        where g.receipt_id = new.ref_id and g.item_id = new.item_id limit 1),
      new.effective_at);
  return null;
end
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
  tz text;
  before jsonb := '{}';
  was jsonb;
  at timestamptz;
  last_count timestamptz;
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
    select coalesce(jsonb_object_agg(item_id, jsonb_build_object('qty', counted_qty, 'at', counted_at)), '{}') into before
      from public.stock_count_lines where count_id = c.id;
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
    -- Jam hitung: dikoreksi penghitung, atau lamanya sejak diisi (jam server), atau tetap bila jumlahnya sama.
    was := before -> item_ref::text;
    at := null;
    if nullif(x ->> 'counted_local', '') is not null then
      select o.timezone into tz from public.outlets o where o.id = target_outlet;
      at := (x ->> 'counted_local')::timestamp at time zone tz;
      if at > now() + interval '1 minute' then
        raise exception 'Baris %: jam hitung tidak boleh di masa depan.', n;
      end if;
      if at < now() - interval '24 hours' then
        raise exception 'Baris %: jam hitung paling lama 24 jam ke belakang.', n;
      end if;
    elsif nullif(x ->> 'ago', '') is not null then
      at := now() - make_interval(secs => least(greatest((x ->> 'ago')::numeric, 0), 86400)::double precision);
    end if;
    if at is not null then
      select max(l.counted_at) into last_count from public.stock_count_lines l
        join public.stock_counts s on s.id = l.count_id
        where s.outlet_id = target_outlet and l.item_id = item_ref and s.status = 'approved';
      if at <= last_count then
        raise exception 'Baris %: jam hitung harus sesudah opname terakhir barang ini.', n;
      end if;
    elsif was is not null and (was ->> 'qty')::numeric = round(amount, 4) then
      at := (was ->> 'at')::timestamptz;
    end if;
    insert into public.stock_count_lines (count_id, business_id, item_id, counted_qty, unit_price, counted_at)
      values (c.id, biz, item_ref, round(amount, 4), case when priced then round(cost, 6) end, coalesce(at, now()));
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
  at timestamptz;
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
    at := coalesce(l.counted_at, c.submitted_at);
    system := app.stock_balance_at(c.outlet_id, l.item_id, at);
    diff := l.counted_qty - system;
    update public.stock_count_lines set system_qty = system where count_id = c.id and item_id = l.item_id;
    cost := case when priced then l.unit_price end;
    if diff <> 0 or cost is not null then
      insert into public.stock_movements (business_id, outlet_id, item_id, kind, qty, occurred_on, ref_id, unit_cost, effective_at)
        values (c.business_id, c.outlet_id, l.item_id, case when opening then 'opening' else 'count' end, diff, today, c.id, cost, at);
      changed := changed + 1;
    end if;
  end loop;
  update public.stock_counts
    set status = 'approved', is_opening = opening, decided_by = auth.uid(), decided_at = now()
    where id = c.id;
  return jsonb_build_object('opening', opening, 'adjusted', changed);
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
  v numeric;
begin
  select d.id, d.business_id, d.outlet_id, d.business_date into bd from public.business_days d where d.id = target_day;
  if bd.id is null or not app.has_product(bd.business_id, 'purchasing_inventory') then
    return;
  end if;
  delete from public.stock_movements where kind in ('usage', 'count_fix') and ref_id = bd.id;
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
  delete from public.stock_movements where kind in ('usage', 'count_fix') and ref_id = target_day;
  perform app.supersede_day_drafts(target_day);
  return result;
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
          'date', m.occurred_on, 'at', m.effective_at, 'kind', m.kind, 'qty', m.qty, 'note', m.note, 'ref_id', m.ref_id,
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

revoke all on function app.movement_effective(), app.day_usage(uuid, boolean), app.absorbed_by(uuid, uuid, timestamptz, timestamptz),
  app.stock_balance_at(uuid, uuid, timestamptz) from public, anon, authenticated;
revoke all on function public.set_receipt_time(uuid, timestamp), public.stock_count_preview(uuid) from public, anon;
grant execute on function public.set_receipt_time(uuid, timestamp), public.stock_count_preview(uuid) to authenticated;
