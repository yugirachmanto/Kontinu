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
let officer: string
let cash: string
let qris: string
let seq = 0

const rows = async (user: string | null, sql: string) => (await as(user, sql)).rows
const one = async (user: string | null, sql: string) => (await rows(user, sql))[0]!
const q = (value: unknown) => `'${JSON.stringify(value).replace(/'/g, "''")}'::jsonb`
const lit = (value: string | null) => (value === null ? 'null' : `'${value.replace(/'/g, "''")}'`)
const pin = (approver: string) => ({ by: 'pin', approver_id: approver })

async function sell(sale: Record<string, unknown>) {
  const body = { id: randomUUID(), order_type: 'dine_in', ordered_at: new Date().toISOString(), receipt_seq: ++seq, cashier_id: users.cashier, ...sale }
  await one(users.cashier, `select record_sale('${token}', ${q(body)}) as r`)
  return (await db.query<{ id: string }>(`select id from bills where order_id = '${body.id}'`)).rows[0]!.id
}

const preview = async (user: string, day = dayId) =>
  (await one(user, `select settlement_preview('${day}') as r`)).r as {
    state: string
    checklist: { blocked: boolean; needs_confirm: boolean; needs_note: boolean; failed: number; devices: { status: string; pending: number | null }[]; open_shifts: unknown[] }
    summary: Record<string, unknown>
  }
const settle = async (user: string, note: string | null, confirm: boolean, day = dayId) =>
  (await one(user, `select settle_day('${day}', ${lit(note)}, ${confirm}) as r`)).r as { version: number; summary: Record<string, unknown> }
const reopen = async (user: string, reason: string | null, day = dayId) =>
  (await one(user, `select reopen_day('${day}', ${lit(reason)}) as r`)).r as Record<string, unknown>
const report = (pending: number, failed = 0) => one(users.cashier, `select report_queue('${token}', ${pending}, ${failed})`)
const officeVoid = (bill: string, refund: number) =>
  as(users.manager, `select void_sale_office(${q({ id: randomUUID(), bill_id: bill, reason: 'complaint', approval: { by: 'own' }, expected_refund: refund, refunds: [{ method_id: cash, amount: refund }] })})`)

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
  // HPP manual (menu_costs) tidak dipakai lagi sejak Tahap S1; tanpa Inventory tidak bisa diisi.
  // Pajak 10% di luar harga, pembulatan tunai Rp100.
  await as(users.owner, `update charge_settings set tax_enabled = true, tax_bps = 1000 where outlet_id = '${outlet}'`)
  officer = (await one(users.owner, `select id from compliment_types where business_id = '${business}' and name = 'Officer Compliment'`)).id as string
  cash = (await one(users.owner, `select id from payment_methods where business_id = '${business}' and kind = 'cash'`)).id as string
  qris = (await one(users.owner, `select id from payment_methods where business_id = '${business}' and kind = 'qris' order by name limit 1`)).id as string
  await as(users.owner, `insert into outlet_payment_methods (business_id, outlet_id, method_id) values ('${business}', '${outlet}', '${qris}') on conflict do nothing`)

  const device = (await one(users.owner, `select add_device('${outlet}', '') as id`)).id as string
  const code = (await db.query<{ code: string }>(`select code from device_pair_codes where device_id = '${device}'`)).rows[0]!.code
  token = ((await one(users.owner, `select claim_device('${code}') as r`)).r as { token: string }).token
  shiftId = ((await one(users.cashier, `select open_shift('${token}', jsonb_build_object('id', gen_random_uuid(), 'opening_cash', 100000)) as r`)).r as { shift_id: string }).shift_id
  dayId = (await db.query<{ id: string }>(`select business_day_id as id from shifts where id = '${shiftId}'`)).rows[0]!.id

  // Kopi 2 = 33.000 (QRIS 20.000 + tunai 13.000).
  await sell({ items: [{ menu_item_id: kopi, qty: 2 }], payments: [{ method_id: qris, amount: 20000 }, { method_id: cash, tendered: 13000 }], expected_total: 33000 })
  // Es Teh 11.000 tunai, lalu di-void utuh dari tablet (tunai keluar dari laci).
  const voided = await sell({ items: [{ menu_item_id: teh, qty: 1 }], payments: [{ method_id: cash, tendered: 11000 }], expected_total: 11000 })
  await one(users.cashier, `select void_sale('${token}', ${q({
    id: randomUUID(), bill_id: voided, reason: 'wrong_input', approval: pin(users.manager), voided_by: users.cashier,
    expected_refund: 11000, refunds: [{ method_id: cash, amount: 11000 }],
  })}) as r`)
  // Kopi 16.500 tunai + Es Teh compliment (HPP 4.000).
  await sell({
    items: [
      { menu_item_id: kopi, qty: 1 },
      { menu_item_id: teh, qty: 1, compliment: { type_id: officer, reason: 'Tamu owner', approval: pin(users.manager) } },
    ],
    payments: [{ method_id: cash, tendered: 16500 }],
    expected_total: 16500,
  })
}, 60_000)

afterAll(() => db.close())

describe('daftar syarat', () => {
  it('hanya yang berizin Settlement yang melihat; shift terbuka menghalangi', async () => {
    await expect(preview(users.waiter)).rejects.toThrow(/tidak punya izin Settlement/)
    // Kasir boleh Settlement (bawaan sejak 20261209114929_cashier_settlement).
    expect((await preview(users.cashier)).state).toBe('open')
    await expect(preview(users.otherOwner)).rejects.toThrow(/tidak punya izin Settlement/)
    const p = await preview(users.manager)
    expect(p.state).toBe('open')
    expect(p.checklist).toMatchObject({ blocked: true, needs_confirm: true })
    expect(p.checklist.open_shifts).toHaveLength(1)
    await expect(settle(users.manager, null, true)).rejects.toThrow(/Masih ada shift terbuka/)
  })

  it('antrean: belum melapor perlu konfirmasi, masih ada kiriman menghalangi, kosong setelah tutup shift aman', async () => {
    // Kas seharusnya 100.000 + 13.000 + 11.000 + 16.500 - 11.000 = 129.500; dihitung 129.000.
    await one(users.cashier, `select close_shift('${token}', jsonb_build_object('id', '${shiftId}', 'counted_cash', 129000)) as r`)
    let p = await preview(users.manager)
    expect(p.checklist).toMatchObject({ blocked: false, needs_confirm: true, needs_note: true })
    expect(p.checklist.devices[0]!.status).toBe('unknown')
    await expect(settle(users.manager, 'Kurang 500', false)).rejects.toThrow(/Centang konfirmasi/)

    await report(3, 1)
    p = await preview(users.manager)
    expect(p.checklist).toMatchObject({ blocked: true, failed: 1 })
    expect(p.checklist.devices[0]).toMatchObject({ status: 'pending', pending: 3 })
    await expect(settle(users.manager, 'Kurang 500', true)).rejects.toThrow(/Antrean perangkat K1 belum terkirim/)

    await report(0, 1)
    p = await preview(users.manager)
    expect(p.checklist).toMatchObject({ blocked: false, needs_confirm: false, failed: 1 })
    expect(p.checklist.devices[0]!.status).toBe('ok')
  })

  it('laporan antrean hanya dari perangkat terpasang oleh orang di outlet itu', async () => {
    await expect(one(users.otherOwner, `select report_queue('${token}', 0, 0)`)).rejects.toThrow(/tidak punya akses/)
    await expect(one(users.cashier, `select report_queue('bukan-token', 0, 0)`)).rejects.toThrow(/belum terpasang/)
    await expect(one(users.cashier, `select report_queue('${token}', -1, 0)`)).rejects.toThrow(/tidak sah/)
  })
})

describe('Settlement', () => {
  it('selisih kas perlu catatan', async () => {
    await expect(settle(users.manager, '  ', false)).rejects.toThrow(/Isi catatan selisih/)
  })

  it('ringkasan dihitung server dan disimpan; hari terkunci; tercatat untuk Accounting', async () => {
    const r = await settle(users.manager, 'Kurang Rp500, kembalian salah', false)
    expect(r.version).toBe(1)
    expect(r.summary).toMatchObject({
      receipts: 3,
      receipts_voided: 1,
      gross: 45000,
      discount: 0,
      tax: 4500,
      total: 49500,
      received: 60500,
      refunded: 11000,
      // Tahap S1: HPP manual tidak disalin lagi, jadi compliment tanpa biaya bahan.
      compliments: { lines: 1, value: 10000, cost: 0, without_cost: 1 },
      voids: { count: 1, full: 1, partial: 0, refund: 11000, by_reason: [{ reason: 'wrong_input', count: 1 }] },
      cash_difference: -500,
    })
    const methods = r.summary.by_method as { name: string; received: number; refunded: number; net: number }[]
    expect(methods.map(m => [m.name, m.received, m.refunded, m.net])).toEqual([
      ['Tunai', 40500, 11000, 29500],
      [expect.any(String), 20000, 0, 20000],
    ])
    expect(r.summary.shifts).toMatchObject([{ number: 1, opening_cash: 100000, expected_cash: 129500, counted_cash: 129000, difference: -500 }])

    expect((await preview(users.manager)).state).toBe('settled')
    await expect(settle(users.manager, 'lagi', true)).rejects.toThrow(/sudah di-Settlement/)
    expect((await db.query(`select version, cash_note, unknown_confirmed from settlements where business_day_id = '${dayId}'`)).rows).toEqual([
      { version: 1, cash_note: 'Kurang Rp500, kembalian salah', unknown_confirmed: false },
    ])
    expect((await db.query(`select kind from outbox_events where business_id = '${business}'`)).rows).toEqual([{ kind: 'day_settled' }])
  })

  it('setelah Settlement void dari back office ditolak', async () => {
    const bill = (await db.query<{ id: string }>(`select id from bills where business_day_id = '${dayId}' and void_status = 'none' order by seq limit 1`)).rows[0]!.id
    await expect(officeVoid(bill, 16500)).rejects.toThrow(/sudah ditutup/)
  })

  it('ringkasan terbaca oleh yang berizin Lihat Penjualan, tidak oleh pelayan', async () => {
    expect(await rows(users.cashier, `select version from settlements`)).toEqual([{ version: 1 }])
    expect(await rows(users.waiter, `select version from settlements`)).toEqual([])
    expect(await rows(users.otherOwner, `select version from settlements`)).toEqual([])
    await expect(rows(users.owner, `select kind from outbox_events`)).rejects.toThrow(/permission denied/)
  })
})

describe('buka ulang hari', () => {
  it('hanya pemilik (izin Buka Ulang Hari) dan alasan wajib', async () => {
    await expect(reopen(users.manager, 'Salah input')).rejects.toThrow(/tidak punya izin Buka Ulang Hari/)
    await expect(reopen(users.owner, ' ')).rejects.toThrow(/Isi alasan/)
    expect(await reopen(users.owner, 'Struk Kopi seharusnya di-void')).toMatchObject({ state: 'reopened' })
    await expect(reopen(users.owner, 'lagi')).rejects.toThrow(/sedang dibuka ulang/)
    expect((await preview(users.manager)).state).toBe('reopened')
  })

  it('selama dibuka ulang: koreksi boleh, bukan data susulan', async () => {
    const bill = (await db.query<{ id: string }>(`select b.id from bills b join orders o on o.id = b.order_id
      where b.business_day_id = '${dayId}' and b.void_status = 'none' and b.total = 33000`)).rows[0]!.id
    // QRIS 20.000 tidak bisa dikembalikan tunai lewat back office di uji ini; void Kopi 1 (16.500) tunai.
    const item = (await db.query<{ id: string }>(`select id from order_items where order_id = (select order_id from bills where id = '${bill}')`)).rows[0]!.id
    await as(users.manager, `select void_sale_office(${q({
      id: randomUUID(), bill_id: bill, lines: [{ order_item_id: item, qty: 1 }], reason: 'complaint', approval: { by: 'own' },
      expected_refund: 16500, refunds: [{ method_id: cash, amount: 16500 }],
    })})`)
    expect((await db.query(`select after_settlement from voids where bill_id = '${bill}'`)).rows).toEqual([{ after_settlement: false }])
    expect((await db.query(`select late_data from business_days where id = '${dayId}'`)).rows).toEqual([{ late_data: false }])
  })

  it('Settlement ulang membuat versi baru; versi lama tetap dengan alasan buka ulang', async () => {
    const r = await settle(users.manager, 'Kurang Rp500, kembalian salah', false)
    expect(r.version).toBe(2)
    expect(r.summary).toMatchObject({ total: 33000, refunded: 27500, voids: { count: 2, full: 1, partial: 1 } })
    expect((await db.query(`select version, reopen_reason, reopened_by from settlements where business_day_id = '${dayId}' order by version`)).rows).toEqual([
      { version: 1, reopen_reason: 'Struk Kopi seharusnya di-void', reopened_by: users.owner },
      { version: 2, reopen_reason: null, reopened_by: null },
    ])
    expect((await db.query(`select kind from outbox_events where business_id = '${business}' order by created_at, kind`)).rows.map(row => (row as { kind: string }).kind)).toEqual(
      expect.arrayContaining(['day_settled', 'day_reopened', 'day_settled']),
    )
    expect((await preview(users.manager)).state).toBe('settled')
  })

  it('hanya hari terakhir yang sudah di-Settlement, paling lama 7 hari', async () => {
    // Hari berikutnya di-Settlement; hari pertama tidak bisa dibuka ulang lagi.
    await db.exec(`update business_days set business_date = business_date - 1 where id = '${dayId}'`)
    const next = ((await one(users.cashier, `select open_shift('${token}', jsonb_build_object('id', gen_random_uuid(), 'opening_cash', 0)) as r`)).r as { shift_id: string }).shift_id
    await one(users.cashier, `select close_shift('${token}', jsonb_build_object('id', '${next}', 'counted_cash', 0)) as r`)
    await report(0)
    const nextDay = (await db.query<{ id: string }>(`select business_day_id as id from shifts where id = '${next}'`)).rows[0]!.id
    expect((await settle(users.manager, null, false, nextDay)).version).toBe(1)
    await expect(reopen(users.owner, 'Koreksi', dayId)).rejects.toThrow(/Hanya hari terakhir/)

    await db.exec(`update business_days set business_date = business_date - 8 where id = '${nextDay}'`)
    await db.exec(`update business_days set business_date = business_date - 10 where id = '${dayId}'`)
    await expect(reopen(users.owner, 'Koreksi', nextDay)).rejects.toThrow(/lebih dari 7 hari/)
  })
})
