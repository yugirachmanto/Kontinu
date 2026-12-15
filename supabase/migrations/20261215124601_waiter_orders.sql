-- Tahap P1: pesanan meja dari HP pelayan.
--
-- Isi meja yang belum dikirim hanya ada di tablet kasir, dan pesanan meja hanya dicatat dari
-- perangkat yang membuka shift. Jadi HP pelayan tidak mengubah meja langsung: pesanannya
-- disimpan di sini sebagai "menunggu", tablet kasir mengambilnya (waiter_inbox), dan kasir
-- menekan Terima dan Cetak. Terima = Kirim ke Dapur biasa (send_to_kitchen) dengan
-- waiter_order_id, sehingga antrean offline, harga server, dan tiket dapur tetap sama.
--
-- Kasir dianggap tersambung bila perangkat yang membuka shift di outlet itu melapor dalam
-- satu menit terakhir (waiter_inbox dipanggil tablet tiap 10 detik dan mencatat last_seen_at).
-- Tanpa kasir tersambung, pesanan ditolak: HP pelayan menyimpannya sebagai draf.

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
    else false
  end
$$;

-- ---------------------------------------------------------------------------
-- Tabel
-- ---------------------------------------------------------------------------

create table public.waiter_orders (
  -- Dibuat HP pelayan: kiriman ulang dengan ID yang sama tidak membuat pesanan baru.
  id uuid primary key,
  business_id uuid not null,
  outlet_id uuid not null,
  table_id uuid not null,
  -- Salinan nama meja saat dikirim.
  table_name text not null,
  -- Jumlah tamu bila meja dibuka dari pesanan ini; diabaikan bila meja sudah terbuka di kasir.
  pax smallint check (pax between 1 and 999),
  -- Isi dari server: [{ menu_item_id, name, qty, unit_price, modifiers: [{ id, group_name, name, extra_price }], note }].
  -- Harga untuk tampilan; harga yang tercatat dihitung ulang saat kasir mengirim ke dapur.
  items jsonb not null check (jsonb_typeof(items) = 'array' and jsonb_array_length(items) between 1 and 100),
  created_by uuid not null references auth.users (id),
  created_at timestamptz not null default now(),
  status text not null default 'waiting' check (status in ('waiting', 'accepted', 'rejected')),
  decided_at timestamptz,
  decided_by uuid references auth.users (id),
  device_id uuid,
  kitchen_ticket_id uuid,
  table_order_id uuid,
  reject_reason text check (char_length(reject_reason) <= 140),
  printed_at timestamptz,
  unique (business_id, id),
  foreign key (business_id, outlet_id) references public.outlets (business_id, id),
  foreign key (business_id, table_id) references public.dining_tables (business_id, id),
  foreign key (business_id, device_id) references public.devices (business_id, id),
  check ((status = 'waiting') = (decided_at is null)),
  check (status <> 'accepted' or kitchen_ticket_id is not null)
);
create index on public.waiter_orders (outlet_id, status, created_at);
create index on public.waiter_orders (created_by, created_at);

alter table public.waiter_orders enable row level security;
grant select on public.waiter_orders to authenticated;
-- Pelayan melihat pesanannya sendiri; kasir (Terima Pembayaran) melihat pesanan outletnya.
-- Perubahan hanya lewat fungsi di bawah.
create policy read on public.waiter_orders for select to authenticated using (
  app.can_access_outlet(business_id, outlet_id)
  and (created_by = (select auth.uid()) or app.has_permission(business_id, 'take_payment'))
);

-- ---------------------------------------------------------------------------
-- Isi pesanan: menu aktif yang dijual di outlet, pilihan tambahan sesuai aturan grup.
-- Aturannya sama dengan send_to_kitchen untuk kiriman yang tidak terlambat.
-- ---------------------------------------------------------------------------

create function app.waiter_order_items(target_business uuid, target_outlet uuid, items jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  item jsonb;
  mi record;
  line int := 0;
  line_qty int;
  note text;
  mod_ids uuid[];
  mods jsonb;
  out_items jsonb := '[]';
begin
  if jsonb_typeof(items) is distinct from 'array' or jsonb_array_length(items) = 0 then
    raise exception 'Belum ada item untuk dikirim.';
  end if;
  if jsonb_array_length(items) > 100 then
    raise exception 'Paling banyak 100 baris per pesanan.';
  end if;
  for item in select value from jsonb_array_elements(items) loop
    line := line + 1;
    begin
      line_qty := (item ->> 'qty')::int;
      mod_ids := coalesce(array(select (jsonb_array_elements_text(coalesce(item -> 'modifiers', '[]'::jsonb)))::uuid), '{}');
    exception when others then
      raise exception 'Data item baris % tidak sah.', line;
    end;
    if line_qty is null or line_qty not between 1 and 999 then
      raise exception 'Jumlah item baris % harus 1 sampai 999.', line;
    end if;
    note := nullif(btrim(coalesce(item ->> 'note', '')), '');
    if char_length(note) > 140 then
      raise exception 'Catatan baris % paling banyak 140 karakter.', line;
    end if;
    begin
      select m.id, m.name, coalesce(om.price, m.price) as price into mi
        from public.menu_items m
        join public.menu_categories c on c.id = m.category_id
        left join public.outlet_menu_items om on om.menu_item_id = m.id and om.outlet_id = target_outlet
        where m.id = (item ->> 'menu_item_id')::uuid and m.business_id = target_business
          and m.active and c.active and coalesce(om.available, true);
    exception when others then
      raise exception 'Data item baris % tidak sah.', line;
    end;
    if mi.id is null then
      raise exception 'Menu di baris % tidak dijual di outlet ini. Muat ulang menu.', line;
    end if;
    if cardinality(mod_ids) <> (select count(distinct x) from unnest(mod_ids) x) then
      raise exception 'Pilihan tambahan baris % kembar.', line;
    end if;
    if exists (
      select 1 from unnest(mod_ids) x
      where not exists (
        select 1 from public.modifiers md
          join public.modifier_groups g on g.id = md.group_id and g.active
          join public.item_modifier_groups ig on ig.group_id = g.id and ig.menu_item_id = mi.id
        where md.id = x and md.active)
    ) then
      raise exception 'Pilihan tambahan baris % tidak berlaku untuk menu ini. Muat ulang menu.', line;
    end if;
    if exists (
      select 1 from public.item_modifier_groups ig
        join public.modifier_groups g on g.id = ig.group_id and g.active
      where ig.menu_item_id = mi.id
        and (select count(*) from public.modifiers md where md.group_id = g.id and md.id = any (mod_ids))
          not between g.min_select and g.max_select
    ) then
      raise exception 'Pilihan tambahan baris % belum sesuai aturan grupnya.', line;
    end if;
    select coalesce(jsonb_agg(jsonb_build_object('id', md.id, 'group_name', g.name, 'name', md.name, 'extra_price', md.extra_price)
        order by g.name, md.name), '[]')
      into mods
      from public.modifiers md join public.modifier_groups g on g.id = md.group_id
      where md.id = any (mod_ids);
    out_items := out_items || jsonb_build_array(jsonb_build_object(
      'menu_item_id', mi.id, 'name', mi.name, 'qty', line_qty, 'unit_price', mi.price, 'modifiers', mods, 'note', note));
  end loop;
  return out_items;
end
$$;

-- Perangkat yang membuka shift di outlet ini dan melapor dalam satu menit terakhir.
create function app.cashier_online(target_outlet uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.shifts s join public.devices d on d.id = s.device_id
    where s.outlet_id = target_outlet and s.closed_at is null and d.revoked_at is null
      and d.last_seen_at > now() - interval '1 minute')
$$;

create function app.waiter_order_row(target uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', w.id, 'outlet_id', w.outlet_id, 'table_id', w.table_id, 'table_name', w.table_name, 'pax', w.pax,
    'items', w.items, 'created_at', w.created_at, 'status', w.status, 'decided_at', w.decided_at,
    'reject_reason', w.reject_reason, 'printed_at', w.printed_at,
    'waiter_name', coalesce(nullif(btrim(p.full_name), ''), 'Pelayan'))
  from public.waiter_orders w left join public.profiles p on p.user_id = w.created_by
  where w.id = target
$$;

-- ---------------------------------------------------------------------------
-- HP pelayan
-- ---------------------------------------------------------------------------

/** Kasir tersambung di outlet ini: tombol Kirim di HP pelayan hanya aktif bila ya. */
create function public.waiter_status(target_outlet uuid)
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
    'pos', app.has_product(o.business_id, 'pos'));
end
$$;

create function public.submit_waiter_order(request jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  wid uuid;
  target_outlet uuid;
  target_table uuid;
  pax_in int;
  o record;
  tbl record;
  w public.waiter_orders;
  out_items jsonb;
begin
  if auth.uid() is null then
    raise exception 'Masuk dulu sebelum mengirim pesanan.';
  end if;
  begin
    wid := (request ->> 'id')::uuid;
    target_outlet := (request ->> 'outlet_id')::uuid;
    target_table := (request ->> 'table_id')::uuid;
    pax_in := (request ->> 'pax')::int;
  exception when others then
    raise exception 'Data pesanan tidak sah.';
  end;
  if wid is null or target_outlet is null or target_table is null then
    raise exception 'Data pesanan tidak lengkap.';
  end if;

  select id, business_id, active into o from public.outlets where id = target_outlet;
  if o.id is null or not (app.has_permission(o.business_id, 'take_order') and app.can_access_outlet(o.business_id, o.id)
      and app.has_product(o.business_id, 'pos')) then
    raise exception 'Anda tidak punya izin kirim pesanan di outlet ini, atau langganan POS tidak aktif.';
  end if;

  -- Kiriman ulang (jaringan putus sebelum jawaban sampai): kembalikan yang sudah tercatat.
  select * into w from public.waiter_orders where id = wid;
  if w.id is not null then
    if w.created_by <> auth.uid() then
      raise exception 'ID pesanan sudah dipakai.';
    end if;
    return app.waiter_order_row(w.id) || jsonb_build_object('repeated', true);
  end if;

  if not o.active then
    raise exception 'Outlet ini nonaktif.';
  end if;
  if not exists (select 1 from public.order_type_settings where outlet_id = o.id and order_type = 'dine_in' and enabled) then
    raise exception 'Makan di Tempat tidak aktif di outlet ini.';
  end if;
  select t.id, t.name into tbl from public.dining_tables t where t.id = target_table and t.outlet_id = o.id and t.active;
  if tbl.id is null then
    raise exception 'Meja tidak ada atau tidak aktif di outlet ini. Muat ulang meja.';
  end if;
  if pax_in is not null and pax_in not between 1 and 999 then
    raise exception 'Jumlah tamu harus 1 sampai 999.';
  end if;
  if not app.cashier_online(o.id) then
    raise exception 'Kasir tidak tersambung. Bawa pesanan ke kasir.';
  end if;
  out_items := app.waiter_order_items(o.business_id, o.id, request -> 'items');

  insert into public.waiter_orders (id, business_id, outlet_id, table_id, table_name, pax, items, created_by)
    values (wid, o.business_id, o.id, tbl.id, tbl.name, pax_in, out_items, auth.uid());
  return app.waiter_order_row(wid) || jsonb_build_object('repeated', false);
end
$$;

-- ---------------------------------------------------------------------------
-- Tablet kasir
-- ---------------------------------------------------------------------------

/**
 * Pesanan pelayan yang menunggu di outlet perangkat ini (12 jam terakhir). Dipanggil tablet
 * tiap 10 detik; sekaligus menandai kasir tersambung.
 */
create function public.waiter_inbox(device_token text)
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
  return coalesce((
    select jsonb_agg(app.waiter_order_row(w.id) order by w.created_at)
    from public.waiter_orders w
    where w.outlet_id = d.outlet_id and w.status = 'waiting' and w.created_at > now() - interval '12 hours'), '[]');
end
$$;

create function public.reject_waiter_order(device_token text, target uuid, reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  d public.devices;
  w public.waiter_orders;
  why text := nullif(btrim(coalesce(reason, '')), '');
begin
  if auth.uid() is null then
    raise exception 'Masuk dulu.';
  end if;
  d := app.device_by_token(device_token);
  if not (app.has_permission(d.business_id, 'take_payment') and app.can_access_outlet(d.business_id, d.outlet_id)) then
    raise exception 'Anda tidak punya izin terima pembayaran di outlet ini.';
  end if;
  if char_length(why) > 140 then
    raise exception 'Alasan paling banyak 140 karakter.';
  end if;
  select * into w from public.waiter_orders where id = target and outlet_id = d.outlet_id for update;
  if w.id is null then
    raise exception 'Pesanan pelayan tidak ditemukan di outlet ini.';
  end if;
  if w.status = 'accepted' then
    raise exception 'Pesanan ini sudah diterima dan dikirim ke dapur.';
  end if;
  if w.status = 'waiting' then
    update public.waiter_orders set status = 'rejected', decided_at = now(), decided_by = auth.uid(), device_id = d.id, reject_reason = why
      where id = w.id;
  end if;
  return app.waiter_order_row(w.id);
end
$$;

/** Tiket pesanan pelayan sudah keluar di printer: status di HP pelayan jadi Tiket Dicetak. */
create function public.mark_waiter_order_printed(device_token text, target uuid)
returns void language plpgsql security definer set search_path = '' as $$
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
  update public.waiter_orders set printed_at = coalesce(printed_at, now())
    where id = target and outlet_id = d.outlet_id and status = 'accepted';
end
$$;

-- Terima dan Cetak = Kirim ke Dapur dengan waiter_order_id. Fungsi lama dipindah ke app dan
-- dibungkus; kiriman tanpa waiter_order_id berjalan persis seperti sebelumnya.
alter function public.send_to_kitchen(text, jsonb) set schema app;
alter function app.send_to_kitchen(text, jsonb) rename to send_to_kitchen_core;
revoke all on function app.send_to_kitchen_core(text, jsonb) from public, anon, authenticated;

create function public.send_to_kitchen(device_token text, ticket jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  wid uuid;
  r jsonb;
  d public.devices;
  w public.waiter_orders;
begin
  begin
    wid := nullif(ticket ->> 'waiter_order_id', '')::uuid;
  exception when others then
    raise exception 'Data pesanan pelayan tidak sah.';
  end;
  -- Izin, shift, meja, dan item diperiksa fungsi lama lebih dulu.
  r := app.send_to_kitchen_core(device_token, ticket);
  if wid is null then
    return r;
  end if;
  d := app.device_by_token(device_token);
  select * into w from public.waiter_orders where id = wid for update;
  if w.id is null or w.outlet_id <> d.outlet_id then
    raise exception 'Pesanan pelayan tidak ditemukan di outlet ini.';
  end if;
  if w.status = 'rejected' then
    raise exception 'Pesanan pelayan ini sudah ditolak.';
  end if;
  if w.status = 'accepted' and w.kitchen_ticket_id is distinct from (r ->> 'ticket_id')::uuid then
    raise exception 'Pesanan pelayan ini sudah diterima.';
  end if;
  if w.status = 'waiting' then
    update public.waiter_orders
      set status = 'accepted', decided_at = now(), device_id = d.id,
        decided_by = app.acting_user(d.business_id, d.outlet_id, (ticket ->> 'cashier_id')::uuid),
        kitchen_ticket_id = (r ->> 'ticket_id')::uuid, table_order_id = (r ->> 'table_order_id')::uuid
      where id = w.id;
  end if;
  return r || jsonb_build_object('waiter_order_id', wid);
end
$$;

-- ---------------------------------------------------------------------------
-- Hak jalankan.
-- ---------------------------------------------------------------------------

revoke all on function app.waiter_order_items(uuid, uuid, jsonb) from public, anon, authenticated;
revoke all on function app.cashier_online(uuid) from public, anon, authenticated;
revoke all on function app.waiter_order_row(uuid) from public, anon, authenticated;
revoke all on function public.waiter_status(uuid) from public, anon;
revoke all on function public.submit_waiter_order(jsonb) from public, anon;
revoke all on function public.waiter_inbox(text) from public, anon;
revoke all on function public.reject_waiter_order(text, uuid, text) from public, anon;
revoke all on function public.mark_waiter_order_printed(text, uuid) from public, anon;
revoke all on function public.send_to_kitchen(text, jsonb) from public, anon;
grant execute on function public.waiter_status(uuid) to authenticated;
grant execute on function public.submit_waiter_order(jsonb) to authenticated;
grant execute on function public.waiter_inbox(text) to authenticated;
grant execute on function public.reject_waiter_order(text, uuid, text) to authenticated;
grant execute on function public.mark_waiter_order_printed(text, uuid) to authenticated;
grant execute on function public.send_to_kitchen(text, jsonb) to authenticated;
