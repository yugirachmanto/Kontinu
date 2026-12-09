-- Settlement: tutup hari dengan daftar syarat dan ringkasan yang dibekukan.
--
-- - Settlement menggantikan Tutup Hari (izin close_day). Syarat: semua shift hari itu ditutup,
--   dan tidak ada perangkat yang antreannya diketahui masih berisi kiriman. Perangkat yang
--   statusnya belum diketahui (belum melapor sejak shift-nya ditutup) boleh dilewati dengan
--   konfirmasi; data yang datang kemudian ditandai Ada Data Susulan seperti sebelumnya.
-- - Tablet melaporkan isi antreannya (menunggu dan perlu tindakan) setiap kali tersambung.
--   Perlu tindakan (kiriman yang ditolak) hanya peringatan, tidak menghalangi.
-- - Bila ada shift dengan selisih kas, catatan wajib diisi.
-- - Ringkasan dihitung server dan disimpan per versi. Hari yang sudah di-Settlement bisa
--   dibuka ulang oleh yang berizin Buka Ulang Hari (bawaan: pemilik), dengan alasan, hanya hari
--   terakhir yang sudah di-Settlement dan paling lama 7 hari ke belakang. Selama dibuka ulang
--   hanya koreksi (void dari back office); shift dan penjualan baru tetap masuk hari berjalan.
--   Settlement berikutnya membuat versi baru; versi lama tetap tersimpan.
-- - Settlement dan buka ulang dicatat di outbox_events untuk Accounting nanti.

create or replace function app.default_permission(target_role public.member_role, target_permission public.permission_code)
returns boolean language sql immutable set search_path = '' as $$
  select case target_permission
    when 'manage_tables' then target_role = any (array['owner', 'manager']::public.member_role[])
    when 'manage_menu' then target_role = any (array['owner', 'manager']::public.member_role[])
    when 'manage_charges' then target_role = 'owner'
    when 'manage_devices' then target_role = any (array['owner', 'manager']::public.member_role[])
    when 'run_shift' then target_role = any (array['owner', 'manager', 'cashier']::public.member_role[])
    when 'close_day' then target_role = any (array['owner', 'manager']::public.member_role[])
    when 'take_payment' then target_role = any (array['owner', 'manager', 'cashier']::public.member_role[])
    when 'view_sales' then target_role = any (array['owner', 'manager', 'cashier']::public.member_role[])
    when 'give_discount' then target_role = any (array['owner', 'manager']::public.member_role[])
    when 'give_compliment' then target_role = any (array['owner', 'manager']::public.member_role[])
    when 'void_sale' then target_role = any (array['owner', 'manager']::public.member_role[])
    when 'reopen_day' then target_role = 'owner'
    else false
  end
$$;

-- ---------------------------------------------------------------------------
-- Tabel.
-- ---------------------------------------------------------------------------

-- Hari yang sudah di-Settlement lalu dibuka ulang: closed_at tetap, reopened_at terisi
-- sampai Settlement berikutnya.
alter table public.business_days
  add column reopened_at timestamptz,
  add column reopened_by uuid references auth.users (id),
  add column reopen_reason text check (btrim(reopen_reason) <> '' and char_length(reopen_reason) <= 280),
  add constraint business_days_reopen_check check (
    (reopened_at is null) = (reopened_by is null)
    and (reopened_at is null) = (reopen_reason is null)
    and (reopened_at is null or closed_at is not null));

create table public.settlements (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null,
  outlet_id uuid not null,
  business_day_id uuid not null,
  version int not null check (version between 1 and 999),
  settled_at timestamptz not null default now(),
  settled_by uuid not null references auth.users (id),
  cash_note text check (btrim(cash_note) <> '' and char_length(cash_note) <= 280),
  -- Ada perangkat yang statusnya belum diketahui dan dilewati dengan konfirmasi.
  unknown_confirmed boolean not null default false,
  checklist jsonb not null,
  summary jsonb not null,
  -- Versi ini tidak berlaku lagi karena hari dibuka ulang.
  reopened_at timestamptz,
  reopened_by uuid references auth.users (id),
  reopen_reason text check (btrim(reopen_reason) <> '' and char_length(reopen_reason) <= 280),
  unique (business_id, id),
  unique (business_day_id, version),
  foreign key (business_id, outlet_id) references public.outlets (business_id, id),
  foreign key (outlet_id, business_day_id) references public.business_days (outlet_id, id),
  check ((reopened_at is null) = (reopened_by is null) and (reopened_at is null) = (reopen_reason is null))
);

-- Isi antrean tablet menurut laporan terakhirnya. Waktu laporan memakai jam server.
create table public.device_queue_status (
  device_id uuid primary key,
  business_id uuid not null,
  outlet_id uuid not null,
  pending int not null check (pending between 0 and 100000),
  failed int not null check (failed between 0 and 100000),
  reported_at timestamptz not null default now(),
  foreign key (business_id, device_id) references public.devices (business_id, id),
  foreign key (business_id, outlet_id) references public.outlets (business_id, id)
);

-- Kejadian untuk modul Accounting. Belum dibaca siapa pun; tidak bisa diakses pengguna.
create table public.outbox_events (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id),
  outlet_id uuid not null,
  kind text not null check (kind in ('day_settled', 'day_reopened')),
  ref_id uuid not null,
  payload jsonb not null default '{}',
  created_at timestamptz not null default now(),
  foreign key (business_id, outlet_id) references public.outlets (business_id, id)
);
create index on public.outbox_events (business_id, created_at);

alter table public.settlements enable row level security;
alter table public.device_queue_status enable row level security;
alter table public.outbox_events enable row level security;
grant select on public.settlements, public.device_queue_status to authenticated;

-- ---------------------------------------------------------------------------
-- Fungsi bantu.
-- ---------------------------------------------------------------------------

create function app.can_close_day(target_business uuid, target_outlet uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select app.has_permission(target_business, 'close_day')
    and app.can_access_outlet(target_business, target_outlet)
    and app.has_product(target_business, 'pos')
$$;

create policy read on public.settlements for select to authenticated
  using (app.can_view_sales(business_id, outlet_id) or app.can_close_day(business_id, outlet_id));
create policy read on public.device_queue_status for select to authenticated
  using (app.can_access_outlet(business_id, outlet_id));

create trigger audit after insert or update or delete on public.settlements
  for each row execute function app.write_audit();

-- Keadaan hari: open (belum di-Settlement), settled, atau reopened (dibuka ulang).
create function app.day_state(closed_at timestamptz, reopened_at timestamptz)
returns text language sql immutable set search_path = '' as $$
  select case when closed_at is null then 'open' when reopened_at is null then 'settled' else 'reopened' end
$$;

-- Daftar syarat Settlement.
--   open_shifts: shift hari itu yang masih terbuka (menghalangi).
--   devices: perangkat yang punya shift di hari itu, dengan status antreannya:
--     pending (laporan terakhir masih ada kiriman: menghalangi), unknown (belum melapor sejak
--     shift terakhirnya ditutup: perlu konfirmasi), ok.
--   differences: shift dengan selisih kas (catatan wajib).
create function app.settlement_checklist(target_day uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  with dev as (
    select dv.id, dv.number, dv.name, q.pending, q.failed, q.reported_at, ds.last_closed,
      case
        when coalesce(q.pending, 0) > 0 then 'pending'
        when q.reported_at is null or ds.any_open or q.reported_at < ds.last_closed then 'unknown'
        else 'ok'
      end as status
    from (
      select device_id, max(closed_at) as last_closed, bool_or(closed_at is null) as any_open
      from public.shifts where business_day_id = target_day group by device_id
    ) ds
    join public.devices dv on dv.id = ds.device_id
    left join public.device_queue_status q on q.device_id = dv.id
  ),
  open_shifts as (
    select s.id, s.number, dv.number as device_number
    from public.shifts s join public.devices dv on dv.id = s.device_id
    where s.business_day_id = target_day and s.closed_at is null
  ),
  diffs as (
    select s.id, s.number, s.counted_cash - s.expected_cash as difference
    from public.shifts s
    where s.business_day_id = target_day and s.closed_at is not null and s.counted_cash <> s.expected_cash
  )
  select jsonb_build_object(
    'open_shifts', coalesce((select jsonb_agg(jsonb_build_object('shift_id', id, 'number', number, 'device_number', device_number) order by number) from open_shifts), '[]'),
    'devices', coalesce((select jsonb_agg(jsonb_build_object(
        'device_id', id, 'number', number, 'name', name, 'status', status,
        'pending', pending, 'failed', failed, 'reported_at', reported_at, 'last_closed_at', last_closed) order by number) from dev), '[]'),
    'differences', coalesce((select jsonb_agg(jsonb_build_object('shift_id', id, 'number', number, 'difference', difference) order by number) from diffs), '[]'),
    'failed', coalesce((select sum(failed) from dev), 0),
    'blocked', exists (select 1 from open_shifts) or exists (select 1 from dev where status = 'pending'),
    'needs_confirm', exists (select 1 from dev where status = 'unknown'),
    'needs_note', exists (select 1 from diffs)
  )
$$;

-- Ringkasan hari: keadaan sekarang (setelah void) dari semua struk hari itu.
create function app.day_summary(target_day uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  with ord as (
    select o.id, o.order_type, o.channel_id, o.price_mismatch, o.approval_issue,
      b.id as bill_id, b.void_status, st.gross, st.discount, st.net, st.service, st.tax, st.total
    from public.orders o
    join public.bills b on b.order_id = o.id
    cross join lateral app.order_state(o.id, '{}'::jsonb) st
    where o.business_day_id = target_day
  ),
  pay as (
    select p.method_id, p.method_name, p.kind, sum(p.amount)::bigint as amount
    from public.payments p join ord on ord.bill_id = p.bill_id
    group by p.method_id, p.method_name, p.kind
  ),
  ref as (
    select r.method_id, r.method_name, r.kind, sum(r.amount)::bigint as amount
    from public.refunds r join ord on ord.bill_id = r.bill_id
    group by r.method_id, r.method_name, r.kind
  ),
  methods as (
    select coalesce(pay.method_id, ref.method_id) as method_id,
      coalesce(pay.method_name, ref.method_name) as name,
      coalesce(pay.kind, ref.kind) as kind,
      coalesce(pay.amount, 0) as received,
      coalesce(ref.amount, 0) as refunded
    from pay full join ref on ref.method_id = pay.method_id
  ),
  comp as (
    select count(*) filter (where oi.qty > oi.voided_qty) as lines,
      coalesce(sum((oi.unit_price + oi.modifiers_price) * (oi.qty - oi.voided_qty)), 0)::bigint as value,
      coalesce(sum(oi.unit_cost * (oi.qty - oi.voided_qty)), 0)::bigint as cost,
      count(*) filter (where oi.unit_cost is null and oi.qty > oi.voided_qty) as without_cost
    from public.order_items oi join ord on ord.id = oi.order_id
    where oi.compliment
  ),
  vd as (
    select v.* from public.voids v where v.business_day_id = target_day
  ),
  sh as (
    select s.*, dv.number as device_number
    from public.shifts s join public.devices dv on dv.id = s.device_id
    where s.business_day_id = target_day
  )
  select jsonb_build_object(
    'receipts', (select count(*) from ord),
    'receipts_voided', (select count(*) from ord where void_status = 'full'),
    'gross', (select coalesce(sum(gross), 0) from ord),
    'discount', (select coalesce(sum(discount), 0) from ord),
    'net', (select coalesce(sum(net), 0) from ord),
    'service', (select coalesce(sum(service), 0) from ord),
    'tax', (select coalesce(sum(tax), 0) from ord),
    'total', (select coalesce(sum(total), 0) from ord),
    'received', (select coalesce(sum(received), 0) from methods),
    'refunded', (select coalesce(sum(refunded), 0) from methods),
    'compliments', (select jsonb_build_object('lines', lines, 'value', value, 'cost', cost, 'without_cost', without_cost) from comp),
    'by_order_type', coalesce((
      select jsonb_agg(jsonb_build_object('order_type', t.order_type, 'channel_id', t.channel_id, 'channel_name', sc.name,
          'receipts', t.receipts, 'total', t.total) order by t.order_type, sc.name)
      from (select order_type, channel_id, count(*) as receipts, sum(total)::bigint as total from ord group by order_type, channel_id) t
      left join public.sales_channels sc on sc.id = t.channel_id), '[]'),
    'by_method', coalesce((
      select jsonb_agg(jsonb_build_object('method_id', method_id, 'name', name, 'kind', kind,
          'received', received, 'refunded', refunded, 'net', received - refunded) order by kind, name)
      from methods), '[]'),
    'voids', jsonb_build_object(
      'count', (select count(*) from vd),
      'full', (select count(*) from vd where kind = 'full'),
      'partial', (select count(*) from vd where kind = 'partial'),
      'refund', (select coalesce(sum(refund), 0) from vd),
      'by_reason', coalesce((select jsonb_agg(jsonb_build_object('reason', reason, 'count', n) order by n desc, reason)
        from (select reason, count(*) as n from vd group by reason) r), '[]')),
    'shifts', coalesce((
      select jsonb_agg(jsonb_build_object('shift_id', id, 'number', number, 'device_number', device_number,
          'opened_at', opened_at, 'opened_by', app.user_label(opened_by),
          'closed_at', closed_at, 'closed_by', case when closed_by is not null then app.user_label(closed_by) end,
          'opening_cash', opening_cash, 'expected_cash', expected_cash, 'counted_cash', counted_cash,
          'difference', counted_cash - expected_cash, 'conflict', conflict) order by number)
      from sh), '[]'),
    'cash_difference', (select coalesce(sum(counted_cash - expected_cash), 0) from sh where closed_at is not null),
    'flags', jsonb_build_object(
      'price_mismatch', (select count(*) from ord where price_mismatch),
      'approval_issue', (select count(*) from ord where approval_issue) + (select count(*) from vd where not approval_valid),
      'conflict_shifts', (select count(*) from sh where conflict),
      'late_voids', (select count(*) from vd where after_settlement))
  )
$$;

-- ---------------------------------------------------------------------------
-- Void: hari yang dibuka ulang menerima koreksi. Sama dengan 20261208033137_void_by_order,
-- hanya "hari terkunci" sekarang berarti sudah di-Settlement dan tidak sedang dibuka ulang.
-- ---------------------------------------------------------------------------

create or replace function app.apply_void(d public.devices, request jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  from_device boolean := d.id is not null;
  vid uuid;
  bid uuid;
  by_order uuid;
  b record;
  o public.orders;
  bday record;
  locked boolean;
  late boolean;
  v_at timestamptz;
  acting uuid;
  reason_code text;
  note_text text;
  ap record;
  issue boolean := false;
  shift record;
  voiding jsonb := '{}';
  req_line jsonb;
  li record;
  vq int;
  is_full boolean := true;
  before_state record;
  after_state record;
  paid bigint;
  refunded bigint;
  due bigint;
  r jsonb;
  pm record;
  amount bigint;
  non_cash bigint := 0;
  cash_entry jsonb;
  cash_part bigint;
  cash_given bigint;
  step int;
  rounding bigint := 0;
  seen uuid[] := '{}';
begin
  begin
    vid := (request ->> 'id')::uuid;
    bid := (request ->> 'bill_id')::uuid;
    by_order := (request ->> 'order_id')::uuid;
    v_at := coalesce((request ->> 'voided_at')::timestamptz, now());
    late := from_device and coalesce((request ->> 'offline')::boolean, false);
  exception when others then
    raise exception 'Data void tidak sah.';
  end;
  if bid is null and by_order is not null then
    select bl.id into bid from public.bills bl where bl.order_id = by_order;
    if bid is null then
      raise exception 'Penjualan untuk void ini belum ada di server. Kirim dulu penjualannya.';
    end if;
  end if;
  if vid is null or bid is null then
    raise exception 'Data void tidak lengkap.';
  end if;
  late := late or (from_device and v_at < now() - interval '2 minutes');

  select bl.id, bl.number, bl.order_id, bl.business_day_id, bl.paid_at, bl.void_status, bl.total, o2.business_id, o2.outlet_id
    into b
    from public.bills bl join public.orders o2 on o2.id = bl.order_id
    where bl.id = bid;
  if b.id is null or (from_device and b.outlet_id <> d.outlet_id) then
    raise exception 'Struk tidak ditemukan di outlet ini.';
  end if;

  perform 1 from public.outlets where id = b.outlet_id for update;
  select * into o from public.orders where id = b.order_id for update;

  if exists (select 1 from public.voids where id = vid) then
    if not exists (select 1 from public.voids where id = vid and bill_id = bid
        and (device_id is not distinct from d.id)) then
      raise exception 'ID void sudah dipakai.';
    end if;
    return app.void_result(vid) || jsonb_build_object('repeated', true);
  end if;

  if v_at > now() + interval '5 minutes' or v_at < b.paid_at - interval '5 minutes' then
    raise exception 'Jam void tidak cocok dengan jam server. Periksa pengaturan jam perangkat.';
  end if;
  if b.void_status = 'full' then
    raise exception 'Struk % sudah di-void.', b.number;
  end if;

  select id, closed_at, reopened_at into bday from public.business_days where id = b.business_day_id;
  locked := app.day_state(bday.closed_at, bday.reopened_at) = 'settled';
  if locked and not late then
    raise exception 'Hari bisnis struk % sudah ditutup. Void tidak bisa lagi.', b.number;
  end if;

  acting := case when from_device then app.acting_user(b.business_id, b.outlet_id, (request ->> 'voided_by')::uuid) else auth.uid() end;

  reason_code := request ->> 'reason';
  if reason_code is null or reason_code not in ('wrong_input', 'customer_cancel', 'complaint', 'other') then
    raise exception 'Pilih alasan void.';
  end if;
  note_text := nullif(btrim(coalesce(request ->> 'note', '')), '');
  if char_length(note_text) > 140 then
    raise exception 'Catatan void paling banyak 140 karakter.';
  end if;
  if reason_code = 'other' and note_text is null then
    raise exception 'Isi catatan untuk alasan Lainnya.';
  end if;

  if not from_device and request -> 'approval' ->> 'by' is distinct from 'own' then
    raise exception 'Void dari back office memakai izin Void Penjualan Anda sendiri.';
  end if;
  select * into ap from app.check_approval(b.business_id, b.outlet_id, acting, 'void_sale', request -> 'approval', false, v_at);
  if ap.via is null or ap.via = 'limit' then
    raise exception 'Void perlu izin Void Penjualan atau PIN penyetuju.';
  end if;
  if not ap.ok then
    if not late then
      raise exception 'Persetujuan void tidak sah: perlu izin Void Penjualan atau PIN penyetuju di outlet ini.';
    end if;
    issue := true;
  end if;

  select null::uuid as id, null::timestamptz as closed_at, null::uuid as business_day_id into shift;
  if from_device then
    select s.id, s.closed_at, s.business_day_id into shift from public.shifts s
      where s.device_id = d.id
        and (s.id = (case when request ->> 'shift_id' ~ '^[0-9a-f-]{36}$' then (request ->> 'shift_id')::uuid end)
          or (request ->> 'shift_id' is null and s.closed_at is null))
      order by s.closed_at nulls first
      limit 1;
    if shift.id is null or (shift.closed_at is not null and not late) then
      raise exception 'Buka shift dulu di perangkat ini sebelum void.';
    end if;
  end if;

  if jsonb_typeof(request -> 'lines') = 'array' and jsonb_array_length(request -> 'lines') > 0 then
    for req_line in select value from jsonb_array_elements(request -> 'lines') loop
      begin
        vq := (req_line ->> 'qty')::int;
        select id, qty, voided_qty into li from public.order_items
          where order_id = o.id
            and (id = (req_line ->> 'order_item_id')::uuid or line_no = (req_line ->> 'line_no')::int);
      exception when others then
        raise exception 'Data item void tidak sah.';
      end;
      if li.id is null then
        raise exception 'Item void tidak ada di struk ini.';
      end if;
      if voiding ? li.id::text then
        raise exception 'Item void kembar.';
      end if;
      if vq is null or vq < 1 or vq > li.qty - li.voided_qty then
        raise exception 'Jumlah void melebihi sisa item. Muat ulang struk; mungkin sudah di-void dari tempat lain.';
      end if;
      voiding := voiding || jsonb_build_object(li.id::text, vq);
    end loop;
  else
    select coalesce(jsonb_object_agg(id::text, qty - voided_qty), '{}') into voiding
      from public.order_items where order_id = o.id and qty > voided_qty;
  end if;
  if voiding = '{}' then
    raise exception 'Tidak ada item yang bisa di-void.';
  end if;
  select not exists (
    select 1 from public.order_items
    where order_id = o.id and qty - voided_qty - coalesce((voiding ->> id::text)::int, 0) > 0
  ) into is_full;

  select * into before_state from app.order_state(o.id, '{}');
  select * into after_state from app.order_state(o.id, voiding);
  select coalesce(sum(p.amount), 0) into paid from public.payments p where p.bill_id = bid;
  select coalesce(sum(rf.amount), 0) into refunded from public.refunds rf where rf.bill_id = bid;
  due := case when is_full then paid - refunded
    else least(before_state.total - after_state.total, paid - refunded) end;
  if (request ->> 'expected_refund') is distinct from due::text then
    raise exception 'Pengembalian di perangkat (%) berbeda dengan server (Rp%). Muat ulang struk.',
      coalesce('Rp' || (request ->> 'expected_refund'), 'kosong'), due;
  end if;

  step := greatest(o.cash_rounding_step, 1);
  if jsonb_typeof(coalesce(request -> 'refunds', '[]')) <> 'array' then
    raise exception 'Data pengembalian tidak sah.';
  end if;
  for r in select value from jsonb_array_elements(coalesce(request -> 'refunds', '[]')) loop
    begin
      select m.id, m.kind, m.name into pm from public.payment_methods m
        where m.id = (r ->> 'method_id')::uuid and m.business_id = b.business_id;
      amount := (r ->> 'amount')::bigint;
    exception when others then
      raise exception 'Data pengembalian tidak sah.';
    end;
    if pm.id is null then
      raise exception 'Metode pengembalian tidak dikenal.';
    end if;
    if pm.id = any (seen) then
      raise exception 'Satu metode hanya boleh dipakai sekali per pengembalian.';
    end if;
    seen := seen || pm.id;
    if o.order_type = 'online' and pm.kind <> 'channel' then
      raise exception 'Pesanan online dikembalikan lewat kanal.';
    end if;
    if pm.kind = 'cash' then
      cash_entry := r;
    else
      if amount is null or amount <= 0 then
        raise exception 'Isi jumlah untuk setiap metode pengembalian.';
      end if;
      if amount > coalesce((select sum(p.amount) from public.payments p where p.bill_id = bid and p.method_id = pm.id), 0)
          - coalesce((select sum(rf.amount) from public.refunds rf where rf.bill_id = bid and rf.method_id = pm.id), 0) then
        raise exception 'Pengembalian lewat % melebihi yang dibayar dengan metode itu.', pm.name;
      end if;
      non_cash := non_cash + amount;
    end if;
  end loop;
  if o.order_type = 'online' and non_cash <> due then
    raise exception 'Pesanan online dikembalikan lewat kanal sebesar Rp%.', due;
  end if;
  if non_cash > due then
    raise exception 'Pengembalian melebihi yang harus dikembalikan (Rp%).', due;
  end if;
  cash_part := due - non_cash;
  cash_given := cash_part - cash_part % step;
  rounding := cash_given - cash_part;
  if cash_given > 0 then
    if cash_entry is null then
      raise exception 'Pengembalian kurang Rp%. Tambahkan pengembalian tunai.', cash_given;
    end if;
    if (cash_entry ->> 'amount') is distinct from cash_given::text then
      raise exception 'Pengembalian tunai harus Rp%.', cash_given;
    end if;
  elsif cash_entry is not null then
    raise exception 'Tidak ada sisa untuk dikembalikan tunai; hapus pengembalian tunai.';
  end if;

  insert into public.voids (id, business_id, outlet_id, order_id, bill_id, business_day_id, kind, reason, note,
      source, device_id, shift_id, voided_by, sent_by, approval, approved_by, approved_by_name, approved_at, approval_valid,
      voided_at, offline, after_settlement, before_total,
      after_gross, after_discount, after_net, after_service, after_tax, after_total, refund, refund_rounding)
    values (vid, b.business_id, b.outlet_id, o.id, bid, b.business_day_id, case when is_full then 'full' else 'partial' end,
      reason_code, note_text, case when from_device then 'device' else 'office' end, d.id, shift.id,
      acting, auth.uid(), ap.via, case when ap.via = 'pin' then ap.approver end,
      case when ap.via = 'pin' then app.user_label(ap.approver) end, ap.approved_at, ap.ok,
      v_at, late, locked, before_state.total,
      after_state.gross, after_state.discount, after_state.net, after_state.service, after_state.tax, after_state.total,
      due + rounding, rounding);

  insert into public.void_lines (business_id, outlet_id, void_id, order_item_id, qty, amount, cost)
    select b.business_id, b.outlet_id, vid, oi.id, v.qty, (oi.unit_price + oi.modifiers_price) * v.qty,
      case when oi.compliment then oi.unit_cost * v.qty end
    from jsonb_each_text(voiding) v_raw
    cross join lateral (select v_raw.key::uuid as item_id, v_raw.value::int as qty) v
    join public.order_items oi on oi.id = v.item_id;

  insert into public.refunds (business_id, outlet_id, void_id, bill_id, method_id, kind, method_name, amount, shift_id)
    select b.business_id, b.outlet_id, vid, bid, m.id, m.kind, m.name,
      case when m.kind = 'cash' then cash_given else (x.value ->> 'amount')::bigint end,
      case when m.kind = 'cash' and from_device then shift.id end
    from jsonb_array_elements(coalesce(request -> 'refunds', '[]')) x
    join public.payment_methods m on m.id = (x.value ->> 'method_id')::uuid
    where m.kind <> 'cash' or cash_given > 0;

  update public.order_items oi set voided_qty = oi.voided_qty + v.value::int
    from jsonb_each_text(voiding) v where oi.id = v.key::uuid;
  update public.bills set void_status = case when is_full then 'full' else 'partial' end where id = bid;
  if locked then
    update public.business_days set late_data = true where id = bday.id;
  end if;
  if from_device and shift.closed_at is not null then
    update public.business_days set late_data = true
      where id = shift.business_day_id and closed_at is not null and reopened_at is null;
  end if;

  return app.void_result(vid) || jsonb_build_object('repeated', false);
end
$$;

-- ---------------------------------------------------------------------------
-- Fungsi yang dipanggil aplikasi.
-- ---------------------------------------------------------------------------

-- Tablet melaporkan isi antreannya: menunggu dikirim dan perlu tindakan (ditolak server).
create function public.report_queue(device_token text, pending int, failed int)
returns void language plpgsql security definer set search_path = '' as $$
declare
  d public.devices;
begin
  if auth.uid() is null then
    raise exception 'Masuk dulu.';
  end if;
  d := app.device_by_token(device_token);
  if not app.can_access_outlet(d.business_id, d.outlet_id) then
    raise exception 'Anda tidak punya akses ke outlet perangkat ini.';
  end if;
  if pending is null or failed is null or pending not between 0 and 100000 or failed not between 0 and 100000 then
    raise exception 'Laporan antrean tidak sah.';
  end if;
  insert into public.device_queue_status (device_id, business_id, outlet_id, pending, failed, reported_at)
    values (d.id, d.business_id, d.outlet_id, report_queue.pending, report_queue.failed, now())
    on conflict (device_id) do update
      set pending = excluded.pending, failed = excluded.failed, reported_at = excluded.reported_at;
  update public.devices set last_seen_at = now() where id = d.id;
end
$$;

-- Layar Settlement: keadaan hari, daftar syarat, dan ringkasan sementara.
create function public.settlement_preview(target_day uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  bd record;
begin
  select id, business_id, outlet_id, business_date, closed_at, reopened_at, late_data into bd
    from public.business_days where id = target_day;
  if bd.id is null or not app.can_close_day(bd.business_id, bd.outlet_id) then
    raise exception 'Anda tidak punya izin Settlement di outlet ini, atau langganan POS tidak aktif.';
  end if;
  return jsonb_build_object(
    'day_id', bd.id,
    'business_date', bd.business_date,
    'state', app.day_state(bd.closed_at, bd.reopened_at),
    'late_data', bd.late_data,
    'checklist', app.settlement_checklist(bd.id),
    'summary', app.day_summary(bd.id)
  );
end
$$;

create function public.settle_day(target_day uuid, cash_note text, confirm_unknown boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  bd record;
  chk jsonb;
  note_text text;
  names text;
  summ jsonb;
  ver int;
  sid uuid;
begin
  if auth.uid() is null then
    raise exception 'Masuk dulu sebelum Settlement.';
  end if;
  select id, business_id, outlet_id into bd from public.business_days where id = target_day;
  if bd.id is null or not app.can_close_day(bd.business_id, bd.outlet_id) then
    raise exception 'Anda tidak punya izin Settlement di outlet ini, atau langganan POS tidak aktif.';
  end if;

  -- Kunci outlet: Settlement, buka shift, penjualan, dan void tidak boleh berbarengan.
  perform 1 from public.outlets where id = bd.outlet_id for update;
  select id, business_id, outlet_id, business_date, closed_at, reopened_at into bd
    from public.business_days where id = target_day;
  if app.day_state(bd.closed_at, bd.reopened_at) = 'settled' then
    raise exception 'Hari bisnis % sudah di-Settlement.', to_char(bd.business_date, 'DD-MM-YYYY');
  end if;

  chk := app.settlement_checklist(bd.id);
  if jsonb_array_length(chk -> 'open_shifts') > 0 then
    raise exception 'Masih ada shift terbuka. Tutup shift dulu sebelum Settlement.';
  end if;
  select string_agg('K' || (x ->> 'number'), ', ' order by (x ->> 'number')::int) into names
    from jsonb_array_elements(chk -> 'devices') x where x ->> 'status' = 'pending';
  if names is not null then
    raise exception 'Antrean perangkat % belum terkirim. Sambungkan perangkat itu ke internet sampai antreannya kosong.', names;
  end if;
  if (chk ->> 'needs_confirm')::boolean and not coalesce(confirm_unknown, false) then
    raise exception 'Status antrean sebagian perangkat belum diketahui. Centang konfirmasi untuk tetap Settlement.';
  end if;

  note_text := nullif(btrim(coalesce(cash_note, '')), '');
  if char_length(note_text) > 280 then
    raise exception 'Catatan selisih kas paling banyak 280 karakter.';
  end if;
  if (chk ->> 'needs_note')::boolean and note_text is null then
    raise exception 'Ada selisih kas. Isi catatan selisih sebelum Settlement.';
  end if;

  summ := app.day_summary(bd.id);
  select coalesce(max(version), 0) + 1 into ver from public.settlements where business_day_id = bd.id;
  insert into public.settlements (business_id, outlet_id, business_day_id, version, settled_by, cash_note,
      unknown_confirmed, checklist, summary)
    values (bd.business_id, bd.outlet_id, bd.id, ver, auth.uid(), note_text,
      (chk ->> 'needs_confirm')::boolean, chk, summ)
    returning id into sid;
  update public.business_days
    set closed_at = coalesce(closed_at, now()), closed_by = coalesce(closed_by, auth.uid()),
      reopened_at = null, reopened_by = null, reopen_reason = null, late_data = false
    where id = bd.id;
  insert into public.outbox_events (business_id, outlet_id, kind, ref_id, payload)
    values (bd.business_id, bd.outlet_id, 'day_settled', sid,
      jsonb_build_object('business_day_id', bd.id, 'business_date', bd.business_date, 'version', ver));

  return jsonb_build_object('settlement_id', sid, 'version', ver, 'business_date', bd.business_date, 'summary', summ);
end
$$;

create function public.reopen_day(target_day uuid, reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  bd record;
  reason_text text;
  sid uuid;
begin
  if auth.uid() is null then
    raise exception 'Masuk dulu sebelum membuka ulang hari.';
  end if;
  select id, business_id, outlet_id into bd from public.business_days where id = target_day;
  if bd.id is null or not (app.has_permission(bd.business_id, 'reopen_day')
      and app.can_access_outlet(bd.business_id, bd.outlet_id) and app.has_product(bd.business_id, 'pos')) then
    raise exception 'Anda tidak punya izin Buka Ulang Hari di outlet ini, atau langganan POS tidak aktif.';
  end if;

  perform 1 from public.outlets where id = bd.outlet_id for update;
  select id, business_id, outlet_id, business_date, closed_at, reopened_at into bd
    from public.business_days where id = target_day;
  if app.day_state(bd.closed_at, bd.reopened_at) <> 'settled' then
    raise exception 'Hari bisnis % belum di-Settlement atau sedang dibuka ulang.', to_char(bd.business_date, 'DD-MM-YYYY');
  end if;
  reason_text := nullif(btrim(coalesce(reason, '')), '');
  if reason_text is null then
    raise exception 'Isi alasan membuka ulang hari.';
  end if;
  if char_length(reason_text) > 280 then
    raise exception 'Alasan paling banyak 280 karakter.';
  end if;
  if exists (select 1 from public.business_days
      where outlet_id = bd.outlet_id and closed_at is not null and business_date > bd.business_date) then
    raise exception 'Hanya hari terakhir yang sudah di-Settlement yang bisa dibuka ulang.';
  end if;
  if bd.business_date < app.business_date_now(bd.outlet_id) - 7 then
    raise exception 'Hari bisnis lebih dari 7 hari lalu tidak bisa dibuka ulang.';
  end if;

  update public.business_days
    set reopened_at = now(), reopened_by = auth.uid(), reopen_reason = reason_text
    where id = bd.id;
  update public.settlements
    set reopened_at = now(), reopened_by = auth.uid(), reopen_reason = reason_text
    where business_day_id = bd.id and reopened_at is null
    returning id into sid;
  insert into public.outbox_events (business_id, outlet_id, kind, ref_id, payload)
    values (bd.business_id, bd.outlet_id, 'day_reopened', coalesce(sid, bd.id),
      jsonb_build_object('business_day_id', bd.id, 'business_date', bd.business_date, 'reason', reason_text));

  return jsonb_build_object('business_date', bd.business_date, 'state', 'reopened');
end
$$;

-- Tutup Hari lama: sekarang Settlement hari yang sedang terbuka tanpa catatan, perangkat
-- yang statusnya belum diketahui dilewati. Dipakai layar lama sampai layar Settlement selesai.
create or replace function public.close_business_day(target_outlet uuid)
returns date language plpgsql security definer set search_path = '' as $$
declare
  o record;
  day_id uuid;
begin
  select id, business_id into o from public.outlets where id = target_outlet;
  if o.id is null or not app.can_close_day(o.business_id, o.id) then
    raise exception 'Anda tidak punya izin tutup hari di outlet ini, atau langganan POS tidak aktif.';
  end if;
  select id into day_id from public.business_days where outlet_id = target_outlet and closed_at is null;
  if day_id is null then
    raise exception 'Tidak ada hari bisnis yang terbuka di outlet ini.';
  end if;
  return (public.settle_day(day_id, null, true) ->> 'business_date')::date;
end
$$;

-- ---------------------------------------------------------------------------
-- Hak jalankan: cabut semua, lalu beri satu per satu.
-- ---------------------------------------------------------------------------

revoke execute on all functions in schema app from public, anon, authenticated;
grant execute on function
  app.has_role(uuid, public.member_role[]), app.is_member(uuid), app.can_access_outlet(uuid, uuid),
  app.can_manage_outlet(uuid, uuid), app.shares_business(uuid),
  app.has_product(uuid, public.product_code), app.has_any_product(uuid),
  app.has_permission(uuid, public.permission_code), app.default_permission(public.member_role, public.permission_code),
  app.can_manage_devices(uuid, uuid), app.can_view_sales(uuid, uuid), app.can_close_day(uuid, uuid)
  to authenticated;

revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on function
  public.invite_member(uuid, text, public.member_role, uuid[]), public.revoke_invitation(uuid),
  public.my_invitations(), public.accept_invitation(uuid), public.set_member_active(uuid, uuid, boolean),
  public.create_business(text, text, text, text, text), public.am_i_platform_admin(),
  public.can_i(uuid, public.permission_code),
  public.set_role_permission(uuid, public.member_role, public.permission_code, boolean),
  public.set_member_permission(uuid, uuid, public.permission_code, boolean),
  public.add_device(uuid, text), public.renew_pair_code(uuid), public.set_primary_device(uuid),
  public.revoke_device(uuid), public.claim_device(text),
  public.open_shift(text, jsonb), public.close_shift(text, jsonb), public.close_business_day(uuid),
  public.record_sale(text, jsonb), public.next_sale_numbers(text),
  public.set_my_pin(uuid, text, text, int), public.remove_my_pin(uuid), public.device_approvers(text),
  public.void_sale(text, jsonb), public.void_sale_office(jsonb),
  public.report_queue(text, int, int), public.settlement_preview(uuid), public.settle_day(uuid, text, boolean),
  public.reopen_day(uuid, text)
  to authenticated;
