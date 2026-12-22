import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createDatabase, id } from './harness'

// Tahap I4: Menu Engineering (fungsi menu_engineering): angka per menu, izin, dan akses outlet.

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
const menu = {} as Record<'kopi' | 'teh' | 'rotiA' | 'rotiB', string>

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
const stockIn = (user: string, lines: unknown[], note: string | null = null) =>
  as(user, `select record_stock_in('${outlet}', ${q(lines)}, ${note ? `'${note}'` : 'null'})`)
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
  menu.teh = (await one(users.owner, `insert into menu_items (business_id, category_id, name, price) values ('${business}', '${cat}', 'Teh', 12000) returning id`)).id as string
  menu.kopi = (await one(users.owner, `insert into menu_items (business_id, category_id, name, price) values ('${business}', '${cat}', 'Kopi', 18000) returning id`)).id as string
  const roti = (await one(users.owner, `insert into menu_categories (business_id, name) values ('${business}', 'Roti') returning id`)).id
  for (const [key, name, price] of [['rotiA', 'Roti A', 18000], ['rotiB', 'Roti B', 12000]] as const) {
    menu[key] = (await one(users.owner, `insert into menu_items (business_id, category_id, name, price) values ('${business}', '${roti}', '${name}', ${price}) returning id`)).id as string
  }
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


describe('menu_engineering', () => {
  let from: string
  let to: string
  const run = (user: string, o = outlet, f = from, t = to) =>
    one(user, `select menu_engineering('${business}', '${o}', '${f}', '${t}') as r`)

  beforeAll(async () => {
    const day = await today()
    from = to = day
    await as(users.owner, `select set_item_price('${item.kopi}', '${await uom('GRAM')}', 250, '${day}')`)
    const bom = (
      await one(users.owner, `select save_bom_draft('${business}', ${q({ menu_item_id: menu.kopi, kind: 'produced', lines: [{ action: 'add', item_id: item.kopi, qty: 18 }] })}) as id`)
    ).id
    await as(users.owner, `select approve_bom('${bom}', '${day}')`)
    const body = {
      id: randomUUID(),
      order_type: 'dine_in',
      ordered_at: new Date().toISOString(),
      receipt_seq: ++seq,
      cashier_id: users.cashier,
      items: [{ menu_item_id: menu.kopi, qty: 2 }, { menu_item_id: menu.teh, qty: 1 }],
      payments: [{ method_id: cash, tendered: 48000 }],
      expected_total: 48000,
    }
    await one(users.cashier, `select record_sale('${token}', ${q(body)}) as r`)
    // Penjualan berdiskon: diskon baris 5% pada Roti A dan diskon pesanan Rp2.000 (dalam batas diskon bebas outlet).
    await as(users.owner, `update charge_settings set discount_free_bps = 1000 where outlet_id = '${outlet}'`)
    const limit = { by: 'limit' }
    const discounted = {
      id: randomUUID(),
      order_type: 'dine_in',
      ordered_at: new Date().toISOString(),
      receipt_seq: ++seq,
      cashier_id: users.cashier,
      items: [
        { menu_item_id: menu.rotiA, qty: 2, discount: { mode: 'percent', value: 500, reason: 'Uji', approval: limit } },
        { menu_item_id: menu.rotiB, qty: 1 },
      ],
      order_discount: { mode: 'amount', value: 2000, reason: 'Uji', approval: limit },
      payments: [{ method_id: cash, tendered: 44200 }],
      expected_total: 44200,
    }
    await one(users.cashier, `select record_sale('${token}', ${q(discounted)}) as r`)
    const dayId = (await db.query<{ id: string }>(`select id from business_days where outlet_id = '${outlet}' and closed_at is null`)).rows[0]!.id
    await one(users.cashier, `select close_shift('${token}', jsonb_build_object('id', '${shiftId}', 'counted_cash', 92200)) as r`)
    await as(users.owner, `select settle_day('${dayId}', null, true)`)
  })

  it('porsi, nilai, HPP penuh, dan kelengkapan HPP per menu', async () => {
    const r = (await run(users.owner)).r as { menus: { name: string; category: string; qty: number; net_value: number; cost_total: number; complete: boolean }[] }
    const kopi = r.menus.find(m => m.name === 'Kopi')!
    const teh = r.menus.find(m => m.name === 'Teh')!
    expect(kopi).toMatchObject({ category: 'Menu', qty: 2, net_value: 36000, cost_total: 9900, complete: true })
    expect(teh).toMatchObject({ qty: 1, net_value: 12000, cost_total: 0, complete: false })
  })

  it('nilai bersih sesudah diskon baris dan diskon pesanan, sama dengan pembukuan', async () => {
    const r = (await run(users.owner)).r as { menus: { name: string; qty: number; net_value: number }[] }
    // Roti A 36.000 - 1.800 (baris) = 34.200; Roti B 12.000. Diskon pesanan 2.000 dibagi 34.200 : 12.000 → 1.481 dan 519.
    expect(r.menus.find(m => m.name === 'Roti A')).toMatchObject({ qty: 2, net_value: 34200 - 1481 })
    expect(r.menus.find(m => m.name === 'Roti B')).toMatchObject({ qty: 1, net_value: 12000 - 519 })
    const shares = (await db.query<{ name: string; s: string }>(`select name, order_discount_share::text as s from order_items where name in ('Roti A', 'Roti B') order by name`)).rows
    expect(shares.map(x => Number(x.s))).toEqual([1481, 519])
  })

  it('pemilik dan manager boleh; kasir ditolak', async () => {
    await run(users.manager)
    expect(await fails(() => run(users.cashier))).toMatch(/izin/)
  })

  it('usaha lain, outlet salah, dan rentang tidak valid ditolak', async () => {
    expect(await fails(() => run(users.otherOwner))).toMatch(/izin/)
    expect(await fails(() => as(users.owner, `select menu_engineering('${business}', null, '${from}', '${to}')`))).toMatch(/Outlet/)
    expect(await fails(() => as(users.owner, `select menu_engineering('${business}', '${id(99)}', '${from}', '${to}')`))).toMatch(/Outlet/)
    expect(await fails(() => run(users.owner, outlet, to, from === to ? '2000-01-01' : from))).toMatch(/Rentang/)
  })

  it('tanpa Inventory aktif: ditolak', async () => {
    await as(users.admin, `select admin_set_product('${business}', 'purchasing_inventory', false, null)`)
    expect(await fails(() => run(users.owner))).toMatch(/izin/)
    await as(users.admin, `select admin_set_product('${business}', 'purchasing_inventory', true, null)`)
  })

  it('anon tidak bisa menjalankan', async () => {
    expect(await fails(() => as(null, `select menu_engineering('${business}', '${outlet}', '${from}', '${to}')`))).toMatch(/permission|izin/i)
  })
})
