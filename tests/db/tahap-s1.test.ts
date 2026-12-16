import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createDatabase, id } from './harness'

// Tahap S1: produk dari super admin, HPP hanya bila Inventory aktif, angka Outlet Sales.
let db: Awaited<ReturnType<typeof createDatabase>>['db']
let as: Awaited<ReturnType<typeof createDatabase>>['as']

const users = { admin: id(1), owner: id(2), cashier: id(4), otherOwner: id(6) }
let business: string
let otherBusiness: string
let outlet: string
let token: string
let kopi: string
let teh: string
let cash: string
let qris: string
let seq = 0

const rows = async (user: string | null, sql: string) => (await as(user, sql)).rows
const one = async (user: string | null, sql: string) => (await rows(user, sql))[0]!
const q = (value: unknown) => `'${JSON.stringify(value).replace(/'/g, "''")}'::jsonb`

function saleBody(sale: Record<string, unknown>) {
  return { id: randomUUID(), order_type: 'dine_in', ordered_at: new Date().toISOString(), receipt_seq: ++seq, cashier_id: users.cashier, ...sale }
}
async function send(body: Record<string, unknown>) {
  await one(users.cashier, `select record_sale('${token}', ${q(body)}) as r`)
  return body.id as string
}
const costs = async (orderId: string) =>
  (await db.query<{ unit_cost: number | null }>(`select unit_cost from order_items where order_id = '${orderId}'`)).rows.map(r => r.unit_cost)
const hasInventory = async (user: string) =>
  (await one(user, `select app.has_product('${business}', 'purchasing_inventory') as ok`)).ok as boolean

beforeAll(async () => {
  ;({ db, as } = await createDatabase())
  await db.exec(`
    insert into auth.users (id, email, email_confirmed_at) values
      ('${users.admin}', 'admin@uji.test', now()),
      ('${users.owner}', 'pemilik@uji.test', now()),
      ('${users.cashier}', 'kasir@uji.test', now()),
      ('${users.otherOwner}', 'lain@uji.test', now());
    insert into app.platform_admins values ('${users.admin}');
  `)
  business = (await one(users.admin, `select create_business('Usaha Uji', 'Pusat', 'U1', 'Asia/Jakarta', 'pemilik@uji.test') as id`)).id as string
  await as(users.owner, `select accept_invitation('${(await one(users.owner, 'select id from my_invitations()')).id}')`)
  otherBusiness = (await one(users.admin, `select create_business('Usaha Lain', 'Pusat', 'U2', 'Asia/Jakarta', 'lain@uji.test') as id`)).id as string
  await as(users.otherOwner, `select accept_invitation('${(await one(users.otherOwner, 'select id from my_invitations()')).id}')`)
  outlet = (await db.query<{ id: string }>(`select id from outlets where business_id = '${business}'`)).rows[0]!.id
  await as(users.owner, `select invite_member('${business}', 'kasir@uji.test', 'cashier', array['${outlet}']::uuid[])`)
  await as(users.cashier, `select accept_invitation('${(await one(users.cashier, 'select id from my_invitations()')).id}')`)

  const minuman = (await one(users.owner, `insert into menu_categories (business_id, name) values ('${business}', 'Minuman') returning id`)).id
  kopi = (await one(users.owner, `insert into menu_items (business_id, category_id, name, price) values ('${business}', '${minuman}', 'Kopi', 15000) returning id`)).id as string
  teh = (await one(users.owner, `insert into menu_items (business_id, category_id, name, price) values ('${business}', '${minuman}', 'Es Teh', 10000) returning id`)).id as string
  cash = (await one(users.owner, `select id from payment_methods where business_id = '${business}' and kind = 'cash'`)).id as string
  qris = (await one(users.owner, `select id from payment_methods where business_id = '${business}' and kind = 'qris' order by name limit 1`)).id as string
  await as(users.owner, `insert into outlet_payment_methods (business_id, outlet_id, method_id) values ('${business}', '${outlet}', '${qris}') on conflict do nothing`)
  // MDR QRIS 1%.
  await as(users.owner, `update payment_methods set mdr_estimate_pct = 1 where id = '${qris}'`)

  const device = (await one(users.owner, `select add_device('${outlet}', '') as id`)).id as string
  const code = (await db.query<{ code: string }>(`select code from device_pair_codes where device_id = '${device}'`)).rows[0]!.code
  token = ((await one(users.owner, `select claim_device('${code}') as r`)).r as { token: string }).token
  await one(users.cashier, `select open_shift('${token}', jsonb_build_object('id', gen_random_uuid(), 'opening_cash', 100000)) as r`)
}, 60_000)

afterAll(() => db.close())

describe('produk dari super admin', () => {
  it('hanya super admin yang melihat daftar usaha', async () => {
    const list = (await one(users.admin, `select admin_businesses() as r`)).r as { id: string; products: { product: string; active: boolean }[] }[]
    expect(list.map(b => b.id).sort()).toEqual([business, otherBusiness].sort())
    expect(list.find(b => b.id === business)!.products).toEqual([expect.objectContaining({ product: 'pos', active: true })])
    await expect(as(users.owner, `select admin_businesses()`)).rejects.toThrow(/super admin/)
    await expect(as(users.cashier, `select admin_businesses()`)).rejects.toThrow(/super admin/)
  })

  it('pemilik dan kasir tidak bisa menambah atau menonaktifkan produk', async () => {
    for (const user of [users.owner, users.cashier, users.otherOwner]) {
      await expect(as(user, `select admin_set_product('${business}', 'purchasing_inventory', true, null)`)).rejects.toThrow(/super admin/)
      await expect(as(user, `select admin_set_product('${business}', 'pos', false, null)`)).rejects.toThrow(/super admin/)
    }
    expect(await hasInventory(users.owner)).toBe(false)
  })

  it('super admin menambah produk dengan tanggal berlaku; tercatat di audit atas namanya', async () => {
    const before = (await db.query<{ n: number }>(`select count(*)::int as n from audit_log where table_name = 'subscriptions' and actor_id = '${users.admin}'`)).rows[0]!.n
    await as(users.admin, `select admin_set_product('${business}', 'accounting', true, (current_date + 30))`)
    expect((await one(users.owner, `select app.has_product('${business}', 'accounting') as ok`)).ok).toBe(true)
    await expect(as(users.admin, `select admin_set_product('${business}', 'crm', true, (current_date - 2))`)).rejects.toThrow(/sebelum hari ini/)
    const after = (await db.query<{ n: number }>(`select count(*)::int as n from audit_log where table_name = 'subscriptions' and actor_id = '${users.admin}'`)).rows[0]!.n
    expect(after).toBe(before + 1)
  })

  it('menonaktifkan produk tidak menghapus baris langganan', async () => {
    await as(users.admin, `select admin_set_product('${business}', 'accounting', false, null)`)
    expect((await one(users.owner, `select app.has_product('${business}', 'accounting') as ok`)).ok).toBe(false)
    const sub = (await db.query<{ n: number }>(`select count(*)::int as n from subscriptions where business_id = '${business}' and product = 'accounting'`)).rows[0]!.n
    expect(sub).toBe(1)
    // Usaha lain tidak berubah.
    expect((await rows(users.otherOwner, `select product from subscriptions`)).map(r => r.product)).toEqual(['pos'])
  })
})

describe('HPP tanpa Inventory', () => {
  it('menu_costs ditolak tanpa Inventory; peringatan HPP menu kosong', async () => {
    await expect(as(users.owner, `insert into menu_costs (business_id, menu_item_id, cost) values ('${business}', '${kopi}', 5000)`)).rejects.toThrow(
      /row-level security/,
    )
    expect((await one(users.owner, `select menu_cost_gaps('${business}') as r`)).r).toEqual([])
  })

  it('penjualan tanpa Inventory tidak punya HPP; cek HPP Settlement kosong', async () => {
    const sale = await send(saleBody({ items: [{ menu_item_id: kopi, qty: 1 }], payments: [{ method_id: cash, tendered: 15000 }], expected_total: 15000 }))
    expect(await costs(sale)).toEqual([null])
    const day = (await db.query<{ id: string }>(`select id from business_days where outlet_id = '${outlet}'`)).rows[0]!.id
    expect((await one(users.owner, `select day_cost_gaps('${day}') as r`)).r).toEqual({ lines: 0, lines_without_cost: 0, items: [] })
  })

  it('dengan Inventory: menu_costs bisa diisi tetapi record_sale tidak menyalinnya lagi', async () => {
    await as(users.admin, `select admin_set_product('${business}', 'purchasing_inventory', true, null)`)
    expect(await hasInventory(users.owner)).toBe(true)
    await as(users.owner, `insert into menu_costs (business_id, menu_item_id, cost) values ('${business}', '${kopi}', 5000)`)
    expect((await one(users.owner, `select menu_cost_gaps('${business}') as r`)).r).toEqual([expect.objectContaining({ name: 'Es Teh' })])
    const sale = await send(saleBody({ items: [{ menu_item_id: kopi, qty: 2 }], payments: [{ method_id: cash, tendered: 30000 }], expected_total: 30000 }))
    expect(await costs(sale)).toEqual([null])
    // Cek HPP Settlement berjalan lagi bila Inventory aktif.
    const day = (await db.query<{ id: string }>(`select id from business_days where outlet_id = '${outlet}'`)).rows[0]!.id
    expect(((await one(users.owner, `select day_cost_gaps('${day}') as r`)).r as { lines_without_cost: number }).lines_without_cost).toBe(2)
    await as(users.admin, `select admin_set_product('${business}', 'purchasing_inventory', false, null)`)
    expect(await rows(users.owner, `select * from menu_costs`)).toHaveLength(0)
    // Data tetap ada.
    expect((await db.query(`select 1 from menu_costs where menu_item_id = '${kopi}'`)).rows).toHaveLength(1)
  })

  it('kiriman ulang penjualan lama tidak mengosongkan HPP yang sudah tercatat', async () => {
    const body = saleBody({ items: [{ menu_item_id: teh, qty: 1 }], payments: [{ method_id: cash, tendered: 10000 }], expected_total: 10000 })
    await send(body)
    await db.exec(`update order_items set unit_cost = 4000 where order_id = '${body.id}'`)
    await send(body)
    expect(await costs(body.id)).toEqual([4000])
  })
})

describe('angka Outlet Sales', () => {
  it('MDR, pax, dan Revenue di angka utama dan grafik', async () => {
    const today = (await db.query<{ d: string }>(`select business_date::text as d from business_days where outlet_id = '${outlet}'`)).rows[0]!.d
    const base = (await one(users.owner, `select sales_dashboard('${business}', null, '${today}', '${today}') as r`)).r as {
      current: Record<string, number>
    }
    // Makan di tempat 3 orang, QRIS 20.000 (MDR 1% = 200).
    await send(saleBody({ items: [{ menu_item_id: teh, qty: 2 }], payments: [{ method_id: qris, amount: 20000 }], expected_total: 20000, pax: 3 }))
    // Bawa pulang: 1 pax walau dikirim 4.
    await send(saleBody({ order_type: 'takeaway', queue_number: 1, items: [{ menu_item_id: teh, qty: 1 }], payments: [{ method_id: cash, tendered: 10000 }], expected_total: 10000, pax: 4 }))
    const r = (await one(users.owner, `select sales_dashboard('${business}', null, '${today}', '${today}') as r`)).r as {
      current: Record<string, number>
      by_day: { net: number; revenue: number }[]
    }
    expect(r.current.mdr! - base.current.mdr!).toBe(200)
    expect(r.current.pax! - base.current.pax!).toBe(4)
    expect(r.current.pax_transactions! - base.current.pax_transactions!).toBe(2)
    // Penjualan tanpa pax (perangkat lama) tidak ikut: Sales Collect struk ber-pax saja.
    expect(r.current.pax_sales_collect! - base.current.pax_sales_collect!).toBe(30000 - 200)
    expect(r.by_day[0]!.revenue).toBe(r.by_day[0]!.net - r.current.mdr!)
    // Kunci lama tidak berubah bentuk.
    expect(r.current.net).toBe(r.by_day[0]!.net)
  })
})
