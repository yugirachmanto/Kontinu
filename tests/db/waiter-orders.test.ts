import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createDatabase, id } from './harness'

// Tahap P1: pesanan meja dari HP pelayan, diterima kasir lewat Kirim ke Dapur.
let db: Awaited<ReturnType<typeof createDatabase>>['db']
let as: Awaited<ReturnType<typeof createDatabase>>['as']

const users = { admin: id(1), owner: id(2), manager: id(3), cashier: id(4), waiter: id(5), otherOwner: id(6), waiter2: id(7) }
let business: string
let outlet: string
let token: string
let device: string
let kopi: string
let teh: string
let gula: string
let meja1: string
let meja2: string

const rows = async (user: string | null, sql: string) => (await as(user, sql)).rows
const one = async (user: string | null, sql: string) => (await rows(user, sql))[0]!
const q = (value: unknown) => `'${JSON.stringify(value).replace(/'/g, "''")}'::jsonb`

type Waiter = { id: string; status: string; table_name: string; pax: number | null; waiter_name: string; repeated?: boolean; items: { name: string; unit_price: number; qty: number; note: string | null; modifiers: { name: string }[] }[] }

async function submit(request: Record<string, unknown>, user = users.waiter) {
  const body = { id: randomUUID(), outlet_id: outlet, table_id: meja1, items: [{ menu_item_id: teh, qty: 1 }], ...request }
  return { body, r: (await one(user, `select submit_waiter_order(${q(body)}) as r`)).r as Waiter }
}
const inbox = async (user = users.cashier) => (await one(user, `select waiter_inbox('${token}') as r`)).r as Waiter[]
function accept(waiterOrderId: string, tableOrder: Record<string, unknown>, items: unknown[], extra: Record<string, unknown> = {}) {
  const body = { id: randomUUID(), sent_at: new Date().toISOString(), cashier_id: users.cashier, table_order: tableOrder, items, waiter_order_id: waiterOrderId, ...extra }
  return one(users.cashier, `select send_to_kitchen('${token}', ${q(body)}) as r`).then(x => ({ body, r: x.r as Record<string, unknown> }))
}
const open = (tableId: string, orderId: string = randomUUID()) => ({ id: orderId, table_id: tableId, opened_at: new Date().toISOString() })
const status = async (waiterOrderId: string) =>
  (await db.query<{ status: string; table_order_id: string | null; kitchen_ticket_id: string | null; decided_by: string | null; printed_at: string | null }>(
    `select status, table_order_id, kitchen_ticket_id, decided_by, printed_at from waiter_orders where id = '${waiterOrderId}'`,
  )).rows[0]!

beforeAll(async () => {
  ;({ db, as } = await createDatabase())
  await db.exec(`
    insert into auth.users (id, email, email_confirmed_at) values
      ('${users.admin}', 'admin@uji.test', now()),
      ('${users.owner}', 'pemilik@uji.test', now()),
      ('${users.manager}', 'manager@uji.test', now()),
      ('${users.cashier}', 'kasir@uji.test', now()),
      ('${users.waiter}', 'pelayan@uji.test', now()),
      ('${users.waiter2}', 'pelayan2@uji.test', now()),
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
    [users.waiter2, 'pelayan2@uji.test', 'waiter'],
  ] as const) {
    await as(users.owner, `select invite_member('${business}', '${email}', '${role}', array['${outlet}']::uuid[])`)
    await as(user, `select accept_invitation('${(await one(user, 'select id from my_invitations()')).id}')`)
  }
  await db.exec(`insert into profiles (user_id, full_name) values ('${users.waiter}', 'Sinta') on conflict (user_id) do update set full_name = 'Sinta'`)

  const minuman = (await one(users.owner, `insert into menu_categories (business_id, name) values ('${business}', 'Minuman') returning id`)).id
  kopi = (await one(users.owner, `insert into menu_items (business_id, category_id, name, price) values ('${business}', '${minuman}', 'Kopi', 15000) returning id`)).id as string
  teh = (await one(users.owner, `insert into menu_items (business_id, category_id, name, price) values ('${business}', '${minuman}', 'Es Teh', 10000) returning id`)).id as string
  const group = (await one(users.owner, `insert into modifier_groups (business_id, name, min_select, max_select) values ('${business}', 'Gula', 1, 1) returning id`)).id
  gula = (await one(users.owner, `insert into modifiers (business_id, group_id, name, extra_price) values ('${business}', '${group}', 'Gula Aren', 3000) returning id`)).id as string
  await as(users.owner, `insert into item_modifier_groups (business_id, menu_item_id, group_id) values ('${business}', '${kopi}', '${group}')`)

  const area = (await one(users.owner, `insert into table_areas (business_id, outlet_id, name) values ('${business}', '${outlet}', 'Teras') returning id`)).id
  meja1 = (await one(users.owner, `insert into dining_tables (business_id, outlet_id, area_id, name) values ('${business}', '${outlet}', '${area}', 'T1') returning id`)).id as string
  meja2 = (await one(users.owner, `insert into dining_tables (business_id, outlet_id, area_id, name) values ('${business}', '${outlet}', '${area}', 'T2') returning id`)).id as string

  device = (await one(users.owner, `select add_device('${outlet}', '') as id`)).id as string
  const code = (await db.query<{ code: string }>(`select code from device_pair_codes where device_id = '${device}'`)).rows[0]!.code
  token = ((await one(users.owner, `select claim_device('${code}') as r`)).r as { token: string }).token
}, 60_000)

afterAll(() => db.close())

describe('kasir tersambung', () => {
  it('tanpa shift terbuka, pesanan pelayan ditolak dan statusnya tidak tersambung', async () => {
    const s = (await one(users.waiter, `select waiter_status('${outlet}') as r`)).r
    expect(s).toMatchObject({ cashier_online: false, shift_open: false })
    await expect(submit({})).rejects.toThrow(/Kasir tidak tersambung/)
  })

  it('shift terbuka dan tablet melapor: tersambung; lewat satu menit: tidak', async () => {
    await one(users.cashier, `select open_shift('${token}', jsonb_build_object('id', gen_random_uuid(), 'opening_cash', 0)) as r`)
    expect(await inbox()).toEqual([])
    expect((await one(users.waiter, `select waiter_status('${outlet}') as r`)).r).toMatchObject({ cashier_online: true, shift_open: true })
    await db.exec(`update devices set last_seen_at = now() - interval '2 minutes' where id = '${device}'`)
    expect((await one(users.waiter, `select waiter_status('${outlet}') as r`)).r).toMatchObject({ cashier_online: false, shift_open: true })
    await inbox()
  })

  it('status dan kotak masuk hanya untuk yang berhak', async () => {
    await expect(as(users.otherOwner, `select waiter_status('${outlet}')`)).rejects.toThrow(/tidak punya izin/)
    await expect(as(users.waiter, `select waiter_inbox('${token}')`)).rejects.toThrow(/tidak punya izin terima pembayaran/)
    await expect(as(null, `select waiter_status('${outlet}')`)).rejects.toThrow(/permission denied/)
  })
})

describe('kirim dari HP pelayan', () => {
  it('harga, nama, dan pilihan dari server; nama pelayan tampil di kasir', async () => {
    const { r } = await submit({ pax: 3, items: [{ menu_item_id: kopi, qty: 2, modifiers: [gula], note: '  kurang manis ', unit_price: 1 }, { menu_item_id: teh, qty: 1 }] })
    expect(r).toMatchObject({ status: 'waiting', table_name: 'T1', pax: 3, waiter_name: 'Sinta', repeated: false })
    expect(r.items[0]).toMatchObject({ name: 'Kopi', unit_price: 15000, qty: 2, note: 'kurang manis', modifiers: [{ name: 'Gula Aren' }] })
    expect(r.items[1]).toMatchObject({ name: 'Es Teh', unit_price: 10000, note: null })
    const list = await inbox()
    expect(list.map(w => w.id)).toEqual([r.id])
  })

  it('kiriman ulang dengan ID sama tidak membuat pesanan baru; ID orang lain ditolak', async () => {
    const { body } = await submit({ table_id: meja2 })
    const again = (await one(users.waiter, `select submit_waiter_order(${q(body)}) as r`)).r as Waiter
    expect(again.repeated).toBe(true)
    await expect(as(users.waiter2, `select submit_waiter_order(${q(body)})`)).rejects.toThrow(/sudah dipakai/)
    expect((await inbox()).length).toBe(2)
  })

  it('isi yang tidak sah ditolak', async () => {
    await expect(submit({ items: [] })).rejects.toThrow(/Belum ada item/)
    await expect(submit({ items: [{ menu_item_id: teh, qty: 0 }] })).rejects.toThrow(/harus 1 sampai 999/)
    await expect(submit({ items: [{ menu_item_id: kopi, qty: 1 }] })).rejects.toThrow(/belum sesuai aturan grupnya/)
    await expect(submit({ items: [{ menu_item_id: teh, qty: 1, modifiers: [gula] }] })).rejects.toThrow(/tidak berlaku untuk menu ini/)
    await expect(submit({ items: [{ menu_item_id: randomUUID(), qty: 1 }] })).rejects.toThrow(/tidak dijual di outlet ini/)
    await expect(submit({ items: [{ menu_item_id: teh, qty: 1, note: 'x'.repeat(141) }] })).rejects.toThrow(/140 karakter/)
    await expect(submit({ table_id: randomUUID() })).rejects.toThrow(/Meja tidak ada/)
    await expect(submit({ pax: 0 })).rejects.toThrow(/Jumlah tamu/)
    await expect(submit({}, users.otherOwner)).rejects.toThrow(/tidak punya izin/)
  })

  it('izin Kirim Pesanan dari HP bisa dicabut per orang', async () => {
    await as(users.owner, `select set_member_permission('${business}', '${users.waiter2}', 'take_order', false)`)
    await expect(submit({}, users.waiter2)).rejects.toThrow(/tidak punya izin/)
    await as(users.owner, `select set_member_permission('${business}', '${users.waiter2}', 'take_order', null)`)
  })

  it('pelayan hanya melihat pesanannya sendiri dan tidak bisa mengubahnya langsung', async () => {
    const mine = await rows(users.waiter, `select id from waiter_orders`)
    expect(mine.length).toBe(2)
    expect(await rows(users.waiter2, `select id from waiter_orders`)).toEqual([])
    expect((await rows(users.cashier, `select id from waiter_orders`)).length).toBe(2)
    expect(await rows(users.otherOwner, `select id from waiter_orders`)).toEqual([])
    await expect(as(users.waiter, `update waiter_orders set status = 'accepted'`)).rejects.toThrow(/permission denied/)
    await expect(as(users.waiter, `insert into waiter_orders (id) values (gen_random_uuid())`)).rejects.toThrow(/permission denied/)
  })
})

describe('kasir menerima atau menolak', () => {
  it('Terima = Kirim ke Dapur dengan waiter_order_id: meja terbuka, tiket bernomor, status diterima', async () => {
    const w = (await inbox()).find(x => x.table_name === 'T1')!
    const order = open(meja1)
    const { body, r } = await accept(w.id, order, [
      { menu_item_id: kopi, qty: 2, modifiers: [gula], note: 'kurang manis' },
      { menu_item_id: teh, qty: 1 },
    ])
    expect(r).toMatchObject({ number: 1, table_name: 'T1', waiter_order_id: w.id })
    expect(await status(w.id)).toMatchObject({ status: 'accepted', table_order_id: order.id, kitchen_ticket_id: r.ticket_id, decided_by: users.cashier })
    expect((await inbox()).map(x => x.table_name)).toEqual(['T2'])

    // Kiriman ulang tiket yang sama tetap sah; tiket lain untuk pesanan yang sama ditolak.
    const again = (await one(users.cashier, `select send_to_kitchen('${token}', ${q(body)}) as r`)).r as Record<string, unknown>
    expect(again).toMatchObject({ repeated: true, waiter_order_id: w.id })
    await expect(accept(w.id, order, [{ menu_item_id: teh, qty: 1 }])).rejects.toThrow(/sudah diterima/)
  })

  it('tiket tercetak tercatat; pesanan yang sudah diterima tidak bisa ditolak', async () => {
    const w = (await rows(users.waiter, `select id from waiter_orders where status = 'accepted'`))[0]!.id as string
    await as(users.cashier, `select mark_waiter_order_printed('${token}', '${w}')`)
    expect((await status(w)).printed_at).not.toBeNull()
    await expect(as(users.cashier, `select reject_waiter_order('${token}', '${w}', '')`)).rejects.toThrow(/sudah diterima/)
  })

  it('tolak dengan alasan; pesanan ditolak tidak bisa diterima lagi', async () => {
    const w = (await inbox())[0]!
    const r = (await one(users.cashier, `select reject_waiter_order('${token}', '${w.id}', 'Menu habis') as r`)).r as Record<string, unknown>
    expect(r).toMatchObject({ status: 'rejected', reject_reason: 'Menu habis' })
    expect(await inbox()).toEqual([])
    await expect(accept(w.id, open(meja2), [{ menu_item_id: teh, qty: 1 }])).rejects.toThrow(/sudah ditolak/)
    // Kiriman ditolak tidak membuka meja (transaksi dibatalkan).
    expect(await rows(users.manager, `select id from table_orders where table_id = '${meja2}'`)).toEqual([])
  })

  it('pesanan tambahan untuk meja yang sudah terbuka ikut tagihan meja itu', async () => {
    const { r: w } = await submit({ pax: 9, items: [{ menu_item_id: teh, qty: 2 }] })
    const t1 = (await one(users.manager, `select id, opened_at from table_orders where table_id = '${meja1}' and status = 'open'`)) as { id: string; opened_at: string }
    const { r } = await accept(w.id, { id: t1.id, table_id: meja1, opened_at: t1.opened_at }, [{ menu_item_id: teh, qty: 2 }])
    expect(r).toMatchObject({ number: 2, table_order_id: t1.id })
    expect(await status(w.id)).toMatchObject({ status: 'accepted', table_order_id: t1.id })
  })

  it('kiriman dapur biasa tetap berjalan seperti sebelumnya', async () => {
    const body = { id: randomUUID(), sent_at: new Date().toISOString(), cashier_id: users.cashier, table_order: open(meja2), items: [{ menu_item_id: teh, qty: 1 }] }
    const r = (await one(users.cashier, `select send_to_kitchen('${token}', ${q(body)}) as r`)).r as Record<string, unknown>
    expect(r).toMatchObject({ number: 1, table_name: 'T2' })
    expect(r.waiter_order_id).toBeUndefined()
  })

  it('fungsi lama di skema app tidak bisa dipanggil langsung', async () => {
    await expect(as(users.cashier, `select app.send_to_kitchen_core('${token}', '{}'::jsonb)`)).rejects.toThrow(/permission denied/)
    await expect(as(users.cashier, `select app.waiter_order_items('${business}', '${outlet}', '[]'::jsonb)`)).rejects.toThrow(/permission denied/)
  })
})

describe('harga pesanan pelayan mengikuti hari bisnis', () => {
  it('jadwal yang mulai sesudah hari bisnis yang masih terbuka belum dipakai, sama seperti kasir', async () => {
    // Keadaan dini hari: tanggal sudah berganti, tetapi hari bisnis kemarin masih terbuka.
    await db.exec(`update business_days set business_date = business_date - 1 where outlet_id = '${outlet}' and closed_at is null`)
    await db.exec(`insert into menu_price_changes (business_id, menu_item_id, level, price, valid_from)
      select '${business}', '${teh}', 'base', 12000, business_date + 1 from business_days where outlet_id = '${outlet}' and closed_at is null`)

    const { r: w } = await submit({ table_id: meja2 })
    expect(w.items[0]!.unit_price).toBe(10000)
  })

  it('jadwal yang mulai di hari bisnis itu dipakai', async () => {
    await db.exec(`update menu_price_changes set valid_from = valid_from - 1 where menu_item_id = '${teh}'`)
    const { r: w } = await submit({ table_id: meja2 })
    expect(w.items[0]!.unit_price).toBe(12000)
  })
})
