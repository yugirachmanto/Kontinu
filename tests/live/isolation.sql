-- Uji isolasi antar usaha di database Supabase sungguhan.
--
-- Cara pakai: jalankan seluruh berkas ini sebagai satu kueri di SQL editor Supabase
-- (atau lewat execute_sql). Semuanya di dalam satu transaksi yang diakhiri ROLLBACK,
-- jadi pengguna, usaha, dan data uji tidak pernah tersimpan. Hasilnya satu tabel:
-- setiap baris satu pemeriksaan, kolom pass harus true semua.
--
-- Pengguna uji dijalankan dengan peran dan identitas (request.jwt.claims) yang sama
-- seperti yang dipasang API Supabase untuk permintaan dari aplikasi, sehingga yang diuji
-- adalah RLS, hak kolom, dan fungsi yang sama yang dilalui aplikasi.
-- Isinya cermin tests/db/isolation.test.ts, ditambah undangan, langganan, dan fungsi.

begin;

create temp table r (at timestamptz default clock_timestamp(), test text, pass boolean, detail text) on commit drop;

-- Jalankan satu kueri sebagai pengguna (null = pengunjung tanpa login). Kueri harus
-- mengembalikan satu angka. want: 'hidden' (0 baris atau ditolak), 'deny' / 'deny:<pola>'
-- (harus gagal), atau 'count=N'.
create function pg_temp.check(test text, uid uuid, q text, want text) returns void language plpgsql as $$
declare
  n bigint;
  err text;
  ok boolean;
begin
  perform set_config('request.jwt.claim.sub', coalesce(uid::text, ''), true);
  perform set_config('request.jwt.claims',
    case when uid is null then '{"role":"anon"}' else json_build_object('sub', uid, 'role', 'authenticated')::text end, true);
  begin
    if uid is null then set local role anon; else set local role authenticated; end if;
    execute q into n;
    reset role;
  exception when others then
    err := sqlstate || ' ' || sqlerrm;
  end;
  reset role;
  ok := case
    when want = 'hidden' then (err is null and n = 0) or err ~ 'permission denied'
    when want = 'deny' then err is not null
    when want like 'deny:%' then err ~ substr(want, 6)
    when want like 'count=%' then err is null and n = substr(want, 7)::bigint
  end;
  insert into r (test, pass, detail) values (test, coalesce(ok, false), coalesce(err, 'baris=' || n));
end
$$;

-- ---------------------------------------------------------------------------
-- Data uji. Usaha A: pemilik, manager, kasir, pelayan, dua outlet. Usaha B: pemilik.
-- Satu orang luar tanpa usaha.
-- ---------------------------------------------------------------------------

insert into auth.users (instance_id, id, aud, role, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000000000', '7e570000-0000-4000-8000-000000000c01', 'authenticated', 'authenticated', 'uji-pemilik-a@contoh.test', now()),
  ('00000000-0000-0000-0000-000000000000', '7e570000-0000-4000-8000-000000000c02', 'authenticated', 'authenticated', 'uji-manager-a@contoh.test', now()),
  ('00000000-0000-0000-0000-000000000000', '7e570000-0000-4000-8000-000000000c03', 'authenticated', 'authenticated', 'uji-kasir-a@contoh.test', now()),
  ('00000000-0000-0000-0000-000000000000', '7e570000-0000-4000-8000-000000000c04', 'authenticated', 'authenticated', 'uji-pelayan-a@contoh.test', now()),
  ('00000000-0000-0000-0000-000000000000', '7e570000-0000-4000-8000-000000000d01', 'authenticated', 'authenticated', 'uji-pemilik-b@contoh.test', now()),
  ('00000000-0000-0000-0000-000000000000', '7e570000-0000-4000-8000-000000000e01', 'authenticated', 'authenticated', 'uji-luar@contoh.test', now());
insert into public.profiles (user_id, full_name)
  select id, email from auth.users where id::text like '7e570000-%' on conflict do nothing;

insert into public.businesses (id, name) values
  ('7e570000-0000-4000-8000-0000000000a1', 'Uji Isolasi A'), ('7e570000-0000-4000-8000-0000000000b1', 'Uji Isolasi B');
insert into public.outlets (id, business_id, code, name) values
  ('7e570000-0000-4000-8000-0000000000a2', '7e570000-0000-4000-8000-0000000000a1', 'ZA1', 'A Satu'),
  ('7e570000-0000-4000-8000-0000000000a3', '7e570000-0000-4000-8000-0000000000a1', 'ZA2', 'A Dua'),
  ('7e570000-0000-4000-8000-0000000000b2', '7e570000-0000-4000-8000-0000000000b1', 'ZB1', 'B Satu');
insert into public.memberships (business_id, user_id, role) values
  ('7e570000-0000-4000-8000-0000000000a1', '7e570000-0000-4000-8000-000000000c01', 'owner'),
  ('7e570000-0000-4000-8000-0000000000a1', '7e570000-0000-4000-8000-000000000c02', 'manager'),
  ('7e570000-0000-4000-8000-0000000000a1', '7e570000-0000-4000-8000-000000000c03', 'cashier'),
  ('7e570000-0000-4000-8000-0000000000a1', '7e570000-0000-4000-8000-000000000c04', 'waiter'),
  ('7e570000-0000-4000-8000-0000000000b1', '7e570000-0000-4000-8000-000000000d01', 'owner');
insert into public.membership_outlets (business_id, user_id, outlet_id) values
  ('7e570000-0000-4000-8000-0000000000a1', '7e570000-0000-4000-8000-000000000c02', '7e570000-0000-4000-8000-0000000000a2'),
  ('7e570000-0000-4000-8000-0000000000a1', '7e570000-0000-4000-8000-000000000c03', '7e570000-0000-4000-8000-0000000000a2'),
  ('7e570000-0000-4000-8000-0000000000a1', '7e570000-0000-4000-8000-000000000c04', '7e570000-0000-4000-8000-0000000000a2');
insert into public.subscriptions (business_id, product) values
  ('7e570000-0000-4000-8000-0000000000a1', 'pos'), ('7e570000-0000-4000-8000-0000000000b1', 'pos');
insert into public.role_permissions (business_id, role, permission, allowed) values
  ('7e570000-0000-4000-8000-0000000000a1', 'waiter', 'manage_tables', true);
insert into public.member_permissions (business_id, user_id, permission, allowed) values
  ('7e570000-0000-4000-8000-0000000000a1', '7e570000-0000-4000-8000-000000000c02', 'manage_charges', false);
insert into public.invitations (business_id, email, role, outlet_ids, invited_by) values
  ('7e570000-0000-4000-8000-0000000000a1', 'uji-undangan@contoh.test', 'cashier',
   array['7e570000-0000-4000-8000-0000000000a2']::uuid[], '7e570000-0000-4000-8000-000000000c01');

insert into public.menu_categories (id, business_id, name) values
  ('7e570000-0000-4000-8000-0000000000a4', '7e570000-0000-4000-8000-0000000000a1', 'Minuman'),
  ('7e570000-0000-4000-8000-0000000000b4', '7e570000-0000-4000-8000-0000000000b1', 'Minuman');
insert into public.menu_items (id, business_id, category_id, name, price) values
  ('7e570000-0000-4000-8000-0000000000a5', '7e570000-0000-4000-8000-0000000000a1', '7e570000-0000-4000-8000-0000000000a4', 'Es Teh', 8000),
  ('7e570000-0000-4000-8000-0000000000b5', '7e570000-0000-4000-8000-0000000000b1', '7e570000-0000-4000-8000-0000000000b4', 'Kopi', 15000);
insert into public.outlet_menu_items (business_id, outlet_id, menu_item_id, price) values
  ('7e570000-0000-4000-8000-0000000000a1', '7e570000-0000-4000-8000-0000000000a2', '7e570000-0000-4000-8000-0000000000a5', 10000),
  ('7e570000-0000-4000-8000-0000000000a1', '7e570000-0000-4000-8000-0000000000a3', '7e570000-0000-4000-8000-0000000000a5', 11000),
  ('7e570000-0000-4000-8000-0000000000b1', '7e570000-0000-4000-8000-0000000000b2', '7e570000-0000-4000-8000-0000000000b5', 20000);
insert into public.modifier_groups (id, business_id, name) values
  ('7e570000-0000-4000-8000-0000000000a6', '7e570000-0000-4000-8000-0000000000a1', 'Gula');
insert into public.modifiers (business_id, group_id, name) values
  ('7e570000-0000-4000-8000-0000000000a1', '7e570000-0000-4000-8000-0000000000a6', 'Normal');
insert into public.item_modifier_groups (business_id, menu_item_id, group_id) values
  ('7e570000-0000-4000-8000-0000000000a1', '7e570000-0000-4000-8000-0000000000a5', '7e570000-0000-4000-8000-0000000000a6');
insert into public.outlet_sales_channels (business_id, outlet_id, channel_id)
  select business_id, '7e570000-0000-4000-8000-0000000000a2', id from public.sales_channels
  where business_id = '7e570000-0000-4000-8000-0000000000a1' and logo = 'gofood';
insert into public.channel_item_prices (business_id, channel_id, menu_item_id, price)
  select business_id, id, '7e570000-0000-4000-8000-0000000000a5', 12000 from public.sales_channels
  where business_id = '7e570000-0000-4000-8000-0000000000a1' and logo = 'gofood';
-- Tahap K1: stall Dapur dibuat otomatis saat outlet dibuat; kategori Minuman diarahkan ke stall itu.
insert into public.outlet_category_stations (business_id, outlet_id, category_id, station_id)
  select business_id, outlet_id, '7e570000-0000-4000-8000-0000000000a4', id from public.stations
  where outlet_id = '7e570000-0000-4000-8000-0000000000a2' and name = 'Dapur';
-- Tahap I1: satuan dan kategori item bawaan dibuat otomatis bersama usaha; satu item dengan satuan beli.
insert into public.items (id, business_id, code, name, category_id, stock_uom_id)
  select '7e570000-0000-4000-8000-0000000000b0', '7e570000-0000-4000-8000-0000000000a1', 'UJI-01', 'Gula Uji',
    (select id from public.item_categories where business_id = '7e570000-0000-4000-8000-0000000000a1' and name = 'Bahan Kering'),
    (select id from public.uoms where business_id = '7e570000-0000-4000-8000-0000000000a1' and name = 'GRAM');
insert into public.item_purchase_uoms (business_id, item_id, uom_id, factor)
  select '7e570000-0000-4000-8000-0000000000a1', '7e570000-0000-4000-8000-0000000000b0', id, 1000
  from public.uoms where business_id = '7e570000-0000-4000-8000-0000000000a1' and name = 'KG';
-- Tahap I2: harga awal, satu draf BoM menu, dan satu barisnya.
insert into public.item_prices (business_id, item_id, valid_from, uom_id, uom_price, factor)
  select '7e570000-0000-4000-8000-0000000000a1', '7e570000-0000-4000-8000-0000000000b0', current_date, id, 15000, 1000
  from public.uoms where business_id = '7e570000-0000-4000-8000-0000000000a1' and name = 'KG';
insert into public.boms (id, business_id, menu_item_id, kind, version) values
  ('7e570000-0000-4000-8000-0000000000b9', '7e570000-0000-4000-8000-0000000000a1', '7e570000-0000-4000-8000-0000000000a5', 'produced', 1);
insert into public.bom_lines (business_id, bom_id, item_id, qty) values
  ('7e570000-0000-4000-8000-0000000000a1', '7e570000-0000-4000-8000-0000000000b9', '7e570000-0000-4000-8000-0000000000b0', 10);
-- Tahap I3a: satu catatan Hitung Ulang HPP.
insert into public.cost_recalcs (business_id, from_date, to_date, overwrite, lines_changed, cost_before, cost_after, days) values
  ('7e570000-0000-4000-8000-0000000000a1', current_date, current_date, false, 0, 0, 0, '[]');
-- Tahap I3b: satu pergerakan stok, satu opname dengan satu barisnya.
insert into public.stock_movements (business_id, outlet_id, item_id, kind, qty, occurred_on) values
  ('7e570000-0000-4000-8000-0000000000a1', '7e570000-0000-4000-8000-0000000000a2', '7e570000-0000-4000-8000-0000000000b0', 'in', 100, current_date);
insert into public.stock_counts (id, business_id, outlet_id, count_date, created_by) values
  ('7e570000-0000-4000-8000-0000000000ba', '7e570000-0000-4000-8000-0000000000a1', '7e570000-0000-4000-8000-0000000000a2', current_date, '7e570000-0000-4000-8000-000000000c01');
insert into public.stock_count_lines (count_id, business_id, item_id, counted_qty) values
  ('7e570000-0000-4000-8000-0000000000ba', '7e570000-0000-4000-8000-0000000000a1', '7e570000-0000-4000-8000-0000000000b0', 90);
-- Tahap A2b: unit buku dibuat otomatis; satu jurnal dua baris dan satu akun dibatasi ke satu unit.
insert into public.journals (id, business_id, journal_date, memo) values
  ('7e570000-0000-4000-8000-0000000000bb', '7e570000-0000-4000-8000-0000000000a1', current_date, 'Uji');
insert into public.journal_lines (journal_id, business_id, unit_id, account_id, debit, credit)
  select '7e570000-0000-4000-8000-0000000000bb', '7e570000-0000-4000-8000-0000000000a1',
    (select id from public.ledger_units where business_id = '7e570000-0000-4000-8000-0000000000a1' and kind = 'hq'), x.id,
    case when x.rn = 1 then 100 else 0 end, case when x.rn = 2 then 100 else 0 end
  from (select id, row_number() over (order by code) as rn from public.coa_accounts
        where business_id = '7e570000-0000-4000-8000-0000000000a1' and not is_header and active limit 2) x;
insert into public.coa_account_outlets (business_id, account_id, unit_id)
  select '7e570000-0000-4000-8000-0000000000a1', (select id from public.coa_accounts where business_id = '7e570000-0000-4000-8000-0000000000a1' and not is_header and active order by code limit 1),
    (select id from public.ledger_units where business_id = '7e570000-0000-4000-8000-0000000000a1' and kind = 'hq');
insert into public.table_areas (id, business_id, outlet_id, name) values
  ('7e570000-0000-4000-8000-0000000000a8', '7e570000-0000-4000-8000-0000000000a1', '7e570000-0000-4000-8000-0000000000a2', 'Teras Uji');
insert into public.dining_tables (id, business_id, outlet_id, area_id, name) values
  ('7e570000-0000-4000-8000-0000000000f1', '7e570000-0000-4000-8000-0000000000a1', '7e570000-0000-4000-8000-0000000000a2', '7e570000-0000-4000-8000-0000000000a8', 'A1');
insert into public.devices (id, business_id, outlet_id, number, name) values
  ('7e570000-0000-4000-8000-0000000000a7', '7e570000-0000-4000-8000-0000000000a1', '7e570000-0000-4000-8000-0000000000a2', 1, 'Kasir 1');
insert into public.device_pair_codes (device_id, business_id, outlet_id, code, expires_at) values
  ('7e570000-0000-4000-8000-0000000000a7', '7e570000-0000-4000-8000-0000000000a1', '7e570000-0000-4000-8000-0000000000a2', 'ZZZZZ9', now() + interval '15 minutes');
insert into public.business_days (id, business_id, outlet_id, business_date, opened_by) values
  ('7e570000-0000-4000-8000-0000000000a9', '7e570000-0000-4000-8000-0000000000a1', '7e570000-0000-4000-8000-0000000000a2', current_date, '7e570000-0000-4000-8000-000000000c01');
insert into public.shifts (id, business_id, outlet_id, business_day_id, device_id, number, opened_by, opening_cash) values
  ('7e570000-0000-4000-8000-0000000000aa', '7e570000-0000-4000-8000-0000000000a1', '7e570000-0000-4000-8000-0000000000a2', '7e570000-0000-4000-8000-0000000000a9', '7e570000-0000-4000-8000-0000000000a7', 1, '7e570000-0000-4000-8000-000000000c01', 0);
insert into public.orders (id, business_id, outlet_id, business_day_id, shift_id, device_id, order_type, tax_bps, tax_included,
    service_bps, service_included, service_taxable, cash_rounding_step, ordered_at, created_by) values
  ('7e570000-0000-4000-8000-0000000000ab', '7e570000-0000-4000-8000-0000000000a1', '7e570000-0000-4000-8000-0000000000a2', '7e570000-0000-4000-8000-0000000000a9', '7e570000-0000-4000-8000-0000000000aa', '7e570000-0000-4000-8000-0000000000a7', 'dine_in', 0, false, 0, false, true, 1, now(), '7e570000-0000-4000-8000-000000000c01');
insert into public.order_items (id, business_id, order_id, line_no, menu_item_id, name, category_name, qty, unit_price, modifiers_price, line_total) values
  ('7e570000-0000-4000-8000-0000000000ac', '7e570000-0000-4000-8000-0000000000a1', '7e570000-0000-4000-8000-0000000000ab', 1, '7e570000-0000-4000-8000-0000000000a5', 'Es Teh', 'Minuman', 1, 10000, 0, 10000);
insert into public.order_item_modifiers (business_id, order_item_id, modifier_id, group_name, name, extra_price)
  select '7e570000-0000-4000-8000-0000000000a1', '7e570000-0000-4000-8000-0000000000ac', id, 'Gula', name, 0 from public.modifiers where business_id = '7e570000-0000-4000-8000-0000000000a1';
insert into public.bills (id, business_id, order_id, business_day_id, device_id, seq, number, gross, net, service, tax, total, cash_rounding, paid_at) values
  ('7e570000-0000-4000-8000-0000000000ad', '7e570000-0000-4000-8000-0000000000a1', '7e570000-0000-4000-8000-0000000000ab', '7e570000-0000-4000-8000-0000000000a9', '7e570000-0000-4000-8000-0000000000a7', 1, 'ZA1-K1-000000-0001', 10000, 10000, 0, 0, 10000, 0, now());
insert into public.payments (business_id, bill_id, shift_id, method_id, kind, method_name, amount, tendered, change)
  select '7e570000-0000-4000-8000-0000000000a1', '7e570000-0000-4000-8000-0000000000ad', '7e570000-0000-4000-8000-0000000000aa', id, 'cash', 'Tunai', 10000, 10000, 0 from public.payment_methods
  where business_id = '7e570000-0000-4000-8000-0000000000a1' and kind = 'cash';
-- Akun Bagan Akun untuk metode Tunai (akun kas atau bank pertama yang boleh dipakai).
insert into public.payment_method_accounts (business_id, method_id, account_id)
  select pm.business_id, pm.id, (
    select c.id from public.coa_accounts c
    where c.business_id = pm.business_id and not c.is_header and c.active and c.account_type = 'asset' and not c.is_contra
      and (c.code like '1.1.%' or c.code like '1.2.%')
    order by c.code limit 1)
  from public.payment_methods pm
  where pm.business_id = '7e570000-0000-4000-8000-0000000000a1' and pm.kind = 'cash'
  on conflict do nothing;

insert into public.menu_costs (business_id, menu_item_id, cost) values
  ('7e570000-0000-4000-8000-0000000000a1', '7e570000-0000-4000-8000-0000000000a5', 3000);
insert into public.sale_adjustments (business_id, outlet_id, order_id, kind, mode, value, amount, reason, given_by, approval) values
  ('7e570000-0000-4000-8000-0000000000a1', '7e570000-0000-4000-8000-0000000000a2', '7e570000-0000-4000-8000-0000000000ab',
   'discount', 'amount', 1000, 1000, 'Uji', '7e570000-0000-4000-8000-000000000c01', 'own');
insert into public.voids (id, business_id, outlet_id, order_id, bill_id, business_day_id, kind, reason, source, device_id, shift_id,
    voided_by, sent_by, approval, voided_at, before_total, after_gross, after_discount, after_net, after_service, after_tax, after_total, refund) values
  ('7e570000-0000-4000-8000-0000000000ae', '7e570000-0000-4000-8000-0000000000a1', '7e570000-0000-4000-8000-0000000000a2', '7e570000-0000-4000-8000-0000000000ab',
   '7e570000-0000-4000-8000-0000000000ad', '7e570000-0000-4000-8000-0000000000a9', 'full', 'wrong_input', 'device', '7e570000-0000-4000-8000-0000000000a7',
   '7e570000-0000-4000-8000-0000000000aa', '7e570000-0000-4000-8000-000000000c01', '7e570000-0000-4000-8000-000000000c01', 'own', now(),
   10000, 0, 0, 0, 0, 0, 0, 10000);
insert into public.void_lines (business_id, outlet_id, void_id, order_item_id, qty, amount) values
  ('7e570000-0000-4000-8000-0000000000a1', '7e570000-0000-4000-8000-0000000000a2', '7e570000-0000-4000-8000-0000000000ae', '7e570000-0000-4000-8000-0000000000ac', 1, 10000);
insert into public.refunds (business_id, outlet_id, void_id, bill_id, method_id, kind, method_name, amount, shift_id)
  select '7e570000-0000-4000-8000-0000000000a1', '7e570000-0000-4000-8000-0000000000a2', '7e570000-0000-4000-8000-0000000000ae',
    '7e570000-0000-4000-8000-0000000000ad', id, 'cash', 'Tunai', 10000, '7e570000-0000-4000-8000-0000000000aa' from public.payment_methods
  where business_id = '7e570000-0000-4000-8000-0000000000a1' and kind = 'cash';
insert into public.approver_pins (business_id, user_id, salt, hash, iterations) values
  ('7e570000-0000-4000-8000-0000000000a1', '7e570000-0000-4000-8000-000000000c02', repeat('a', 32), repeat('b', 64), 150000);
insert into public.device_queue_status (device_id, business_id, outlet_id, pending, failed) values
  ('7e570000-0000-4000-8000-0000000000a7', '7e570000-0000-4000-8000-0000000000a1', '7e570000-0000-4000-8000-0000000000a2', 0, 0);
insert into public.settlements (business_id, outlet_id, business_day_id, version, settled_by, checklist, summary) values
  ('7e570000-0000-4000-8000-0000000000a1', '7e570000-0000-4000-8000-0000000000a2', '7e570000-0000-4000-8000-0000000000a9', 1,
   '7e570000-0000-4000-8000-000000000c01', '{}', '{}');
-- Tahap A2e: satu draf jurnal untuk Settlement itu, dengan dua barisnya.
insert into public.journal_drafts (id, business_id, unit_id, business_day_id, settlement_id, version, journal_date, memo)
  select '7e570000-0000-4000-8000-0000000000bc', '7e570000-0000-4000-8000-0000000000a1',
    (select id from public.ledger_units where outlet_id = '7e570000-0000-4000-8000-0000000000a2'),
    '7e570000-0000-4000-8000-0000000000a9', st.id, st.version, current_date, 'Draf uji'
  from public.settlements st where st.business_id = '7e570000-0000-4000-8000-0000000000a1' limit 1;
insert into public.journal_draft_lines (draft_id, business_id, account_id, debit, credit)
  select '7e570000-0000-4000-8000-0000000000bc', '7e570000-0000-4000-8000-0000000000a1', x.id,
    case when x.rn = 1 then 100 else 0 end, case when x.rn = 2 then 100 else 0 end
  from (select id, row_number() over (order by code) as rn from public.coa_accounts
        where business_id = '7e570000-0000-4000-8000-0000000000a1' and not is_header and active limit 2) x;
-- Tahap A2c: satu bulan yang sudah ditutup.
insert into public.period_closings (business_id, month, how, closed_by) values
  ('7e570000-0000-4000-8000-0000000000a1', date '2025-01-01', 'manual', '7e570000-0000-4000-8000-000000000c01');
-- Tahap A2d: satu aturan pembagian biaya, satu draf alokasi dengan satu barisnya.
insert into public.allocation_rules (business_id, account_id, mode) values
  ('7e570000-0000-4000-8000-0000000000a1', (select id from public.coa_accounts where business_id = '7e570000-0000-4000-8000-0000000000a1' and not is_header and active order by code limit 1), 'share');
insert into public.allocation_runs (id, business_id, month, total) values
  ('7e570000-0000-4000-8000-0000000000bd', '7e570000-0000-4000-8000-0000000000a1', date '2025-01-01', 100);
insert into public.allocation_run_lines (run_id, business_id, account_id, unit_id, mode, base, revenue, amount)
  select '7e570000-0000-4000-8000-0000000000bd', '7e570000-0000-4000-8000-0000000000a1',
    (select id from public.coa_accounts where business_id = '7e570000-0000-4000-8000-0000000000a1' and not is_header and active order by code limit 1),
    (select id from public.ledger_units where outlet_id = '7e570000-0000-4000-8000-0000000000a2'), 'share', 100, 1000, 100;
-- Tahap H1: satu perubahan harga dasar yang belum berlaku.
insert into public.menu_price_changes (business_id, menu_item_id, level, price, valid_from) values
  ('7e570000-0000-4000-8000-0000000000a1', '7e570000-0000-4000-8000-0000000000a5', 'base', 9000, current_date + 5);
insert into public.outbox_events (business_id, outlet_id, kind, ref_id) values
  ('7e570000-0000-4000-8000-0000000000a1', '7e570000-0000-4000-8000-0000000000a2', 'day_settled', '7e570000-0000-4000-8000-0000000000a9');
insert into public.table_orders (id, business_id, outlet_id, business_day_id, table_id, table_name, device_id, opened_at, opened_by, charges) values
  ('7e570000-0000-4000-8000-0000000000f2', '7e570000-0000-4000-8000-0000000000a1', '7e570000-0000-4000-8000-0000000000a2', '7e570000-0000-4000-8000-0000000000a9', '7e570000-0000-4000-8000-0000000000f1', 'A1', '7e570000-0000-4000-8000-0000000000a7', now(), '7e570000-0000-4000-8000-000000000c01', '{}');
insert into public.kitchen_tickets (id, business_id, outlet_id, table_order_id, number, device_id, shift_id, sent_at, sent_by, items) values
  ('7e570000-0000-4000-8000-0000000000f3', '7e570000-0000-4000-8000-0000000000a1', '7e570000-0000-4000-8000-0000000000a2', '7e570000-0000-4000-8000-0000000000f2', 1, '7e570000-0000-4000-8000-0000000000a7', '7e570000-0000-4000-8000-0000000000aa', now(), '7e570000-0000-4000-8000-000000000c01', '[{"name": "Es Teh", "qty": 1}]');
insert into public.customers (business_id, phone, name, first_order_id, first_seen_at, last_seen_at) values
  ('7e570000-0000-4000-8000-0000000000a1', '6281200000001', 'Uji', '7e570000-0000-4000-8000-0000000000ab', now(), now());
-- Pesanan dan permintaan meja dari HP pelayan, dan laporan meja tablet kasir.
insert into public.waiter_orders (id, business_id, outlet_id, table_id, table_name, pax, items, created_by) values
  ('7e570000-0000-4000-8000-0000000000f4', '7e570000-0000-4000-8000-0000000000a1', '7e570000-0000-4000-8000-0000000000a2', '7e570000-0000-4000-8000-0000000000f1', 'A1', 2,
   '[{"menu_item_id": "7e570000-0000-4000-8000-0000000000a5", "name": "Es Teh", "qty": 1, "unit_price": 10000, "modifiers": [], "note": null}]', '7e570000-0000-4000-8000-000000000c04');
insert into public.device_tables (device_id, business_id, outlet_id, tables) values
  ('7e570000-0000-4000-8000-0000000000a7', '7e570000-0000-4000-8000-0000000000a1', '7e570000-0000-4000-8000-0000000000a2', '[]');
insert into public.waiter_table_actions (id, business_id, outlet_id, kind, table_id, table_name, pax, device_id, created_by) values
  ('7e570000-0000-4000-8000-0000000000f5', '7e570000-0000-4000-8000-0000000000a1', '7e570000-0000-4000-8000-0000000000a2', 'pax', '7e570000-0000-4000-8000-0000000000f1', 'A1', 3,
   '7e570000-0000-4000-8000-0000000000a7', '7e570000-0000-4000-8000-000000000c04');

-- ---------------------------------------------------------------------------
-- Pemeriksaan
-- ---------------------------------------------------------------------------

do $$
declare
  a constant text := '7e570000-0000-4000-8000-0000000000a1';
  b constant text := '7e570000-0000-4000-8000-0000000000b1';
  a1 constant text := '7e570000-0000-4000-8000-0000000000a2';
  a2 constant text := '7e570000-0000-4000-8000-0000000000a3';
  b1 constant text := '7e570000-0000-4000-8000-0000000000b2';
  item_a constant text := '7e570000-0000-4000-8000-0000000000a5';
  cat_a constant text := '7e570000-0000-4000-8000-0000000000a4';
  owner_a constant uuid := '7e570000-0000-4000-8000-000000000c01';
  manager_a constant uuid := '7e570000-0000-4000-8000-000000000c02';
  cashier_a constant uuid := '7e570000-0000-4000-8000-000000000c03';
  waiter_a constant uuid := '7e570000-0000-4000-8000-000000000c04';
  owner_b constant uuid := '7e570000-0000-4000-8000-000000000d01';
  stranger constant uuid := '7e570000-0000-4000-8000-000000000e01';
  tables text[] := array[
    'businesses', 'outlets', 'memberships', 'membership_outlets', 'subscriptions', 'invitations',
    'menu_categories', 'menu_items', 'outlet_menu_items', 'dining_tables', 'audit_log',
    'table_areas', 'role_permissions', 'member_permissions',
    'modifier_groups', 'modifiers', 'item_modifier_groups', 'charge_settings', 'order_type_settings',
    'sales_channels', 'outlet_sales_channels', 'channel_item_prices', 'devices', 'device_pair_codes',
    'payment_methods', 'outlet_payment_methods', 'business_days', 'shifts',
    'coa_accounts', 'coa_roles', 'payment_method_accounts',
    'orders', 'order_items', 'order_item_modifiers', 'bills', 'payments', 'approver_pins',
    'compliment_types', 'menu_costs', 'sale_adjustments', 'voids', 'void_lines', 'refunds',
    'settlements', 'device_queue_status', 'outbox_events', 'table_orders', 'kitchen_tickets', 'receipt_settings', 'seatings',
    'customers', 'waiter_orders', 'device_tables', 'waiter_table_actions', 'stations', 'outlet_category_stations',
    'uoms', 'item_categories', 'items', 'item_purchase_uoms', 'item_outlets',
    'item_prices', 'boms', 'bom_lines', 'cost_recalcs',
    'stock_movements', 'stock_counts', 'stock_count_lines',
    'ledger_units', 'journals', 'journal_lines', 'coa_account_outlets',
    'journal_drafts', 'journal_draft_lines', 'period_closings',
    'allocation_rules', 'allocation_runs', 'allocation_run_lines',
    'menu_price_changes'];
  t text;
  col text;
  n bigint;
  missing text;
begin
  -- Struktur
  select string_agg(relname, ', ') into missing from pg_class
    where relnamespace = 'public'::regnamespace and relkind = 'r' and not relrowsecurity;
  insert into r (test, pass, detail) values ('semua tabel public memakai RLS', missing is null, coalesce('tanpa RLS: ' || missing, 'ok'));

  select string_agg(c.relname, ', ') into missing from pg_class c
    where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and c.relname <> 'profiles'
      and c.relname <> all (tables);
  insert into r (test, pass, detail) values ('daftar uji mencakup semua tabel usaha', missing is null, coalesce('belum diuji: ' || missing, 'ok'));

  select string_agg(p.proname, ', ') into missing from pg_proc p
    where p.pronamespace in ('public'::regnamespace, 'app'::regnamespace) and has_function_privilege('anon', p.oid, 'execute');
  insert into r (test, pass, detail) values ('pengunjung tanpa login tidak bisa menjalankan fungsi apa pun', missing is null, coalesce(missing, 'ok'));

  -- Setiap tabel punya data usaha A, supaya "tidak terlihat" berarti sesuatu.
  foreach t in array tables loop
    col := case when t = 'businesses' then 'id' else 'business_id' end;
    execute format('select count(*) from public.%I where %I = %L', t, col, a) into n;
    insert into r (test, pass, detail) values (t || ': data uji usaha A ada', n > 0, 'baris=' || n);
  end loop;

  -- Usaha lain, orang luar, dan pengunjung tanpa login tidak melihat data usaha A.
  foreach t in array tables loop
    col := case when t = 'businesses' then 'id' else 'business_id' end;
    perform pg_temp.check(t || ': tidak terlihat oleh pemilik usaha B', owner_b, format('select count(*) from public.%I where %I = %L', t, col, a), 'hidden');
    perform pg_temp.check(t || ': tidak terlihat oleh orang luar', stranger, format('select count(*) from public.%I where %I = %L', t, col, a), 'hidden');
    perform pg_temp.check(t || ': pengunjung tanpa login ditolak', null, format('select count(*) from public.%I', t), 'deny:permission denied');
  end loop;
  perform pg_temp.check('profiles: pemilik B hanya melihat dirinya', owner_b,
    format('select count(*) from public.profiles where user_id <> %L', owner_b), 'count=0');

  -- Usaha lain tidak bisa mengubah atau menambah.
  perform pg_temp.check('pemilik B mengubah harga usaha A: 0 baris', owner_b,
    format('with x as (update public.outlet_menu_items set price = 1 where business_id = %L returning 1) select count(*) from x', a), 'count=0');
  perform pg_temp.check('pemilik B menambah menu di usaha A: ditolak', owner_b,
    format('with x as (insert into public.menu_items (business_id, category_id, name, price) values (%L, %L, %L, 1000) returning 1) select count(*) from x', a, cat_a, 'sisipan'),
    'deny:row-level security');
  perform pg_temp.check('pemilik B menunjuk menu usaha A dari outletnya: ditolak', owner_b,
    format('with x as (insert into public.outlet_menu_items (business_id, outlet_id, menu_item_id, price) values (%L, %L, %L, 5000) returning 1) select count(*) from x', b, b1, item_a),
    'deny:foreign key');
  -- Tahap K1: stall.
  perform pg_temp.check('pemilik B menambah stall di outlet usaha A: ditolak', owner_b,
    format('with x as (insert into public.stations (business_id, outlet_id, name) values (%L, %L, %L) returning 1) select count(*) from x', a, a1, 'Sisipan'),
    'deny:row-level security');
  perform pg_temp.check('pemilik B mengganti nama stall usaha A: 0 baris', owner_b,
    format('with x as (update public.stations set name = %L where business_id = %L returning 1) select count(*) from x', 'X', a), 'count=0');
  perform pg_temp.check('pemilik B memindah kategori usaha A ke stall: 0 baris', owner_b,
    format('with x as (delete from public.outlet_category_stations where business_id = %L returning 1) select count(*) from x', a), 'count=0');
  perform pg_temp.check('kasir A menambah stall: ditolak', cashier_a,
    format('with x as (insert into public.stations (business_id, outlet_id, name) values (%L, %L, %L) returning 1) select count(*) from x', a, a1, 'Kasir'),
    'deny:row-level security');
  perform pg_temp.check('kasir A membaca stall outletnya', cashier_a,
    format('select count(*) from public.stations where outlet_id = %L', a1), 'count=1');
  perform pg_temp.check('pemilik A tidak bisa menghapus stall', owner_a,
    format('with x as (delete from public.stations where business_id = %L returning 1) select count(*) from x', a), 'deny:permission denied');
  perform pg_temp.check('pemilik B menghapus kategori usaha A: 0 baris', owner_b,
    format('with x as (delete from public.menu_categories where business_id = %L returning 1) select count(*) from x', a), 'count=0');

  -- Fungsi juga memeriksa usaha.
  perform pg_temp.check('pemilik B menambah perangkat di outlet usaha A: ditolak', owner_b, format('select count(*) from (select public.add_device(%L, %L)) s', a1, ''), 'deny');
  perform pg_temp.check('pemilik B menutup hari outlet usaha A: ditolak', owner_b, format('select count(*) from (select public.close_business_day(%L)) s', a1), 'deny:tidak punya izin');
  perform pg_temp.check('pemilik B melihat Settlement hari usaha A: ditolak', owner_b, format('select count(*) from (select public.settlement_preview((select id from public.business_days where outlet_id = %L order by business_date desc limit 1))) s', a1), 'deny:tidak punya izin');
  perform pg_temp.check('pemilik B Settlement hari usaha A: ditolak', owner_b, format('select count(*) from (select public.settle_day((select id from public.business_days where outlet_id = %L order by business_date desc limit 1), %L, true)) s', a1, 'x'), 'deny:tidak punya izin');
  perform pg_temp.check('pemilik B membuka ulang hari usaha A: ditolak', owner_b, format('select count(*) from (select public.reopen_day((select id from public.business_days where outlet_id = %L order by business_date desc limit 1), %L)) s', a1, 'x'), 'deny:tidak punya izin');
  perform pg_temp.check('pemilik B melapor antrean dengan token palsu: ditolak', owner_b, 'select count(*) from (select public.report_queue(''palsu'', 0, 0)) s', 'deny:belum terpasang');
  perform pg_temp.check('pemilik B mencatat penjualan dengan token palsu: ditolak', owner_b, 'select count(*) from (select public.record_sale(''palsu'', ''{}''::jsonb)) s', 'deny:belum terpasang');
  perform pg_temp.check('pemilik B meminta nomor struk dengan token palsu: ditolak', owner_b, 'select count(*) from (select public.next_sale_numbers(''palsu'') as r) s where r is not null', 'deny:belum terpasang');
  perform pg_temp.check('pemilik B memakai kode pasang usaha A: ditolak', owner_b, 'select count(*) from (select public.claim_device(''ZZZZZ9'')) s', 'deny:tidak punya akses');
  perform pg_temp.check('pemilik B mengubah izin usaha A: ditolak', owner_b,
    format('select count(*) from (select public.set_role_permission(%L, %L, %L, true)) s', a, 'cashier', 'manage_menu'), 'deny');
  perform pg_temp.check('pemilik B mengundang ke usaha A: ditolak', owner_b,
    format('select count(*) from (select public.invite_member(%L, %L, %L, array[%L]::uuid[])) s', a, 'x@contoh.test', 'owner', a1), 'deny');
  perform pg_temp.check('pemilik B menonaktifkan kasir usaha A: ditolak', owner_b,
    format('select count(*) from (select public.set_member_active(%L, %L, false)) s', a, cashier_a), 'deny');
  perform pg_temp.check('pemilik B tidak punya izin apa pun di usaha A', owner_b,
    format('select count(*) from (select public.can_i(%L, %L) as ok) s where ok', a, 'manage_menu'), 'count=0');
  perform pg_temp.check('orang luar melihat daftar usaha super admin: ditolak', stranger, 'select count(*) from (select public.admin_businesses() as r) s where r is not null', 'deny:super admin');
  perform pg_temp.check('pemilik A melihat daftar usaha super admin: ditolak', owner_a, 'select count(*) from (select public.admin_businesses() as r) s where r is not null', 'deny:super admin');
  perform pg_temp.check('pemilik A menambah produk sendiri: ditolak', owner_a,
    format('select count(*) from (select public.admin_set_product(%L, %L, true, null)) s', a, 'purchasing_inventory'), 'deny:super admin');
  perform pg_temp.check('pemilik B menonaktifkan produk usaha A: ditolak', owner_b,
    format('select count(*) from (select public.admin_set_product(%L, %L, false, null)) s', a, 'pos'), 'deny:super admin');
  perform pg_temp.check('pemilik A mengganti mode POS outletnya: ditolak', owner_a,
    format('select count(*) from (select public.admin_set_pos_mode(%L, %L)) s', a1, 'simple'), 'deny:super admin');
  perform pg_temp.check('pemilik A menambah outlet lewat fungsi super admin: ditolak', owner_a,
    format('select count(*) from (select public.admin_add_outlet(%L, %L, %L, %L)) s', a, 'Cabang', 'ZZ9', 'Asia/Jakarta'), 'deny:super admin');
  perform pg_temp.check('pemilik A menambah outlet langsung: ditolak', owner_a,
    format('with x as (insert into public.outlets (business_id, code, name) values (%L, %L, %L) returning 1) select count(*) from x', a, 'ZZ8', 'Cabang'), 'deny:permission denied');
  perform pg_temp.check('pemilik A mendaftarkan usaha lewat fungsi super admin: ditolak', owner_a,
    format('select count(*) from (select public.admin_register_business(%L, %L, %L, %L, %L)) s', 'Usaha Liar', 'Pusat', 'ZZ7', 'Asia/Jakarta', 'liar@contoh.test'), 'deny:super admin');
  perform pg_temp.check('pemilik B mengganti nama usaha A: ditolak', owner_b,
    format('select count(*) from (select public.rename_business(%L, %L)) s', a, 'Dibajak'), 'deny:Hanya pemilik');
  perform pg_temp.check('kasir A mengganti nama usaha: ditolak', cashier_a,
    format('select count(*) from (select public.rename_business(%L, %L)) s', a, 'Dibajak'), 'deny:Hanya pemilik');
  -- Tahap K2: printer LAN hanya lewat fungsi, dengan izin Kelola Perangkat.
  perform pg_temp.check('pemilik B mengatur printer outlet usaha A: ditolak', owner_b,
    format('select count(*) from (select public.set_outlet_printers(%L, %L)) s', a1, '192.168.1.2'), 'deny:tidak punya izin');
  perform pg_temp.check('kasir A mengatur printer: ditolak', cashier_a,
    format('select count(*) from (select public.set_outlet_printers(%L, %L)) s', a1, '192.168.1.2'), 'deny:tidak punya izin');
  perform pg_temp.check('pemilik A mengubah kolom printer langsung: ditolak', owner_a,
    format('with x as (update public.outlets set receipt_printer_ip = %L where id = %L returning 1) select count(*) from x', '192.168.1.2', a1), 'deny:permission denied');
  perform pg_temp.check('pemilik A mengubah kolom mode POS langsung: ditolak', owner_a,
    format('with x as (update public.outlets set pos_mode = %L where id = %L returning 1) select count(*) from x', 'simple', a1), 'deny:permission denied');
  -- Tahap I1: Item Master hanya untuk usaha dengan Inventory aktif (usaha A belum).
  perform pg_temp.check('pemilik A tanpa Inventory tidak melihat Item Master', owner_a,
    format('select count(*) from public.items where business_id = %L', a), 'hidden');
  perform pg_temp.check('pemilik A tanpa Inventory menambah satuan: ditolak', owner_a,
    format('with x as (insert into public.uoms (business_id, name) values (%L, %L) returning 1) select count(*) from x', a, 'sak'), 'deny:row-level security');
  perform pg_temp.check('pemilik A tanpa Inventory mengimpor item: ditolak', owner_a,
    format('select count(*) from (select public.import_items(%L, %L::jsonb)) s', a, '{"items":[]}'), 'deny:Inventory tidak aktif');
  perform pg_temp.check('pemilik B mengimpor item ke usaha A: ditolak', owner_b,
    format('select count(*) from (select public.import_items(%L, %L::jsonb)) s', a, '{"items":[]}'), 'deny:Inventory tidak aktif');
  perform pg_temp.check('pemilik B mengubah item usaha A: 0 baris', owner_b,
    format('with x as (update public.items set name = %L where business_id = %L returning 1) select count(*) from x', 'X', a), 'count=0');
  perform pg_temp.check('pemilik B menghapus satuan beli usaha A: 0 baris', owner_b,
    format('with x as (delete from public.item_purchase_uoms where business_id = %L returning 1) select count(*) from x', a), 'count=0');
  -- Tahap I2: harga awal dan BoM juga hanya dengan Inventory; usaha lain tidak bisa mengubah.
  perform pg_temp.check('pemilik B mengubah perlakuan biaya kategori usaha A: 0 baris', owner_b,
    format('with x as (update public.item_categories set cost_treatment = %L, inventory_account_id = null where business_id = %L and parent_id is null returning 1) select count(*) from x', 'expense', a), 'count=0');
  perform pg_temp.check('pemilik A tanpa Inventory tidak melihat BoM', owner_a,
    format('select count(*) from public.boms where business_id = %L', a), 'hidden');
  perform pg_temp.check('pemilik A tanpa Inventory menyimpan draf BoM: ditolak', owner_a,
    format('select count(*) from (select public.save_bom_draft(%L, %L::jsonb)) s', a, '{"lines":[]}'), 'deny:Inventory tidak aktif');
  perform pg_temp.check('pemilik B menyetujui BoM usaha A: ditolak', owner_b,
    format('select count(*) from (select public.approve_bom(%L, current_date)) s', '7e570000-0000-4000-8000-0000000000b9'), 'deny');
  perform pg_temp.check('pemilik B mengisi harga item usaha A: ditolak', owner_b,
    format('select count(*) from (select public.set_item_price(%L, %L, 1000, current_date)) s', '7e570000-0000-4000-8000-0000000000b0', gen_random_uuid()), 'deny');
  perform pg_temp.check('pemilik B mengubah biaya tidak langsung usaha A: ditolak', owner_b,
    format('select count(*) from (select public.set_indirect_cost(%L, 0)) s', a), 'deny:Hanya pemilik');
  perform pg_temp.check('pemilik B menghitung ulang HPP usaha A: ditolak', owner_b,
    format('select count(*) from (select public.recalc_cost(%L, null, current_date, current_date, false, false)) s', a), 'deny:Hanya pemilik');
  perform pg_temp.check('pemilik B melihat onboarding Inventory usaha A: ditolak', owner_b,
    format('select count(*) from (select public.inventory_onboarding(%L) as r) s where r is not null', a), 'deny');
  perform pg_temp.check('pemilik B mengimpor harga ke usaha A: ditolak', owner_b,
    format('select count(*) from (select public.import_prices(%L, %L::jsonb)) s', a, '[{"code":"X","uom":"KG","price":1}]'), 'deny');
  perform pg_temp.check('pemilik B menyetujui semua BoM usaha A: ditolak', owner_b,
    format('select count(*) from (select public.approve_all_boms(%L, current_date)) s', a), 'deny');
  perform pg_temp.check('pemilik A mengubah catatan hitung ulang langsung: ditolak', owner_a,
    format('with x as (delete from public.cost_recalcs where business_id = %L returning 1) select count(*) from x', a), 'deny:permission denied');
  perform pg_temp.check('pemilik A mengubah baris BoM langsung: ditolak', owner_a,
    format('with x as (delete from public.bom_lines where business_id = %L returning 1) select count(*) from x', a), 'deny:permission denied');
  -- Tahap I3b: stok dan opname hanya dengan Inventory aktif, izin, dan akses outlet; tulis hanya lewat fungsi.
  perform pg_temp.check('pemilik B melihat pergerakan stok usaha A', owner_b,
    format('select count(*) from public.stock_movements where business_id = %L', a), 'hidden');
  perform pg_temp.check('pemilik A tanpa Inventory melihat opname', owner_a,
    format('select count(*) from public.stock_counts where business_id = %L', a), 'hidden');
  perform pg_temp.check('pemilik A tanpa Inventory melihat baris opname', owner_a,
    format('select count(*) from public.stock_count_lines where business_id = %L', a), 'hidden');
  perform pg_temp.check('pemilik B melihat ringkasan stok outlet usaha A: ditolak', owner_b,
    format('select count(*) from (select public.stock_overview(%L) as r) s where r is not null', a1), 'deny');
  -- Tahap I4: Menu Engineering hanya untuk yang boleh melihat biaya, di outlet usahanya sendiri.
  perform pg_temp.check('pemilik B menjalankan Menu Engineering outlet usaha A: ditolak', owner_b,
    format('select count(*) from (select public.menu_engineering(%L, %L, current_date, current_date) as r) s where r is not null', a, a1), 'deny');
  perform pg_temp.check('pemilik A tanpa Inventory menjalankan Menu Engineering: ditolak', owner_a,
    format('select count(*) from (select public.menu_engineering(%L, %L, current_date, current_date) as r) s where r is not null', a, a1), 'deny');
  -- Tahap A2b: jurnal hanya untuk pemilik dengan Accounting aktif; tulis hanya lewat fungsi.
  perform pg_temp.check('pemilik A tanpa Accounting melihat jurnal', owner_a,
    format('select count(*) from public.journals where business_id = %L', a), 'hidden');
  perform pg_temp.check('pemilik A tanpa Accounting melihat baris jurnal', owner_a,
    format('select count(*) from public.journal_lines where business_id = %L', a), 'hidden');
  perform pg_temp.check('pemilik A tanpa Accounting melihat unit buku', owner_a,
    format('select count(*) from public.ledger_units where business_id = %L', a), 'hidden');
  perform pg_temp.check('pemilik B membuat jurnal di usaha A: ditolak', owner_b,
    format('select count(*) from (select public.post_journal(%L, current_date, %L, %L::jsonb)) s', a, 'x', '[]'), 'deny:pemilik usaha');
  perform pg_temp.check('pemilik A tanpa Accounting membuat jurnal: ditolak', owner_a,
    format('select count(*) from (select public.post_journal(%L, current_date, %L, %L::jsonb)) s', a, 'x', '[]'), 'deny:Accounting aktif');
  perform pg_temp.check('pemilik B membaca Neraca Saldo usaha A: ditolak', owner_b,
    format('select count(*) from (select public.trial_balance(%L) as r) s where r is not null', a), 'deny:pemilik usaha');
  perform pg_temp.check('pemilik B membatasi akun usaha A ke outlet: ditolak', owner_b,
    format('select count(*) from (select public.set_account_units((select id from public.coa_accounts where business_id = %L limit 1), %L::uuid[])) s', a, '{}'), 'deny:pemilik usaha');
  perform pg_temp.check('pemilik A tanpa Accounting melihat draf jurnal', owner_a,
    format('select count(*) from public.journal_drafts where business_id = %L', a), 'hidden');
  perform pg_temp.check('pemilik A tanpa Accounting melihat baris draf', owner_a,
    format('select count(*) from public.journal_draft_lines where business_id = %L', a), 'hidden');
  perform pg_temp.check('pemilik B memposting draf usaha A: ditolak', owner_b,
    format('select count(*) from (select public.post_journal_draft(%L)) s', '7e570000-0000-4000-8000-0000000000bc'), 'deny:pemilik usaha');
  perform pg_temp.check('pemilik B menolak draf usaha A: ditolak', owner_b,
    format('select count(*) from (select public.reject_journal_draft(%L, %L)) s', '7e570000-0000-4000-8000-0000000000bc', 'x'), 'deny:pemilik usaha');
  perform pg_temp.check('pemilik A tanpa Accounting melihat bulan Final', owner_a,
    format('select count(*) from public.period_closings where business_id = %L', a), 'hidden');
  perform pg_temp.check('pemilik B menutup bulan usaha A: ditolak', owner_b,
    format('select count(*) from (select public.close_period(%L, date %L)) s', a, '2025-02-01'), 'deny:pemilik usaha');
  perform pg_temp.check('pemilik A tanpa Accounting menutup bulan: ditolak', owner_a,
    format('select count(*) from (select public.close_period(%L, date %L)) s', a, '2025-02-01'), 'deny:pemilik usaha');
  perform pg_temp.check('pemilik B membuat Adjusting Journal di usaha A: ditolak', owner_b,
    format('select count(*) from (select public.post_adjusting_journal(%L, date %L, %L, %L::jsonb, %L)) s', a, '2025-01-15', 'x', '[]', 'x'), 'deny:pemilik usaha');
  perform pg_temp.check('pemilik B membaca daftar bulan usaha A: ditolak', owner_b,
    format('select count(*) from (select public.period_status(%L) as r) s where r is not null', a), 'deny:pemilik usaha');
  perform pg_temp.check('pemilik A menulis bulan Final langsung: ditolak', owner_a,
    format('with x as (insert into public.period_closings (business_id, month, how) values (%L, date %L, %L) returning 1) select count(*) from x', a, '2025-03-01', 'manual'), 'deny:permission denied');
  perform pg_temp.check('manager tanpa izin Kelola Accounting tidak melihat bulan Final', manager_a,
    format('select count(*) from public.period_closings where business_id = %L', a), 'hidden');
  perform pg_temp.check('pemilik A tanpa Accounting melihat aturan dan draf alokasi', owner_a,
    format('select count(*) from public.allocation_runs where business_id = %L', a), 'hidden');
  perform pg_temp.check('manager tanpa izin Kelola Accounting tidak melihat aturan alokasi', manager_a,
    format('select count(*) from public.allocation_rules where business_id = %L', a), 'hidden');
  perform pg_temp.check('pemilik B menjadwalkan harga menu usaha A: ditolak', owner_b,
    format('select count(*) from (select public.set_menu_price(%L, %L, %L, null, null, 1000, current_date + 1)) s', a, item_a, 'base'), 'deny:izin ubah menu');
  perform pg_temp.check('pemilik B membatalkan jadwal harga usaha A: ditolak', owner_b,
    format('select count(*) from (select public.cancel_menu_price((select id from public.menu_price_changes where business_id = %L limit 1))) s', a), 'deny:izin ubah menu');
  perform pg_temp.check('kasir A menjadwalkan harga menu: ditolak', cashier_a,
    format('select count(*) from (select public.set_menu_price(%L, %L, %L, null, null, 1000, current_date + 1)) s', a, item_a, 'base'), 'deny:izin ubah menu');
  perform pg_temp.check('kasir A membaca jadwal harga usahanya', cashier_a,
    format('select count(*) from public.menu_price_changes where business_id = %L', a), 'count=1');
  perform pg_temp.check('pemilik A menulis jadwal harga langsung: ditolak', owner_a,
    format('with x as (insert into public.menu_price_changes (business_id, menu_item_id, level, price, valid_from) values (%L, %L, %L, 1000, current_date + 1) returning 1) select count(*) from x', a, item_a, 'base'), 'deny:permission denied');
  perform pg_temp.check('pemilik A menghapus jadwal harga langsung: ditolak', owner_a,
    format('with x as (delete from public.menu_price_changes where business_id = %L returning 1) select count(*) from x', a), 'deny:permission denied');
  perform pg_temp.check('pemilik B membuat draf alokasi usaha A: ditolak', owner_b,
    format('select count(*) from (select public.generate_allocation(%L, date %L)) s', a, '2025-02-01'), 'deny:pemilik usaha');
  perform pg_temp.check('pemilik B mengatur aturan alokasi usaha A: ditolak', owner_b,
    format('select count(*) from (select public.set_allocation_rule(%L, gen_random_uuid(), %L, null)) s', a, 'share'), 'deny:pemilik usaha');
  perform pg_temp.check('pemilik B memposting alokasi usaha A: ditolak', owner_b,
    format('select count(*) from (select public.post_allocation_run(%L)) s', '7e570000-0000-4000-8000-0000000000bd'), 'deny:pemilik usaha');
  perform pg_temp.check('pemilik A tanpa Accounting membuat draf alokasi: ditolak', owner_a,
    format('select count(*) from (select public.generate_allocation(%L, date %L)) s', a, '2025-02-01'), 'deny:Kelola Accounting');
  perform pg_temp.check('pemilik A menulis aturan alokasi langsung: ditolak', owner_a,
    format('with x as (insert into public.allocation_rules (business_id, account_id, mode) values (%L, gen_random_uuid(), %L) returning 1) select count(*) from x', a, 'share'), 'deny:permission denied');
  perform pg_temp.check('pemilik A mengubah status alokasi langsung: ditolak', owner_a,
    'with x as (update public.allocation_runs set status = ''posted'' returning 1) select count(*) from x', 'deny:permission denied');
  perform pg_temp.check('pemilik A mengubah status draf langsung: ditolak', owner_a,
    'with x as (update public.journal_drafts set status = ''posted'' returning 1) select count(*) from x', 'deny:permission denied');
  perform pg_temp.check('pemilik A menulis jurnal langsung: ditolak', owner_a,
    format('with x as (insert into public.journals (business_id, journal_date, memo) values (%L, current_date, %L) returning 1) select count(*) from x', a, 'x'), 'deny:permission denied');
  perform pg_temp.check('pemilik A menghapus baris jurnal langsung: ditolak', owner_a,
    format('with x as (delete from public.journal_lines where business_id = %L returning 1) select count(*) from x', a), 'deny:permission denied');
  perform pg_temp.check('pemilik B menerima barang di outlet usaha A: ditolak', owner_b,
    format('select count(*) from (select public.save_goods_receipt(%L, null, null, gen_random_uuid(), null, null, %L::jsonb)) s', a1, '[]'), 'deny');
  perform pg_temp.check('pemilik A tanpa Inventory menerima barang: ditolak', owner_a,
    format('select count(*) from (select public.save_goods_receipt(%L, null, null, gen_random_uuid(), null, null, %L::jsonb)) s', a1, '[]'), 'deny');
  perform pg_temp.check('pemilik B membuat opname di outlet usaha A: ditolak', owner_b,
    format('select count(*) from (select public.save_stock_count(%L, null, %L::jsonb, null)) s', a1, '[]'), 'deny');
  perform pg_temp.check('pemilik B menyetujui opname usaha A: ditolak', owner_b,
    format('select count(*) from (select public.approve_stock_count(%L)) s', '7e570000-0000-4000-8000-0000000000ba'), 'deny');
  perform pg_temp.check('pemilik B menolak opname usaha A: ditolak', owner_b,
    format('select count(*) from (select public.reject_stock_count(%L, %L)) s', '7e570000-0000-4000-8000-0000000000ba', 'x'), 'deny');
  perform pg_temp.check('pemilik B membatalkan opname usaha A: ditolak', owner_b,
    format('select count(*) from (select public.cancel_stock_count(%L)) s', '7e570000-0000-4000-8000-0000000000ba'), 'deny');
  perform pg_temp.check('pemilik A menulis pergerakan stok langsung: ditolak', owner_a,
    format('with x as (insert into public.stock_movements (business_id, outlet_id, item_id, kind, qty, occurred_on) values (%L, %L, %L, %L, 1, current_date) returning 1) select count(*) from x', a, a1, '7e570000-0000-4000-8000-0000000000b0', 'in'), 'deny:permission denied');
  perform pg_temp.check('pemilik A menghapus opname langsung: ditolak', owner_a,
    format('with x as (delete from public.stock_counts where business_id = %L returning 1) select count(*) from x', a), 'deny:permission denied');
  perform pg_temp.check('HPP menu tanpa Inventory: ditolak', owner_a,
    format('with x as (insert into public.menu_costs (business_id, menu_item_id, cost) values (%L, %L, 1000) returning 1) select count(*) from x', a, item_a), 'deny:row-level security');
  perform pg_temp.check('orang luar membuat usaha: ditolak', stranger,
    'select count(*) from (select public.create_business(''x'', ''y'', ''ZX1'', ''Asia/Jakarta'', ''x@contoh.test'')) s', 'deny');

  -- Tidak bisa menaikkan hak atau langganan sendiri.
  for n in 1..2 loop
    perform pg_temp.check('menaikkan peran sendiri: ditolak', case n when 1 then cashier_a else owner_a end,
      format('with x as (update public.memberships set role = %L where user_id = %L returning 1) select count(*) from x', 'owner', cashier_a), 'deny:permission denied');
    perform pg_temp.check('bergabung ke usaha lain: ditolak', case n when 1 then cashier_a else owner_a end,
      format('with x as (insert into public.memberships values (%L, %L, %L, true) returning 1) select count(*) from x', b, cashier_a, 'owner'), 'deny:permission denied');
    perform pg_temp.check('menambah outlet sendiri: ditolak', case n when 1 then cashier_a else owner_a end,
      format('with x as (insert into public.membership_outlets values (%L, %L, %L) returning 1) select count(*) from x', a, cashier_a, a2), 'deny:permission denied');
    perform pg_temp.check('menambah langganan: ditolak', case n when 1 then cashier_a else owner_a end,
      format('with x as (insert into public.subscriptions (business_id, product) values (%L, %L) returning 1) select count(*) from x', a, 'accounting'), 'deny:permission denied');
    perform pg_temp.check('membuat usaha langsung: ditolak', case n when 1 then cashier_a else owner_a end,
      'with x as (insert into public.businesses (name) values (''baru'') returning 1) select count(*) from x', 'deny:permission denied');
    perform pg_temp.check('menghapus audit: ditolak', case n when 1 then cashier_a else owner_a end,
      'with x as (delete from public.audit_log returning 1) select count(*) from x', 'deny:permission denied');
    perform pg_temp.check('menulis audit palsu: ditolak', case n when 1 then cashier_a else owner_a end,
      format('with x as (insert into public.audit_log (business_id, action, table_name) values (%L, %L, %L) returning 1) select count(*) from x', a, 'x', 'y'), 'deny:permission denied');
  end loop;

  -- Peran dan outlet di dalam usaha A.
  perform pg_temp.check('pelayan tidak melihat penjualan', waiter_a, format('select count(*) from public.bills where business_id = %L', a), 'count=0');
  perform pg_temp.check('kasir melihat penjualan outletnya', cashier_a, format('select count(*) from public.bills where business_id = %L', a), 'count=1');
  perform pg_temp.check('hash PIN tidak terbaca pemiliknya', manager_a, 'select count(hash) from public.approver_pins', 'deny:permission denied');
  perform pg_temp.check('kasir tidak melihat PIN manager', cashier_a, 'select count(*) from public.approver_pins', 'count=0');
  perform pg_temp.check('pemilik B mengambil penyetuju dengan token palsu: ditolak', owner_b, 'select count(*) from (select public.device_approvers(''palsu'') as r) s where r is not null', 'deny:belum terpasang');
  perform pg_temp.check('kasir tidak melihat HPP menu', cashier_a, 'select count(*) from public.menu_costs', 'count=0');
  perform pg_temp.check('pelayan tidak melihat diskon', waiter_a, 'select count(*) from public.sale_adjustments', 'count=0');
  perform pg_temp.check('pelayan tidak melihat void', waiter_a, 'select count(*) from public.voids', 'count=0');
  perform pg_temp.check('kasir melihat void outletnya', cashier_a, 'select count(*) from public.refunds', 'count=1');
  perform pg_temp.check('kasir melihat Settlement outletnya', cashier_a, 'select count(*) from public.settlements', 'count=1');
  perform pg_temp.check('pelayan tidak melihat Settlement', waiter_a, 'select count(*) from public.settlements', 'count=0');
  perform pg_temp.check('kasir melihat meja terbuka outletnya', cashier_a, 'select count(*) from public.kitchen_tickets', 'count=1');
  perform pg_temp.check('pelayan belum melihat meja terbuka', waiter_a, 'select count(*) from public.table_orders', 'count=0');
  perform pg_temp.check('meja tidak bisa ditandai lunas langsung', owner_a,
    'with x as (update public.table_orders set status = ''paid'' returning 1) select count(*) from x', 'deny:permission denied');
  perform pg_temp.check('pemilik tidak bisa membaca outbox', owner_a, 'select count(*) from public.outbox_events', 'hidden');
  perform pg_temp.check('antrean perangkat tidak bisa ditulis langsung', owner_a,
    'with x as (update public.device_queue_status set pending = 0 returning 1) select count(*) from x', 'deny:permission denied');
  perform pg_temp.check('pemilik B void struk usaha A dari back office: ditolak', owner_b,
    format('select count(*) from (select public.void_sale_office(jsonb_build_object(%L, %L))) s', 'bill_id', '7e570000-0000-4000-8000-0000000000ad'), 'deny:tidak punya izin');
  perform pg_temp.check('pemilik B void dengan token palsu: ditolak', owner_b, 'select count(*) from (select public.void_sale(''palsu'', ''{}''::jsonb)) s', 'deny:belum terpasang');
  perform pg_temp.check('jumlah void tidak bisa diubah langsung', owner_a, 'with x as (update public.order_items set voided_qty = 0 returning 1) select count(*) from x', 'deny:permission denied');
  perform pg_temp.check('penanda pelanggan tidak bisa diubah langsung', owner_a, 'with x as (update public.orders set customer_label = ''x'' returning 1) select count(*) from x', 'deny:permission denied');
  perform pg_temp.check('kasir tidak bisa mengubah struk', cashier_a,
    format('with x as (update public.receipt_settings set footer = %L where outlet_id = %L returning 1) select count(*) from x', 'x', a1), 'count=0');
  perform pg_temp.check('manager mengubah struk outletnya', manager_a,
    format('with x as (update public.receipt_settings set footer = %L where outlet_id = %L returning 1) select count(*) from x', 'x', a1), 'count=1');
  perform pg_temp.check('pemilik B mengubah struk usaha A: 0 baris', owner_b,
    format('with x as (update public.receipt_settings set footer = %L where outlet_id = %L returning 1) select count(*) from x', 'x', a1), 'count=0');
  perform pg_temp.check('status meja tidak bisa diubah langsung', owner_a,
    'with x as (update public.seatings set status = ''done'' returning 1) select count(*) from x', 'deny:permission denied');
  perform pg_temp.check('pemilik B membaca papan meja usaha A: ditolak', owner_b,
    format('select count(*) from (select public.seating_board(%L) as r) s where r is not null', a1), 'deny:tidak punya izin');
  perform pg_temp.check('pemilik B pindah atau gabung meja dengan token palsu: ditolak', owner_b,
    'select count(*) from (select public.change_table_order(''palsu'', ''{}''::jsonb) as r) s where r is not null', 'deny:belum terpasang');
  perform pg_temp.check('pemilik B membaca Ringkasan usaha A: ditolak', owner_b,
    format('select count(*) from (select public.sales_dashboard(%L, null, current_date, current_date) as r) s where r is not null', a), 'deny:tidak punya izin');
  perform pg_temp.check('pemilik B membaca Ringkasan outlet usaha A lewat usahanya: ditolak', owner_b,
    format('select count(*) from (select public.sales_dashboard(%L, %L, current_date, current_date) as r) s where r is not null', b, a1), 'deny:tidak punya akses');
  perform pg_temp.check('pelayan membaca Ringkasan: ditolak', waiter_a,
    format('select count(*) from (select public.sales_dashboard(%L, null, current_date, current_date) as r) s where r is not null', a), 'deny:tidak punya izin');
  perform pg_temp.check('kasir membaca Ringkasan lengkap (rupiah): ditolak', cashier_a,
    format('select count(*) from (select public.sales_dashboard(%L, null, current_date, current_date) as r) s where r is not null', a), 'deny:Lihat Ringkasan Lengkap');
  perform pg_temp.check('kasir membaca Laporan: ditolak', cashier_a,
    format('select count(*) from (select public.sales_report(%L, null, current_date, current_date, ''harian'') as r) s where r is not null', a), 'deny:Lihat Ringkasan Lengkap');
  perform pg_temp.check('manager membaca Ringkasan lengkap', manager_a,
    format('select count(*) from (select public.sales_dashboard(%L, null, current_date, current_date) as r) s where r is not null', a), 'count=1');
  perform pg_temp.check('kasir membaca ringkasan jumlah outletnya, tanpa rupiah', cashier_a,
    format('select count(*) from (select public.sales_count_summary(%L, %L) as r) s where r ? ''receipts'' and not r ? ''net''', a, a1), 'count=1');
  perform pg_temp.check('kasir membaca ringkasan jumlah outlet lain: ditolak', cashier_a,
    format('select count(*) from (select public.sales_count_summary(%L, %L) as r) s where r is not null', a, a2), 'deny:tidak punya akses');
  perform pg_temp.check('pemilik B membaca ringkasan jumlah usaha A: ditolak', owner_b,
    format('select count(*) from (select public.sales_count_summary(%L, %L) as r) s where r is not null', a, a1), 'deny:tidak punya izin');
  -- Nomor HP pelanggan hanya untuk yang boleh melihat Ringkasan lengkap.
  perform pg_temp.check('kasir tidak melihat nomor HP pelanggan', cashier_a, 'select count(*) from public.customers', 'count=0');
  perform pg_temp.check('pelayan tidak melihat nomor HP pelanggan', waiter_a, 'select count(*) from public.customers', 'count=0');
  perform pg_temp.check('pemilik melihat pelanggan usahanya', owner_a, 'select count(*) from public.customers', 'count=1');

  -- HP pelayan (Tahap P1 dan P2).
  perform pg_temp.check('pelayan melihat pesanannya sendiri', waiter_a, 'select count(*) from public.waiter_orders', 'count=1');
  perform pg_temp.check('kasir melihat pesanan pelayan outletnya', cashier_a, 'select count(*) from public.waiter_orders', 'count=1');
  perform pg_temp.check('pelayan melihat permintaan mejanya sendiri', waiter_a, 'select count(*) from public.waiter_table_actions', 'count=1');
  perform pg_temp.check('kasir melihat permintaan meja outletnya', cashier_a, 'select count(*) from public.waiter_table_actions', 'count=1');
  perform pg_temp.check('pesanan pelayan tidak bisa diterima langsung', owner_a,
    'with x as (update public.waiter_orders set status = ''rejected'', decided_at = now() returning 1) select count(*) from x', 'deny:permission denied');
  perform pg_temp.check('permintaan meja tidak bisa diputuskan langsung', owner_a,
    'with x as (update public.waiter_table_actions set status = ''applied'', decided_at = now() returning 1) select count(*) from x', 'deny:permission denied');
  perform pg_temp.check('pelayan tidak bisa membuat permintaan meja langsung', waiter_a,
    format('with x as (insert into public.waiter_table_actions (id, business_id, outlet_id, kind, table_id, table_name, pax, device_id, created_by) values (gen_random_uuid(), %L, %L, %L, %L, %L, 2, %L, %L) returning 1) select count(*) from x',
      a, a1, 'pax', '7e570000-0000-4000-8000-0000000000f1', 'A1', '7e570000-0000-4000-8000-0000000000a7', waiter_a), 'deny:permission denied');
  perform pg_temp.check('laporan meja tablet tidak terbaca langsung', owner_a, 'select count(*) from public.device_tables', 'hidden');
  perform pg_temp.check('laporan meja tablet tidak bisa ditulis langsung', owner_a,
    'with x as (update public.device_tables set tables = ''[]'' returning 1) select count(*) from x', 'deny:permission denied');
  perform pg_temp.check('pemilik B melihat status kasir usaha A: ditolak', owner_b,
    format('select count(*) from (select public.waiter_status(%L) as r) s where r is not null', a1), 'deny:tidak punya izin');
  perform pg_temp.check('pemilik B mengirim pesanan ke outlet usaha A: ditolak', owner_b,
    format('select count(*) from (select public.submit_waiter_order(jsonb_build_object(%L, gen_random_uuid(), %L, %L, %L, %L, %L, %s))) s',
      'id', 'outlet_id', a1, 'table_id', '7e570000-0000-4000-8000-0000000000f1', 'items', '''[]''::jsonb'), 'deny:tidak punya izin');
  perform pg_temp.check('pemilik B meminta aksi meja di outlet usaha A: ditolak', owner_b,
    format('select count(*) from (select public.submit_table_action(jsonb_build_object(%L, gen_random_uuid(), %L, %L, %L, %L, %L, %L, %L, 2))) s',
      'id', 'kind', 'pax', 'outlet_id', a1, 'table_id', '7e570000-0000-4000-8000-0000000000f1', 'pax'), 'deny:tidak punya izin');
  perform pg_temp.check('pemilik B membaca tagihan sementara usaha A: ditolak', owner_b,
    format('select count(*) from (select public.waiter_bill(%L, %L) as r) s where r is not null', a1, '7e570000-0000-4000-8000-0000000000f1'), 'deny:tidak punya izin');
  perform pg_temp.check('pemilik B mengambil pesanan pelayan dengan token palsu: ditolak', owner_b,
    'select count(*) from (select public.waiter_inbox(''palsu'') as r) s where r is not null', 'deny:belum terpasang');
  perform pg_temp.check('pemilik B melapor meja dengan token palsu: ditolak', owner_b,
    'select count(*) from (select public.waiter_sync(''palsu'', ''[]''::jsonb) as r) s where r is not null', 'deny:belum terpasang');
  perform pg_temp.check('pemilik B memutuskan permintaan meja dengan token palsu: ditolak', owner_b,
    'select count(*) from (select public.finish_table_action(''palsu'', ''7e570000-0000-4000-8000-0000000000f5'', true, '''') as r) s where r is not null', 'deny:belum terpasang');
  perform pg_temp.check('pemilik B menolak pesanan pelayan dengan token palsu: ditolak', owner_b,
    'select count(*) from (select public.reject_waiter_order(''palsu'', ''7e570000-0000-4000-8000-0000000000f4'', '''') as r) s where r is not null', 'deny:belum terpasang');

  perform pg_temp.check('kasir hanya melihat outletnya', cashier_a, format('select count(*) from public.outlets where business_id = %L', a), 'count=1');
  perform pg_temp.check('pemilik melihat semua outlet', owner_a, format('select count(*) from public.outlets where business_id = %L', a), 'count=2');
  perform pg_temp.check('kasir tidak bisa mengubah harga', cashier_a,
    format('with x as (update public.outlet_menu_items set price = 1 where outlet_id = %L returning 1) select count(*) from x', a1), 'count=0');
  perform pg_temp.check('pelayan tidak bisa mengubah harga', waiter_a,
    format('with x as (update public.outlet_menu_items set price = 1 where outlet_id = %L returning 1) select count(*) from x', a1), 'count=0');
  perform pg_temp.check('manager mengubah harga di outletnya', manager_a,
    format('with x as (update public.outlet_menu_items set price = 12000 where outlet_id = %L returning 1) select count(*) from x', a1), 'count=1');
  perform pg_temp.check('manager tidak bisa mengubah harga di outlet lain', manager_a,
    format('with x as (update public.outlet_menu_items set price = 12000 where outlet_id = %L returning 1) select count(*) from x', a2), 'count=0');
  perform pg_temp.check('kasir tidak melihat kode pasang perangkat', cashier_a, 'select count(*) from public.device_pair_codes', 'count=0');
  perform pg_temp.check('hash token perangkat tidak bisa dibaca pemilik', owner_a, 'select count(token_hash) from public.devices', 'deny:permission denied');
  perform pg_temp.check('harga nol ditolak', owner_a,
    format('with x as (update public.outlet_menu_items set price = 0 where outlet_id = %L returning 1) select count(*) from x', a1), 'deny:check constraint');

  select count(*) into n from public.audit_log
    where table_name = 'outlet_menu_items' and action = 'UPDATE' and business_id = a::uuid and actor_id = manager_a;
  insert into r (test, pass, detail) values ('perubahan harga manager tercatat di audit atas namanya', n = 1, 'baris=' || n);

  -- Keanggotaan nonaktif dan langganan habis.
  update public.memberships set active = false where user_id = waiter_a;
  perform pg_temp.check('pelayan nonaktif tidak melihat menu', waiter_a, format('select count(*) from public.menu_items where business_id = %L', a), 'count=0');
  perform pg_temp.check('pelayan nonaktif tidak melihat outlet', waiter_a, format('select count(*) from public.outlets where business_id = %L', a), 'count=0');

  update public.subscriptions set active_until = current_date - 1 where business_id = a::uuid and product = 'pos';
  perform pg_temp.check('langganan POS habis: pemilik tidak bisa mengubah harga', owner_a,
    format('with x as (update public.outlet_menu_items set price = 13000 where outlet_id = %L returning 1) select count(*) from x', a1), 'count=0');
  perform pg_temp.check('langganan POS habis: pemilik tidak bisa menambah perangkat', owner_a,
    format('select count(*) from (select public.add_device(%L, %L)) s', a1, ''), 'deny');
end
$$;

select test, pass, detail from r order by pass, at;

rollback;
