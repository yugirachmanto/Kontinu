-- Belum Dapat Meja hanya menampilkan pesanan yang dibayar dalam 4 jam terakhir. Sebelumnya
-- semua pesanan di hari bisnis yang masih terbuka ikut tampil, termasuk dari hari sebelumnya
-- bila belum di-Settlement. Selain itu sama dengan 20261209091651_seatings.

-- Papan meja: tempat duduk aktif dan pesanan Makan di Tempat yang belum dapat meja.
-- Belum Dapat Meja hanya pesanan yang dibayar dalam 4 jam terakhir.
create or replace function public.seating_board(target_outlet uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  b uuid;
begin
  select business_id into b from public.outlets where id = target_outlet;
  if b is null or not app.can_seat(b, target_outlet) then
    raise exception 'Anda tidak punya izin atur tempat duduk di outlet ini.';
  end if;
  return jsonb_build_object(
    'seatings', coalesce((
      select jsonb_agg(jsonb_build_object(
          'seating_id', s.id, 'table_id', s.table_id, 'table_name', s.table_name, 'status', s.status,
          'seated_at', s.seated_at, 'left_at', s.left_at,
          'open_table_order_id', (select x.id from public.table_orders x where x.seating_id = s.id and x.status = 'open' limit 1),
          'orders', coalesce((
            select jsonb_agg(jsonb_build_object('order_id', o.id, 'bill_number', bl.number, 'queue_number', o.queue_number,
                'customer_label', o.customer_label) order by bl.paid_at)
            from public.orders o join public.bills bl on bl.order_id = o.id where o.seating_id = s.id), '[]'))
        order by s.table_name)
      from public.seatings s where s.outlet_id = target_outlet and s.status <> 'done'), '[]'),
    'unseated', coalesce((
      select jsonb_agg(jsonb_build_object('order_id', o.id, 'bill_number', bl.number, 'queue_number', o.queue_number,
          'customer_label', o.customer_label, 'paid_at', bl.paid_at,
          'items', (select string_agg(oi.qty || 'x ' || oi.name, ', ' order by oi.line_no) from public.order_items oi where oi.order_id = o.id))
        order by bl.paid_at)
      from public.orders o
        join public.bills bl on bl.order_id = o.id
        join public.business_days bd on bd.id = o.business_day_id
      where o.outlet_id = target_outlet and o.order_type = 'dine_in' and o.table_id is null and o.seating_id is null
        and bd.closed_at is null and bl.paid_at > now() - interval '4 hours'
        and not exists (select 1 from public.voids v where v.order_id = o.id and v.kind = 'full')), '[]')
  );
end
$$;
