-- Void dari antrean tablet: penjualan yang dicatat offline belum punya ID struk dan ID item
-- di tablet. Void boleh menunjuk penjualan lewat ID pesanan (order_id, sama dengan ID penjualan
-- dari tablet) dan item lewat nomor baris (line_no). Selebihnya sama dengan 20261207185441_voids.
--
-- request: { id, bill_id | order_id, lines?: [{ order_item_id | line_no, qty }], ... }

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
  -- Dari antrean tablet: penjualan ditunjuk lewat ID pesanan, karena ID struk baru ada setelah terkirim.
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

  -- Kunci outlet lalu pesanan: void, penjualan, dan tutup hari tidak boleh berbarengan.
  perform 1 from public.outlets where id = b.outlet_id for update;
  select * into o from public.orders where id = b.order_id for update;

  -- Kiriman ulang: void yang sama sudah tersimpan.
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

  select id, closed_at into bday from public.business_days where id = b.business_day_id;
  if bday.closed_at is not null and not late then
    raise exception 'Hari bisnis struk % sudah ditutup. Void tidak bisa lagi.', b.number;
  end if;

  acting := case when from_device then app.acting_user(b.business_id, b.outlet_id, (request ->> 'voided_by')::uuid) else auth.uid() end;

  -- Alasan.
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

  -- Persetujuan: izin sendiri, atau PIN (tablet saja).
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

  -- Shift tablet: tunai dikembalikan dari lacinya.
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

  -- Item yang di-void.
  if jsonb_typeof(request -> 'lines') = 'array' and jsonb_array_length(request -> 'lines') > 0 then
    for req_line in select value from jsonb_array_elements(request -> 'lines') loop
      begin
        vq := (req_line ->> 'qty')::int;
        -- Item ditunjuk lewat ID, atau lewat nomor baris (antrean tablet).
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

  -- Total sebelum dan sesudah, dan yang harus dikembalikan.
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

  -- Metode pengembalian.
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

  -- Simpan.
  insert into public.voids (id, business_id, outlet_id, order_id, bill_id, business_day_id, kind, reason, note,
      source, device_id, shift_id, voided_by, sent_by, approval, approved_by, approved_by_name, approved_at, approval_valid,
      voided_at, offline, after_settlement, before_total,
      after_gross, after_discount, after_net, after_service, after_tax, after_total, refund, refund_rounding)
    values (vid, b.business_id, b.outlet_id, o.id, bid, b.business_day_id, case when is_full then 'full' else 'partial' end,
      reason_code, note_text, case when from_device then 'device' else 'office' end, d.id, shift.id,
      acting, auth.uid(), ap.via, case when ap.via = 'pin' then ap.approver end,
      case when ap.via = 'pin' then app.user_label(ap.approver) end, ap.approved_at, ap.ok,
      v_at, late, bday.closed_at is not null, before_state.total,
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
  if bday.closed_at is not null then
    update public.business_days set late_data = true where id = bday.id;
  end if;
  -- Tunai keluar dari laci shift yang sudah ditutup (void susulan): hari shift itu ditandai.
  if from_device and shift.closed_at is not null then
    update public.business_days set late_data = true where id = shift.business_day_id and closed_at is not null;
  end if;

  return app.void_result(vid) || jsonb_build_object('repeated', false);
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
  app.can_manage_devices(uuid, uuid), app.can_view_sales(uuid, uuid)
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
  public.void_sale(text, jsonb), public.void_sale_office(jsonb)
  to authenticated;
