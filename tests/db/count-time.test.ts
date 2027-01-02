import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createDatabase, id } from './harness'

// Opname sebagai saldo pada jam hitung: penjualan belum di-Settlement, transaksi terlambat, meja terbuka, jam hitung.

let db: Awaited<ReturnType<typeof createDatabase>>['db']
let as: Awaited<ReturnType<typeof createDatabase>>['as']

const users = { admin: id(1), owner: id(2), manager: id(3), cashier: id(4), otherOwner: id(5) }
let business: string
let outlet: string
let token: string
let shiftId: string
let cash: string
let seq = 0
const item = {} as Record<'kopi' | 'susu' | 'sayur', string>
const menu = {} as Record<'kopi', string>

const rows = async (user: string | null, sql: string) => (await as(user, sql)).rows
const one = async (user: string | null, sql: string) => (await rows(user, sql))[0]!
const q = (value: unknown) => `'${JSON.stringify(value).replace(/'/g, "''")}'::jsonb`
const today = async () => (await db.query<{ d: string }>(`select app.business_today('${business}')::text as d`)).rows[0]!.d
const uom = async (name: string) => (await one(users.owner, `select id from uoms where business_id = '${business}' and name = '${name}'`)).id as string
const fails = async (fn: () => Promise<unknown>) => {
  try {
    await fn()
  } catch (error) {
    return (error as Error).message
  }
  return 'berhasil'
}
const balance = async (target: string) =>
  Number((await db.query<{ b: string }>(`select app.stock_balance('${outlet}', '${target}') as b`)).rows[0]!.b)
/** Pergerakan masuk langsung dalam satuan stok, pengganti penerimaan barang (diuji di receipts.test.ts). */
const stockIn = async (lines: { item_id: string; qty: number }[]) => {
  for (const l of lines) {
    await db.exec(`insert into stock_movements (business_id, outlet_id, item_id, kind, qty, occurred_on) values ('${business}', '${outlet}', '${l.item_id}', 'in', ${l.qty}, app.business_date_now('${outlet}'))`)
  }
}
const saveCount = async (user: string, lines: unknown[], target: string | null = null) =>
  (await one(user, `select save_stock_count('${outlet}', ${target ? `'${target}'` : 'null'}, ${q(lines)}, null) as id`)).id as string

beforeAll(async () => {
  ;({ db, as } = await createDatabase())
  await db.exec(`
    insert into auth.users (id, email, email_confirmed_at) values
      ('${users.admin}', 'admin@uji.test', now()),
      ('${users.owner}', 'pemilik@uji.test', now()),
      ('${users.manager}', 'manager@uji.test', now()),
      ('${users.cashier}', 'kasir@uji.test', now()),
      ('${users.otherOwner}', 'lain@uji.test', now());
    insert into app.platform_admins values ('${users.admin}');
  `)
  business = (await one(users.admin, `select create_business('Usaha Uji', 'Pusat', 'U1', 'Asia/Jakarta', 'pemilik@uji.test') as id`)).id as string
  await as(users.owner, `select accept_invitation('${(await one(users.owner, 'select id from my_invitations()')).id}')`)
  const other = (await one(users.admin, `select create_business('Usaha Lain', 'Pusat', 'U2', 'Asia/Jakarta', 'lain@uji.test') as id`)).id as string
  await as(users.otherOwner, `select accept_invitation('${(await one(users.otherOwner, 'select id from my_invitations()')).id}')`)
  for (const b of [business, other]) await as(users.admin, `select admin_set_product('${b}', 'purchasing_inventory', true, null)`)
  outlet = (await db.query<{ id: string }>(`select id from outlets where business_id = '${business}'`)).rows[0]!.id
  for (const [email, user, role] of [
    ['manager@uji.test', users.manager, 'manager'],
    ['kasir@uji.test', users.cashier, 'cashier'],
  ] as const) {
    await as(users.owner, `select invite_member('${business}', '${email}', '${role}', array['${outlet}']::uuid[])`)
    await as(user, `select accept_invitation('${(await one(user, 'select id from my_invitations()')).id}')`)
  }

  const cat = (await one(users.owner, `insert into menu_categories (business_id, name) values ('${business}', 'Menu') returning id`)).id
  menu.kopi = (await one(users.owner, `insert into menu_items (business_id, category_id, name, price) values ('${business}', '${cat}', 'Kopi', 18000) returning id`)).id as string
  cash = (await one(users.owner, `select id from payment_methods where business_id = '${business}' and kind = 'cash'`)).id as string
  const kering = (await one(users.owner, `select id from item_categories where business_id = '${business}' and name = 'Bahan Kering'`)).id as string
  for (const [key, code, name] of [
    ['kopi', 'KOP-01', 'Biji Kopi'],
    ['susu', 'SUS-01', 'Susu'],
  ] as const) {
    item[key] = (
      await one(users.owner, `insert into items (business_id, code, name, category_id, stock_uom_id) values ('${business}', '${code}', '${name}', '${kering}', '${await uom('GRAM')}') returning id`)
    ).id as string
  }
  // Kategori langsung dibebankan: itemnya tidak distok.
  const expenseCat = (await one(users.owner, `select id from item_categories where business_id = '${business}' and cost_treatment = 'expense' limit 1`))?.id as string | undefined
  const cat2 =
    expenseCat ??
    ((await one(users.owner, `insert into item_categories (business_id, name, cost_treatment) values ('${business}', 'Sayur Uji', 'expense') returning id`)).id as string)
  item.sayur = (
    await one(users.owner, `insert into items (business_id, code, name, category_id, stock_uom_id) values ('${business}', 'SAY-01', 'Sayur', '${cat2}', '${await uom('GRAM')}') returning id`)
  ).id as string
  await as(users.owner, `insert into item_purchase_uoms (business_id, item_id, uom_id, factor, valid_from) values ('${business}', '${item.kopi}', '${await uom('KG')}', 1000, '${await today()}')`)

  const device = (await one(users.owner, `select add_device('${outlet}', '') as id`)).id as string
  const code = (await db.query<{ code: string }>(`select code from device_pair_codes where device_id = '${device}'`)).rows[0]!.code
  token = ((await one(users.owner, `select claim_device('${code}') as r`)).r as { token: string }).token
  shiftId = randomUUID()
  await one(users.cashier, `select open_shift('${token}', jsonb_build_object('id', '${shiftId}', 'opening_cash', 0)) as r`)
}, 60_000)

afterAll(() => db.close())

const now = () => new Date().toISOString()
const pause = () => new Promise(r => setTimeout(r, 30))

async function sell(qty: number, orderedAt = now()) {
  const id = randomUUID()
  const body = {
    id,
    order_type: 'dine_in',
    ordered_at: orderedAt,
    receipt_seq: ++seq,
    cashier_id: users.cashier,
    items: [{ menu_item_id: menu.kopi, qty }],
    payments: [{ method_id: cash, tendered: qty * 18000 }],
    expected_total: qty * 18000,
  }
  await one(users.cashier, `select record_sale('${token}', ${q(body)}) as r`)
  return id
}
const dayId = async () => (await db.query<{ id: string }>(`select id from business_days where outlet_id = '${outlet}' and closed_at is null`)).rows[0]!.id
const count = async (qty: number, extra: Record<string, unknown> = {}) => {
  const c = await saveCount(users.manager, [{ item_id: item.kopi, qty, ...extra }])
  await as(users.manager, `select submit_stock_count('${c}')`)
  return c
}
const approve = (c: string) => as(users.owner, `select approve_stock_count('${c}')`)
const line = async (c: string) => one(users.owner, `select system_qty::int as s, counted_qty::int as c from stock_count_lines where count_id = '${c}' and item_id = '${item.kopi}'`)
const settle = async (day: string) => as(users.owner, `select settle_day('${day}', null, true)`)
const closeShift = async () => {
  const total = (await db.query<{ n: string }>(`select app.shift_expected_cash('${shiftId}') as n`)).rows[0]!.n
  await one(users.cashier, `select close_shift('${token}', jsonb_build_object('id', '${shiftId}', 'counted_cash', ${total})) as r`)
}

beforeAll(async () => {
  const day = await today()
  await as(users.owner, `select set_item_price('${item.kopi}', '${await uom('GRAM')}', 250, '${day}')`)
  const bom = (await one(users.owner, `select save_bom_draft('${business}', ${q({ menu_item_id: menu.kopi, kind: 'produced', lines: [{ action: 'add', item_id: item.kopi, qty: 18 }] })}) as id`)).id
  await as(users.owner, `select approve_bom('${bom}', '${day}')`)
  await stockIn([{ item_id: item.kopi, qty: 1000 }])
})

describe('opname pada jam hitung', () => {
  let first: string
  let late: string

  it('penjualan belum di-Settlement, barang masuk sesudah jam hitung, penjualan sesudahnya', async () => {
    await sell(2, now())
    await pause()
    first = await count(960)
    await pause()
    await stockIn([{ item_id: item.kopi, qty: 500 }])
    const preview = (await one(users.owner, `select stock_count_preview('${first}') as p`)).p as { system: number }[]
    expect(preview[0]!.system).toBe(964)
    await approve(first)
    expect(await line(first)).toEqual({ s: 964, c: 960 })
    await sell(1)
  })

  it('transaksi offline yang tiba sesudah disetujui tidak terpotong dua kali', async () => {
    const before = (await db.query<{ t: Date }>(`select counted_at - interval '10 milliseconds' as t from stock_count_lines where count_id = '${first}'`)).rows[0]!.t
    await pause()
    late = await sell(1, new Date(before).toISOString())
    expect(late).toBeTruthy()
    const day = await dayId()
    await closeShift()
    await settle(day)
    // 960 di rak + 500 masuk - 18 terjual sesudah hitung; transaksi terlambat sudah tidak ada di rak saat dihitung.
    expect(await balance(item.kopi)).toBe(1442)
    const fix = await rows(users.owner, `select qty::int as q from stock_movements where kind = 'count_fix'`)
    expect(fix).toEqual([{ q: 18 }])
    await as(users.owner, `select reopen_day('${day}', 'koreksi')`)
    expect(await rows(users.owner, `select id from stock_movements where kind in ('usage', 'count_fix')`)).toHaveLength(0)
    await settle(day)
    expect(await balance(item.kopi)).toBe(1442)
    // Opname sesudah Settlement melihat angka yang sama.
    const c = await count(1442)
    await approve(c)
    expect(await line(c)).toEqual({ s: 1442, c: 1442 })
    expect(await balance(item.kopi)).toBe(1442)
  })

  it('meja terbuka memakai jam kirim ke dapur', async () => {
    const closed = (await db.query<{ id: string }>(`select id from business_days where outlet_id = '${outlet}'`)).rows[0]!.id
    await as(users.owner, `select reopen_day('${closed}', 'uji meja')`)
    const day = closed
    const table = (await db.query<{ id: string }>(`select id from dining_tables where outlet_id = '${outlet}' limit 1`)).rows[0]?.id
      ?? (await db.query<{ id: string }>(`insert into dining_tables (business_id, outlet_id, area_id, name) select '${business}', '${outlet}', a.id, 'A1' from table_areas a where a.outlet_id = '${outlet}' limit 1 returning id`)).rows[0]!.id
    const device = (await db.query<{ id: string }>(`select id from devices where outlet_id = '${outlet}' limit 1`)).rows[0]!.id
    const order = randomUUID()
    await db.exec(`insert into table_orders (id, business_id, outlet_id, business_day_id, table_id, table_name, device_id, opened_at, opened_by, charges)
      values ('${order}', '${business}', '${outlet}', '${day}', '${table}', 'A1', '${device}', now(), '${users.cashier}', '{}');
      insert into kitchen_tickets (id, business_id, outlet_id, table_order_id, number, device_id, shift_id, sent_at, sent_by, items)
      values ('${randomUUID()}', '${business}', '${outlet}', '${order}', 1, '${device}', '${shiftId}', now(), '${users.cashier}', ${q([{ menu_item_id: menu.kopi, qty: 3, modifiers: [] }])})`)
    await pause()
    const c = await count(1388)
    await approve(c)
    // 1442 - 54 (meja belum dibayar).
    expect(await line(c)).toEqual({ s: 1388, c: 1388 })
    await db.exec(`delete from kitchen_tickets where table_order_id = '${order}'; delete from table_orders where id = '${order}'`)
  })

  it('jam hitung: dihitung dari lamanya sejak diisi, tetap bila jumlah sama, dan dibatasi', async () => {
    const at = async (c: string) => (await db.query<{ s: string }>(`select round(extract(epoch from now() - counted_at))::int as s from stock_count_lines where count_id = '${c}'`)).rows[0]!.s
    const c = await saveCount(users.manager, [{ item_id: item.kopi, qty: 10, ago: 0 }])
    expect(await fails(() => saveCount(users.manager, [{ item_id: item.kopi, qty: 10, counted_local: '2099-01-01T10:00' }], c))).toMatch(/masa depan/)
    expect(await fails(() => saveCount(users.manager, [{ item_id: item.kopi, qty: 10, counted_local: '2020-01-01T10:00' }], c))).toMatch(/24 jam/)
    // Lebih awal dari opname disetujui sebelumnya.
    expect(await fails(() => saveCount(users.manager, [{ item_id: item.kopi, qty: 11, ago: 3600 }], c))).toMatch(/sesudah opname terakhir/)
    await db.exec(`update stock_counts set status = 'cancelled' where status = 'approved'`)
    await saveCount(users.manager, [{ item_id: item.kopi, qty: 11, ago: 3600 }], c)
    expect(Number(await at(c))).toBeGreaterThan(3500)
    await saveCount(users.manager, [{ item_id: item.kopi, qty: 11 }], c)
    expect(Number(await at(c))).toBeGreaterThan(3500)
    await saveCount(users.manager, [{ item_id: item.kopi, qty: 12 }], c)
    expect(Number(await at(c))).toBeLessThan(60)
  })

  it('GR dengan jam diterima sebelum jam hitung menjadi Susulan; sesudahnya penerimaan biasa', async () => {
    await db.exec(`update stock_counts set status = 'cancelled' where status in ('draft', 'submitted', 'approved')`)
    const vendor = (await db.query<{ id: string }>(`insert into vendors (business_id, name) values ('${business}', 'Vendor Uji') returning id`)).rows[0]!.id
    const beforeCount = (await db.query<{ t: string }>(`select (clock_timestamp() - interval '1 minute')::text as t`)).rows[0]!.t
    const c = await count(Math.round(await balance(item.kopi)))
    await approve(c)
    const start = await balance(item.kopi)
    const receive = async (number: string, receivedAt: string) => {
      const gr = randomUUID()
      await db.exec(`insert into goods_receipts (id, business_id, outlet_id, vendor_id, number, reason, created_by, received_at)
        values ('${gr}', '${business}', '${outlet}', '${vendor}', '${number}', 'uji', '${users.owner}', ${receivedAt});
        insert into stock_movements (business_id, outlet_id, item_id, kind, qty, occurred_on, ref_id, unit_cost, created_by)
        values ('${business}', '${outlet}', '${item.kopi}', 'receipt', 100, app.business_date_now('${outlet}'), '${gr}', 250, '${users.owner}')`)
      return (await db.query<{ kind: string }>(`select kind from stock_movements where ref_id = '${gr}' order by seq`)).rows.map(r => r.kind)
    }
    expect(await receive('GR-UJI-1', `'${beforeCount}'`)).toEqual(['receipt_late', 'late_correction'])
    expect(await balance(item.kopi)).toBe(start)
    expect(await receive('GR-UJI-2', 'clock_timestamp()')).toEqual(['receipt'])
    expect(await balance(item.kopi)).toBe(start + 100)
  })
})
