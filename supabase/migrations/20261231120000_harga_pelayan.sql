-- Harga pesanan HP pelayan memakai tanggal yang sama dengan kasir (perbaikan tahap H1).
--
-- Kasir memberi harga menurut tanggal hari bisnis yang sedang terbuka, sedangkan pesanan HP
-- memakai tanggal kalender. Antara tengah malam dan jam ganti hari keduanya bisa berbeda bila
-- ada harga yang mulai berlaku. Yang berubah hanya harga tampilan pesanan menunggu: harga yang
-- ditagih sejak dulu dihitung ulang saat kasir mengirim ke dapur.
--
-- Hari bisnis yang terbuka dipakai; bila tidak ada, tanggal bisnis menurut jam outlet.

create or replace function app.waiter_order_items(target_business uuid, target_outlet uuid, items jsonb)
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
  price_day date;
begin
  if jsonb_typeof(items) is distinct from 'array' or jsonb_array_length(items) = 0 then
    raise exception 'Belum ada item untuk dikirim.';
  end if;
  if jsonb_array_length(items) > 100 then
    raise exception 'Paling banyak 100 baris per pesanan.';
  end if;
  price_day := coalesce(
    (select bd.business_date from public.business_days bd where bd.outlet_id = target_outlet and bd.closed_at is null),
    app.business_date_now(target_outlet));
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
      select m.id, m.name, coalesce(app.outlet_price_on(m.id, target_outlet, price_day), app.base_price_on(m.id, price_day)) as price into mi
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
