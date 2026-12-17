-- Tahap M1: POS dua mode per outlet (keputusan 16 Desember nomor 1).
--
-- - outlets.pos_mode: 'full' (Mode Lengkap, tablet; semua fitur sekarang) atau 'simple' (Mode
--   Sederhana, HP; bayar di depan saja). Outlet lama dan outlet baru dari form pemilik menjadi
--   'full', jadi perilakunya tidak berubah. Kolom ini tidak ada di grant insert/update pengguna,
--   jadi hanya bisa diubah lewat admin_set_pos_mode (super admin Kontinu). Perubahannya tercatat
--   di audit_log oleh trigger audit outlets yang sudah ada.
-- - Server menjaga Mode Sederhana di tabelnya, supaya semua jalur ikut tertolak tanpa menyalin
--   fungsi besar: pesanan meja baru (table_orders, dibuat saat Kirim ke Dapur dari meja), tempat
--   duduk (seatings: buka, pindah, gabung meja), pesanan HP pelayan (waiter_orders), dan aksi meja
--   dari HP pelayan (waiter_table_actions). Bayar meja dan pisah bill hanya bisa untuk pesanan meja
--   yang sudah ada, dan mode tidak bisa diganti ke Sederhana selama masih ada meja terbuka, jadi
--   keduanya ikut tertutup. Tagihan sementara (waiter_bill) menolak sendiri.
-- - Antrean offline: penjualan bayar di depan tetap diterima setelah mode berubah. Bila penjualan
--   lama itu membawa meja (Makan di Tempat dengan meja), penjualannya tercatat tanpa dipasang ke
--   meja (app.seat_order mengembalikan 'invalid', sama dengan meja yang tidak sah). Kiriman meja
--   yang ditolak tampil di daftar gagal kirim kasir seperti sekarang.

alter table public.outlets add column pos_mode text not null default 'full' check (pos_mode in ('simple', 'full'));

comment on column public.outlets.pos_mode is
  'Mode POS outlet: full (Mode Lengkap, tablet) atau simple (Mode Sederhana, HP, bayar di depan saja). Hanya super admin lewat admin_set_pos_mode.';

create function app.is_simple_outlet(target_outlet uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select pos_mode = 'simple' from public.outlets where id = target_outlet), false)
$$;

-- ---------------------------------------------------------------------------
-- Penjaga tabel meja dan pesanan pelayan
-- ---------------------------------------------------------------------------

create function app.guard_pos_mode()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if app.is_simple_outlet(new.outlet_id) then
    raise exception '%', case tg_table_name
      when 'table_orders' then 'Outlet ini memakai Mode Sederhana: tidak ada pesanan meja. Bayar di depan saja.'
      when 'seatings' then 'Outlet ini memakai Mode Sederhana: tidak ada pengaturan meja.'
      else 'Outlet ini memakai Mode Sederhana: tidak ada pesanan dari HP pelayan.'
    end;
  end if;
  return new;
end
$$;

-- Nama "guard_pos_mode" diurutkan sebelum trigger "seat" di table_orders, jadi penolakan terjadi
-- sebelum tempat duduk dibuat.
create trigger guard_pos_mode before insert on public.table_orders
  for each row execute function app.guard_pos_mode();
create trigger guard_pos_mode before insert on public.seatings
  for each row execute function app.guard_pos_mode();
create trigger guard_pos_mode before insert on public.waiter_orders
  for each row execute function app.guard_pos_mode();
create trigger guard_pos_mode before insert on public.waiter_table_actions
  for each row execute function app.guard_pos_mode();

-- ---------------------------------------------------------------------------
-- Pasang pesanan langsung ke meja: sama dengan 20261209091651_seatings.sql, ditambah Mode
-- Sederhana = 'invalid' (penjualannya tetap tercatat, tanpa meja).
-- ---------------------------------------------------------------------------

create or replace function app.seat_order(target_order uuid, target_table uuid, join_occupied boolean, actor uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare
  o record;
  t record;
  s public.seatings;
  joined boolean := false;
begin
  select id, business_id, outlet_id, order_type, table_id, seating_id into o
    from public.orders where id = target_order for update;
  if o.id is null or o.order_type <> 'dine_in' or o.table_id is not null then
    return 'invalid';
  end if;
  if app.is_simple_outlet(o.outlet_id) then
    return 'invalid';
  end if;
  select id, name into t from public.dining_tables
    where id = target_table and outlet_id = o.outlet_id and active;
  if t.id is null then
    return 'invalid';
  end if;
  select * into s from public.seatings where table_id = t.id and status <> 'done' for update;
  if s.id is not null then
    if s.id = o.seating_id then
      return 'seated';
    end if;
    if s.status = 'cleaning' then
      return 'cleaning';
    end if;
    if not join_occupied then
      return 'occupied';
    end if;
    joined := true;
  else
    begin
      insert into public.seatings (business_id, outlet_id, table_id, table_name, seated_by)
        values (o.business_id, o.outlet_id, t.id, t.name, actor)
        returning * into s;
    exception when unique_violation then
      -- Meja baru saja diisi dari perangkat lain.
      return 'occupied';
    end;
  end if;
  update public.orders set seating_id = s.id where id = o.id;
  -- Pindah meja: tempat duduk lama yang jadi kosong ditutup.
  if o.seating_id is not null then
    update public.seatings x set status = 'done', cleared_at = now(), cleared_by = actor
      where x.id = o.seating_id and x.status = 'occupied'
        and not exists (select 1 from public.orders y where y.seating_id = x.id)
        and not exists (select 1 from public.table_orders y where y.seating_id = x.id);
  end if;
  return case when joined then 'joined' else 'seated' end;
end
$$;

-- ---------------------------------------------------------------------------
-- Tagihan sementara: sama dengan 20261215134618_waiter_table_actions.sql, ditambah penolakan
-- Mode Sederhana.
-- ---------------------------------------------------------------------------

create or replace function public.waiter_bill(target_outlet uuid, target_table uuid)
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
  if app.is_simple_outlet(o.id) then
    raise exception 'Outlet ini memakai Mode Sederhana: tidak ada tagihan sementara.';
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
-- Super admin: ganti mode outlet
-- ---------------------------------------------------------------------------

create function public.admin_set_pos_mode(target_outlet uuid, mode text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  o public.outlets;
  open_bills int;
  tablet_tables int;
  seated int;
  waiting_orders int;
  waiting_actions int;
  blockers text[] := '{}';
begin
  if not app.is_platform_admin() then
    raise exception 'Hanya super admin Kontinu' using errcode = '42501';
  end if;
  if mode is null or mode not in ('simple', 'full') then
    raise exception 'Pilih Mode Sederhana atau Mode Lengkap' using errcode = '22023';
  end if;
  select * into o from public.outlets where id = target_outlet for update;
  if o.id is null then
    raise exception 'Outlet tidak ditemukan' using errcode = '22023';
  end if;
  if o.pos_mode = mode then
    return;
  end if;
  if mode = 'simple' then
    select count(*) into open_bills from public.table_orders where outlet_id = o.id and status = 'open';
    select count(*) into tablet_tables from app.cashier_tables(o.id);
    select count(*) into seated from public.seatings where outlet_id = o.id and status <> 'done';
    select count(*) into waiting_orders from public.waiter_orders where outlet_id = o.id and status = 'waiting';
    select count(*) into waiting_actions from public.waiter_table_actions where outlet_id = o.id and status = 'waiting';
    if open_bills > 0 then
      blockers := blockers || format('%s pesanan meja belum dibayar', open_bills);
    end if;
    if tablet_tables > 0 then
      blockers := blockers || format('%s meja terbuka di tablet kasir', tablet_tables);
    end if;
    if seated > 0 then
      blockers := blockers || format('%s meja masih Terisi atau Perlu Dibersihkan', seated);
    end if;
    if waiting_orders + waiting_actions > 0 then
      blockers := blockers || format('%s pesanan atau permintaan HP pelayan belum diterima', waiting_orders + waiting_actions);
    end if;
    if cardinality(blockers) > 0 then
      raise exception 'Belum bisa diganti ke Mode Sederhana: %. Selesaikan dulu di kasir dan halaman Meja.',
        array_to_string(blockers, ', ') using errcode = '55000';
    end if;
  end if;
  update public.outlets set pos_mode = mode where id = o.id;
end
$$;

-- Daftar usaha di /admin: sama dengan tahap S1, ditambah outlet_list (mode tiap outlet).
create or replace function public.admin_businesses()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not app.is_platform_admin() then
    raise exception 'Hanya super admin Kontinu' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
        'id', b.id,
        'name', b.name,
        'created_at', b.created_at,
        'outlets', (select count(*) from public.outlets o where o.business_id = b.id),
        'outlet_list', coalesce((
          select jsonb_agg(jsonb_build_object('id', o.id, 'code', o.code, 'name', o.name, 'active', o.active, 'pos_mode', o.pos_mode)
            order by o.active desc, o.code)
          from public.outlets o where o.business_id = b.id), '[]'),
        'products', coalesce((
          select jsonb_agg(jsonb_build_object('product', s.product, 'active_until', s.active_until,
              'active', s.active_until is null or s.active_until >= app.today()) order by s.product)
          from public.subscriptions s where s.business_id = b.id), '[]'))
      order by b.name)
    from public.businesses b), '[]');
end
$$;

revoke execute on function app.is_simple_outlet(uuid), app.guard_pos_mode() from public, anon, authenticated;
revoke all on function public.admin_set_pos_mode(uuid, text) from public, anon;
grant execute on function public.admin_set_pos_mode(uuid, text) to authenticated;
