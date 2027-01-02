import { beforeAll, describe, expect, it } from 'vitest'
import { configurableRoles, defaultPermission, permissions } from '../../src/lib/permissions'
import { createDatabase, id } from './harness'

// Tahap P1: vendor, Store Request, Purchase Order, izin, dan batas nilai PO.

let db: Awaited<ReturnType<typeof createDatabase>>['db']
let as: Awaited<ReturnType<typeof createDatabase>>['as']

const users = { admin: id(1), owner: id(2), manager: id(3), cashier: id(4), otherOwner: id(5), buyer: id(6) }
let business: string
let outlet: string
let vendor: string
const item = {} as Record<'kopi' | 'susu', string>

const rows = async (user: string | null, sql: string) => (await as(user, sql)).rows
const one = async (user: string | null, sql: string) => (await rows(user, sql))[0]!
const q = (value: unknown) => `'${JSON.stringify(value).replace(/'/g, "''")}'::jsonb`
const uom = async (name: string) => (await one(users.owner, `select id from uoms where business_id = '${business}' and name = '${name}'`)).id as string
const fails = async (fn: () => Promise<unknown>) => {
  try {
    await fn()
  } catch (error) {
    return (error as Error).message
  }
  return 'berhasil'
}
const saveRequest = async (user: string, lines: unknown[], submit = true, target: string | null = null) =>
  (await one(user, `select save_store_request('${outlet}', ${target ? `'${target}'` : 'null'}, ${q(lines)}, null, null, ${submit}) as id`)).id as string
const decide = (user: string, request: string, action: string, reason = '') =>
  as(user, `select decide_store_request('${request}', '${action}', '${reason}')`)
const open = async () => rows(users.owner, `select * from open_request_lines('${outlet}')`)
const order = async (user: string, lines: unknown[]) =>
  (await one(user, `select create_purchase_order('${outlet}', '${vendor}', ${q(lines)}, null, null) as id`)).id as string
const poRow = async (po: string) => one(users.owner, `select * from purchase_orders where id = '${po}'`)
const decideOrder = (user: string, po: string, action: string, reason = '') =>
  as(user, `select decide_purchase_order('${po}', '${action}', '${reason}')`)

beforeAll(async () => {
  ;({ db, as } = await createDatabase())
  await db.exec(`
    insert into auth.users (id, email, email_confirmed_at) values
      ('${users.admin}', 'admin@uji.test', now()),
      ('${users.owner}', 'pemilik@uji.test', now()),
      ('${users.manager}', 'manager@uji.test', now()),
      ('${users.cashier}', 'kasir@uji.test', now()),
      ('${users.buyer}', 'beli@uji.test', now()),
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
    ['beli@uji.test', users.buyer, 'manager'],
  ] as const) {
    await as(users.owner, `select invite_member('${business}', '${email}', '${role}', array['${outlet}']::uuid[])`)
    await as(user, `select accept_invitation('${(await one(user, 'select id from my_invitations()')).id}')`)
  }
  await as(users.owner, `select set_member_permission('${business}', '${users.buyer}', 'manage_purchasing', true)`)

  const kering = (await one(users.owner, `select id from item_categories where business_id = '${business}' and name = 'Bahan Kering'`)).id as string
  for (const [key, code, name] of [
    ['kopi', 'KOP-01', 'Biji Kopi'],
    ['susu', 'SUS-01', 'Susu'],
  ] as const) {
    item[key] = (
      await one(users.owner, `insert into items (business_id, code, name, category_id, stock_uom_id) values ('${business}', '${code}', '${name}', '${kering}', '${await uom('GRAM')}') returning id`)
    ).id as string
  }
  await as(users.owner, `insert into item_purchase_uoms (business_id, item_id, uom_id, factor, valid_from) values ('${business}', '${item.kopi}', '${await uom('KG')}', 1000, '2026-01-01')`)
  vendor = (await one(users.owner, `insert into vendors (business_id, name, whatsapp) values ('${business}', 'PT Kopi', '628123456789') returning id`)).id as string
}, 60000)

describe('vendor', () => {
  it('hanya Purchasing yang menambah; kasir dan usaha lain tidak melihat', async () => {
    const add = (user: string, name: string) => as(user, `insert into vendors (business_id, name) values ('${business}', '${name}')`)
    expect(await fails(() => add(users.manager, 'A'))).toMatch(/row-level security/)
    expect(await fails(() => add(users.buyer, 'B'))).toBe('berhasil')
    expect(await rows(users.cashier, 'select * from vendors')).toHaveLength(0)
    expect(await rows(users.otherOwner, `select * from vendors where business_id = '${business}'`)).toHaveLength(0)
    expect(await fails(() => add(users.buyer, 'pt kopi'))).toMatch(/vendors_name_per_business/)
  })

  it('tempo wajib berisi jumlah hari', async () => {
    expect(await fails(() => as(users.owner, `insert into vendors (business_id, name, payment_method) values ('${business}', 'Tempo', 'term')`))).toMatch(/check constraint/)
  })
})

describe('store request', () => {
  it('menolak kasir tanpa izin, item di luar master, jumlah nol, dan item ganda', async () => {
    expect(await fails(() => saveRequest(users.cashier, [{ item_id: item.kopi, qty: 1 }]))).toMatch(/tidak punya izin/)
    expect(await fails(() => saveRequest(users.manager, [{ item_id: id(999), qty: 1 }]))).toMatch(/Item Master/)
    expect(await fails(() => saveRequest(users.manager, [{ item_id: item.kopi, qty: 0 }]))).toMatch(/lebih dari nol/)
    expect(await fails(() => saveRequest(users.manager, [{ item_id: item.kopi, qty: 1 }, { item_id: item.kopi, qty: 2 }]))).toMatch(/dua kali/)
  })

  it('draf bisa diubah pembuatnya; yang diajukan tidak; pembuat boleh menyetujui bila berizin', async () => {
    const sr = await saveRequest(users.manager, [{ item_id: item.kopi, qty: 2, uom_id: await uom('KG') }], false)
    expect((await one(users.manager, `select number from store_requests where id = '${sr}'`)).number).toMatch(/^SR-U1-\d{4}-\d{4}$/)
    expect(await fails(() => saveRequest(users.buyer, [{ item_id: item.susu, qty: 1 }], true, sr))).toMatch(/pembuatnya/)
    await saveRequest(users.manager, [{ item_id: item.kopi, qty: 3, uom_id: await uom('KG') }], true, sr)
    expect(await fails(() => saveRequest(users.manager, [{ item_id: item.kopi, qty: 1 }], true, sr))).toMatch(/tidak bisa diubah/)
    expect(await fails(() => decide(users.manager, sr, 'reject'))).toMatch(/alasan/)
    await decide(users.manager, sr, 'approve')
    expect(await fails(() => decide(users.manager, sr, 'cancel'))).toMatch(/sudah diputuskan/)
  })
})

describe('purchase order', () => {
  it('dibuat dari baris SR yang disetujui, bisa sebagian, dan tidak bisa melebihi sesudah penuh', async () => {
    const line = (await open()).find(l => l.item_id === item.kopi)!
    expect(await fails(() => order(users.manager, [{ request_line_id: line.line_id, qty: 1, price: 100000 }]))).toMatch(/tidak punya izin/)
    expect(await fails(() => order(users.buyer, [{ request_line_id: line.line_id, qty: 1, price: 0 }]))).toMatch(/harga/)
    const first = await order(users.buyer, [{ request_line_id: line.line_id, qty: 1, price: 100000 }])
    expect(await poRow(first)).toMatchObject({ status: 'open', total: '100000.00' })
    expect(Number((await open())[0]!.ordered_stock_qty)).toBe(1000)
    await order(users.buyer, [{ request_line_id: line.line_id, qty: 2, price: 100000 }])
    expect(await open()).toHaveLength(0)
    expect(await fails(() => order(users.buyer, [{ request_line_id: line.line_id, qty: 1, price: 1 }]))).toMatch(/sudah dipesan seluruhnya/)
    // PO dibatalkan: jumlahnya kembali ke antrean.
    expect(await fails(() => decideOrder(users.buyer, first, 'cancel'))).toMatch(/alasan/)
    await decideOrder(users.buyer, first, 'cancel', 'salah vendor')
    expect(await open()).toHaveLength(1)
  })

  it('SR yang ditutup keluar dari antrean; SR belum disetujui tidak bisa dipesan', async () => {
    const [waiting] = await open()
    await decide(users.buyer, waiting!.request_id as string, 'close', 'tidak jadi')
    expect(await open()).toHaveLength(0)
    const sr = await saveRequest(users.manager, [{ item_id: item.susu, qty: 500 }])
    const l = (await one(users.owner, `select id from store_request_lines where request_id = '${sr}'`)).id
    expect(await fails(() => order(users.buyer, [{ request_line_id: l, qty: 1, price: 1000 }]))).toMatch(/tidak tersedia/)
    await decide(users.owner, sr, 'approve')
  })

  it('di atas batas nilai menunggu persetujuan pemilik', async () => {
    expect(await fails(() => as(users.buyer, `select save_purchase_settings('${business}', 1000)`))).toMatch(/Hanya pemilik/)
    await as(users.owner, `select save_purchase_settings('${business}', 1000)`)
    const [line] = await open()
    const po = await order(users.buyer, [{ request_line_id: line!.line_id, qty: 100, price: 20 }])
    expect((await poRow(po)).status).toBe('pending_approval')
    expect(await fails(() => decideOrder(users.buyer, po, 'sent'))).toMatch(/menunggu persetujuan/)
    expect(await fails(() => decideOrder(users.buyer, po, 'approve'))).toMatch(/Hanya pemilik/)
    await decideOrder(users.owner, po, 'approve')
    await decideOrder(users.buyer, po, 'sent')
    expect((await poRow(po)).status).toBe('sent')
    await as(users.owner, `select save_purchase_settings('${business}', null)`)
  })

  it('harga hanya terbaca yang berhak; tulis langsung dan usaha lain ditolak', async () => {
    expect(await rows(users.cashier, 'select * from purchase_order_lines')).toHaveLength(0)
    expect((await rows(users.manager, 'select * from purchase_order_lines')).length).toBeGreaterThan(0)
    expect(await rows(users.otherOwner, 'select * from purchase_orders')).toHaveLength(0)
    expect(await rows(users.otherOwner, 'select * from store_request_lines')).toHaveLength(0)
    expect(await fails(() => as(users.owner, `update purchase_orders set total = 1`))).toMatch(/permission denied/)
    expect(await fails(() => as(users.owner, `update store_requests set status = 'approved'`))).toMatch(/permission denied/)
    expect(await fails(() => as(users.otherOwner, `select * from open_request_lines('${outlet}')`))).toMatch(/tidak punya izin/)
    expect(await fails(() => as(null, `select * from open_request_lines('${outlet}')`))).toMatch(/permission denied/)
  })
})

describe('izin bawaan', () => {
  it('sama dengan cermin di aplikasi untuk semua izin dan peran', async () => {
    for (const permission of permissions) {
      for (const role of configurableRoles) {
        const { d } = (await db.query<{ d: boolean }>(`select app.default_permission('${role}', '${permission}') as d`)).rows[0]!
        expect(`${permission} ${role} ${d}`).toBe(`${permission} ${role} ${defaultPermission[permission][role]}`)
      }
    }
  })
})

describe('saran harga PO', () => {
  const hints = (user: string) =>
    rows(user, `select h.item_id, u.name as uom, h.price, h.initial from purchase_price_hints('${outlet}', array['${item.kopi}', '${item.susu}']::uuid[]) h join uoms u on u.id = h.uom_id order by u.name`)

  it('harga awal per satuan, hanya untuk Purchasing', async () => {
    await as(users.owner, `select set_item_price('${item.kopi}', '${await uom('KG')}', 150000, (now() at time zone 'Asia/Jakarta')::date)`)
    const got = await hints(users.buyer)
    // Susu tanpa harga tidak ikut; Kopi punya baris per GRAM dan per KG.
    expect(got.map(r => [r.item_id === item.kopi, r.uom, Number(r.price), r.initial])).toEqual([
      [true, 'GRAM', 150, true],
      [true, 'KG', 150000, true],
    ])
    expect(await fails(() => hints(users.cashier))).toMatch(/izin/)
    expect(await fails(() => hints(users.otherOwner))).toMatch(/izin/)
    expect(await fails(() => hints(null as unknown as string))).not.toBe('berhasil')
  })

  it('sesudah ada rata-rata pembelian, itu yang disarankan', async () => {
    await db.exec(`insert into stock_movements (business_id, outlet_id, item_id, occurred_on, kind, qty, unit_cost)
      values ('${business}', '${outlet}', '${item.kopi}', (now() at time zone 'Asia/Jakarta')::date, 'opening', 1000, 172.5)`)
    const kg = (await hints(users.buyer)).find(r => r.uom === 'KG')!
    expect([Number(kg.price), kg.initial]).toEqual([172500, false])
  })
})
