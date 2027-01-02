-- HPP di daftar BoM, editor BoM, dan daftar Menu mengikuti outlet yang dipilih (HPP-1 sampai HPP-5).
-- Hanya tampilan: HPP penjualan dan Settlement tidak berubah. bom_overview lama tidak diubah.

-- Rata-rata bergerak terakhir satu item di satu outlet; kosong bila belum pernah ada pembelian
-- (atau semua pembeliannya dibatalkan). Aturan barisnya sama dengan app.item_cost.
create function app.item_average(target_outlet uuid, target_item uuid, at date)
returns numeric language sql stable security definer set search_path = '' as $$
  select m.avg_after from public.stock_movements m
  where m.outlet_id = target_outlet and m.item_id = target_item and m.occurred_on <= at
    and (m.avg_after is not null or m.kind = 'receipt_void')
  order by m.seq desc limit 1
$$;

-- Harga per satuan stok untuk sekumpulan outlet: {price, source, initial}. source: 'average' | 'initial' | null.
-- Satu outlet: sama persis dengan Settlement. Beberapa outlet: total nilai stok / total qty (outlet
-- tanpa stok tidak ikut); stok habis di semua outlet: rata-rata dari harga terakhir tiap outlet yang
-- pernah membeli; belum pernah dibeli: harga awal.
create function app.item_cost_view(outlet_ids uuid[], target_item uuid, at date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  initial numeric := app.item_unit_price(target_item, at);
  price numeric;
  bought boolean;
begin
  select bool_or(a.avg is not null), avg(a.avg) into bought, price
  from (select app.item_average(o, target_item, at) as avg from unnest(outlet_ids) o) a;
  if not coalesce(bought, false) then
    return jsonb_build_object('price', initial, 'source', case when initial is not null then 'initial' end, 'initial', initial);
  end if;
  if array_length(outlet_ids, 1) > 1 then
    select coalesce(sum(s.bal * s.cost) / nullif(sum(s.bal), 0), price) into price
    from (
      select app.stock_balance(o, target_item) as bal, coalesce(app.item_average(o, target_item, at), initial) as cost
      from unnest(outlet_ids) o
    ) s
    where s.bal > 0 and s.cost is not null;
  end if;
  return jsonb_build_object('price', price, 'source', 'average', 'initial', initial);
end
$$;

-- Biaya bahan per menu untuk outlet yang dipilih, atau semua outlet aktif yang boleh diakses
-- (target_outlet kosong). with_items: juga harga setiap item, untuk editor BoM.
create function public.bom_costs(target_business uuid, target_outlet uuid default null, with_items boolean default false)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  today date := app.business_today(target_business);
  scope uuid[];
  prices jsonb := '{}'::jsonb;
  menus jsonb := '[]'::jsonb;
  m record;
  usage jsonb;
  k text;
  v numeric;
  p jsonb;
  total numeric;
  missing boolean;
  from_initial jsonb;
  from_expense jsonb;
  low numeric;
  high numeric;
begin
  if not app.can_view_costs(target_business) then
    raise exception 'Anda tidak punya izin melihat HPP.' using errcode = '42501';
  end if;
  select coalesce(array_agg(o.id), '{}') into scope from public.outlets o
  where o.business_id = target_business and app.can_access_outlet(target_business, o.id)
    and case when target_outlet is null then o.active else o.id = target_outlet end;
  if array_length(scope, 1) is null then
    raise exception 'Anda tidak punya akses ke outlet ini.' using errcode = '42501';
  end if;

  for m in select id from public.menu_items where business_id = target_business loop
    usage := app.menu_usage(m.id, today);
    if usage is null then
      menus := menus || jsonb_build_object('id', m.id, 'direct', null, 'reason', 'no_bom');
      continue;
    end if;
    total := 0;
    missing := false;
    from_initial := '[]'::jsonb;
    from_expense := '[]'::jsonb;
    for k, v in select key, value::numeric from jsonb_each_text(usage) loop
      if app.item_expensed(k::uuid) then
        from_expense := from_expense || to_jsonb(k);
        continue;
      end if;
      p := prices -> k;
      if p is null then
        p := app.item_cost_view(scope, k::uuid, today);
        prices := jsonb_set(prices, array[k], p);
      end if;
      if p ->> 'price' is null then
        missing := true;
      else
        total := total + v * (p ->> 'price')::numeric;
        if p ->> 'source' = 'initial' then
          from_initial := from_initial || to_jsonb(k);
        end if;
      end if;
    end loop;
    -- Rentang antar outlet, hanya saat melihat lebih dari satu outlet.
    low := null;
    high := null;
    if array_length(scope, 1) > 1 then
      select min(c.direct), max(c.direct) into low, high
      from (select (app.line_direct_cost_at(o, m.id, '{}', today) ->> 'direct')::numeric as direct from unnest(scope) o) c;
    end if;
    menus := menus || jsonb_build_object(
      'id', m.id, 'direct', case when not missing then total end, 'reason', case when missing then 'no_price' end,
      'min', low, 'max', high, 'initial', from_initial, 'expensed', from_expense);
  end loop;

  return jsonb_build_object(
    'menus', menus,
    'names', coalesce((select jsonb_object_agg(i.id, i.name) from public.items i where i.business_id = target_business), '{}'::jsonb),
    'items', case when with_items then coalesce((
      select jsonb_object_agg(i.id, coalesce(prices -> i.id::text, app.item_cost_view(scope, i.id, today)))
      from public.items i where i.business_id = target_business), '{}'::jsonb) end
  );
end
$$;

revoke all on function app.item_average(uuid, uuid, date), app.item_cost_view(uuid[], uuid, date) from public, anon, authenticated;
revoke all on function public.bom_costs(uuid, uuid, boolean) from public, anon;
grant execute on function public.bom_costs(uuid, uuid, boolean) to authenticated;
