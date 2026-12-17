import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createDatabase, id } from './harness'

let db: Awaited<ReturnType<typeof createDatabase>>['db']
let as: Awaited<ReturnType<typeof createDatabase>>['as']

const users = { admin: id(1), owner: id(2), cashier: id(3), outsider: id(4) }
let business: string
let outlet: string
let k1: string
let k2: string
let kopi: string
let cash: string

const rows = async (user: string | null, sql: string) => (await as(user, sql)).rows
const one = async (user: string | null, sql: string) => (await rows(user, sql))[0]!
const q = (value: unknown) => `'${JSON.stringify(value).replace(/'/g, "''")}'::jsonb`
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString()

const openShift = async (user: string, token: string, shift: Record<string, unknown>) =>
  (await one(user, `select open_shift('${token}', ${q({ id: randomUUID(), opening_cash: 0, ...shift })}) as r`)).r as Record<string, unknown>
const closeShift = async (user: string, token: string, shift: Record<string, unknown>) =>
  (await one(user, `select close_shift('${token}', ${q(shift)}) as r`)).r as Record<string, unknown>
const recordSale = async (user: string, token: string, sale: Record<string, unknown>) =>
  (await one(user, `select record_sale('${token}', ${q(sale)}) as r`)).r as Record<string, unknown>

let seq = 0
/** Satu Kopi dibayar tunai pas; harga dan total bisa diganti. */
const kopiSale = (shiftId: string, over: Record<string, unknown> = {}, price = 15000) => ({
  id: randomUUID(),
  shift_id: shiftId,
  ordered_at: new Date().toISOString(),
  order_type: 'dine_in',
  receipt_seq: ++seq,
  items: [{ menu_item_id: kopi, qty: 1, unit_price: price }],
  payments: [{ method_id: cash, tendered: price }],
  expected_total: price,
  ...over,
})

async function pair(outletId: string) {
  const device = (await one(users.owner, `select add_device('${outletId}', '') as id`)).id as string
  const code = (await db.query<{ code: string }>(`select code from device_pair_codes where device_id = '${device}'`)).rows[0]!.code
  return ((await one(users.owner, `select claim_device('${code}') as r`)).r as { token: string }).token
}

beforeAll(async () => {
  ;({ db, as } = await createDatabase())
  await db.exec(`
    insert into auth.users (id, email, email_confirmed_at) values
      ('${users.admin}', 'admin@uji.test', now()),
      ('${users.owner}', 'pemilik@uji.test', now()),
      ('${users.cashier}', 'kasir@uji.test', now()),
      ('${users.outsider}', 'luar@uji.test', now());
    insert into app.platform_admins values ('${users.admin}');
  `)
  business = (await one(users.admin, `select create_business('Usaha Uji', 'Pusat', 'U1', 'Asia/Jakarta', 'pemilik@uji.test') as id`)).id as string
  await as(users.owner, `select accept_invitation('${(await one(users.owner, 'select id from my_invitations()')).id}')`)
  outlet = (await db.query<{ id: string }>(`select id from outlets where business_id = '${business}'`)).rows[0]!.id
  await as(users.owner, `select invite_member('${business}', 'kasir@uji.test', 'cashier', array['${outlet}']::uuid[])`)
  await as(users.cashier, `select accept_invitation('${(await one(users.cashier, 'select id from my_invitations()')).id}')`)

  const cat = (await one(users.owner, `insert into menu_categories (business_id, name) values ('${business}', 'Minuman') returning id`)).id
  kopi = (await one(users.owner, `insert into menu_items (business_id, category_id, name, price) values ('${business}', '${cat}', 'Kopi', 15000) returning id`)).id as string
  cash = (await one(users.owner, `select id from payment_methods where business_id = '${business}' and kind = 'cash'`)).id as string
  k1 = await pair(outlet)
  k2 = await pair(outlet)
}, 60_000)

afterAll(() => db.close())

describe('shift dengan ID dari tablet', () => {
  it('kiriman ulang buka dan tutup shift diterima sekali', async () => {
    const shiftId = randomUUID()
    const first = await openShift(users.cashier, k1, { id: shiftId, opening_cash: 50000 })
    const again = await openShift(users.cashier, k1, { id: shiftId, opening_cash: 50000 })
    expect(first).toMatchObject({ shift_id: shiftId, number: 1, repeated: false, conflict: false })
    expect(again).toMatchObject({ shift_id: shiftId, number: 1, repeated: true })
    await expect(openShift(users.cashier, k2, { id: shiftId })).rejects.toThrow(/ID shift sudah dipakai/)

    const closed = await closeShift(users.cashier, k1, { id: shiftId, counted_cash: 50000 })
    expect(closed).toMatchObject({ expected_cash: 50000, difference: 0, repeated: false })
    expect(await closeShift(users.cashier, k1, { id: shiftId, counted_cash: 1 })).toMatchObject({ counted_cash: 50000, repeated: true })
  })

  it('shift offline memakai jam tablet dan ditandai offline', async () => {
    const opened = ago(30)
    const r = await openShift(users.cashier, k1, { opened_at: opened, offline: true })
    const shift = (await db.query<{ offline: boolean; opened_at: Date }>(`select offline, opened_at from shifts where id = '${r.shift_id}'`)).rows[0]!
    expect(shift.offline).toBe(true)
    expect(shift.opened_at.toISOString()).toBe(opened)
    await closeShift(users.cashier, k1, { id: r.shift_id, counted_cash: 0, closed_at: ago(1) })
  })

  it('jam di masa depan ditolak', async () => {
    await expect(openShift(users.cashier, k1, { opened_at: new Date(Date.now() + 3_600_000).toISOString() })).rejects.toThrow(/Jam buka shift/)
  })
})

describe('penjualan susulan', () => {
  let shiftId: string

  beforeAll(async () => {
    shiftId = (await openShift(users.cashier, k1, { opened_at: ago(60), offline: true })).shift_id as string
  })

  it('harga berubah di back office: penjualan biasa ditolak, susulan diterima dengan harga tablet dan ditandai', async () => {
    await as(users.owner, `update menu_items set price = 18000 where id = '${kopi}'`)
    await expect(recordSale(users.cashier, k1, kopiSale(shiftId))).rejects.toThrow(/berbeda dengan server/)
    const r = await recordSale(users.cashier, k1, kopiSale(shiftId, { offline: true, ordered_at: ago(20) }))
    expect(r).toMatchObject({ total: 15000, price_mismatch: true })
    const order = await one(users.owner, `select o.offline, o.price_mismatch, i.unit_price from orders o join order_items i on i.order_id = o.id where o.id = '${r.order_id}'`)
    expect(order).toEqual({ offline: true, price_mismatch: true, unit_price: 15000 })
  })

  it('harga sama dengan server: susulan tidak ditandai', async () => {
    const r = await recordSale(users.cashier, k1, kopiSale(shiftId, { offline: true }, 18000))
    expect(r.price_mismatch).toBe(false)
  })

  it('menu dinonaktifkan sejak transaksi: susulan tetap diterima dan ditandai', async () => {
    await as(users.owner, `update menu_items set active = false where id = '${kopi}'`)
    const r = await recordSale(users.cashier, k1, kopiSale(shiftId, { offline: true }, 18000))
    expect(r.price_mismatch).toBe(true)
    await as(users.owner, `update menu_items set active = true where id = '${kopi}'`)
  })

  it('pajak di tablet dipakai untuk susulan', async () => {
    const charges = { tax_bps: 1000, tax_included: false, service_bps: 0, service_included: false, service_taxable: true, cash_rounding_step: 100 }
    const r = await recordSale(users.cashier, k1, kopiSale(shiftId, {
      offline: true, charges, expected_total: 19800, payments: [{ method_id: cash, tendered: 20000 }],
    }, 18000))
    expect(r).toMatchObject({ total: 19800, change: 200, price_mismatch: true })
  })

  it('jenis pajak di tablet ikut tersimpan di pesanan susulan, bukan pengaturan server saat ini', async () => {
    const charges = { tax_bps: 1000, tax_included: false, service_bps: 0, service_included: false, service_taxable: true, cash_rounding_step: 100 }
    const sale = (extra: Record<string, unknown>) =>
      recordSale(users.cashier, k1, kopiSale(shiftId, {
        offline: true, charges: { ...charges, ...extra }, expected_total: 19800, payments: [{ method_id: cash, tendered: 20000 }],
      }, 18000))
    const typeOf = async (order: unknown) => (await one(users.owner, `select tax_type from orders where id = '${order}'`)).tax_type
    // Server memakai PB1 (bawaan); tablet masih PPN saat transaksi.
    expect(await typeOf((await sale({ tax_type: 'ppn' })).order_id)).toBe('ppn')
    // Tablet lama tanpa jenis pajak: pengaturan server.
    expect(await typeOf((await sale({})).order_id)).toBe('pb1')
    await expect(sale({ tax_type: 'vat' })).rejects.toThrow(/tidak sah/)
  })

  it('harga tablet tidak masuk akal ditolak', async () => {
    await expect(recordSale(users.cashier, k1, kopiSale(shiftId, { offline: true }, 0))).rejects.toThrow(/Harga item baris 1 tidak sah/)
  })

  it('kasir yang melayani tercatat; pengirim dicatat terpisah; orang luar tidak bisa dijadikan kasir', async () => {
    const mine = await recordSale(users.owner, k1, kopiSale(shiftId, { offline: true, cashier_id: users.cashier }, 18000))
    expect(await one(users.owner, `select created_by, sent_by from orders where id = '${mine.order_id}'`))
      .toEqual({ created_by: users.cashier, sent_by: users.owner })
    const outsider = await recordSale(users.owner, k1, kopiSale(shiftId, { offline: true, cashier_id: users.outsider }, 18000))
    expect(await one(users.owner, `select created_by from orders where id = '${outsider.order_id}'`)).toEqual({ created_by: users.owner })
  })

  it('kas seharusnya dihitung dari penjualan susulan', async () => {
    const r = await closeShift(users.cashier, k1, { id: shiftId, counted_cash: 0 })
    const tunai = (await one(users.owner, `select sum(amount)::bigint as n from payments where shift_id = '${shiftId}' and kind = 'cash'`)).n
    expect(r.expected_cash).toBe(Number(tunai))
    await expect(recordSale(users.cashier, k1, kopiSale(shiftId, { offline: true }, 18000))).rejects.toThrow(/tidak terbuka/)
  })
})

describe('bentrok dan hari yang sudah ditutup', () => {
  it('shift offline saat ada shift lain terbuka: diterima dan ditandai bentrok; online ditolak', async () => {
    const online = await openShift(users.cashier, k1, {})
    await expect(openShift(users.cashier, k2, {})).rejects.toThrow(/Masih ada shift terbuka/)
    const late = await openShift(users.cashier, k2, { opened_at: ago(10), offline: true })
    expect(late).toMatchObject({ conflict: true })
    const sale = await recordSale(users.cashier, k2, kopiSale(late.shift_id as string, { offline: true }, 18000))
    expect(sale.total).toBe(18000)
    await closeShift(users.cashier, k2, { id: late.shift_id, counted_cash: 18000 })
    // Tanpa ID, shift biasa (bukan yang bentrok) yang ditutup.
    expect(await closeShift(users.cashier, k1, { counted_cash: 0 })).toMatchObject({ shift_id: online.shift_id })
  })

  it('hari yang sudah ditutup menerima shift susulan dan ditandai ada data susulan', async () => {
    const date = (
      await one(
        users.owner,
        `select settle_day((select id from business_days where outlet_id = '${outlet}' and closed_at is null), 'Selisih uji', true) ->> 'business_date' as d`,
      )
    ).d as string
    const r = await openShift(users.cashier, k1, { opened_at: ago(5), offline: true, business_date: date })
    expect(r.business_date).toBe(date)
    const day = await one(users.owner, `select late_data, closed_at is not null as closed from business_days where business_date = '${date}' and outlet_id = '${outlet}'`)
    expect(day).toEqual({ late_data: true, closed: true })
    await closeShift(users.cashier, k1, { id: r.shift_id, counted_cash: 0 })
  })

  it('tanggal bisnis basi dari tablet diganti tanggal jam buka; shift dan penjualannya tetap tercatat', async () => {
    // Hari sekarang sudah ditutup di tes sebelumnya; tablet offline masih membawa tanggal lama.
    const today = (await db.query<{ d: string }>(`select app.business_date_at('${outlet}', now())::text as d`)).rows[0]!.d
    const r = await openShift(users.cashier, k1, { opened_at: ago(5), offline: true, business_date: '2020-01-01' })
    expect(r.business_date).toBe(today)
    const sale = await recordSale(users.cashier, k1, kopiSale(r.shift_id as string, { offline: true }, 18000))
    expect(sale.total).toBe(18000)
    const day = await one(users.owner, `select late_data from business_days where business_date = '${today}' and outlet_id = '${outlet}'`)
    expect(day).toEqual({ late_data: true })
    await closeShift(users.cashier, k1, { id: r.shift_id, counted_cash: 18000 })
  })
})
