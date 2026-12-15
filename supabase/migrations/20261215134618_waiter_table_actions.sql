-- Tahap P2: aksi meja dari HP pelayan dan tagihan sementara.
--
-- Pax, pindah, dan gabung meja dipegang tablet kasir (supaya tetap jalan offline), jadi HP
-- pelayan tidak mengubah meja langsung. Permintaannya disimpan di sini dan ditujukan ke tablet
-- yang memegang meja itu; tablet mengambilnya (waiter_sync), menerapkannya sendiri dengan fungsi
-- meja yang sudah ada, lalu melapor (finish_table_action). Tablet juga melapor meja yang terbuka
-- di tablet itu (beserta pax) tiap 10 detik, supaya HP pelayan melihat meja yang dibuka di kasir
-- dan jumlah tamunya, termasuk meja yang belum dikirim ke dapur.
--
-- Tagihan sementara (waiter_bill): isi tiket dapur tagihan meja yang terbuka di server, dengan
-- pajak dan service yang dikunci saat meja dibuka. Hitungannya di HP dengan modul yang sama
-- dengan kasir. Item yang belum dikirim ke dapur dan diskon tidak termasuk.

-- ---------------------------------------------------------------------------
-- Meja terbuka di tablet kasir
-- ---------------------------------------------------------------------------

-- Laporan terakhir tiap tablet: [{ table_order_id, table_id, pax, opened_at, merged_into }].
-- merged_into diisi untuk meja yang tagihannya digabung ke tagihan lain di tablet yang sama.
create table public.device_tables (
  device_id uuid primary key,
  business_id uuid not null,
  outlet_id uuid not null,
  tables jsonb not null default '[]' check (jsonb_typeof(tables) = 'array'),
  reported_at timestamptz not null default now(),
  foreign key (business_id, device_id) references public.devices (business_id, id),
  foreign key (business_id, outlet_id) references public.outlets (business_id, id)
);
-- Hanya lewat fungsi di bawah.
alter table public.device_tables enable row level security;

-- Meja terbuka di tablet yang sedang tersambung dan membuka shift di outlet ini.
create function app.cashier_tables(target_outlet uuid)
returns table (device_id uuid, table_order_id uuid, table_id uuid, pax int, opened_at timestamptz, merged_into uuid)
language sql stable security definer set search_path = '' as $$
  select dt.device_id, (t ->> 'table_order_id')::uuid, (t ->> 'table_id')::uuid, (t ->> 'pax')::int,
    (t ->> 'opened_at')::timestamptz, (t ->> 'merged_into')::uuid
  from public.device_tables dt
    join public.devices d on d.id = dt.device_id
    cross join lateral jsonb_array_elements(dt.tables) t
  where dt.outlet_id = target_outlet and d.revoked_at is null and d.last_seen_at > now() - interval '1 minute'
    and dt.reported_at > now() - interval '1 minute'
    and exists (select 1 from public.shifts s where s.device_id = d.id and s.closed_at is null)
$$;

-- Laporan dari tablet dirapikan: hanya meja aktif di outlet itu, angka dan ID yang sah.
create function app.clean_device_tables(target_outlet uuid, tables jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  t jsonb;
  out_tables jsonb := '[]';
  tbl uuid;
  tor uuid;
  into_id uuid;
  pax_in int;
  opened timestamptz;
begin
  if jsonb_typeof(tables) is distinct from 'array' then
    return '[]';
  end if;
  for t in select value from jsonb_array_elements(tables) limit 300 loop
    begin
      tor := (t ->> 'table_order_id')::uuid;
      tbl := (t ->> 'table_id')::uuid;
      into_id := nullif(t ->> 'merged_into', '')::uuid;
      pax_in := (t ->> 'pax')::int;
      opened := (t ->> 'opened_at')::timestamptz;
    exception when others then
      continue;
    end;
    if tor is null or tbl is null or not exists (select 1 from public.dining_tables d where d.id = tbl and d.outlet_id = target_outlet) then
      continue;
    end if;
    if pax_in is not null and pax_in not between 1 and 999 then
      pax_in := null;
    end if;
    out_tables := out_tables || jsonb_build_array(jsonb_build_object(
      'table_order_id', tor, 'table_id', tbl, 'pax', pax_in, 'opened_at', opened, 'merged_into', into_id));
  end loop;
  return out_tables;
end
$$;

-- ---------------------------------------------------------------------------
-- Permintaan aksi meja
-- ---------------------------------------------------------------------------

create table public.waiter_table_actions (
  -- Dibuat HP pelayan: kiriman ulang dengan ID yang sama tidak membuat permintaan baru.
  id uuid primary key,
  business_id uuid not null,
  outlet_id uuid not null,
  -- seat: dudukkan tamu di meja kosong; pax: ubah jumlah tamu; move: pindah ke meja lain;
  -- merge: gabung tagihan meja ini ke tagihan meja tujuan.
  kind text not null check (kind in ('seat', 'pax', 'move', 'merge')),
  table_id uuid not null,
  table_name text not null,
  to_table_id uuid,
  to_table_name text,
  pax smallint check (pax between 1 and 999),
  -- Tablet yang menerapkan: yang memegang meja itu, atau kasir utama untuk meja kosong.
  device_id uuid not null,
  created_by uuid not null references auth.users (id),
  created_at timestamptz not null default now(),
  status text not null default 'waiting' check (status in ('waiting', 'applied', 'rejected')),
  decided_at timestamptz,
  reject_reason text check (char_length(reject_reason) <= 140),
  unique (business_id, id),
  foreign key (business_id, outlet_id) references public.outlets (business_id, id),
  foreign key (business_id, table_id) references public.dining_tables (business_id, id),
  foreign key (business_id, to_table_id) references public.dining_tables (business_id, id),
  foreign key (business_id, device_id) references public.devices (business_id, id),
  check ((status = 'waiting') = (decided_at is null)),
  check ((kind in ('seat', 'pax')) = (pax is not null)),
  check ((kind in ('move', 'merge')) = (to_table_id is not null and to_table_name is not null)),
  check (to_table_id is distinct from table_id)
);
create index on public.waiter_table_actions (device_id, status, created_at);
create index on public.waiter_table_actions (created_by, created_at);

alter table public.waiter_table_actions enable row level security;
grant select on public.waiter_table_actions to authenticated;
-- Sama dengan waiter_orders: pelayan melihat permintaannya sendiri, kasir melihat outletnya.
create policy read on public.waiter_table_actions for select to authenticated using (
  app.can_access_outlet(business_id, outlet_id)
  and (created_by = (select auth.uid()) or app.has_permission(business_id, 'take_payment'))
);

create function app.table_action_row(target uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', a.id, 'kind', a.kind, 'table_id', a.table_id, 'table_name', a.table_name,
    'to_table_id', a.to_table_id, 'to_table_name', a.to_table_name, 'pax', a.pax,
    'created_at', a.created_at, 'status', a.status, 'decided_at', a.decided_at, 'reject_reason', a.reject_reason,
    'waiter_name', coalesce(nullif(btrim(p.full_name), ''), 'Pelayan'))
  from public.waiter_table_actions a left join public.profiles p on p.user_id = a.created_by
  where a.id = target
$$;

-- ---------------------------------------------------------------------------
-- HP pelayan
-- ---------------------------------------------------------------------------

/**
 * Kasir tersambung, ditambah meja yang terbuka di tablet kasir yang tersambung (dengan pax).
 * Isi lama (cashier_online, shift_open, pos) tidak berubah.
 */
create or replace function public.waiter_status(target_outlet uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  o record;
begin
  select id, business_id into o from public.outlets where id = target_outlet;
  if o.id is null or not (app.has_permission(o.business_id, 'take_order') and app.can_access_outlet(o.business_id, o.id)) then
    raise exception 'Anda tidak punya izin kirim pesanan di outlet ini.';
  end if;
  return jsonb_build_object(
    'cashier_online', app.cashier_online(o.id),
    'shift_open', exists (select 1 from public.shifts s where s.outlet_id = o.id and s.closed_at is null),
    'pos', app.has_product(o.business_id, 'pos'),
    'tables', coalesce((
      select jsonb_agg(jsonb_build_object(
          'table_id', c.table_id, 'table_order_id', c.table_order_id, 'pax', c.pax, 'opened_at', c.opened_at,
          'merged_into_table_id', (select m.table_id from app.cashier_tables(o.id) m where m.table_order_id = c.merged_into limit 1)))
      from app.cashier_tables(o.id) c), '[]'));
end
$$;

create function public.submit_table_action(request jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  aid uuid;
  act text;
  target_outlet uuid;
  target_table uuid;
  to_table uuid;
  pax_in int;
  o record;
  tbl record;
  dst_id uuid;
  dst_name text;
  a public.waiter_table_actions;
  holder uuid;
  to_holder uuid;
  seat public.seatings;
begin
  if auth.uid() is null then
    raise exception 'Masuk dulu sebelum mengubah meja.';
  end if;
  begin
    aid := (request ->> 'id')::uuid;
    act := request ->> 'kind';
    target_outlet := (request ->> 'outlet_id')::uuid;
    target_table := (request ->> 'table_id')::uuid;
    to_table := nullif(request ->> 'to_table_id', '')::uuid;
    pax_in := (request ->> 'pax')::int;
  exception when others then
    raise exception 'Data permintaan meja tidak sah.';
  end;
  if aid is null or target_outlet is null or target_table is null or act is null
      or act not in ('seat', 'pax', 'move', 'merge') then
    raise exception 'Data permintaan meja tidak lengkap.';
  end if;

  select id, business_id, active into o from public.outlets where id = target_outlet;
  if o.id is null or not (app.has_permission(o.business_id, 'take_order') and app.can_access_outlet(o.business_id, o.id)
      and app.has_product(o.business_id, 'pos')) then
    raise exception 'Anda tidak punya izin kirim pesanan di outlet ini, atau langganan POS tidak aktif.';
  end if;

  -- Kiriman ulang: kembalikan yang sudah tercatat.
  select * into a from public.waiter_table_actions where id = aid;
  if a.id is not null then
    if a.created_by <> auth.uid() then
      raise exception 'ID permintaan sudah dipakai.';
    end if;
    return app.table_action_row(a.id) || jsonb_build_object('repeated', true);
  end if;

  if not o.active then
    raise exception 'Outlet ini nonaktif.';
  end if;
  select t.id, t.name into tbl from public.dining_tables t where t.id = target_table and t.outlet_id = o.id and t.active;
  if tbl.id is null then
    raise exception 'Meja tidak ada atau tidak aktif di outlet ini. Muat ulang meja.';
  end if;
  if act in ('seat', 'pax') then
    if pax_in is null or pax_in not between 1 and 999 then
      raise exception 'Jumlah tamu harus 1 sampai 999.';
    end if;
    to_table := null;
  else
    pax_in := null;
    if to_table is null then
      raise exception 'Pilih meja tujuan.';
    end if;
    select t.id, t.name into dst_id, dst_name from public.dining_tables t where t.id = to_table and t.outlet_id = o.id and t.active;
    if dst_id is null then
      raise exception 'Meja tujuan tidak ada atau tidak aktif di outlet ini. Muat ulang meja.';
    end if;
    if dst_id = tbl.id then
      raise exception 'Pilih meja lain.';
    end if;
  end if;
  if not app.cashier_online(o.id) then
    raise exception 'Kasir tidak tersambung. Minta kasir mengubah meja.';
  end if;

  select c.device_id into holder from app.cashier_tables(o.id) c where c.table_id = tbl.id limit 1;

  if act = 'seat' then
    if not exists (select 1 from public.order_type_settings where outlet_id = o.id and order_type = 'dine_in' and enabled) then
      raise exception 'Makan di Tempat tidak aktif di outlet ini.';
    end if;
    if holder is not null then
      raise exception 'Meja % sudah terbuka di kasir.', tbl.name;
    end if;
    select * into seat from public.seatings where table_id = tbl.id and status <> 'done';
    if seat.status = 'cleaning' then
      raise exception 'Meja % belum ditandai siap. Tandai Meja Siap dulu.', tbl.name;
    elsif seat.status = 'occupied' then
      raise exception 'Meja % masih terisi. Tandai Pelanggan Pulang dulu, atau pilih meja lain.', tbl.name;
    end if;
    -- Meja kosong dibuka di tablet yang membuka shift. Tablet lama (belum melapor meja lewat
    -- waiter_sync) tidak bisa menerapkan aksi meja.
    select d.id into holder from public.devices d
      join public.device_tables dt on dt.device_id = d.id and dt.reported_at > now() - interval '1 minute'
      where d.outlet_id = o.id and d.revoked_at is null and d.last_seen_at > now() - interval '1 minute'
        and exists (select 1 from public.shifts s where s.device_id = d.id and s.closed_at is null)
      order by d.is_primary desc, d.last_seen_at desc
      limit 1;
    if holder is null then
      raise exception 'Tablet kasir perlu dimuat ulang sebelum menerima permintaan meja.';
    end if;
  else
    if holder is null then
      raise exception 'Meja % tidak terbuka di tablet kasir yang tersambung.', tbl.name;
    end if;
    if act in ('move', 'merge') then
      select c.device_id into to_holder from app.cashier_tables(o.id) c where c.table_id = dst_id limit 1;
      if to_holder is not null and to_holder <> holder then
        raise exception 'Meja % terbuka di tablet kasir lain. Minta kasir mengubahnya.', dst_name;
      end if;
      if act = 'move' and to_holder is not null then
        raise exception 'Meja % sudah punya tagihan. Pakai Gabung Meja.', dst_name;
      end if;
      if act = 'merge' and to_holder is null then
        raise exception 'Meja % belum punya tagihan terbuka. Pakai Pindah Meja.', dst_name;
      end if;
    end if;
  end if;

  insert into public.waiter_table_actions (id, business_id, outlet_id, kind, table_id, table_name, to_table_id, to_table_name, pax, device_id, created_by)
    values (aid, o.business_id, o.id, act, tbl.id, tbl.name, dst_id, dst_name, pax_in, holder, auth.uid());
  return app.table_action_row(aid) || jsonb_build_object('repeated', false);
end
$$;

/**
 * Tagihan sementara satu meja: tiket dapur tagihan terbuka meja itu (beserta meja yang digabung),
 * pajak dan service yang dikunci saat meja dibuka. Kosong bila belum ada yang dikirim ke dapur.
 */
create function public.waiter_bill(target_outlet uuid, target_table uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  o record;
  s public.seatings;
  bill public.table_orders;
begin
  select id, business_id into o from public.outlets where id = target_outlet;
  if o.id is null or not (app.has_permission(o.business_id, 'take_order') and app.can_access_outlet(o.business_id, o.id)) then
    raise exception 'Anda tidak punya izin kirim pesanan di outlet ini.';
  end if;
  select * into s from public.seatings where table_id = target_table and outlet_id = o.id and status = 'occupied';
  if s.id is not null then
    select * into bill from public.table_orders where id = app.group_open_bill(coalesce(s.linked_to, s.id));
  end if;
  if bill.id is null then
    return jsonb_build_object('table_order_id', null, 'lines', '[]'::jsonb);
  end if;
  return jsonb_build_object(
    'table_order_id', bill.id,
    'table_name', bill.table_name,
    'opened_at', bill.opened_at,
    'charges', bill.charges,
    'tables', coalesce((
      select jsonb_agg(x.table_name order by x.table_name)
      from public.table_orders x where x.id = bill.id or (x.status = 'merged' and x.merged_into = bill.id)), '[]'),
    'lines', coalesce((
      select jsonb_agg(line order by k.sent_at, k.number, n)
      from public.kitchen_tickets k
        cross join lateral jsonb_array_elements(k.items) with ordinality as l(line, n)
      where k.table_order_id = bill.id
        or k.table_order_id in (select x.id from public.table_orders x where x.status = 'merged' and x.merged_into = bill.id)), '[]'));
end
$$;

-- ---------------------------------------------------------------------------
-- Tablet kasir
-- ---------------------------------------------------------------------------

/**
 * Pengganti waiter_inbox untuk tablet baru: lapor meja yang terbuka di tablet, ambil pesanan
 * pelayan yang menunggu di outlet, dan permintaan aksi meja untuk tablet ini. Sekaligus
 * menandai kasir tersambung. waiter_inbox tetap ada untuk tablet yang belum diperbarui.
 */
create function public.waiter_sync(device_token text, tables jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  d public.devices;
begin
  if auth.uid() is null then
    raise exception 'Masuk dulu.';
  end if;
  d := app.device_by_token(device_token);
  if not (app.has_permission(d.business_id, 'take_payment') and app.can_access_outlet(d.business_id, d.outlet_id)) then
    raise exception 'Anda tidak punya izin terima pembayaran di outlet ini.';
  end if;
  update public.devices set last_seen_at = now() where id = d.id;
  insert into public.device_tables (device_id, business_id, outlet_id, tables, reported_at)
    values (d.id, d.business_id, d.outlet_id, app.clean_device_tables(d.outlet_id, tables), now())
    on conflict (device_id) do update set tables = excluded.tables, outlet_id = excluded.outlet_id, reported_at = excluded.reported_at;
  return jsonb_build_object(
    'orders', coalesce((
      select jsonb_agg(app.waiter_order_row(w.id) order by w.created_at)
      from public.waiter_orders w
      where w.outlet_id = d.outlet_id and w.status = 'waiting' and w.created_at > now() - interval '12 hours'), '[]'),
    'actions', coalesce((
      select jsonb_agg(app.table_action_row(a.id) order by a.created_at)
      from public.waiter_table_actions a
      where a.device_id = d.id and a.status = 'waiting' and a.created_at > now() - interval '12 hours'), '[]'));
end
$$;

/** Hasil aksi meja dari tablet: diterapkan, atau ditolak dengan alasan untuk HP pelayan. */
create function public.finish_table_action(device_token text, target uuid, applied boolean, reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  d public.devices;
  a public.waiter_table_actions;
  why text := nullif(btrim(coalesce(reason, '')), '');
begin
  if auth.uid() is null then
    raise exception 'Masuk dulu.';
  end if;
  d := app.device_by_token(device_token);
  if not (app.has_permission(d.business_id, 'take_payment') and app.can_access_outlet(d.business_id, d.outlet_id)) then
    raise exception 'Anda tidak punya izin terima pembayaran di outlet ini.';
  end if;
  select * into a from public.waiter_table_actions where id = target and device_id = d.id for update;
  if a.id is null then
    raise exception 'Permintaan meja tidak ditemukan untuk tablet ini.';
  end if;
  if a.status = 'waiting' then
    update public.waiter_table_actions
      set status = case when coalesce(applied, false) then 'applied' else 'rejected' end, decided_at = now(),
        reject_reason = case when coalesce(applied, false) then null else left(coalesce(why, 'Ditolak tablet kasir.'), 140) end
      where id = a.id;
  end if;
  return app.table_action_row(a.id);
end
$$;

-- ---------------------------------------------------------------------------
-- Hak jalankan.
-- ---------------------------------------------------------------------------

revoke all on function app.cashier_tables(uuid) from public, anon, authenticated;
revoke all on function app.clean_device_tables(uuid, jsonb) from public, anon, authenticated;
revoke all on function app.table_action_row(uuid) from public, anon, authenticated;
revoke all on function public.waiter_status(uuid) from public, anon;
revoke all on function public.submit_table_action(jsonb) from public, anon;
revoke all on function public.waiter_bill(uuid, uuid) from public, anon;
revoke all on function public.waiter_sync(text, jsonb) from public, anon;
revoke all on function public.finish_table_action(text, uuid, boolean, text) from public, anon;
grant execute on function public.waiter_status(uuid) to authenticated;
grant execute on function public.submit_table_action(jsonb) to authenticated;
grant execute on function public.waiter_bill(uuid, uuid) to authenticated;
grant execute on function public.waiter_sync(text, jsonb) to authenticated;
grant execute on function public.finish_table_action(text, uuid, boolean, text) to authenticated;
