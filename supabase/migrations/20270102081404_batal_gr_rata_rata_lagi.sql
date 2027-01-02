-- Batal GR yang menghabiskan stok: baris batal dengan rata-rata kosong ("pakai harga awal") dilewati
-- lagi sejak price_movement ditulis ulang di 20261231170100, sehingga rata-rata lama (bisa Rp0)
-- hidup kembali. Sama dengan versi 20270102035423, kecuali syarat baris sebelum GR itu.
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
          where m.outlet_id = new.outlet_id and m.item_id = new.item_id and (m.avg_after is not null or m.kind = 'receipt_void')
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
      where x.outlet_id = m.outlet_id and x.item_id = m.item_id and x.kind in ('receipt', 'receipt_late') and g.status <> 'cancelled')
    and not exists (select 1 from public.stock_movements x
      where x.outlet_id = m.outlet_id and x.item_id = m.item_id and x.kind = 'opening' and x.unit_cost is not null);
