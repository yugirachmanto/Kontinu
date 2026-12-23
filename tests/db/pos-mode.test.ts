import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createDatabase, id } from './harness'

// Tahap M1: POS dua mode per outlet, ditetapkan super admin.
let db: Awaited<ReturnType<typeof createDatabase>>['db']
let as: Awaited<ReturnType<typeof createDatabase>>['as']

const users = { admin: id(1), owner: id(2), manager: id(3), cashier: id(4), waiter: id(5), otherOwner: id(6) }
let business: string
let outlet: string
let token: string
let teh: string
let cash: string
let meja1: string
let meja2: string
let seq = 0

const rows = async (user: string | null, sql: string) => (await as(user, sql)).rows
const one = async (user: string | null, sql: string) => (await rows(user, sql))[0]!
const q = (value: unknown) => `'${JSON.stringify(value).replace(/'/g, "''")}'::jsonb`

const setMode = (mode: string, user = users.admin, target = outlet) => as(user, `select admin_set_pos_mode('${target}', '${mode}')`)
const modeOf = async (target = outlet) => (await db.query<{ m: string }>(`select pos_mode as m from outlets where id = '${target}'`)).rows[0]!.m

async function send(tableId: string, tableOrderId: string = randomUUID()) {
  const body = {
    id: randomUUID(), sent_at: new Date().toISOString(), cashier_id: users.cashier,
    table_order: { id: tableOrderId, table_id: tableId, opened_at: new Date().toISOString() }, items: [{ menu_item_id: teh, qty: 1 }],
  }
  await one(users.cashier, `select send_to_kitchen('${token}', ${q(body)}) as r`)
  return tableOrderId
}
function walkIn(extra: Record<string, unknown> = {}) {
  const body = {
    id: randomUUID(), order_type: 'dine_in', ordered_at: new Date().toISOString(), receipt_seq: ++seq, queue_number: seq,
    cashier_id: users.cashier, items: [{ menu_item_id: teh, qty: 1 }],
    payments: [{ method_id: cash, tendered: 10000 }], expected_total: 10000, ...extra,
  }
  return one(users.cashier, `select record_sale('${token}', ${q(body)}) as r`).then(x => ({ id: body.id, r: x.r as Record<string, unknown> }))
}
function payTable(tableOrderId: string) {
  const body = {
    id: randomUUID(), order_type: 'dine_in', ordered_at: new Date().toISOString(), paid_at: new Date().toISOString(),
    receipt_seq: ++seq, cashier_id: users.cashier, table_order_id: tableOrderId, items: [{ menu_item_id: teh, qty: 1, unit_price: 10000 }],
    payments: [{ method_id: cash, tendered: 10000 }], expected_total: 10000,
  }
  return one(users.cashier, `select record_sale('${token}', ${q(body)}) as r`)
}
const waiterOrder = (tableId: string) =>
  as(users.waiter, `select submit_waiter_order(${q({ id: randomUUID(), outlet_id: outlet, table_id: tableId, items: [{ menu_item_id: teh, qty: 1 }] })})`)
const tableAction = (tableId: string) =>
  as(users.waiter, `select submit_table_action(${q({ id: randomUUID(), outlet_id: outlet, table_id: tableId, kind: 'seat', pax: 2 })})`)
// Tablet melapor tersambung (dipakai HP pelayan untuk tahu kasir aktif).
const ping = () => as(users.cashier, `select waiter_sync('${token}', '[]'::jsonb)`)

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
  teh = (await one(users.owner, `insert into menu_items (business_id, category_id, name, price) values ('${business}', '${minuman}', 'Es Teh', 10000) returning id`)).id as string
  cash = (await one(users.owner, `select id from payment_methods where business_id = '${business}' and kind = 'cash'`)).id as string
  const area = (await one(users.owner, `insert into table_areas (business_id, outlet_id, name) values ('${business}', '${outlet}', 'Teras') returning id`)).id
  meja1 = (await one(users.owner, `insert into dining_tables (business_id, outlet_id, area_id, name) values ('${business}', '${outlet}', '${area}', 'T1') returning id`)).id as string
  meja2 = (await one(users.owner, `insert into dining_tables (business_id, outlet_id, area_id, name) values ('${business}', '${outlet}', '${area}', 'T2') returning id`)).id as string

  const device = (await one(users.owner, `select add_device('${outlet}', '') as id`)).id as string
  const code = (await db.query<{ code: string }>(`select code from device_pair_codes where device_id = '${device}'`)).rows[0]!.code
  token = ((await one(users.owner, `select claim_device('${code}') as r`)).r as { token: string }).token
  await one(users.cashier, `select open_shift('${token}', jsonb_build_object('id', gen_random_uuid(), 'opening_cash', 0)) as r`)
}, 60_000)

afterAll(() => db.close())

describe('mode outlet', () => {
  it('outlet lama dan outlet baru dari super admin memakai Mode Lengkap bila tidak dipilih lain; pengguna usaha bisa melihat modenya', async () => {
    expect(await modeOf()).toBe('full')
    const added = await one(users.admin, `select admin_add_outlet('${business}', 'Cabang', 'U9', 'Asia/Jakarta') as id`)
    expect((await one(users.owner, `select pos_mode from outlets where id = '${added.id}'`)).pos_mode).toBe('full')
    expect((await one(users.cashier, `select pos_mode from outlets where id = '${outlet}'`)).pos_mode).toBe('full')
  })

  it('pemilik dan manager tidak bisa mengubah mode sendiri, baik langsung maupun lewat fungsi', async () => {
    await expect(as(users.owner, `update outlets set pos_mode = 'simple' where id = '${outlet}'`)).rejects.toThrow(/permission denied/)
    await expect(as(users.owner, `insert into outlets (business_id, code, name, timezone, day_cutoff_minutes, pos_mode) values ('${business}', 'U8', 'X', 'Asia/Jakarta', 0, 'simple')`)).rejects.toThrow(/permission denied/)
    for (const user of [users.owner, users.manager, users.cashier, users.otherOwner]) {
      await expect(setMode('simple', user)).rejects.toThrow(/super admin/)
    }
    await expect(as(null, `select admin_set_pos_mode('${outlet}', 'simple')`)).rejects.toThrow(/permission denied/)
    expect(await modeOf()).toBe('full')
  })

  it('isian tidak sah ditolak; daftar /admin memuat mode tiap outlet', async () => {
    await expect(setMode('tablet')).rejects.toThrow(/Pilih Mode Sederhana atau Mode Lengkap/)
    await expect(setMode('simple', users.admin, randomUUID())).rejects.toThrow(/Outlet tidak ditemukan/)
    const list = (await one(users.admin, `select admin_businesses() as r`)).r as { id: string; outlets: number; outlet_list: { id: string; pos_mode: string }[] }[]
    const mine = list.find(b => b.id === business)!
    expect(mine.outlets).toBe(2)
    expect(mine.outlet_list.find(o => o.id === outlet)).toMatchObject({ pos_mode: 'full' })
  })
})

describe('ganti ke Mode Sederhana', () => {
  it('ditolak selama ada meja terbuka, meja terisi, atau pesanan HP pelayan yang belum diterima', async () => {
    const tableOrder = await send(meja1)
    await expect(setMode('simple')).rejects.toThrow(/1 pesanan meja belum dibayar.*1 meja masih Terisi/)
    await payTable(tableOrder)
    await expect(setMode('simple')).rejects.toThrow(/meja masih Terisi/)
    await as(users.cashier, `select leave_table('${meja1}')`)
    await as(users.cashier, `select table_ready('${meja1}')`)

    await ping()
    await waiterOrder(meja2)
    await expect(setMode('simple')).rejects.toThrow(/1 pesanan atau permintaan HP pelayan belum diterima/)
    await db.exec(`update waiter_orders set status = 'rejected', decided_at = now() where outlet_id = '${outlet}'`)

    // Meja yang terbuka di tablet tapi belum dikirim ke dapur (dilaporkan tablet).
    await as(users.cashier, `select waiter_sync('${token}', ${q([{ table_order_id: randomUUID(), table_id: meja2, pax: 2, opened_at: new Date().toISOString() }])})`)
    await expect(setMode('simple')).rejects.toThrow(/1 meja terbuka di tablet kasir/)
    await ping()
    expect(await modeOf()).toBe('full')
  })

  it('tanpa meja dan pesanan tertunda: berhasil dan tercatat di audit atas nama super admin', async () => {
    await setMode('simple')
    expect(await modeOf()).toBe('simple')
    const audit = (await db.query<{ old_mode: string; new_mode: string }>(
      `select old_data ->> 'pos_mode' as old_mode, new_data ->> 'pos_mode' as new_mode from audit_log
       where table_name = 'outlets' and actor_id = '${users.admin}' order by id desc limit 1`,
    )).rows[0]
    expect(audit).toEqual({ old_mode: 'full', new_mode: 'simple' })
    // Mode yang sama: tidak ada perubahan, tidak ada audit baru.
    const count = async () => (await db.query<{ n: number }>(`select count(*)::int as n from audit_log where table_name = 'outlets'`)).rows[0]!.n
    const before = await count()
    await setMode('simple')
    expect(await count()).toBe(before)
  })
})

describe('Mode Sederhana di server', () => {
  it('bayar di depan tetap diterima; penjualan lama yang membawa meja tercatat tanpa meja', async () => {
    const plain = await walkIn()
    expect(plain.r).toMatchObject({ total: 10000, repeated: false })
    const seated = await walkIn({ seat_table_id: meja1 })
    expect(seated.r.seat).toBe('invalid')
    expect((await db.query(`select 1 from orders where id = '${seated.id}'`)).rows).toHaveLength(1)
    expect((await db.query(`select 1 from seatings where outlet_id = '${outlet}' and status <> 'done'`)).rows).toHaveLength(0)
  })

  it('buka meja, pesanan HP pelayan, aksi meja, tagihan sementara, dan pasang meja ditolak', async () => {
    await expect(send(meja1)).rejects.toThrow(/Mode Sederhana: tidak ada pesanan meja/)
    await ping()
    await expect(waiterOrder(meja1)).rejects.toThrow(/Mode Sederhana: tidak ada pesanan dari HP pelayan/)
    await expect(tableAction(meja1)).rejects.toThrow(/Mode Sederhana: tidak ada pesanan dari HP pelayan/)
    await expect(as(users.waiter, `select waiter_bill('${outlet}', '${meja1}')`)).rejects.toThrow(/Mode Sederhana: tidak ada tagihan sementara/)
    const sale = await walkIn()
    await expect(as(users.cashier, `select seat_order('${sale.id}', '${meja1}', false)`)).rejects.toThrow(/tidak bisa dipasangkan/)
    await expect(db.query(`insert into seatings (business_id, outlet_id, table_id, table_name) values ('${business}', '${outlet}', '${meja1}', 'T1')`)).rejects.toThrow(/Mode Sederhana/)
  })

  it('kembali ke Mode Lengkap selalu boleh; meja jalan lagi', async () => {
    await setMode('full')
    expect(await modeOf()).toBe('full')
    const tableOrder = await send(meja1)
    expect((await db.query(`select 1 from table_orders where id = '${tableOrder}' and status = 'open'`)).rows).toHaveLength(1)
  })
})
