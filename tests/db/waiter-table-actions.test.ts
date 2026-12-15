import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createDatabase, id } from './harness'

// Tahap P2: aksi meja dari HP pelayan (diterapkan tablet kasir) dan tagihan sementara.
let db: Awaited<ReturnType<typeof createDatabase>>['db']
let as: Awaited<ReturnType<typeof createDatabase>>['as']

const users = { admin: id(1), owner: id(2), cashier: id(4), waiter: id(5), otherOwner: id(6), waiter2: id(7) }
let business: string
let outlet: string
let token: string
let device: string
let teh: string
const meja: Record<string, string> = {}

const rows = async (user: string | null, sql: string) => (await as(user, sql)).rows
const one = async (user: string | null, sql: string) => (await rows(user, sql))[0]!
const q = (value: unknown) => `'${JSON.stringify(value).replace(/'/g, "''")}'::jsonb`

type Action = { id: string; kind: string; status: string; table_name: string; to_table_name: string | null; pax: number | null; waiter_name: string; reject_reason: string | null; repeated?: boolean }
type Status = { cashier_online: boolean; tables: { table_id: string; table_order_id: string; pax: number | null; merged_into_table_id: string | null }[] }
type Bill = { table_order_id: string | null; table_name?: string; tables?: string[]; charges?: Record<string, unknown>; lines: { name: string; qty: number; unit_price: number }[] }

async function submit(request: Record<string, unknown>, user = users.waiter) {
  const body = { id: randomUUID(), outlet_id: outlet, table_id: meja.T1, kind: 'seat', pax: 2, ...request }
  return { body, r: (await one(user, `select submit_table_action(${q(body)}) as r`)).r as Action }
}
const sync = async (tables: unknown[], deviceToken = token) =>
  (await one(users.cashier, `select waiter_sync('${deviceToken}', ${q(tables)}) as r`)).r as { orders: unknown[]; actions: Action[] }
const status = async () => (await one(users.waiter, `select waiter_status('${outlet}') as r`)).r as Status
const finish = async (target: string, applied: boolean, reason = '', deviceToken = token) =>
  (await one(users.cashier, `select finish_table_action('${deviceToken}', '${target}', ${applied}, '${reason}') as r`)).r as Action
const bill = async (table: string, user = users.waiter) => (await one(user, `select waiter_bill('${outlet}', '${table}') as r`)).r as Bill
const held = (table: string, extra: Record<string, unknown> = {}) => ({ table_order_id: randomUUID(), table_id: meja[table], pax: 2, opened_at: new Date().toISOString(), ...extra })

async function pairDevice() {
  const d = (await one(users.owner, `select add_device('${outlet}', '') as id`)).id as string
  const code = (await db.query<{ code: string }>(`select code from device_pair_codes where device_id = '${d}'`)).rows[0]!.code
  const t = ((await one(users.owner, `select claim_device('${code}') as r`)).r as { token: string }).token
  return { d, t }
}

beforeAll(async () => {
  ;({ db, as } = await createDatabase())
  await db.exec(`
    insert into auth.users (id, email, email_confirmed_at) values
      ('${users.admin}', 'admin@uji.test', now()),
      ('${users.owner}', 'pemilik@uji.test', now()),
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
    [users.cashier, 'kasir@uji.test', 'cashier'],
    [users.waiter, 'pelayan@uji.test', 'waiter'],
    [users.waiter2, 'pelayan2@uji.test', 'waiter'],
  ] as const) {
    await as(users.owner, `select invite_member('${business}', '${email}', '${role}', array['${outlet}']::uuid[])`)
    await as(user, `select accept_invitation('${(await one(user, 'select id from my_invitations()')).id}')`)
  }
  await db.exec(`insert into profiles (user_id, full_name) values ('${users.waiter}', 'Sinta') on conflict (user_id) do update set full_name = 'Sinta'`)

  const minuman = (await one(users.owner, `insert into menu_categories (business_id, name) values ('${business}', 'Minuman') returning id`)).id
  teh = (await one(users.owner, `insert into menu_items (business_id, category_id, name, price) values ('${business}', '${minuman}', 'Es Teh', 10000) returning id`)).id as string
  const area = (await one(users.owner, `insert into table_areas (business_id, outlet_id, name) values ('${business}', '${outlet}', 'Teras') returning id`)).id
  for (const name of ['T1', 'T2', 'T3', 'T4', 'T5']) {
    meja[name] = (await one(users.owner, `insert into dining_tables (business_id, outlet_id, area_id, name) values ('${business}', '${outlet}', '${area}', '${name}') returning id`)).id as string
  }
  ;({ d: device, t: token } = await pairDevice())
  // Perangkat kedua tanpa shift: tidak pernah menerima permintaan.
  await pairDevice()
  await as(users.owner, `select set_primary_device('${device}')`)
}, 60_000)

afterAll(() => db.close())

describe('meja terbuka di tablet', () => {
  it('tanpa kasir tersambung, permintaan meja ditolak dan daftar meja kosong', async () => {
    await expect(submit({})).rejects.toThrow(/Kasir tidak tersambung/)
    expect((await status()).tables).toEqual([])
  })

  it('tablet melapor meja dan pax; HP pelayan melihatnya; meja outlet lain dan data rusak dibuang', async () => {
    await one(users.cashier, `select open_shift('${token}', jsonb_build_object('id', gen_random_uuid(), 'opening_cash', 0)) as r`)
    const t2 = held('T2', { pax: 4 })
    await sync([t2, { table_order_id: randomUUID(), table_id: randomUUID(), pax: 1 }, { table_order_id: 'bukan', table_id: meja.T3 }, { ...held('T3'), pax: 5000 }])
    const s = await status()
    expect(s.cashier_online).toBe(true)
    expect(s.tables.find(t => t.table_id === meja.T2)).toMatchObject({ table_order_id: t2.table_order_id, pax: 4, merged_into_table_id: null })
    expect(s.tables.find(t => t.table_id === meja.T3)).toMatchObject({ pax: null })
    expect(s.tables.length).toBe(2)
  })

  it('meja yang digabung menunjuk meja utamanya; laporan lama (lewat satu menit) tidak dipakai', async () => {
    const t2 = held('T2')
    await sync([t2, held('T3', { merged_into: t2.table_order_id })])
    expect((await status()).tables.find(t => t.table_id === meja.T3)?.merged_into_table_id).toBe(meja.T2)
    await db.exec(`update devices set last_seen_at = now() - interval '2 minutes' where id = '${device}'`)
    expect(await status()).toMatchObject({ cashier_online: false, tables: [] })
    await sync([])
  })

  it('laporan dan status hanya untuk yang berhak', async () => {
    await expect(as(users.waiter, `select waiter_sync('${token}', '[]'::jsonb)`)).rejects.toThrow(/tidak punya izin terima pembayaran/)
    await expect(as(users.otherOwner, `select waiter_status('${outlet}')`)).rejects.toThrow(/tidak punya izin/)
    await expect(as(users.cashier, `select * from device_tables`)).rejects.toThrow(/permission denied/)
  })
})

describe('permintaan dari HP pelayan', () => {
  it('dudukkan tamu di meja kosong: ditujukan ke tablet yang membuka shift', async () => {
    const { r } = await submit({ pax: 3 })
    expect(r).toMatchObject({ kind: 'seat', status: 'waiting', table_name: 'T1', pax: 3, waiter_name: 'Sinta', repeated: false })
    expect((await sync([])).actions.map(a => a.id)).toEqual([r.id])
    expect((await db.query<{ device_id: string }>(`select device_id from waiter_table_actions where id = '${r.id}'`)).rows[0]!.device_id).toBe(device)
  })

  it('kiriman ulang dengan ID sama tidak membuat permintaan baru; ID orang lain ditolak', async () => {
    const { body } = await submit({ table_id: meja.T4, pax: 1 })
    const again = (await one(users.waiter, `select submit_table_action(${q(body)}) as r`)).r as Action
    expect(again.repeated).toBe(true)
    await expect(as(users.waiter2, `select submit_table_action(${q(body)})`)).rejects.toThrow(/sudah dipakai/)
    await finish(body.id, false, 'Uji')
  })

  it('isi yang tidak sah ditolak', async () => {
    await expect(submit({ pax: 0 })).rejects.toThrow(/Jumlah tamu/)
    await expect(submit({ kind: 'hapus' })).rejects.toThrow(/tidak lengkap/)
    await expect(submit({ table_id: randomUUID() })).rejects.toThrow(/Meja tidak ada/)
    await expect(submit({ kind: 'move', to_table_id: null })).rejects.toThrow(/Pilih meja tujuan/)
    await expect(submit({ kind: 'move', table_id: meja.T2, to_table_id: meja.T2 })).rejects.toThrow(/Pilih meja lain/)
    await expect(submit({}, users.otherOwner)).rejects.toThrow(/tidak punya izin/)
  })

  it('meja yang sudah terbuka di kasir tidak bisa didudukkan lagi; ubah pax, pindah, dan gabung ditujukan ke tablet pemegangnya', async () => {
    const t2 = held('T2')
    await sync([t2])
    await expect(submit({ table_id: meja.T2 })).rejects.toThrow(/sudah terbuka di kasir/)
    await expect(submit({ kind: 'pax', table_id: meja.T5, pax: 2 })).rejects.toThrow(/tidak terbuka di tablet kasir/)

    const { r: pax } = await submit({ kind: 'pax', table_id: meja.T2, pax: 6 })
    expect(pax).toMatchObject({ kind: 'pax', pax: 6 })
    expect((await sync([t2])).actions.map(a => a.id)).toContain(pax.id)

    const { r: move } = await submit({ kind: 'move', table_id: meja.T2, to_table_id: meja.T5, pax: 9 })
    expect(move).toMatchObject({ kind: 'move', table_name: 'T2', to_table_name: 'T5', pax: null })
  })

  it('pindah ke meja bertagihan diarahkan ke Gabung; gabung ke meja tanpa tagihan diarahkan ke Pindah', async () => {
    await sync([held('T2'), held('T3')])
    await expect(submit({ kind: 'move', table_id: meja.T2, to_table_id: meja.T3 })).rejects.toThrow(/Pakai Gabung Meja/)
    await expect(submit({ kind: 'merge', table_id: meja.T2, to_table_id: meja.T5 })).rejects.toThrow(/Pakai Pindah Meja/)
    const { r } = await submit({ kind: 'merge', table_id: meja.T2, to_table_id: meja.T3 })
    expect(r).toMatchObject({ kind: 'merge', table_name: 'T2', to_table_name: 'T3' })
  })
})

describe('hasil dari tablet', () => {
  it('hanya tablet tujuan yang bisa melapor; ditolak dengan alasan, atau diterapkan; laporan ulang tidak mengubah', async () => {
    const list = (await sync([held('T2')])).actions
    const [first, second] = list
    const other = await pairDevice()
    await expect(finish(first!.id, true, '', other.t)).rejects.toThrow(/tidak ditemukan untuk tablet ini/)
    expect(await finish(first!.id, true)).toMatchObject({ status: 'applied', reject_reason: null })
    expect(await finish(second!.id, false, 'Meja T2 sedang dibayar di kasir.')).toMatchObject({ status: 'rejected', reject_reason: 'Meja T2 sedang dibayar di kasir.' })
    expect(await finish(second!.id, true)).toMatchObject({ status: 'rejected' })
    // Tanpa alasan: alasan bawaan untuk HP pelayan.
    const rest = (await sync([])).actions
    for (const a of rest) expect(await finish(a.id, false)).toMatchObject({ status: 'rejected', reject_reason: 'Ditolak tablet kasir.' })
    expect((await sync([])).actions).toEqual([])
  })

  it('pelayan hanya melihat permintaannya sendiri dan tidak bisa mengubahnya langsung', async () => {
    expect((await rows(users.waiter, `select id from waiter_table_actions`)).length).toBeGreaterThan(0)
    expect(await rows(users.waiter2, `select id from waiter_table_actions`)).toEqual([])
    expect((await rows(users.cashier, `select id from waiter_table_actions`)).length).toBeGreaterThan(0)
    expect(await rows(users.otherOwner, `select id from waiter_table_actions`)).toEqual([])
    await expect(as(users.waiter, `update waiter_table_actions set status = 'applied'`)).rejects.toThrow(/permission denied/)
    await expect(as(users.waiter, `insert into waiter_table_actions (id) values (gen_random_uuid())`)).rejects.toThrow(/permission denied/)
  })

  it('kotak masuk lama tetap jalan untuk tablet yang belum diperbarui; tablet itu tidak menerima permintaan meja', async () => {
    expect((await one(users.cashier, `select waiter_inbox('${token}') as r`)).r).toEqual([])
    await db.exec(`update device_tables set reported_at = now() - interval '2 minutes'`)
    await expect(submit({ table_id: meja.T4 })).rejects.toThrow(/perlu dimuat ulang/)
    await sync([])
  })
})

describe('tagihan sementara', () => {
  it('meja tanpa tagihan di server: kosong', async () => {
    expect(await bill(meja.T5!)).toMatchObject({ table_order_id: null, lines: [] })
  })

  it('isi tiket dapur tagihan meja (termasuk meja yang digabung) dengan pajak dan service yang dikunci', async () => {
    const send = async (table: string, orderId: string, qty: number) => {
      const body = {
        id: randomUUID(),
        sent_at: new Date().toISOString(),
        cashier_id: users.cashier,
        table_order: { id: orderId, table_id: meja[table], opened_at: new Date().toISOString() },
        items: [{ menu_item_id: teh, qty }],
      }
      await one(users.cashier, `select send_to_kitchen('${token}', ${q(body)}) as r`)
    }
    const a = randomUUID()
    const b = randomUUID()
    await send('T1', a, 2)
    await send('T1', a, 1)
    await send('T5', b, 4)
    await one(users.cashier, `select change_table_order('${token}', ${q({ action: 'merge', into_id: a, from_id: b, from_table_id: meja.T5 })}) as r`)

    const r = await bill(meja.T5!)
    expect(r).toMatchObject({ table_order_id: a, table_name: 'T1', tables: ['T1', 'T5'] })
    expect(r.lines.map(l => [l.name, l.qty, l.unit_price])).toEqual([
      ['Es Teh', 2, 10000],
      ['Es Teh', 1, 10000],
      ['Es Teh', 4, 10000],
    ])
    expect(r.charges).toHaveProperty('tax_bps')
    expect((await bill(meja.T1!)).table_order_id).toBe(a)
  })

  it('hanya untuk yang berhak kirim pesanan di outlet itu', async () => {
    await expect(bill(meja.T1!, users.otherOwner)).rejects.toThrow(/tidak punya izin/)
    await as(users.owner, `select set_member_permission('${business}', '${users.waiter2}', 'take_order', false)`)
    await expect(bill(meja.T1!, users.waiter2)).rejects.toThrow(/tidak punya izin/)
    await as(users.owner, `select set_member_permission('${business}', '${users.waiter2}', 'take_order', null)`)
  })

  it('fungsi bantu di skema app tidak bisa dipanggil langsung', async () => {
    await expect(as(users.cashier, `select * from app.cashier_tables('${outlet}')`)).rejects.toThrow(/permission denied/)
    await expect(as(users.cashier, `select app.clean_device_tables('${outlet}', '[]'::jsonb)`)).rejects.toThrow(/permission denied/)
  })
})
