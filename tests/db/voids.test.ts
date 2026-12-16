import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createDatabase, id } from './harness'

let db: Awaited<ReturnType<typeof createDatabase>>['db']
let as: Awaited<ReturnType<typeof createDatabase>>['as']

const users = { admin: id(1), owner: id(2), manager: id(3), cashier: id(4), waiter: id(5) }
let business: string
let outlet: string
let token: string
let shiftId: string
let kopi: string
let teh: string
let officer: string
let cash: string
let qris: string
let gofood: string
let seq = 0

const rows = async (user: string | null, sql: string) => (await as(user, sql)).rows
const one = async (user: string | null, sql: string) => (await rows(user, sql))[0]!
const q = (value: unknown) => `'${JSON.stringify(value).replace(/'/g, "''")}'::jsonb`
const pin = (approver: string) => ({ by: 'pin', approver_id: approver })
const own = { by: 'own' }

/** Catat penjualan; mengembalikan id struk. */
async function sell(sale: Record<string, unknown>) {
  const body = {
    id: randomUUID(),
    order_type: 'dine_in',
    ordered_at: new Date().toISOString(),
    receipt_seq: ++seq,
    cashier_id: users.cashier,
    ...sale,
  }
  await one(users.cashier, `select record_sale('${token}', ${q(body)}) as r`)
  return (await db.query<{ id: string }>(`select id from bills where order_id = '${body.id}'`)).rows[0]!.id
}

async function voidSale(user: string, request: Record<string, unknown>) {
  const body = { id: randomUUID(), reason: 'wrong_input', approval: pin(users.manager), voided_by: user, ...request }
  return (await one(user, `select void_sale('${token}', ${q(body)}) as r`)).r as Record<string, unknown>
}

const itemsOf = async (bill: string) =>
  (
    await db.query<{ id: string; name: string; qty: number; voided_qty: number }>(
      `select oi.id, oi.name, oi.qty, oi.voided_qty from order_items oi join bills b on b.order_id = oi.order_id
       where b.id = '${bill}' order by oi.line_no`,
    )
  ).rows

const expectedCash = async () =>
  Number((await db.query<{ c: number }>(`select app.shift_expected_cash('${shiftId}') as c`)).rows[0]!.c)

beforeAll(async () => {
  ;({ db, as } = await createDatabase())
  await db.exec(`
    insert into auth.users (id, email, email_confirmed_at) values
      ('${users.admin}', 'admin@uji.test', now()),
      ('${users.owner}', 'pemilik@uji.test', now()),
      ('${users.manager}', 'manager@uji.test', now()),
      ('${users.cashier}', 'kasir@uji.test', now()),
      ('${users.waiter}', 'pelayan@uji.test', now());
    insert into app.platform_admins values ('${users.admin}');
  `)
  business = (await one(users.admin, `select create_business('Usaha Uji', 'Pusat', 'U1', 'Asia/Jakarta', 'pemilik@uji.test') as id`)).id as string
  await as(users.owner, `select accept_invitation('${(await one(users.owner, 'select id from my_invitations()')).id}')`)
  outlet = (await db.query<{ id: string }>(`select id from outlets where business_id = '${business}'`)).rows[0]!.id
  for (const [user, email, role] of [
    [users.manager, 'manager@uji.test', 'manager'],
    [users.cashier, 'kasir@uji.test', 'cashier'],
    [users.waiter, 'pelayan@uji.test', 'waiter'],
  ] as const) {
    await as(users.owner, `select invite_member('${business}', '${email}', '${role}', array['${outlet}']::uuid[])`)
    await as(user, `select accept_invitation('${(await one(user, 'select id from my_invitations()')).id}')`)
  }
  await db.exec(`update profiles set full_name = 'Budi Manager' where user_id = '${users.manager}'`)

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
  gofood = (await one(users.owner, `select id from sales_channels where business_id = '${business}' and logo = 'gofood'`)).id as string
  await as(users.owner, `insert into outlet_sales_channels (business_id, outlet_id, channel_id) values ('${business}', '${outlet}', '${gofood}')`)
  await as(users.owner, `update order_type_settings set enabled = true where outlet_id = '${outlet}' and order_type = 'online'`)

  const device = (await one(users.owner, `select add_device('${outlet}', '') as id`)).id as string
  const code = (await db.query<{ code: string }>(`select code from device_pair_codes where device_id = '${device}'`)).rows[0]!.code
  token = ((await one(users.owner, `select claim_device('${code}') as r`)).r as { token: string }).token
  shiftId = ((await one(users.cashier, `select open_shift('${token}', jsonb_build_object('id', gen_random_uuid(), 'opening_cash', 100000)) as r`)).r as { shift_id: string }).shift_id
}, 60_000)

afterAll(() => db.close())

describe('void struk utuh', () => {
  it('perlu izin Void Penjualan atau PIN; pelayan tidak bisa menyetujui', async () => {
    // Kopi 15.000 + pajak 1.500 = 16.500.
    const bill = await sell({ items: [{ menu_item_id: kopi, qty: 1 }], payments: [{ method_id: cash, tendered: 20000 }], expected_total: 16500 })
    const base = { bill_id: bill, expected_refund: 16500, refunds: [{ method_id: cash, amount: 16500 }] }
    await expect(voidSale(users.cashier, { ...base, approval: own })).rejects.toThrow(/perlu izin Void Penjualan atau PIN/)
    await expect(voidSale(users.cashier, { ...base, approval: pin(users.waiter) })).rejects.toThrow(/perlu izin Void Penjualan atau PIN/)
    await expect(voidSale(users.cashier, { ...base, approval: undefined })).rejects.toThrow(/perlu izin Void Penjualan atau PIN/)
  })

  it('tunai dikembalikan dari laci; struk jadi Void; void kedua ditolak; kiriman ulang diterima sekali', async () => {
    const before = await expectedCash()
    const bill = await sell({ items: [{ menu_item_id: kopi, qty: 1 }], payments: [{ method_id: cash, tendered: 20000 }], expected_total: 16500 })
    // Tunai dibulatkan ke bawah: dibayar 16.500 persis (kelipatan Rp100).
    expect(await expectedCash()).toBe(before + 16500)
    const request = { id: randomUUID(), bill_id: bill, expected_refund: 16500, refunds: [{ method_id: cash, amount: 16500 }] }
    const result = await voidSale(users.cashier, request)
    expect(result).toMatchObject({ kind: 'full', refund: 16500, after_total: 0, repeated: false, approval_issue: false })
    expect(await expectedCash()).toBe(before)
    expect((await db.query(`select void_status from bills where id = '${bill}'`)).rows[0]).toEqual({ void_status: 'full' })
    expect((await itemsOf(bill)).map(i => i.voided_qty)).toEqual([1])

    const saved = (await db.query(`select approval, approved_by_name, voided_by, reason, source, shift_id from voids where id = '${request.id}'`)).rows[0]
    expect(saved).toEqual({
      approval: 'pin',
      approved_by_name: 'Budi Manager',
      voided_by: users.cashier,
      reason: 'wrong_input',
      source: 'device',
      shift_id: shiftId,
    })

    expect(await voidSale(users.cashier, request)).toMatchObject({ repeated: true, refund: 16500 })
    await expect(voidSale(users.cashier, { ...request, id: randomUUID() })).rejects.toThrow(/sudah di-void/)
  })

  it('alasan wajib; Lainnya perlu catatan; pengembalian harus cocok dengan server', async () => {
    const bill = await sell({ items: [{ menu_item_id: teh, qty: 1 }], payments: [{ method_id: cash, tendered: 11000 }], expected_total: 11000 })
    const base = { bill_id: bill, expected_refund: 11000, refunds: [{ method_id: cash, amount: 11000 }] }
    await expect(voidSale(users.cashier, { ...base, reason: 'bosan' })).rejects.toThrow(/Pilih alasan void/)
    await expect(voidSale(users.cashier, { ...base, reason: 'other' })).rejects.toThrow(/Isi catatan untuk alasan Lainnya/)
    await expect(voidSale(users.cashier, { ...base, expected_refund: 10000 })).rejects.toThrow(/berbeda dengan server \(Rp11000\)/)
    await expect(voidSale(users.cashier, { ...base, refunds: [{ method_id: cash, amount: 10000 }] })).rejects.toThrow(/tunai harus Rp11000/)
    await expect(voidSale(users.cashier, { ...base, refunds: [] })).rejects.toThrow(/Pengembalian kurang/)
    // Tidak dibayar QRIS: tidak bisa dikembalikan lewat QRIS.
    await expect(voidSale(users.cashier, { ...base, refunds: [{ method_id: qris, amount: 11000 }] })).rejects.toThrow(/melebihi yang dibayar/)
    expect(await voidSale(users.cashier, { ...base, reason: 'other', note: 'Tes printer' })).toMatchObject({ kind: 'full' })
  })
})

describe('void sebagian', () => {
  it('total dihitung ulang: diskon persen dari sisa, diskon pesanan rupiah tetap', async () => {
    // Kopi 3 x 15.000 = 45.000 diskon 10% = 4.500; Teh 10.000. Diskon pesanan Rp2.000.
    // 55.000 - 6.500 = 48.500, pajak 4.850, total 53.350.
    const bill = await sell({
      items: [
        { menu_item_id: kopi, qty: 3, discount: { mode: 'percent', value: 1000, reason: 'Promo', approval: pin(users.manager) } },
        { menu_item_id: teh, qty: 1 },
      ],
      order_discount: { mode: 'amount', value: 2000, reason: 'Member', approval: pin(users.manager) },
      payments: [{ method_id: cash, tendered: 60000 }],
      expected_total: 53350,
    })
    const [kopiLine] = await itemsOf(bill)
    // Void 1 Kopi: Kopi 30.000 diskon 3.000; Teh 10.000; diskon pesanan 2.000.
    // 40.000 - 5.000 = 35.000, pajak 3.500, total 38.500. Dikembalikan 14.850 -> tunai 14.800.
    const before = await expectedCash()
    const result = await voidSale(users.cashier, {
      bill_id: bill,
      lines: [{ order_item_id: kopiLine!.id, qty: 1 }],
      expected_refund: 14850,
      refunds: [{ method_id: cash, amount: 14800 }],
    })
    expect(result).toMatchObject({ kind: 'partial', after_total: 38500, refund: 14800, refund_rounding: -50 })
    expect(await expectedCash()).toBe(before - 14800)
    expect((await itemsOf(bill)).map(i => i.voided_qty)).toEqual([1, 0])
    expect((await db.query(`select void_status from bills where id = '${bill}'`)).rows[0]).toEqual({ void_status: 'partial' })
    const v = (await db.query(`select before_total, after_gross, after_discount, after_tax from voids where bill_id = '${bill}'`)).rows[0]
    expect(v).toEqual({ before_total: 53350, after_gross: 40000, after_discount: 5000, after_tax: 3500 })

    // Jumlah melebihi sisa ditolak.
    await expect(
      voidSale(users.cashier, { bill_id: bill, lines: [{ order_item_id: kopiLine!.id, qty: 3 }], expected_refund: 0, refunds: [] }),
    ).rejects.toThrow(/melebihi sisa item/)

    // Sisanya di-void utuh: dikembalikan semua yang dibayar dan belum dikembalikan.
    // Dibayar 53.300 (tunai dibulatkan), sudah kembali 14.800: sisa 38.500.
    const rest = await voidSale(users.cashier, { bill_id: bill, expected_refund: 38500, refunds: [{ method_id: cash, amount: 38500 }] })
    expect(rest).toMatchObject({ kind: 'full', after_total: 0, refund: 38500 })
    expect((await itemsOf(bill)).map(i => i.voided_qty)).toEqual([3, 1])
  })

  it('pengembalian non-tunai lewat metode yang dipakai, tidak melebihi yang dibayar', async () => {
    // Kopi 2 = 30.000 + pajak 3.000 = 33.000, dibayar QRIS 20.000 + tunai 13.000.
    const bill = await sell({
      items: [{ menu_item_id: kopi, qty: 2 }],
      payments: [{ method_id: qris, amount: 20000 }, { method_id: cash, tendered: 13000 }],
      expected_total: 33000,
    })
    const [line] = await itemsOf(bill)
    const base = { bill_id: bill, lines: [{ order_item_id: line!.id, qty: 1 }], expected_refund: 16500 }
    await expect(voidSale(users.cashier, { ...base, refunds: [{ method_id: qris, amount: 16500 }, { method_id: cash, amount: 100 }] })).rejects.toThrow(
      /Tidak ada sisa untuk dikembalikan tunai|melebihi yang harus/,
    )
    const before = await expectedCash()
    expect(await voidSale(users.cashier, { ...base, refunds: [{ method_id: qris, amount: 16500 }] })).toMatchObject({ refund: 16500 })
    // Non-tunai tidak mengubah laci.
    expect(await expectedCash()).toBe(before)
    const refund = (await db.query(`select kind, amount, shift_id from refunds where bill_id = '${bill}'`)).rows
    expect(refund).toEqual([{ kind: 'qris', amount: 16500, shift_id: null }])
    // Sisa QRIS tinggal 3.500.
    await expect(
      voidSale(users.cashier, { bill_id: bill, expected_refund: 16500, refunds: [{ method_id: qris, amount: 16500 }] }),
    ).rejects.toThrow(/melebihi yang dibayar dengan metode itu/)
  })

  it('compliment yang di-void tidak dikembalikan uangnya; HPP-nya batal', async () => {
    // Kopi 15.000 + pajak 1.500 = 16.500; Teh compliment (HPP 4.000).
    const bill = await sell({
      items: [
        { menu_item_id: kopi, qty: 1 },
        { menu_item_id: teh, qty: 2, compliment: { type_id: officer, reason: 'Tamu owner', approval: pin(users.manager) } },
      ],
      payments: [{ method_id: cash, tendered: 16500 }],
      expected_total: 16500,
    })
    const [, tehLine] = await itemsOf(bill)
    const result = await voidSale(users.cashier, {
      bill_id: bill,
      lines: [{ order_item_id: tehLine!.id, qty: 1 }],
      expected_refund: 0,
      refunds: [],
    })
    expect(result).toMatchObject({ kind: 'partial', refund: 0, after_total: 16500 })
    expect((await db.query(`select qty, amount, cost from void_lines where order_item_id = '${tehLine!.id}'`)).rows).toEqual([
      // Tahap S1: penjualan baru tidak membawa HPP manual.
      { qty: 1, amount: 10000, cost: null },
    ])
  })

  it('pesanan online dikembalikan lewat kanal', async () => {
    const price = Number(
      (
        await db.query<{ p: number }>(
          `select app.channel_price(10000, c.markup_bps, c.rounding_step, null) as p from sales_channels c where c.id = '${gofood}'`,
        )
      ).rows[0]!.p,
    )
    const total = price + Math.floor((price * 1000) / 10000 + 0.5)
    const bill = await sell({
      order_type: 'online',
      channel_id: gofood,
      channel_order_ref: 'GF-9',
      queue_number: 90,
      items: [{ menu_item_id: teh, qty: 1 }],
      payments: [],
      expected_total: total,
    })
    const channel = (await one(users.owner, `select id from payment_methods where business_id = '${business}' and kind = 'channel'`)).id
    await expect(voidSale(users.cashier, { bill_id: bill, expected_refund: total, refunds: [{ method_id: cash, amount: total }] })).rejects.toThrow(
      /lewat kanal/,
    )
    expect(await voidSale(users.cashier, { bill_id: bill, expected_refund: total, refunds: [{ method_id: channel, amount: total }] })).toMatchObject({
      kind: 'full',
      refund: total,
    })
  })
})

describe('tunai nonaktif di outlet', () => {
  it('refund tunai hanya untuk struk yang dibayar tunai', async () => {
    const qrisBill = await sell({ items: [{ menu_item_id: kopi, qty: 1 }], payments: [{ method_id: qris, amount: 16500 }], expected_total: 16500 })
    const cashBill = await sell({ items: [{ menu_item_id: kopi, qty: 1 }], payments: [{ method_id: cash, tendered: 20000 }], expected_total: 16500 })
    await as(users.owner, `update charge_settings set cash_enabled = false where outlet_id = '${outlet}'`)
    try {
      await expect(voidSale(users.cashier, { bill_id: qrisBill, expected_refund: 16500, refunds: [{ method_id: cash, amount: 16500 }] })).rejects.toThrow(
        /Tunai tidak aktif/,
      )
      expect(await voidSale(users.cashier, { bill_id: qrisBill, expected_refund: 16500, refunds: [{ method_id: qris, amount: 16500 }] })).toMatchObject({
        refund: 16500,
      })
      // Dibayar tunai sebelum Tunai dinonaktifkan: uangnya tetap dikembalikan tunai.
      expect(await voidSale(users.cashier, { bill_id: cashBill, expected_refund: 16500, refunds: [{ method_id: cash, amount: 16500 }] })).toMatchObject({
        refund: 16500,
      })
    } finally {
      await as(users.owner, `update charge_settings set cash_enabled = true where outlet_id = '${outlet}'`)
    }
  })
})

describe('izin dan back office', () => {
  it('kasir yang diberi izin Void Penjualan tidak perlu PIN', async () => {
    await as(users.owner, `select set_member_permission('${business}', '${users.cashier}', 'void_sale', true)`)
    const bill = await sell({ items: [{ menu_item_id: teh, qty: 1 }], payments: [{ method_id: cash, tendered: 11000 }], expected_total: 11000 })
    const result = await voidSale(users.cashier, {
      bill_id: bill,
      approval: own,
      expected_refund: 11000,
      refunds: [{ method_id: cash, amount: 11000 }],
    })
    expect(result).toMatchObject({ kind: 'full' })
    expect((await db.query(`select approval, approved_by from voids where bill_id = '${bill}'`)).rows[0]).toEqual({ approval: 'own', approved_by: null })
    await as(users.owner, `select set_member_permission('${business}', '${users.cashier}', 'void_sale', false)`)
  })

  it('back office: hanya yang berizin; pengembalian di luar laci', async () => {
    const bill = await sell({ items: [{ menu_item_id: teh, qty: 1 }], payments: [{ method_id: cash, tendered: 11000 }], expected_total: 11000 })
    const request = (extra: Record<string, unknown> = {}) =>
      q({ id: randomUUID(), bill_id: bill, reason: 'complaint', approval: own, expected_refund: 11000, refunds: [{ method_id: cash, amount: 11000 }], ...extra })
    await expect(as(users.cashier, `select void_sale_office(${request()})`)).rejects.toThrow(/tidak punya izin Void Penjualan/)
    await expect(as(users.manager, `select void_sale_office(${request({ approval: pin(users.owner) })})`)).rejects.toThrow(/izin Void Penjualan Anda sendiri/)
    const before = await expectedCash()
    await as(users.manager, `select void_sale_office(${request()})`)
    expect(await expectedCash()).toBe(before)
    expect((await db.query(`select v.source, v.device_id, v.shift_id, r.shift_id as refund_shift from voids v join refunds r on r.void_id = v.id where v.bill_id = '${bill}'`)).rows).toEqual([
      { source: 'office', device_id: null, shift_id: null, refund_shift: null },
    ])
  })

  it('pelayan tidak melihat void; kasir melihat', async () => {
    expect(await rows(users.waiter, 'select id from voids')).toEqual([])
    expect(await rows(users.waiter, 'select id from refunds')).toEqual([])
    expect((await rows(users.cashier, 'select id from voids')).length).toBeGreaterThan(0)
    await expect(as(users.owner, `update bills set void_status = 'none'`)).rejects.toThrow(/permission denied/)
    await expect(as(users.owner, `update order_items set voided_qty = 0`)).rejects.toThrow(/permission denied/)
  })
})

describe('void dari antrean tablet', () => {
  it('menunjuk penjualan lewat ID pesanan dan item lewat nomor baris', async () => {
    const order = randomUUID()
    // Kopi 15.000 + Es Teh 2 x 10.000 = 35.000 + pajak 3.500 = 38.500.
    await sell({
      id: order,
      items: [{ menu_item_id: kopi, qty: 1 }, { menu_item_id: teh, qty: 2 }],
      payments: [{ method_id: cash, tendered: 40000 }],
      expected_total: 38500,
    })
    const bill = (await db.query<{ id: string }>(`select id from bills where order_id = '${order}'`)).rows[0]!.id
    // Satu Es Teh (baris 2): 10.000 + pajak 1.000.
    const result = await voidSale(users.cashier, {
      order_id: order,
      lines: [{ line_no: 2, qty: 1 }],
      offline: true,
      expected_refund: 11000,
      refunds: [{ method_id: cash, amount: 11000 }],
    })
    expect(result).toMatchObject({ kind: 'partial', refund: 11000, after_total: 27500 })
    expect((await itemsOf(bill)).map(i => i.voided_qty)).toEqual([0, 1])
  })

  it('penjualan yang belum ada di server ditolak dengan jelas', async () => {
    await expect(
      voidSale(users.cashier, { order_id: randomUUID(), offline: true, expected_refund: 0, refunds: [] }),
    ).rejects.toThrow(/belum ada di server/)
  })
})

describe('void susulan dan hari yang sudah ditutup', () => {
  it('persetujuan yang tidak lagi sah tetap diterima dan ditandai', async () => {
    const bill = await sell({ items: [{ menu_item_id: teh, qty: 1 }], payments: [{ method_id: cash, tendered: 11000 }], expected_total: 11000 })
    const result = await voidSale(users.cashier, {
      bill_id: bill,
      offline: true,
      approval: pin(users.waiter),
      expected_refund: 11000,
      refunds: [{ method_id: cash, amount: 11000 }],
    })
    expect(result).toMatchObject({ approval_issue: true })
    expect((await db.query(`select offline, approval_valid from voids where bill_id = '${bill}'`)).rows[0]).toEqual({ offline: true, approval_valid: false })
  })

  it('setelah hari ditutup: void langsung ditolak, void susulan diterima sebagai data susulan', async () => {
    const bill = await sell({ items: [{ menu_item_id: teh, qty: 1 }], payments: [{ method_id: cash, tendered: 11000 }], expected_total: 11000 })
    const counted = await expectedCash()
    await one(users.cashier, `select close_shift('${token}', jsonb_build_object('id', '${shiftId}', 'counted_cash', ${counted})) as r`)
    await as(users.owner, `select close_business_day('${outlet}')`)
    const base = { bill_id: bill, expected_refund: 11000, refunds: [{ method_id: cash, amount: 11000 }] }
    await expect(voidSale(users.cashier, base)).rejects.toThrow(/sudah ditutup/)
    const result = await voidSale(users.cashier, { ...base, offline: true, shift_id: shiftId })
    expect(result).toMatchObject({ kind: 'full', after_settlement: true })
    expect((await db.query(`select late_data from business_days where outlet_id = '${outlet}'`)).rows[0]).toEqual({ late_data: true })
  })
})
