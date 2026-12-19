-- Tahap I3b (docs/instruksi-pos-v3.md): stok masuk manual, pemakaian dari BoM saat Settlement, opname.
--
-- Stok per outlet = jumlah pergerakan (stock_movements), dalam satuan stok item:
--   opening  selisih opname pertama outlet itu ("Stock Awal")
--   in       stok masuk manual (sampai Purchasing ada)
--   usage    pemakaian bahan dari BoM, ditulis saat Settlement (negatif); dibuang saat hari dibuka ulang
--   count    selisih opname berikutnya
-- Stok boleh negatif dan ditandai. Nilai stok memakai harga awal. Item yang langsung dibebankan
-- tidak distok. Pergerakan hanya ditulis lewat fungsi, tidak ada penghapusan atau ubah langsung.
--
-- Opname: draf, diajukan, lalu disetujui orang lain dengan izin Setujui Opname (bukan penghitungnya,
-- pemilik pun tidak). Persetujuan mencatat stok menurut sistem pada saat itu dan selisihnya.

-- ---------------------------------------------------------------------------
-- 1) Izin bawaan: pemilik dan manager.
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
    else false
  end
$$;

-- ---------------------------------------------------------------------------
-- 2) Tabel
-- ---------------------------------------------------------------------------

create table public.stock_counts (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id),
  outlet_id uuid not null,
  -- Hari bisnis saat opname dibuat.
  count_date date not null,
  status text not null default 'draft' check (status in ('draft', 'submitted', 'approved', 'rejected', 'cancelled')),
  -- Opname pertama yang disetujui di outlet itu menjadi "Stock Awal".
  is_opening boolean not null default false,
  note text check (char_length(note) <= 280),
  reject_reason text check (char_length(reject_reason) <= 280),
  created_by uuid not null default auth.uid() references auth.users (id),
  created_at timestamptz not null default now(),
  submitted_at timestamptz,
  decided_by uuid references auth.users (id),
  decided_at timestamptz,
  unique (business_id, id),
  foreign key (business_id, outlet_id) references public.outlets (business_id, id),
  check (status <> 'approved' or (decided_by is not null and decided_by <> created_by))
);
-- Satu opname terbuka (draf atau diajukan) per outlet.
create unique index stock_counts_one_open on public.stock_counts (outlet_id) where status in ('draft', 'submitted');
create index on public.stock_counts (business_id, outlet_id, created_at desc);
comment on table public.stock_counts is 'Opname per outlet; yang pertama disetujui menjadi Stock Awal (tahap I3b)';

create table public.stock_count_lines (
  count_id uuid not null,
  business_id uuid not null,
  item_id uuid not null,
  counted_qty numeric(18, 4) not null check (counted_qty >= 0 and counted_qty < 1e12),
  -- Diisi saat disetujui: stok menurut sistem pada saat itu.
  system_qty numeric(18, 4),
  primary key (count_id, item_id),
  foreign key (business_id, count_id) references public.stock_counts (business_id, id) on delete cascade,
  foreign key (business_id, item_id) references public.items (business_id, id)
);
create index on public.stock_count_lines (business_id, item_id);

create table public.stock_movements (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id),
  outlet_id uuid not null,
  item_id uuid not null,
  kind text not null check (kind in ('opening', 'in', 'usage', 'count')),
  -- Dalam satuan stok; negatif untuk pemakaian dan selisih kurang.
  qty numeric(18, 4) not null check (qty <> 0),
  occurred_on date not null,
  -- usage: hari bisnis; opening dan count: opname; in: kosong.
  ref_id uuid,
  note text check (char_length(note) <= 280),
  created_by uuid default auth.uid() references auth.users (id),
  created_at timestamptz not null default now(),
  foreign key (business_id, outlet_id) references public.outlets (business_id, id),
  foreign key (business_id, item_id) references public.items (business_id, id)
);
create index on public.stock_movements (outlet_id, item_id);
create index on public.stock_movements (business_id, occurred_on);
create unique index stock_movements_usage_once on public.stock_movements (ref_id, item_id) where kind = 'usage';
comment on table public.stock_movements is 'Pergerakan stok per outlet dan item; stok = jumlahnya (tahap I3b)';

create trigger audit after insert or update or delete on public.stock_counts
  for each row execute function app.write_audit();
create trigger audit after insert or update or delete on public.stock_count_lines
  for each row execute function app.write_audit();

-- ---------------------------------------------------------------------------
-- 3) Hak baca: hanya yang mengurus stok, per outlet; tulis lewat fungsi
-- ---------------------------------------------------------------------------

create function app.can_view_stock(target_business uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select app.has_product(target_business, 'purchasing_inventory')
    and (app.has_permission(target_business, 'manage_stock') or app.has_permission(target_business, 'approve_count')
      or app.has_permission(target_business, 'manage_items') or app.has_permission(target_business, 'view_revenue'))
$$;

alter table public.stock_counts enable row level security;
alter table public.stock_count_lines enable row level security;
alter table public.stock_movements enable row level security;
grant select on public.stock_counts, public.stock_count_lines, public.stock_movements to authenticated;
create policy read on public.stock_counts for select to authenticated
  using (app.can_view_stock(business_id) and app.can_access_outlet(business_id, outlet_id));
create policy read on public.stock_movements for select to authenticated
  using (app.can_view_stock(business_id) and app.can_access_outlet(business_id, outlet_id));
create policy read on public.stock_count_lines for select to authenticated
  using (app.can_view_stock(business_id) and exists (
    select 1 from public.stock_counts c
    where c.id = count_id and c.business_id = business_id and app.can_access_outlet(c.business_id, c.outlet_id)));

-- ---------------------------------------------------------------------------
-- 4) Pembantu
-- ---------------------------------------------------------------------------

create function app.stock_balance(target_outlet uuid, target_item uuid)
returns numeric language sql stable security definer set search_path = '' as $$
  select coalesce(sum(qty), 0) from public.stock_movements where outlet_id = target_outlet and item_id = target_item
$$;

-- Izin dan akses untuk mengurus stok di satu outlet; mengembalikan usaha outlet itu.
create function app.stock_outlet_business(target_outlet uuid, target_permission public.permission_code)
returns uuid language plpgsql stable security definer set search_path = '' as $$
declare
  biz uuid;
begin
  select business_id into biz from public.outlets where id = target_outlet;
  if biz is null or not (app.has_permission(biz, target_permission) and app.has_product(biz, 'purchasing_inventory')
      and app.can_access_outlet(biz, target_outlet)) then
    raise exception 'Anda tidak punya izin untuk stok di outlet ini, atau Inventory tidak aktif.' using errcode = '42501';
  end if;
  return biz;
end
$$;

-- Item yang boleh distok: aktif, bukan langsung dibebankan.
create function app.check_stock_item(target_business uuid, target_item uuid)
returns void language plpgsql stable security definer set search_path = '' as $$
declare
  it public.items;
begin
  select * into it from public.items where id = target_item and business_id = target_business;
  if it.id is null then
    raise exception 'Item tidak ditemukan.';
  end if;
  if not it.active then
    raise exception 'Item % nonaktif.', it.code;
  end if;
  if app.item_expensed(it.id) then
    raise exception 'Item % langsung dibebankan, jadi tidak distok.', it.code;
  end if;
end
$$;

-- ---------------------------------------------------------------------------
-- 5) Pemakaian bahan saat Settlement; dibuang saat hari dibuka ulang
-- ---------------------------------------------------------------------------

-- Pemakaian bahan semua baris penjualan satu hari bisnis (dari BoM yang berlaku hari itu). Hari yang
-- di-Settlement lagi setelah dibuka ulang dihitung dari awal.
create function app.post_usage(target_day uuid)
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
  delete from public.stock_movements where kind = 'usage' and ref_id = bd.id;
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
end
$$;

-- Settlement: pemakaian bahan dicatat bersama HPP, dalam transaksi yang sama.
create or replace function public.settle_day(target_day uuid, cash_note text, confirm_unknown boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  bd record;
begin
  select id, business_id, outlet_id into bd from public.business_days where id = target_day;
  if bd.id is not null and auth.uid() is not null and app.can_close_day(bd.business_id, bd.outlet_id)
      and app.has_product(bd.business_id, 'purchasing_inventory') then
    perform app.cost_day(bd.id);
    perform app.post_usage(bd.id);
  end if;
  return app.settle_day_photo(target_day, cash_note, confirm_unknown);
end
$$;

-- Buka ulang hari: pemakaian hari itu dibuang; Settlement berikutnya mencatatnya lagi.
alter function public.reopen_day(uuid, text) set schema app;
alter function app.reopen_day(uuid, text) rename to reopen_day_core;

create function public.reopen_day(target_day uuid, reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  result jsonb;
begin
  result := app.reopen_day_core(target_day, reason);
  delete from public.stock_movements where kind = 'usage' and ref_id = target_day;
  return result;
end
$$;

-- ---------------------------------------------------------------------------
-- 6) Stok masuk manual
-- ---------------------------------------------------------------------------

-- Baris: [{item_id, qty, uom_id}]; uom_id kosong = satuan stok, selain itu satuan beli yang terdaftar.
-- Semua atau tidak sama sekali.
create function public.record_stock_in(target_outlet uuid, lines jsonb, note text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  biz uuid := app.stock_outlet_business(target_outlet, 'manage_stock');
  today date := app.business_date_now(target_outlet);
  x jsonb;
  n integer := 0;
  item_ref uuid;
  uom_ref uuid;
  amount numeric;
  f numeric;
  seen uuid[] := '{}';
  clean_note text := nullif(btrim(coalesce(note, '')), '');
begin
  if jsonb_typeof(lines) <> 'array' or jsonb_array_length(lines) not between 1 and 200 then
    raise exception 'Stok masuk berisi 1 sampai 200 baris.';
  end if;
  for x in select * from jsonb_array_elements(lines) loop
    n := n + 1;
    item_ref := nullif(x ->> 'item_id', '')::uuid;
    uom_ref := nullif(x ->> 'uom_id', '')::uuid;
    amount := nullif(x ->> 'qty', '')::numeric;
    if item_ref is null then
      raise exception 'Baris %: pilih item.', n;
    end if;
    if amount is null or amount <= 0 or amount >= 1e9 then
      raise exception 'Baris %: isi jumlah lebih dari nol.', n;
    end if;
    if item_ref = any (seen) then
      raise exception 'Baris %: item tercatat dua kali. Gabungkan jumlahnya.', n;
    end if;
    seen := seen || item_ref;
    begin
      perform app.check_stock_item(biz, item_ref);
    exception when others then
      raise exception 'Baris %: %', n, sqlerrm;
    end;
    f := 1;
    if uom_ref is not null then
      f := app.purchase_factor(item_ref, uom_ref, today);
      if f is null then
        raise exception 'Baris %: satuan itu bukan satuan stok atau satuan beli item.', n;
      end if;
    end if;
    insert into public.stock_movements (business_id, outlet_id, item_id, kind, qty, occurred_on, note)
      values (biz, target_outlet, item_ref, 'in', round(amount * f, 4), today, clean_note);
  end loop;
  return jsonb_build_object('saved', n);
end
$$;

-- ---------------------------------------------------------------------------
-- 7) Opname
-- ---------------------------------------------------------------------------

-- Simpan draf opname outlet (membuat bila target_count kosong; mengganti semua barisnya).
-- Baris: [{item_id, qty}] dalam satuan stok. Hanya pembuatnya yang mengubah.
create function public.save_stock_count(target_outlet uuid, target_count uuid, lines jsonb, note text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  biz uuid := app.stock_outlet_business(target_outlet, 'manage_stock');
  c public.stock_counts;
  x jsonb;
  n integer := 0;
  item_ref uuid;
  amount numeric;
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
    begin
      perform app.check_stock_item(biz, item_ref);
    exception when others then
      raise exception 'Baris %: %', n, sqlerrm;
    end;
    insert into public.stock_count_lines (count_id, business_id, item_id, counted_qty) values (c.id, biz, item_ref, round(amount, 4));
  end loop;
  return c.id;
end
$$;

-- Ajukan draf untuk disetujui orang lain.
create function public.submit_stock_count(target_count uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  c public.stock_counts;
begin
  select * into c from public.stock_counts where id = target_count for update;
  if c.id is null then
    raise exception 'Opname tidak ditemukan.';
  end if;
  perform app.stock_outlet_business(c.outlet_id, 'manage_stock');
  if c.created_by <> auth.uid() then
    raise exception 'Hanya penghitung yang bisa mengajukan opname ini.';
  end if;
  if c.status <> 'draft' then
    raise exception 'Opname ini sudah diajukan atau selesai.';
  end if;
  if not exists (select 1 from public.stock_count_lines where count_id = c.id) then
    raise exception 'Opname masih kosong. Isi jumlah hitung dulu.';
  end if;
  update public.stock_counts set status = 'submitted', submitted_at = now() where id = c.id;
end
$$;

-- Penghitung membatalkan opname yang belum disetujui.
create function public.cancel_stock_count(target_count uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  c public.stock_counts;
begin
  select * into c from public.stock_counts where id = target_count for update;
  if c.id is null then
    raise exception 'Opname tidak ditemukan.';
  end if;
  perform app.stock_outlet_business(c.outlet_id, 'manage_stock');
  if c.created_by <> auth.uid() then
    raise exception 'Hanya penghitung yang bisa membatalkan opname ini.';
  end if;
  if c.status not in ('draft', 'submitted') then
    raise exception 'Opname ini sudah selesai.';
  end if;
  update public.stock_counts set status = 'cancelled', decided_by = auth.uid(), decided_at = now() where id = c.id;
end
$$;

-- Penyetuju menolak opname yang diajukan, dengan alasan.
create function public.reject_stock_count(target_count uuid, reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  c public.stock_counts;
  reason_text text := nullif(btrim(coalesce(reason, '')), '');
begin
  select * into c from public.stock_counts where id = target_count for update;
  if c.id is null then
    raise exception 'Opname tidak ditemukan.';
  end if;
  perform app.stock_outlet_business(c.outlet_id, 'approve_count');
  if c.created_by = auth.uid() then
    raise exception 'Opname harus diputuskan orang lain, bukan penghitungnya.';
  end if;
  if c.status <> 'submitted' then
    raise exception 'Hanya opname yang sudah diajukan yang bisa ditolak.';
  end if;
  if reason_text is null or char_length(reason_text) > 280 then
    raise exception 'Isi alasan penolakan, paling banyak 280 karakter.';
  end if;
  update public.stock_counts
    set status = 'rejected', reject_reason = reason_text, decided_by = auth.uid(), decided_at = now()
    where id = c.id;
end
$$;

-- Setujui opname: orang lain dengan izin Setujui Opname. Mencatat stok menurut sistem dan selisihnya;
-- opname pertama di outlet itu menjadi Stock Awal.
create function public.approve_stock_count(target_count uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  c public.stock_counts;
  l record;
  system numeric;
  diff numeric;
  opening boolean;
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
  for l in select * from public.stock_count_lines where count_id = c.id order by item_id loop
    perform app.check_stock_item(c.business_id, l.item_id);
    system := app.stock_balance(c.outlet_id, l.item_id);
    diff := l.counted_qty - system;
    update public.stock_count_lines set system_qty = system where count_id = c.id and item_id = l.item_id;
    if diff <> 0 then
      insert into public.stock_movements (business_id, outlet_id, item_id, kind, qty, occurred_on, ref_id)
        values (c.business_id, c.outlet_id, l.item_id, case when opening then 'opening' else 'count' end, diff, today, c.id);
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
-- 8) Ringkasan stok per outlet
-- ---------------------------------------------------------------------------

-- Item aktif di outlet (yang distok) dengan stok, nilai (harga awal, bila boleh melihat biaya), dan tanda negatif.
create function public.stock_overview(target_outlet uuid)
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
    'opening_done', exists (select 1 from public.stock_counts where outlet_id = target_outlet and status = 'approved'),
    'items', coalesce((
      select jsonb_agg(row order by row ->> 'code') from (
        select jsonb_build_object(
          'id', i.id, 'code', i.code, 'name', i.name, 'uom', u.name,
          'qty', coalesce(b.qty, 0),
          'negative', coalesce(b.qty, 0) < 0,
          'unit_price', case when costs then app.item_unit_price(i.id, today) end,
          'value', case when costs and app.item_unit_price(i.id, today) is not null then round(coalesce(b.qty, 0) * app.item_unit_price(i.id, today)) end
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

-- ---------------------------------------------------------------------------
-- 9) Hak jalankan
-- ---------------------------------------------------------------------------

revoke all on function app.stock_balance(uuid, uuid), app.stock_outlet_business(uuid, public.permission_code),
  app.check_stock_item(uuid, uuid), app.post_usage(uuid), app.reopen_day_core(uuid, text) from public, anon, authenticated;
revoke all on function app.can_view_stock(uuid) from public, anon;
grant execute on function app.can_view_stock(uuid) to authenticated;
revoke all on function public.record_stock_in(uuid, jsonb, text), public.save_stock_count(uuid, uuid, jsonb, text),
  public.submit_stock_count(uuid), public.cancel_stock_count(uuid), public.reject_stock_count(uuid, text),
  public.approve_stock_count(uuid), public.stock_overview(uuid), public.reopen_day(uuid, text) from public, anon;
grant execute on function public.record_stock_in(uuid, jsonb, text), public.save_stock_count(uuid, uuid, jsonb, text),
  public.submit_stock_count(uuid), public.cancel_stock_count(uuid), public.reject_stock_count(uuid, text),
  public.approve_stock_count(uuid), public.stock_overview(uuid), public.reopen_day(uuid, text) to authenticated;
