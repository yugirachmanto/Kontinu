import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createDatabase, id } from './harness'

let db: Awaited<ReturnType<typeof createDatabase>>['db']
let as: Awaited<ReturnType<typeof createDatabase>>['as']

const A = { business: id(1), outlet: id(11), outlet2: id(12), item: id(21), category: id(31) }
const B = { business: id(2), outlet: id(13), item: id(22), category: id(32) }
const users = { ownerA: id(101), managerA: id(102), cashierA: id(103), waiterA: id(104), ownerB: id(201), stranger: id(301) }

beforeAll(async () => {
  ;({ db, as } = await createDatabase())
  await db.exec(`
    insert into auth.users (id) values ${Object.values(users).map(u => `('${u}')`).join(',')};
    insert into businesses (id, name) values ('${A.business}', 'Usaha A'), ('${B.business}', 'Usaha B');
    insert into outlets (id, business_id, code, name) values
      ('${A.outlet}', '${A.business}', 'A1', 'A satu'),
      ('${A.outlet2}', '${A.business}', 'A2', 'A dua'),
      ('${B.outlet}', '${B.business}', 'B1', 'B satu');
    insert into memberships (business_id, user_id, role) values
      ('${A.business}', '${users.ownerA}', 'owner'),
      ('${A.business}', '${users.managerA}', 'manager'),
      ('${A.business}', '${users.cashierA}', 'cashier'),
      ('${A.business}', '${users.waiterA}', 'waiter'),
      ('${B.business}', '${users.ownerB}', 'owner');
    insert into membership_outlets (business_id, user_id, outlet_id) values
      ('${A.business}', '${users.managerA}', '${A.outlet}'),
      ('${A.business}', '${users.cashierA}', '${A.outlet}'),
      ('${A.business}', '${users.waiterA}', '${A.outlet}');
    insert into subscriptions (business_id, product) values ('${A.business}', 'pos'), ('${B.business}', 'pos');
    insert into menu_categories (id, business_id, name) values
      ('${A.category}', '${A.business}', 'Minuman'), ('${B.category}', '${B.business}', 'Minuman');
    insert into menu_items (id, business_id, category_id, name, price) values
      ('${A.item}', '${A.business}', '${A.category}', 'Es teh', 8000), ('${B.item}', '${B.business}', '${B.category}', 'Kopi', 15000);
    insert into modifier_groups (id, business_id, name) values
      ('${id(41)}', '${A.business}', 'Gula'), ('${id(42)}', '${B.business}', 'Gula');
    insert into modifiers (business_id, group_id, name) values ('${A.business}', '${id(41)}', 'Normal');
    insert into item_modifier_groups (business_id, menu_item_id, group_id) values ('${A.business}', '${A.item}', '${id(41)}');
    insert into outlet_sales_channels (business_id, outlet_id, channel_id)
      select business_id, '${A.outlet}', id from sales_channels where business_id = '${A.business}' and logo = 'gofood';
    insert into channel_item_prices (business_id, channel_id, menu_item_id, price)
      select business_id, id, '${A.item}', 12000 from sales_channels where business_id = '${A.business}' and logo = 'gofood';
    insert into devices (id, business_id, outlet_id, number, name) values ('${id(61)}', '${A.business}', '${A.outlet}', 1, 'Kasir 1');
    insert into device_pair_codes (device_id, business_id, outlet_id, code, expires_at)
      values ('${id(61)}', '${A.business}', '${A.outlet}', 'ABCDEF', now() + interval '15 minutes');
    insert into business_days (id, business_id, outlet_id, business_date, opened_by)
      values ('${id(71)}', '${A.business}', '${A.outlet}', current_date, '${users.ownerA}');
    insert into shifts (id, business_id, outlet_id, business_day_id, device_id, number, opened_by, opening_cash)
      values ('${id(72)}', '${A.business}', '${A.outlet}', '${id(71)}', '${id(61)}', 1, '${users.ownerA}', 0);
    insert into orders (id, business_id, outlet_id, business_day_id, shift_id, device_id, order_type, tax_bps, tax_included,
        service_bps, service_included, service_taxable, cash_rounding_step, ordered_at, created_by)
      values ('${id(81)}', '${A.business}', '${A.outlet}', '${id(71)}', '${id(72)}', '${id(61)}', 'dine_in', 0, false, 0, false, true, 1, now(), '${users.ownerA}');
    insert into order_items (id, business_id, order_id, line_no, menu_item_id, name, category_name, qty, unit_price, modifiers_price, line_total)
      values ('${id(82)}', '${A.business}', '${id(81)}', 1, '${A.item}', 'Es teh', 'Minuman', 1, 8000, 0, 8000);
    insert into order_item_modifiers (business_id, order_item_id, modifier_id, group_name, name, extra_price)
      select '${A.business}', '${id(82)}', id, 'Gula', name, 0 from modifiers where business_id = '${A.business}';
    insert into bills (id, business_id, order_id, business_day_id, device_id, seq, number, gross, net, service, tax, total, cash_rounding, paid_at)
      values ('${id(83)}', '${A.business}', '${id(81)}', '${id(71)}', '${id(61)}', 1, 'A1-K1-000000-0001', 8000, 8000, 0, 0, 8000, 0, now());
    insert into payments (business_id, bill_id, shift_id, method_id, kind, method_name, amount, tendered, change)
      select '${A.business}', '${id(83)}', '${id(72)}', id, 'cash', 'Tunai', 8000, 8000, 0 from payment_methods
      where business_id = '${A.business}' and kind = 'cash';
    insert into menu_costs (business_id, menu_item_id, cost) values ('${A.business}', '${A.item}', 3000);
    insert into sale_adjustments (business_id, outlet_id, order_id, kind, mode, value, amount, reason, given_by, approval)
      values ('${A.business}', '${A.outlet}', '${id(81)}', 'discount', 'amount', 1000, 1000, 'Uji', '${users.ownerA}', 'own');
    insert into voids (id, business_id, outlet_id, order_id, bill_id, business_day_id, kind, reason, source, device_id, shift_id,
        voided_by, sent_by, approval, voided_at, before_total, after_gross, after_discount, after_net, after_service, after_tax,
        after_total, refund)
      values ('${id(84)}', '${A.business}', '${A.outlet}', '${id(81)}', '${id(83)}', '${id(71)}', 'full', 'wrong_input', 'device',
        '${id(61)}', '${id(72)}', '${users.ownerA}', '${users.ownerA}', 'own', now(), 8000, 0, 0, 0, 0, 0, 0, 8000);
    insert into void_lines (business_id, outlet_id, void_id, order_item_id, qty, amount)
      values ('${A.business}', '${A.outlet}', '${id(84)}', '${id(82)}', 1, 8000);
    insert into refunds (business_id, outlet_id, void_id, bill_id, method_id, kind, method_name, amount, shift_id)
      select '${A.business}', '${A.outlet}', '${id(84)}', '${id(83)}', id, 'cash', 'Tunai', 8000, '${id(72)}' from payment_methods
      where business_id = '${A.business}' and kind = 'cash';
    insert into approver_pins (business_id, user_id, salt, hash, iterations)
      values ('${A.business}', '${users.managerA}', '${'a'.repeat(32)}', '${'b'.repeat(64)}', 150000);
    insert into outlet_menu_items (business_id, outlet_id, menu_item_id, price) values
      ('${A.business}', '${A.outlet}', '${A.item}', 10000),
      ('${A.business}', '${A.outlet2}', '${A.item}', 11000),
      ('${B.business}', '${B.outlet}', '${B.item}', 20000);
  `)
}, 60_000)

afterAll(() => db.close())

const tenantTables = [
  'businesses', 'outlets', 'memberships', 'membership_outlets', 'subscriptions',
  'menu_categories', 'menu_items', 'outlet_menu_items', 'dining_tables', 'audit_log',
  'table_areas', 'role_permissions', 'member_permissions',
  'modifier_groups', 'modifiers', 'item_modifier_groups', 'charge_settings', 'order_type_settings',
  'sales_channels', 'outlet_sales_channels', 'channel_item_prices', 'devices', 'device_pair_codes',
  'payment_methods', 'outlet_payment_methods', 'business_days', 'shifts',
  'coa_accounts', 'coa_roles', 'payment_method_accounts',
  'orders', 'order_items', 'order_item_modifiers', 'bills', 'payments', 'approver_pins',
  'compliment_types', 'menu_costs', 'sale_adjustments', 'voids', 'void_lines', 'refunds', 'receipt_settings', 'seatings',
  'customers', 'waiter_orders', 'waiter_table_actions',
  'ledger_units', 'journals', 'journal_lines', 'coa_account_outlets',
  'journal_drafts', 'journal_draft_lines', 'period_closings',
  'allocation_rules', 'allocation_runs', 'allocation_run_lines',
  'menu_price_changes',
]

describe('pemisahan antar usaha', () => {
  it('semua tabel public mengaktifkan RLS', async () => {
    const result = await db.query(
      `select relname from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' and not relrowsecurity`,
    )
    expect(result.rows).toEqual([])
  })

  it.each(tenantTables)('%s: tidak ada baris usaha A yang terlihat oleh usaha B atau orang luar', async table => {
    const column = table === 'businesses' ? 'id' : 'business_id'
    for (const user of [users.ownerB, users.stranger]) {
      const result = await as(user, `select 1 from ${table} where ${column} = '${A.business}'`)
      expect(result.rows).toHaveLength(0)
    }
  })

  it('laporan meja tablet (device_tables) hanya lewat fungsi: tidak terbaca siapa pun', async () => {
    for (const user of [users.ownerA, users.ownerB, null]) {
      await expect(as(user, 'select 1 from device_tables')).rejects.toThrow(/permission denied/)
    }
  })

  it('profil orang di usaha lain tidak terlihat', async () => {
    const result = await as(users.ownerB, 'select user_id from profiles')
    expect(result.rows).toEqual([{ user_id: users.ownerB }])
  })

  it('anon tidak bisa menjalankan fungsi apa pun, termasuk yang dibuat belakangan', async () => {
    await db.exec(`create function public.uji_baru() returns int language sql as 'select 1'`)
    const result = await db.query(
      `select p.proname from pg_proc p
       where p.pronamespace in ('public'::regnamespace, 'app'::regnamespace)
         and has_function_privilege('anon', p.oid, 'execute')`,
    )
    await db.exec('drop function public.uji_baru()')
    expect(result.rows).toEqual([])
  })

  it.each(tenantTables)('%s: anon ditolak', async table => {
    await expect(as(null, `select 1 from ${table}`)).rejects.toThrow(/permission denied/)
  })

  it('pemilik B tidak bisa mengubah atau menambah data usaha A', async () => {
    const updated = await as(users.ownerB, `update outlet_menu_items set price = 1 where business_id = '${A.business}'`)
    expect(updated.affectedRows).toBe(0)
    await expect(
      as(users.ownerB, `insert into menu_items (business_id, category_id, name, price) values ('${A.business}', '${A.category}', 'sisipan', 1000)`),
    ).rejects.toThrow(/row-level security/)
  })

  it('data satu usaha tidak bisa menunjuk milik usaha lain', async () => {
    await expect(
      as(users.ownerB, `insert into outlet_menu_items (business_id, outlet_id, menu_item_id, price)
        values ('${B.business}', '${B.outlet}', '${A.item}', 5000)`),
    ).rejects.toThrow(/foreign key/)
  })
})

describe('pengguna tidak bisa mengubah hak atau langganannya sendiri', () => {
  it.each([
    ['menaikkan peran', `update memberships set role = 'owner' where user_id = '${users.cashierA}'`],
    ['bergabung ke usaha lain', `insert into memberships values ('${B.business}', '${users.cashierA}', 'owner', true)`],
    ['menambah outlet', `insert into membership_outlets values ('${A.business}', '${users.cashierA}', '${A.outlet2}')`],
    ['menambah langganan', `insert into subscriptions (business_id, product) values ('${A.business}', 'accounting')`],
    ['membuat usaha', `insert into businesses (name) values ('baru')`],
    ['menghapus audit', `delete from audit_log`],
    ['menulis audit palsu', `insert into audit_log (business_id, action, table_name) values ('${A.business}', 'x', 'y')`],
  ])('%s ditolak', async (_, sql) => {
    for (const user of [users.cashierA, users.ownerA]) {
      await expect(as(user, sql)).rejects.toThrow(/permission denied/)
    }
  })
})

describe('peran dan outlet', () => {
  it('kasir hanya melihat outletnya; pemilik melihat semua', async () => {
    expect((await as(users.cashierA, 'select code from outlets')).rows).toEqual([{ code: 'A1' }])
    expect((await as(users.ownerA, 'select code from outlets order by code')).rows).toEqual([{ code: 'A1' }, { code: 'A2' }])
  })

  it('kasir dan pelayan tidak bisa mengubah harga', async () => {
    for (const user of [users.cashierA, users.waiterA]) {
      const result = await as(user, `update outlet_menu_items set price = 1 where outlet_id = '${A.outlet}'`)
      expect(result.affectedRows).toBe(0)
    }
  })

  it('manager mengubah harga di outletnya saja, dan tercatat di audit', async () => {
    const own = await as(users.managerA, `update outlet_menu_items set price = 12000 where outlet_id = '${A.outlet}'`)
    const other = await as(users.managerA, `update outlet_menu_items set price = 12000 where outlet_id = '${A.outlet2}'`)
    expect([own.affectedRows, other.affectedRows]).toEqual([1, 0])
    const log = await as(users.ownerA, `select actor_id from audit_log where table_name = 'outlet_menu_items' and action = 'UPDATE'`)
    expect(log.rows).toEqual([{ actor_id: users.managerA }])
  })

  it('harga nol ditolak', async () => {
    await expect(
      as(users.ownerA, `update outlet_menu_items set price = 0 where outlet_id = '${A.outlet}'`),
    ).rejects.toThrow(/check constraint/)
  })

  it('keanggotaan nonaktif kehilangan akses', async () => {
    await db.exec(`update memberships set active = false where user_id = '${users.waiterA}'`)
    expect((await as(users.waiterA, 'select 1 from menu_items')).rows).toHaveLength(0)
    expect((await as(users.waiterA, 'select 1 from outlets')).rows).toHaveLength(0)
  })

  it('audit tidak bisa diubah bahkan oleh service_role atau pemilik tabel', async () => {
    await expect(db.exec('delete from audit_log')).rejects.toThrow(/tidak bisa diubah/)
  })
})
