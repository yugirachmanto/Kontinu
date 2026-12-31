-- Batal GR yang menghabiskan stok tidak boleh meninggalkan rata-rata Rp0 atau harga pembelian
-- yang batal. Rata-rata kembali ke harga GR sah sesudahnya, atau bila tidak ada, ke rata-rata
-- sebelum GR itu; belum pernah ada = harga awal.

-- Baris receipt_void dengan avg_after kosong berarti "tidak ada rata-rata: pakai harga awal",
-- jadi ikut dipilih sebagai baris terakhir supaya harga sebelumnya tidak muncul lagi.
create or replace function app.item_cost(target_outlet uuid, target_item uuid, at date)
returns numeric language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select m.avg_after from public.stock_movements m
      where m.outlet_id = target_outlet and m.item_id = target_item and m.occurred_on <= at
        and (m.avg_after is not null or m.kind = 'receipt_void')
      order by m.seq desc limit 1),
    app.item_unit_price(target_item, at))
$$;

create or replace function app.price_movement()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  bal numeric := app.stock_balance(new.outlet_id, new.item_id);
  prev numeric := app.item_cost(new.outlet_id, new.item_id, new.occurred_on);
  rest numeric;
  first_seq bigint;
begin
  new.avg_after := null;
  if new.kind = 'receipt' then
    new.avg_after := case when bal <= 0 or prev is null then new.unit_cost
      else (bal * prev + new.qty * new.unit_cost) / (bal + new.qty) end;
  elsif new.kind = 'receipt_void' then
    rest := bal + new.qty;
    if rest > 0 and prev is not null then
      new.avg_after := greatest((bal * prev + new.qty * new.unit_cost) / rest, 0);
    else
      -- Stok habis: baris GR (termasuk bonus Rp0) dikeluarkan satu per satu, jadi hasil antara
      -- tidak dipakai.
      select min(m.seq) into first_seq from public.stock_movements m
        where m.outlet_id = new.outlet_id and m.item_id = new.item_id and m.kind = 'receipt' and m.ref_id = new.ref_id;
      select m.unit_cost into new.avg_after from public.stock_movements m
        join public.goods_receipts g on g.id = m.ref_id
        where m.outlet_id = new.outlet_id and m.item_id = new.item_id and m.kind = 'receipt'
          and m.ref_id <> new.ref_id and m.seq > first_seq and m.unit_cost > 0 and g.status <> 'cancelled'
        order by m.seq desc limit 1;
      if new.avg_after is null then
        select m.avg_after into new.avg_after from public.stock_movements m
          where m.outlet_id = new.outlet_id and m.item_id = new.item_id and m.seq < first_seq
            and (m.avg_after is not null or m.kind = 'receipt_void')
          order by m.seq desc limit 1;
      end if;
    end if;
  elsif new.kind = 'revalue' then
    new.avg_after := case when bal > 0 then greatest(coalesce(prev, 0) + coalesce(new.amount, 0) / bal, 0) else prev end;
  elsif new.kind = 'opening' and new.unit_cost is not null then
    new.avg_after := new.unit_cost;
  else
    new.unit_cost := prev;
  end if;
  return new;
end
$$;

-- Sama dengan sebelumnya, kecuali rata-rata baris batal yang kosong tidak diganti harga GR batal.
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
          'date', m.occurred_on, 'kind', m.kind, 'qty', m.qty, 'note', m.note, 'ref_id', m.ref_id,
          'balance', sum(m.qty) over (order by m.seq),
          'unit_cost', case when costs then m.unit_cost end,
          -- Rata-rata sesudah pergerakan ini.
          'average', case when costs then
            case when m.kind = 'receipt_void' then coalesce(m.avg_after, app.item_unit_price(target_item, m.occurred_on))
              else coalesce(m.avg_after, m.unit_cost) end
          end,
          'source', coalesce(g.number, i.number)) as row
      from public.stock_movements m
      left join public.goods_receipts g on g.id = m.ref_id and m.kind in ('receipt', 'receipt_void')
      left join public.purchase_invoices i on i.id = m.ref_id and m.kind = 'revalue'
      where m.outlet_id = target_outlet and m.item_id = target_item
      order by m.seq desc limit 300
    ) s), '[]'::jsonb);
end
$$;

-- Betulkan data yang sudah terkena: stok habis, semua penerimaannya batal, tanpa Saldo Awal,
-- tetapi baris batal terakhir masih menyimpan rata-rata.
update public.stock_movements m set avg_after = null
  where m.kind = 'receipt_void' and m.avg_after is not null
    and app.stock_balance(m.outlet_id, m.item_id) <= 0
    and not exists (select 1 from public.stock_movements x
      where x.outlet_id = m.outlet_id and x.item_id = m.item_id and x.seq > m.seq
        and (x.avg_after is not null or x.kind = 'receipt_void'))
    and not exists (select 1 from public.stock_movements x
      join public.goods_receipts g on g.id = x.ref_id
      where x.outlet_id = m.outlet_id and x.item_id = m.item_id and x.kind = 'receipt' and g.status <> 'cancelled')
    and not exists (select 1 from public.stock_movements x
      where x.outlet_id = m.outlet_id and x.item_id = m.item_id and x.kind = 'opening' and x.unit_cost is not null);
