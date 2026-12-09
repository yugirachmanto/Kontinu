import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createDatabase, id } from './harness'

let db: Awaited<ReturnType<typeof createDatabase>>['db']
let as: Awaited<ReturnType<typeof createDatabase>>['as']

const users = { admin: id(1), owner: id(2), manager: id(3), cashier: id(4), waiter: id(5), otherOwner: id(6) }
let business: string
let outlet: string
let token: string
let shiftId: string
let dayId: string
let kopi: string
let teh: string
let gula: string
let cash: string
let meja1: string
let meja2: string
let seq = 0

const rows = async (user: string | null, sql: string) => (await as(user, sql)).rows
const one = async (user: string | null, sql: string) => (await rows(user, sql))[0]!
const q = (value: unknown) => `'${JSON.stringify(value).replace(/'/g, "''")}'::jsonb`

async function send(tableOrder: Record<string, unknown>, items: unknown[]) {
  const body = { id: randomUUID(), sent_at: new Date().toISOString(), cashier_id: users.cashier, table_order: tableOrder, items }
  return (await one(users.cashier, `select send_to_kitchen('${token}', ${q(body)}) as r`)).r
}
const open = (tableId: string) => ({ id: randomUUID(), table_id: tableId, opened_at: new Date().toISOString() })

function walkIn(extra: Record<string, unknown> = {}) {
  const body = {
    id: randomUUID(), order_type: 'dine_in', ordered_at: new Date().toISOString(), receipt_seq: ++seq, queue_number: seq,
    cashier_id: users.cashier, items: [{ menu_item_id: teh, qty: 1 }],
    payments: [{ method_id: cash, tendered: 11000 }], expected_total: 11000, ...extra,
  }
  return one(users.cashier, `select record_sale('${token}', ${q(body)}) as r`).then(x => ({ id: body.id, r: x.r as Record<string, unknown> }))
}
function pay(tableOrderId: string, total: number) {
  const body = {
    id: randomUUID(), order_type: 'dine_in', ordered_at: new Date().toISOString(), paid_at: new Date().toISOString(),
    receipt_seq: ++seq, cashier_id: users.cashier, table_order_id: tableOrderId, items: [{ menu_item_id: teh, qty: 1, unit_price: 10000 }],
    payments: [{ method_id: cash, tendered: total }], expected_total: total,
  }
  return one(users.cashier, `select record_sale('${token}', ${q(body)}) as r`)
}

type Board = {
  seatings: { table_id: string; status: string; open_table_order_id: string | null; orders: { order_id: string }[] }[]
  unseated: { order_id: string; items: string }[]
}
const board = async (user = users.cashier) => (await one(user, `select seating_board('${outlet}') as r`)).r as Board
const seatOf = async (tableId: string) => (await board()).seatings.find(s => s.table_id === tableId)
const seat = (orderId: string, tableId: string, join = false, user = users.cashier) =>
  one(user, `select seat_order('${orderId}', '${tableId}', ${join}) as r`).then(x => x.r as { result: string })
const leave = (tableId: string, user = users.cashier) => one(user, `select leave_table('${tableId}') as r`)
const ready = (tableId: string, user = users.cashier) => one(user, `select table_ready('${tableId}') as r`)

beforeAll(async () => {
  ;({ db, as } = await createDatabase())
  await db.exec(`
    insert into auth.users (id, email, email_confirmed_at) values
      ('${users.admin}', 'admin@uji.test', now()),
      ('${users.owner}', 'pemilik@uji.test', now()),
      ('${users.manager}', 'manager@uji.test', now()),
      ('${users.cashier}', 'kasir@uji.test', now()),
      ('${users.waiter}', 'pelayan@uji.test', now()),
      ('${users.otherOwner}', 'lain@uji.test', now());
    insert into app.platform_admins values ('${users.admin}');
  `)
  business = (await one(users.admin, `select create_business('Usaha Uji', 'Pusat', 'U1', 'Asia/Jakarta', 'pemilik@uji.test') as id`)).id as string
  await as(users.owner, `select accept_invitation('${(await one(users.owner, 'select id from my_invitations()')).id}')`)
  await one(users.admin, `select create_business('Usaha Lain', 'Pusat', 'U2', 'Asia/Jakarta', 'lain@uji.test') as id`)
  await as(users.otherOwner, `select accept_invitation('${(await one(users.otherOwner, 'select id from my_invitations()')).id}')`)
  outlet = (await db.query<{ id: string }>(`select id from outlets where business_id = '${business}'`)).rows[0]!.id
  for (const [user, email, role] of [
    [users.manager, 'manager@uji.test', 'manager'],
    [users.cashier, 'kasir@uji.test', 'cashier'],
    [users.waiter, 'pelayan@uji.test', 'waiter'],
  ] as const) {
    await as(users.owner, `select invite_member('${business}', '${email}', '${role}', array['${outlet}']::uuid[])`)
    await as(user, `select accept_invitation('${(await one(user, 'select id from my_invitations()')).id}')`)
  }

  const minuman = (await one(users.owner, `insert into menu_categories (business_id, name) values ('${business}', 'Minuman') returning id`)).id
  kopi = (await one(users.owner, `insert into menu_items (business_id, category_id, name, price) values ('${business}', '${minuman}', 'Kopi', 15000) returning id`)).id as string
  teh = (await one(users.owner, `insert into menu_items (business_id, category_id, name, price) values ('${business}', '${minuman}', 'Es Teh', 10000) returning id`)).id as string
  const group = (await one(users.owner, `insert into modifier_groups (business_id, name, min_select, max_select) values ('${business}', 'Gula', 0, 1) returning id`)).id
  gula = (await one(users.owner, `insert into modifiers (business_id, group_id, name, extra_price) values ('${business}', '${group}', 'Gula Aren', 3000) returning id`)).id as string
  await as(users.owner, `insert into item_modifier_groups (business_id, menu_item_id, group_id) values ('${business}', '${kopi}', '${group}')`)
  // Pajak 10% di luar harga, pembulatan tunai Rp100.
  await as(users.owner, `update charge_settings set tax_enabled = true, tax_bps = 1000 where outlet_id = '${outlet}'`)
  cash = (await one(users.owner, `select id from payment_methods where business_id = '${business}' and kind = 'cash'`)).id as string

  const area = (await one(users.owner, `insert into table_areas (business_id, outlet_id, name) values ('${business}', '${outlet}', 'Teras') returning id`)).id
  meja1 = (await one(users.owner, `insert into dining_tables (business_id, outlet_id, area_id, name) values ('${business}', '${outlet}', '${area}', 'T1') returning id`)).id as string
  meja2 = (await one(users.owner, `insert into dining_tables (business_id, outlet_id, area_id, name) values ('${business}', '${outlet}', '${area}', 'T2') returning id`)).id as string

  const device = (await one(users.owner, `select add_device('${outlet}', '') as id`)).id as string
  const code = (await db.query<{ code: string }>(`select code from device_pair_codes where device_id = '${device}'`)).rows[0]!.code
  token = ((await one(users.owner, `select claim_device('${code}') as r`)).r as { token: string }).token
  shiftId = ((await one(users.cashier, `select open_shift('${token}', jsonb_build_object('id', gen_random_uuid(), 'opening_cash', 100000)) as r`)).r as { shift_id: string }).shift_id
  dayId = (await db.query<{ id: string }>(`select business_day_id as id from shifts where id = '${shiftId}'`)).rows[0]!.id
}, 60_000)

afterAll(() => db.close())

describe('tempat duduk', () => {
  it('pilih meja saat bayar: meja Terisi; meja terisi tanpa gabung: penjualan tetap tercatat, masuk Belum Dapat Meja', async () => {
    const first = await walkIn({ seat_table_id: meja1, customer_label: 'Budi' })
    expect(first.r.seat).toBe('seated')
    expect(await seatOf(meja1)).toMatchObject({ status: 'occupied', open_table_order_id: null, orders: [{ order_id: first.id }] })

    const second = await walkIn({ seat_table_id: meja1 })
    expect(second.r.seat).toBe('occupied')
    const b = await board()
    expect(b.unseated.map(u => u.order_id)).toContain(second.id)
    expect(b.unseated.find(u => u.order_id === second.id)?.items).toBe('1x Es Teh')

    await expect(seat(second.id, meja1)).rejects.toThrow(/sedang terisi/)
    expect(await seat(second.id, meja1, true)).toMatchObject({ result: 'joined' })
    expect((await seatOf(meja1))?.orders).toHaveLength(2)
    expect((await board()).unseated.map(u => u.order_id)).not.toContain(second.id)
  })

  it('Pelanggan Pulang lalu Meja Siap; meja Perlu Dibersihkan tidak bisa dipakai', async () => {
    await expect(ready(meja1)).rejects.toThrow(/masih terisi/)
    await leave(meja1)
    expect(await seatOf(meja1)).toMatchObject({ status: 'cleaning' })
    const later = await walkIn()
    await expect(seat(later.id, meja1, true)).rejects.toThrow(/belum dibersihkan/)
    await ready(meja1)
    expect(await seatOf(meja1)).toBeUndefined()
    expect(await seat(later.id, meja1)).toMatchObject({ result: 'seated' })
  })

  it('pindah meja: tempat duduk lama yang jadi kosong ditutup', async () => {
    const order = (await board()).seatings.find(s => s.table_id === meja1)!.orders[0]!.order_id
    expect(await seat(order, meja2)).toMatchObject({ result: 'seated' })
    expect(await seatOf(meja1)).toBeUndefined()
    await leave(meja2)
    await ready(meja2)
  })

  it('pesanan meja: dibuka = Terisi; belum bayar tidak bisa pulang; setelah bayar tetap Terisi', async () => {
    const order = open(meja1)
    await send(order, [{ menu_item_id: teh, qty: 1 }])
    expect(await seatOf(meja1)).toMatchObject({ status: 'occupied', open_table_order_id: order.id })
    await expect(leave(meja1)).rejects.toThrow(/belum dibayar/)
    await pay(order.id, 11000)
    expect(await seatOf(meja1)).toMatchObject({ status: 'occupied', open_table_order_id: null })
    await leave(meja1)
  })

  it('pesanan meja dibuka di meja yang belum ditandai siap: dianggap sudah dibersihkan', async () => {
    expect(await seatOf(meja1)).toMatchObject({ status: 'cleaning' })
    const order = open(meja1)
    await send(order, [{ menu_item_id: teh, qty: 1 }])
    expect(await seatOf(meja1)).toMatchObject({ status: 'occupied', open_table_order_id: order.id })
    await pay(order.id, 11000)
    await leave(meja1)
    await ready(meja1)
  })

  it('pelayan boleh; usaha lain dan pengguna tanpa izin tidak', async () => {
    const sale = await walkIn()
    expect(await seat(sale.id, meja2, false, users.waiter)).toMatchObject({ result: 'seated' })
    await expect(board(users.otherOwner)).rejects.toThrow(/tidak punya izin/)
    await expect(leave(meja2, users.otherOwner)).rejects.toThrow(/tidak punya izin/)
    await as(users.owner, `select set_role_permission('${business}', 'waiter', 'manage_seating', false)`)
    await expect(leave(meja2, users.waiter)).rejects.toThrow(/tidak punya izin/)
    await as(users.owner, `select set_role_permission('${business}', 'waiter', 'manage_seating', true)`)
    await expect(as(users.owner, `update seatings set status = 'done'`)).rejects.toThrow(/permission denied/)
  })

  it('Belum Dapat Meja hanya pesanan 4 jam terakhir', async () => {
    const sale = await walkIn()
    expect((await board()).unseated.map(u => u.order_id)).toContain(sale.id)
    await db.query(`update bills set paid_at = now() - interval '5 hours' where order_id = '${sale.id}'`)
    expect((await board()).unseated.map(u => u.order_id)).not.toContain(sale.id)
  })

  it('Settlement memberi tahu meja yang masih terisi', async () => {
    const p = (await one(users.manager, `select settlement_preview('${dayId}') as r`)).r as { checklist: { seated_tables: { table_name: string; status: string }[] } }
    expect(p.checklist.seated_tables).toEqual([{ table_name: 'T2', status: 'occupied' }])
  })
})
