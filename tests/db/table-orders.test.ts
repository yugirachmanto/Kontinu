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

type Kitchen = { ticket_id: string; number: number; table_order_id: string; table_name: string; repeated: boolean; items: { name: string; unit_price: number; qty: number }[] }

async function send(tableOrder: Record<string, unknown>, items: unknown[], extra: Record<string, unknown> = {}, user = users.cashier) {
  const body = { id: randomUUID(), sent_at: new Date().toISOString(), cashier_id: users.cashier, table_order: tableOrder, items, ...extra }
  return { body, r: (await one(user, `select send_to_kitchen('${token}', ${q(body)}) as r`)).r as Kitchen }
}
const open = (tableId: string, orderId = randomUUID()) => ({ id: orderId, table_id: tableId, opened_at: new Date().toISOString() })

function pay(tableOrderId: string, items: unknown[], total: number, extra: Record<string, unknown> = {}) {
  const body = {
    id: randomUUID(), order_type: 'dine_in', ordered_at: new Date().toISOString(), paid_at: new Date().toISOString(),
    receipt_seq: ++seq, cashier_id: users.cashier, table_order_id: tableOrderId, items,
    payments: [{ method_id: cash, tendered: total }], expected_total: total, ...extra,
  }
  return one(users.cashier, `select record_sale('${token}', ${q(body)}) as r`).then((x) => x.r as Record<string, unknown>)
}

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

describe('kirim ke dapur', () => {
  let order: Record<string, unknown>

  it('kiriman pertama membuka meja; harga dari server; tiket bernomor urut', async () => {
    order = open(meja1)
    const { body, r } = await send(order, [{ menu_item_id: kopi, qty: 2, modifiers: [gula], unit_price: 1 }])
    expect(r).toMatchObject({ number: 1, table_name: 'T1', repeated: false })
    expect(r.items[0]).toMatchObject({ name: 'Kopi', unit_price: 15000, qty: 2 })
    const t = await one(users.manager, `select status, table_name, charges->>'tax_bps' as tax from table_orders where id = '${order.id}'`)
    expect(t).toEqual({ status: 'open', table_name: 'T1', tax: '1000' })

    // Kiriman ulang tidak membuat tiket baru.
    const again = (await one(users.cashier, `select send_to_kitchen('${token}', ${q(body)}) as r`)).r as Kitchen
    expect(again).toMatchObject({ number: 1, repeated: true })

    const second = await send(order, [{ menu_item_id: teh, qty: 1, note: 'tanpa es' }])
    expect(second.r.number).toBe(2)
  })

  it('satu pesanan terbuka per meja; meja lain dan menu tak dikenal ditolak', async () => {
    await expect(send(open(meja1), [{ menu_item_id: teh, qty: 1 }])).rejects.toThrow(/Meja T1 sudah terbuka/)
    await expect(send(open(randomUUID()), [{ menu_item_id: teh, qty: 1 }])).rejects.toThrow(/Meja tidak ada/)
    await expect(send(open(meja2), [{ menu_item_id: teh, qty: 0 }])).rejects.toThrow(/harus 1 sampai 999/)
    await expect(send(open(meja2), [])).rejects.toThrow(/Belum ada item/)
  })

  it('perlu izin terima pembayaran; tiket hanya terbaca yang berhak', async () => {
    await expect(send(open(meja2), [{ menu_item_id: teh, qty: 1 }], {}, users.waiter)).rejects.toThrow(/tidak punya izin/)
    expect(await rows(users.otherOwner, `select id from kitchen_tickets`)).toEqual([])
    expect(await rows(users.otherOwner, `select id from table_orders`)).toEqual([])
    await expect(as(users.cashier, `update table_orders set status = 'paid'`)).rejects.toThrow(/permission denied/)
    await expect(as(users.cashier, `insert into kitchen_tickets (id) values (gen_random_uuid())`)).rejects.toThrow(/permission denied/)
  })

  it('Settlement menolak hari dengan meja terbuka', async () => {
    const p = (await one(users.manager, `select settlement_preview('${dayId}') as r`)).r as { checklist: { blocked: boolean; open_tables: { table_name: string }[] } }
    expect(p.checklist.blocked).toBe(true)
    expect(p.checklist.open_tables.map((x) => x.table_name)).toEqual(['T1'])
  })

  it('bayar: isi harus sama dengan tiket dapur; meja kosong lagi setelah lunas', async () => {
    // Kopi 2 x (15.000 + 3.000) + Es Teh 10.000 = 46.000 + pajak 4.600 = 50.600.
    const kopiLine = { menu_item_id: kopi, qty: 2, modifiers: [gula], modifier_prices: { [gula]: 3000 }, unit_price: 15000 }
    const tehLine = { menu_item_id: teh, qty: 1, unit_price: 10000, note: 'tanpa es' }
    await expect(pay(order.id as string, [kopiLine], 39600)).rejects.toThrow(/berbeda dengan yang sudah dikirim ke dapur/)
    await expect(pay(order.id as string, [{ ...kopiLine, unit_price: 14000 }, tehLine], 48400)).rejects.toThrow(/berbeda dengan yang sudah dikirim/)
    // Baris boleh dipecah atau digabung asal jumlahnya sama.
    const r = await pay(order.id as string, [{ ...kopiLine, qty: 1 }, tehLine, { ...kopiLine, qty: 1 }], 50600)
    expect(r).toMatchObject({ total: 50600, queue_number: null })
    const o = await one(users.manager, `select table_name, queue_number from orders where id = '${r.order_id}'`)
    expect(o).toEqual({ table_name: 'T1', queue_number: null })
    expect(await one(users.manager, `select status from table_orders where id = '${order.id}'`)).toEqual({ status: 'paid' })
    await expect(pay(order.id as string, [kopiLine, tehLine], 50600)).rejects.toThrow(/sudah dibayar/)
    await expect(send(order, [{ menu_item_id: teh, qty: 1 }])).rejects.toThrow(/sudah dibayar/)

    // Meja T1 bisa dibuka lagi.
    const next = await send(open(meja1), [{ menu_item_id: teh, qty: 1 }])
    expect(next.r.number).toBe(1)
  })

  it('harga terkunci saat dikirim walau harga menu berubah sebelum bayar', async () => {
    const o = open(meja2)
    await send(o, [{ menu_item_id: teh, qty: 2 }])
    await as(users.owner, `update menu_items set price = 12000 where id = '${teh}'`)
    // 2 x 10.000 + pajak 2.000.
    const r = await pay(o.id as string, [{ menu_item_id: teh, qty: 2, unit_price: 10000 }], 22000)
    expect(r.total).toBe(22000)
    expect(await one(users.manager, `select price_mismatch from orders where id = '${r.order_id}'`)).toEqual({ price_mismatch: false })
    await as(users.owner, `update menu_items set price = 10000 where id = '${teh}'`)
  })

  it('meja tetap terbuka saat shift ditutup dan dibayar di shift berikutnya', async () => {
    const t1 = (await one(users.manager, `select id from table_orders where table_id = '${meja1}' and status = 'open'`)).id as string
    await one(users.cashier, `select close_shift('${token}', jsonb_build_object('id', '${shiftId}', 'counted_cash', 172600)) as r`)
    const next = ((await one(users.cashier, `select open_shift('${token}', jsonb_build_object('id', gen_random_uuid(), 'opening_cash', 0)) as r`)).r as { shift_id: string }).shift_id
    // 10.000 + pajak 1.000.
    const r = await pay(t1, [{ menu_item_id: teh, qty: 1, unit_price: 10000 }], 11000)
    const o = await one(users.manager, `select shift_id, business_day_id from orders where id = '${r.order_id}'`)
    expect(o).toEqual({ shift_id: next, business_day_id: dayId })
    const p = (await one(users.manager, `select settlement_preview('${dayId}') as r`)).r as { checklist: { open_tables: unknown[] } }
    expect(p.checklist.open_tables).toEqual([])
  })
})

describe('penanda pesanan langsung', () => {
  function walkIn(extra: Record<string, unknown>) {
    const body = {
      id: randomUUID(), order_type: 'dine_in', ordered_at: new Date().toISOString(), receipt_seq: ++seq, queue_number: 500 + seq,
      cashier_id: users.cashier, items: [{ menu_item_id: teh, qty: 1 }],
      payments: [{ method_id: cash, tendered: 11000 }], expected_total: 11000, ...extra,
    }
    return one(users.cashier, `select record_sale('${token}', ${q(body)}) as r`).then(() => body.id)
  }

  it('nama pelanggan atau nomor meja tersimpan di pesanan, dirapikan', async () => {
    const saleId = await walkIn({ customer_label: '  Budi  ' })
    expect(await one(users.manager, `select customer_label from orders where id = '${saleId}'`)).toEqual({ customer_label: 'Budi' })
    const blank = await walkIn({ customer_label: '   ' })
    expect(await one(users.manager, `select customer_label from orders where id = '${blank}'`)).toEqual({ customer_label: null })
  })

  it('lebih dari 40 karakter ditolak', async () => {
    await expect(walkIn({ customer_label: 'x'.repeat(41) })).rejects.toThrow(/paling banyak 40 karakter/)
  })

  it('pesanan meja tidak memakai penanda', async () => {
    const order = open(meja2)
    await send(order, [{ menu_item_id: teh, qty: 1 }])
    const r = await pay(order.id, [{ menu_item_id: teh, qty: 1, unit_price: 10000 }], 11000, { customer_label: 'Budi' })
    expect(await one(users.manager, `select customer_label, table_name from orders where id = '${r.order_id}'`)).toEqual({ customer_label: null, table_name: 'T2' })
  })
})

describe('jenis pajak meja', () => {
  it('meja yang dibuka saat PB1 tetap PB1 walau outlet beralih ke PPN sebelum dibayar', async () => {
    const order = open(meja2)
    await send(order, [{ menu_item_id: teh, qty: 1 }])
    expect(await one(users.manager, `select charges->>'tax_type' as t from table_orders where id = '${order.id}'`)).toEqual({ t: 'pb1' })
    await as(users.owner, `update charge_settings set tax_type = 'ppn' where outlet_id = '${outlet}'`)
    const r = await pay(order.id, [{ menu_item_id: teh, qty: 1, unit_price: 10000 }], 11000)
    expect(await one(users.manager, `select tax_type from orders where id = '${r.order_id}'`)).toEqual({ tax_type: 'pb1' })
    // Pajak tagihan masuk ke PB1, bukan PPN keluaran.
    expect(await one(users.manager, `select tax_pb1::int as pb1, tax_ppn::int as ppn from bills where order_id = '${r.order_id}'`)).toEqual({ pb1: 1000, ppn: 0 })

    // Meja baru setelah beralih memakai PPN.
    const next = open(meja2)
    await send(next, [{ menu_item_id: teh, qty: 1 }])
    const paid = await pay(next.id, [{ menu_item_id: teh, qty: 1, unit_price: 10000 }], 11000)
    expect(await one(users.manager, `select tax_type from orders where id = '${paid.order_id}'`)).toEqual({ tax_type: 'ppn' })
    await as(users.owner, `update charge_settings set tax_type = 'pb1' where outlet_id = '${outlet}'`)
  })
})
