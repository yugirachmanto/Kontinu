-- Riwayat penjualan hanya terlihat oleh yang punya izin "Lihat Penjualan" di outlet itu.
-- Bawaan: pemilik, manager, dan kasir; pelayan tidak. Sebelumnya semua anggota yang punya
-- akses ke outlet bisa membaca penjualan. Nomor struk berikutnya untuk kasir kini lewat
-- next_sale_numbers, jadi berjualan tidak butuh izin lihat.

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
    else false
  end
$$;

create function app.can_view_sales(target_business uuid, target_outlet uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select app.has_permission(target_business, 'view_sales') and app.can_access_outlet(target_business, target_outlet)
$$;

drop policy read on public.orders;
drop policy read on public.order_items;
drop policy read on public.order_item_modifiers;
drop policy read on public.bills;
drop policy read on public.payments;

create policy read on public.orders for select to authenticated
  using (app.can_view_sales(business_id, outlet_id));
create policy read on public.order_items for select to authenticated
  using (exists (select 1 from public.orders o where o.id = order_id and app.can_view_sales(o.business_id, o.outlet_id)));
create policy read on public.order_item_modifiers for select to authenticated
  using (exists (select 1 from public.order_items i join public.orders o on o.id = i.order_id
    where i.id = order_item_id and app.can_view_sales(o.business_id, o.outlet_id)));
create policy read on public.bills for select to authenticated
  using (exists (select 1 from public.orders o where o.id = order_id and app.can_view_sales(o.business_id, o.outlet_id)));
create policy read on public.payments for select to authenticated
  using (exists (select 1 from public.bills b join public.orders o on o.id = b.order_id
    where b.id = bill_id and app.can_view_sales(o.business_id, o.outlet_id)));

-- Nomor struk dan antrean berikutnya untuk perangkat kasir. Sebelumnya kasir membacanya dari
-- tabel penjualan; kini tabel itu butuh izin Lihat Penjualan, sedangkan kasir yang hanya boleh
-- Terima Pembayaran tetap harus bisa berjualan.
create function public.next_sale_numbers(device_token text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  d public.devices;
  day_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Masuk dulu sebelum berjualan.';
  end if;
  d := app.device_by_token(device_token);
  if not (app.has_permission(d.business_id, 'take_payment') and app.can_access_outlet(d.business_id, d.outlet_id)
      and app.has_product(d.business_id, 'pos')) then
    raise exception 'Anda tidak punya izin terima pembayaran di outlet ini, atau langganan POS tidak aktif.';
  end if;
  select business_day_id into day_id from public.shifts where outlet_id = d.outlet_id and closed_at is null;
  if day_id is null then
    raise exception 'Belum ada shift terbuka di outlet ini.';
  end if;
  return jsonb_build_object(
    'business_day_id', day_id,
    'next_seq', coalesce((select max(seq) from public.bills where device_id = d.id and business_day_id = day_id), 0) + 1,
    'next_queue', coalesce((select max(queue_number) from public.orders where business_day_id = day_id), 0) + 1);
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
  public.open_shift(text, bigint), public.close_shift(text, bigint), public.close_business_day(uuid),
  public.record_sale(text, jsonb), public.next_sale_numbers(text)
  to authenticated;
