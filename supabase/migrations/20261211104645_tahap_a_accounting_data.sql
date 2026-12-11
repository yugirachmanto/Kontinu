-- Tahap A: data POS untuk Accounting (additive only).
-- 1) Kelompok pendapatan di kategori menu, disalin ke baris penjualan.
-- 2) Diskon pesanan dibagi ke baris (order_items.order_discount_share).
-- 3) Jenis pajak (PB1/PPN) per outlet, perlakuan service charge per usaha,
--    disalin ke pesanan; pajak struk disimpan per jenis.
-- 4) Fungsi peringatan menu tanpa HPP (daftar menu dan per hari bisnis).
-- record_sale tidak diubah: kolom baru diisi lewat trigger.

-- 1) Kelompok pendapatan -------------------------------------------------
alter table public.menu_categories
  add column revenue_group text not null default 'food'
  check (revenue_group in ('food', 'beverage', 'other'));
comment on column public.menu_categories.revenue_group is
  'Kelompok pendapatan untuk Accounting: food, beverage, other.';

alter table public.order_items
  add column revenue_group text check (revenue_group in ('food', 'beverage', 'other'));
comment on column public.order_items.revenue_group is
  'Salinan kelompok pendapatan kategori saat terjual.';

create function app.set_line_revenue_group() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.revenue_group is null then
    select c.revenue_group into new.revenue_group
      from public.menu_items m join public.menu_categories c on c.id = m.category_id
      where m.id = new.menu_item_id;
  end if;
  return new;
end $$;

create trigger revenue_group before insert on public.order_items
  for each row execute function app.set_line_revenue_group();

-- 2) Diskon pesanan dibagi ke baris -------------------------------------
alter table public.order_items
  add column order_discount_share bigint not null default 0 check (order_discount_share >= 0);
comment on column public.order_items.order_discount_share is
  'Bagian diskon pesanan untuk baris ini, sebanding nilai baris setelah diskon baris. Jumlah semua baris = orders.order_discount. Compliment tidak ikut.';

create function app.allocate_order_discount(target_order uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  od bigint;
  base_total bigint;
begin
  select order_discount into od from public.orders where id = target_order;
  update public.order_items set order_discount_share = 0
    where order_id = target_order and order_discount_share <> 0;
  if coalesce(od, 0) <= 0 then
    return;
  end if;
  select coalesce(sum(line_total - discount), 0) into base_total
    from public.order_items where order_id = target_order and not compliment;
  if base_total <= 0 then
    return;
  end if;
  with f as (
    select id, line_no,
      floor(od::numeric * (line_total - discount) / base_total)::bigint as fl,
      od::numeric * (line_total - discount) / base_total
        - floor(od::numeric * (line_total - discount) / base_total) as frac
    from public.order_items where order_id = target_order and not compliment
  ), left_over as (
    select od - sum(fl) as n from f
  ), r as (
    select f.id, f.fl + case when row_number() over (order by f.frac desc, f.line_no) <= (select n from left_over)
      then 1 else 0 end as share
    from f
  )
  update public.order_items oi set order_discount_share = r.share from r where oi.id = r.id;
end $$;

create function app.trg_allocate_order_discount() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform app.allocate_order_discount(new.id);
  return null;
end $$;

create trigger allocate_order_discount after update of order_discount on public.orders
  for each row when (new.order_discount is distinct from old.order_discount)
  execute function app.trg_allocate_order_discount();

-- 3) Jenis pajak dan service charge -------------------------------------
alter table public.charge_settings
  add column tax_type text not null default 'pb1' check (tax_type in ('pb1', 'ppn'));
comment on column public.charge_settings.tax_type is
  'Jenis pajak outlet: pb1 (pajak restoran daerah) atau ppn.';

alter table public.businesses
  add column service_charge_treatment text not null default 'payable'
  check (service_charge_treatment in ('payable', 'revenue'));
comment on column public.businesses.service_charge_treatment is
  'Service charge: payable = titipan untuk karyawan, revenue = pendapatan usaha.';

alter table public.orders
  add column tax_type text check (tax_type in ('pb1', 'ppn')),
  add column service_treatment text check (service_treatment in ('payable', 'revenue'));
comment on column public.orders.tax_type is 'Salinan jenis pajak outlet saat pesanan dicatat.';
comment on column public.orders.service_treatment is 'Salinan perlakuan service charge usaha saat pesanan dicatat.';

alter table public.bills
  add column tax_pb1 bigint not null default 0,
  add column tax_ppn bigint not null default 0;
comment on column public.bills.tax_pb1 is 'Bagian pajak struk yang PB1.';
comment on column public.bills.tax_ppn is 'Bagian pajak struk yang PPN.';

create function app.set_order_charge_types() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.tax_type is null then
    select cs.tax_type into new.tax_type from public.charge_settings cs where cs.outlet_id = new.outlet_id;
  end if;
  if new.service_treatment is null then
    select b.service_charge_treatment into new.service_treatment from public.businesses b where b.id = new.business_id;
  end if;
  return new;
end $$;

create trigger charge_types before insert on public.orders
  for each row execute function app.set_order_charge_types();

create function app.split_bill_tax() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  t text;
begin
  if new.tax <> 0 and new.tax_pb1 = 0 and new.tax_ppn = 0 then
    select o.tax_type into t from public.orders o where o.id = new.order_id;
    if t = 'ppn' then
      new.tax_ppn := new.tax;
    else
      new.tax_pb1 := new.tax;
    end if;
  end if;
  return new;
end $$;

create trigger split_tax before insert on public.bills
  for each row execute function app.split_bill_tax();

-- Ubah perlakuan service charge usaha (izin Atur Pajak dan Service).
create function public.set_service_charge_treatment(target_business uuid, treatment text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not (app.has_permission(target_business, 'manage_charges') and app.has_product(target_business, 'pos')) then
    raise exception 'Anda tidak punya izin mengatur pajak dan service, atau langganan POS tidak aktif.';
  end if;
  if treatment is null or treatment not in ('payable', 'revenue') then
    raise exception 'Pilih perlakuan service charge: titipan karyawan atau pendapatan usaha.';
  end if;
  update public.businesses set service_charge_treatment = treatment where id = target_business;
end $$;

-- 4) Peringatan menu tanpa HPP ------------------------------------------
-- Menu aktif yang belum diberi biaya (layar daftar menu).
create function public.menu_cost_gaps(target_business uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not app.has_permission(target_business, 'manage_menu') then
    raise exception 'Anda tidak punya izin mengatur menu.';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('menu_item_id', m.id, 'name', m.name, 'category_name', c.name)
        order by c.position, c.name, m.name)
    from public.menu_items m
    join public.menu_categories c on c.id = m.category_id
    where m.business_id = target_business and m.active and c.active
      and not exists (select 1 from public.menu_costs mc where mc.menu_item_id = m.id)
  ), '[]'::jsonb);
end $$;

-- Menu terjual tanpa HPP pada satu hari bisnis (layar Settlement).
create function public.day_cost_gaps(target_day uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  bd record;
begin
  select id, business_id, outlet_id into bd from public.business_days where id = target_day;
  if bd.id is null or not app.can_close_day(bd.business_id, bd.outlet_id) then
    raise exception 'Anda tidak punya izin Settlement di outlet ini, atau langganan POS tidak aktif.';
  end if;
  return (
    with l as (
      select oi.menu_item_id, oi.name, oi.qty - oi.voided_qty as qty,
        (oi.unit_price + oi.modifiers_price) * (oi.qty - oi.voided_qty) as amount, oi.unit_cost
      from public.order_items oi join public.orders o on o.id = oi.order_id
      join public.bills b on b.order_id = o.id
      where o.business_day_id = target_day and oi.qty > oi.voided_qty
    )
    select jsonb_build_object(
      'lines', (select count(*) from l),
      'lines_without_cost', (select count(*) from l where unit_cost is null),
      'items', coalesce((
        select jsonb_agg(jsonb_build_object('menu_item_id', menu_item_id, 'name', name, 'qty', qty, 'amount', amount)
            order by amount desc, name)
        from (select menu_item_id, min(name) as name, sum(qty) as qty, sum(amount) as amount
              from l where unit_cost is null group by menu_item_id) g
      ), '[]'::jsonb)
    )
  );
end $$;

revoke execute on function public.set_service_charge_treatment(uuid, text) from public, anon;
revoke execute on function public.menu_cost_gaps(uuid) from public, anon;
revoke execute on function public.day_cost_gaps(uuid) from public, anon;
grant execute on function public.set_service_charge_treatment(uuid, text) to authenticated;
grant execute on function public.menu_cost_gaps(uuid) to authenticated;
grant execute on function public.day_cost_gaps(uuid) to authenticated;

revoke execute on function app.set_line_revenue_group() from public, anon, authenticated;
revoke execute on function app.allocate_order_discount(uuid) from public, anon, authenticated;
revoke execute on function app.trg_allocate_order_discount() from public, anon, authenticated;
revoke execute on function app.set_order_charge_types() from public, anon, authenticated;
revoke execute on function app.split_bill_tax() from public, anon, authenticated;

-- Isi kolom baru untuk data yang sudah ada (tidak mengubah kolom lama) ---
update public.menu_categories set revenue_group = 'beverage'
  where name ~* '(minum|drink|beverage|kopi|coffee|teh|tea|jus|juice)';
update public.order_items oi set revenue_group = c.revenue_group
  from public.menu_items m join public.menu_categories c on c.id = m.category_id
  where m.id = oi.menu_item_id and oi.revenue_group is null;
update public.orders o set tax_type = cs.tax_type
  from public.charge_settings cs where cs.outlet_id = o.outlet_id and o.tax_type is null;
update public.orders o set service_treatment = b.service_charge_treatment
  from public.businesses b where b.id = o.business_id and o.service_treatment is null;
update public.bills bl set
    tax_pb1 = case when o.tax_type = 'ppn' then 0 else bl.tax end,
    tax_ppn = case when o.tax_type = 'ppn' then bl.tax else 0 end
  from public.orders o where o.id = bl.order_id and bl.tax <> 0;
select app.allocate_order_discount(id) from public.orders where order_discount > 0;
