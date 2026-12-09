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
let meja3: string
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
function pay(tableOrderId: string, total: number, items: unknown[] = [{ menu_item_id: teh, qty: 1, unit_price: 10000 }]) {
  const body = {
    id: randomUUID(), order_type: 'dine_in', ordered_at: new Date().toISOString(), paid_at: new Date().toISOString(),
    receipt_seq: ++seq, cashier_id: users.cashier, table_order_id: tableOrderId, items,
    payments: [{ method_id: cash, tendered: total }], expected_total: total,
  }
  return one(users.cashier, `select record_sale('${token}', ${q(body)}) as r`)
}

type Board = {
  seatings: { table_id: string; status: string; open_table_order_id: string | null; linked_table_name: string | null; orders: { order_id: string }[] }[]
  unseated: { order_id: string; items: string }[]
}
const change = (request: Record<string, unknown>, user = users.cashier) =>
  one(user, `select change_table_order('${token}', ${q(request)}) as r`).then(x => x.r as Record<string, unknown>)
const move = (tableOrderId: string, tableId: string, user = users.cashier) => change({ action: 'move', table_order_id: tableOrderId, table_id: tableId }, user)
const merge = (fromId: string | null, fromTable: string, intoId: string) => change({ action: 'merge', from_id: fromId, from_table_id: fromTable, into_id: intoId })
const tableOrder = async (id: string) => (await db.query<{ status: string; merged_into: string | null; table_name: string }>(`select status, merged_into, table_name from table_orders where id = '${id}'`)).rows[0]!
const teh1 = () => ({ menu_item_id: teh, qty: 1, unit_price: 10000 })
const kopi1 = () => ({ menu_item_id: kopi, qty: 1, unit_price: 15000 })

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
  meja3 = (await one(users.owner, `insert into dining_tables (business_id, outlet_id, area_id, name) values ('${business}', '${outlet}', '${area}', 'T3') returning id`)).id as string

  const device = (await one(users.owner, `select add_device('${outlet}', '') as id`)).id as string
  const code = (await db.query<{ code: string }>(`select code from device_pair_codes where device_id = '${device}'`)).rows[0]!.code
  token = ((await one(users.owner, `select claim_device('${code}') as r`)).r as { token: string }).token
  shiftId = ((await one(users.cashier, `select open_shift('${token}', jsonb_build_object('id', gen_random_uuid(), 'opening_cash', 100000)) as r`)).r as { shift_id: string }).shift_id
  dayId = (await db.query<{ id: string }>(`select business_day_id as id from shifts where id = '${shiftId}'`)).rows[0]!.id
}, 60_000)

afterAll(() => db.close())

describe('pindah dan gabung meja', () => {
  it('pindah: meja baru Terisi dengan tagihannya, meja lama Perlu Dibersihkan; kiriman dan bayar tetap jalan', async () => {
    const a = open(meja1)
    await send(a, [{ menu_item_id: teh, qty: 1 }])
    expect(await move(a.id, meja2)).toMatchObject({ repeated: false, table_name: 'T2' })
    expect(await move(a.id, meja2)).toMatchObject({ repeated: true })
    expect(await seatOf(meja1)).toMatchObject({ status: 'cleaning' })
    expect(await seatOf(meja2)).toMatchObject({ status: 'occupied', open_table_order_id: a.id })
    expect((await tableOrder(a.id)).table_name).toBe('T2')
    await send(a, [{ menu_item_id: teh, qty: 1 }])
    await pay(a.id, 22000, [{ ...teh1(), qty: 2 }])
    await leave(meja2)
    await ready(meja2)
    await ready(meja1)
  })

  it('pindah ke meja yang punya tagihan terbuka ditolak; ke meja Terisi yang sudah bayar bergabung', async () => {
    const a = open(meja1)
    const b = open(meja2)
    await send(a, [{ menu_item_id: teh, qty: 1 }])
    await send(b, [{ menu_item_id: teh, qty: 1 }])
    await expect(move(a.id, meja2)).rejects.toThrow(/tagihan terbuka/)
    await pay(b.id, 11000)
    await move(a.id, meja2)
    expect(await seatOf(meja2)).toMatchObject({ status: 'occupied', open_table_order_id: a.id })
    await pay(a.id, 11000)
    await leave(meja2)
    await ready(meja2)
    await ready(meja1)
  })

  it('gabung: satu tagihan berisi tiket kedua meja; meja asal tetap Terisi dan pulang bersama', async () => {
    const a = open(meja1)
    const b = open(meja2)
    await send(a, [{ menu_item_id: teh, qty: 1 }])
    await send(b, [{ menu_item_id: kopi, qty: 1 }])
    expect(await merge(b.id, meja2, a.id)).toMatchObject({ repeated: false })
    expect(await merge(b.id, meja2, a.id)).toMatchObject({ repeated: true })
    expect(await tableOrder(b.id)).toMatchObject({ status: 'merged', merged_into: a.id })
    expect(await seatOf(meja2)).toMatchObject({ status: 'occupied', open_table_order_id: a.id, linked_table_name: 'T1' })

    await expect(send(b, [{ menu_item_id: teh, qty: 1 }])).rejects.toThrow(/digabung/)
    await expect(pay(b.id, 16500, [kopi1()])).rejects.toThrow(/digabung/)
    await expect(leave(meja2)).rejects.toThrow(/belum dibayar/)
    await expect(pay(a.id, 11000)).rejects.toThrow(/berbeda/)
    await pay(a.id, 27500, [teh1(), kopi1()])

    await leave(meja2)
    expect(await seatOf(meja1)).toMatchObject({ status: 'cleaning' })
    expect(await seatOf(meja2)).toMatchObject({ status: 'cleaning' })
    await ready(meja1)
    await ready(meja2)
  })

  it('gabung tagihan yang belum dikirim ke dapur: meja asal ditandai Terisi; pindah membawa rombongan', async () => {
    const a = open(meja1)
    await send(a, [{ menu_item_id: teh, qty: 1 }])
    await merge(null, meja3, a.id)
    expect(await seatOf(meja3)).toMatchObject({ status: 'occupied', open_table_order_id: a.id, linked_table_name: 'T1' })
    await expect(merge(null, meja1, a.id)).rejects.toThrow(/meja lain/)

    await move(a.id, meja2)
    expect(await seatOf(meja1)).toMatchObject({ status: 'cleaning' })
    expect(await seatOf(meja3)).toMatchObject({ status: 'occupied', linked_table_name: 'T2' })
    await pay(a.id, 11000)
    await leave(meja3)
    expect(await seatOf(meja2)).toMatchObject({ status: 'cleaning' })
    for (const t of [meja1, meja2, meja3]) await ready(t)
  })

  it('tagihan tujuan harus sudah di server; meja yang sudah dibayar tidak bisa digabung', async () => {
    const a = open(meja1)
    const b = open(meja2)
    await send(b, [{ menu_item_id: teh, qty: 1 }])
    await expect(merge(b.id, meja2, a.id)).rejects.toThrow(/belum tercatat/)
    await send(a, [{ menu_item_id: teh, qty: 1 }])
    await pay(b.id, 11000)
    await expect(merge(b.id, meja2, a.id)).rejects.toThrow(/sudah dibayar/)
    await pay(a.id, 11000)
    await leave(meja1)
    await leave(meja2)
  })

  it('pelayan tanpa izin terima pembayaran dan usaha lain ditolak', async () => {
    const a = open(meja3)
    await send(a, [{ menu_item_id: teh, qty: 1 }])
    await expect(move(a.id, meja1, users.waiter)).rejects.toThrow(/tidak punya izin/)
    await expect(move(a.id, meja1, users.otherOwner)).rejects.toThrow()
    await pay(a.id, 11000)
  })
})
