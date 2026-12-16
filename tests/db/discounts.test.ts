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
let gofood: string
let seq = 0

const rows = async (user: string | null, sql: string) => (await as(user, sql)).rows
const one = async (user: string | null, sql: string) => (await rows(user, sql))[0]!
const q = (value: unknown) => `'${JSON.stringify(value).replace(/'/g, "''")}'::jsonb`

const pin = (approver: string) => ({ by: 'pin', approver_id: approver })
const own = { by: 'own' }
const limit = { by: 'limit' }

async function record(user: string, sale: Record<string, unknown>) {
  const body = {
    id: randomUUID(),
    order_type: 'dine_in',
    ordered_at: new Date().toISOString(),
    receipt_seq: ++seq,
    cashier_id: user,
    ...sale,
  }
  return (await one(user, `select record_sale('${token}', ${q(body)}) as r`)).r as Record<string, unknown>
}

const pay = (tendered: number) => [{ method_id: cash, tendered }]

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
  // HPP manual hanya bisa diisi bila Inventory aktif (Tahap S1).
  await as(users.admin, `select admin_set_product('${business}', 'purchasing_inventory', true, null)`)
  await as(users.manager, `insert into menu_costs (business_id, menu_item_id, cost) values ('${business}', '${teh}', 4000)`)
  // Pajak 10% di luar harga, pembulatan tunai Rp100.
  await as(users.owner, `update charge_settings set tax_enabled = true, tax_bps = 1000 where outlet_id = '${outlet}'`)
  officer = (await one(users.owner, `select id from compliment_types where business_id = '${business}' and name = 'Officer Compliment'`)).id as string
  cash = (await one(users.owner, `select id from payment_methods where business_id = '${business}' and kind = 'cash'`)).id as string
  gofood = (await one(users.owner, `select id from sales_channels where business_id = '${business}' and logo = 'gofood'`)).id as string
  await as(users.owner, `insert into outlet_sales_channels (business_id, outlet_id, channel_id) values ('${business}', '${outlet}', '${gofood}')`)
  await as(users.owner, `update order_type_settings set enabled = true where outlet_id = '${outlet}' and order_type = 'online'`)

  const device = (await one(users.owner, `select add_device('${outlet}', '') as id`)).id as string
  const code = (await db.query<{ code: string }>(`select code from device_pair_codes where device_id = '${device}'`)).rows[0]!.code
  token = ((await one(users.owner, `select claim_device('${code}') as r`)).r as { token: string }).token
  shiftId = ((await one(users.cashier, `select open_shift('${token}', jsonb_build_object('id', gen_random_uuid(), 'opening_cash', 0)) as r`)).r as { shift_id: string }).shift_id
}, 60_000)

afterAll(() => db.close())

describe('jenis compliment dan HPP', () => {
  it('usaha baru punya Officer dan Marketing Compliment; kasir bisa membaca, tidak bisa menambah', async () => {
    expect((await rows(users.cashier, `select name from compliment_types where business_id = '${business}' order by name`)).map(r => r.name)).toEqual([
      'Marketing Compliment',
      'Officer Compliment',
    ])
    await expect(as(users.cashier, `insert into compliment_types (business_id, name) values ('${business}', 'Lain')`)).rejects.toThrow(/row-level security/)
    await as(users.owner, `insert into compliment_types (business_id, name) values ('${business}', 'Ganti Pesanan')`)
  })

  it('HPP hanya terbaca oleh yang berizin ubah menu', async () => {
    expect(await rows(users.cashier, 'select cost from menu_costs')).toEqual([])
    expect(await rows(users.manager, 'select cost from menu_costs')).toEqual([{ cost: 4000 }])
    await expect(as(users.cashier, `insert into menu_costs (business_id, menu_item_id, cost) values ('${business}', '${kopi}', 1)`)).rejects.toThrow(
      /row-level security/,
    )
  })
})

describe('diskon', () => {
  it('kasir tanpa izin: diskon sendiri dan di atas batas ditolak', async () => {
    const sale = (approval: unknown) => ({
      items: [{ menu_item_id: kopi, qty: 2, discount: { mode: 'percent', value: 1000, reason: 'Pelanggan tetap', approval } }],
      payments: pay(50000),
      expected_total: 29700,
    })
    await expect(record(users.cashier, sale(own))).rejects.toThrow(/perlu izin Beri Diskon atau PIN/)
    await expect(record(users.cashier, sale(limit))).rejects.toThrow(/perlu izin Beri Diskon atau PIN/)
    await expect(record(users.cashier, sale(pin(users.waiter)))).rejects.toThrow(/perlu izin Beri Diskon atau PIN/)
    await expect(record(users.cashier, sale(undefined))).rejects.toThrow(/perlu persetujuan/)
  })

  it('dalam batas outlet tanpa persetujuan; di atasnya ditolak', async () => {
    await as(users.owner, `update charge_settings set discount_free_bps = 1000 where outlet_id = '${outlet}'`)
    // 2 x 15.000 = 30.000, diskon 10% = 3.000, pajak 10% dari 27.000 = 2.700.
    const result = await record(users.cashier, {
      items: [{ menu_item_id: kopi, qty: 2, discount: { mode: 'percent', value: 1000, reason: 'Pelanggan tetap', approval: limit } }],
      payments: pay(50000),
      expected_total: 29700,
    })
    expect(result).toMatchObject({ total: 29700, approval_issue: false })
    await expect(
      record(users.cashier, {
        items: [{ menu_item_id: kopi, qty: 2, discount: { mode: 'amount', value: 3001, reason: 'x', approval: limit } }],
        payments: pay(50000),
        expected_total: 29699,
      }),
    ).rejects.toThrow(/perlu izin Beri Diskon atau PIN/)
    await as(users.owner, `update charge_settings set discount_free_bps = 0 where outlet_id = '${outlet}'`)
  })

  it('diskon baris dan pesanan dengan PIN manager: sebelum pajak, tercatat dengan penyetujunya', async () => {
    // Kopi 2 x 15.000 = 30.000 diskon 10% = 3.000; Teh 10.000. Diskon pesanan Rp2.000 dari 37.000.
    // 40.000 - 5.000 = 35.000, pajak 3.500, total 38.500.
    const result = await record(users.cashier, {
      items: [
        { menu_item_id: kopi, qty: 2, discount: { mode: 'percent', value: 1000, reason: 'Kopi tumpah', approval: pin(users.manager) } },
        { menu_item_id: teh, qty: 1 },
      ],
      order_discount: { mode: 'amount', value: 2000, reason: 'Ulang tahun', approval: pin(users.manager) },
      payments: pay(40000),
      expected_total: 38500,
    })
    expect(result).toMatchObject({ total: 38500, change: 1500 })
    expect(await one(users.cashier, `select gross, discount, net, tax, total from bills where order_id = '${result.order_id}'`)).toEqual({
      gross: 40000, discount: 5000, net: 35000, tax: 3500, total: 38500,
    })
    expect(await one(users.cashier, `select order_discount from orders where id = '${result.order_id}'`)).toEqual({ order_discount: 2000 })
    expect(await rows(users.cashier, `select name, discount, unit_cost from order_items where order_id = '${result.order_id}' order by line_no`)).toEqual([
      { name: 'Kopi', discount: 3000, unit_cost: null },
      // Tahap S1: record_sale tidak menyalin HPP manual lagi.
      { name: 'Es Teh', discount: 0, unit_cost: null },
    ])
    // Diskon pesanan dibagi ke baris sebanding nilai setelah diskon baris (27.000 : 10.000), sisa pembulatan ke pecahan terbesar.
    expect(await rows(users.cashier, `select name, order_discount_share from order_items where order_id = '${result.order_id}' order by line_no`)).toEqual([
      { name: 'Kopi', order_discount_share: 1459 },
      { name: 'Es Teh', order_discount_share: 541 },
    ])
    const adjustments = await rows(users.cashier, `select kind, mode, value, amount, reason, given_by, approval, approved_by, approved_by_name,
      order_item_id is null as whole from sale_adjustments where order_id = '${result.order_id}' order by amount desc`)
    expect(adjustments).toEqual([
      { kind: 'discount', mode: 'percent', value: 1000, amount: 3000, reason: 'Kopi tumpah', given_by: users.cashier, approval: 'pin', approved_by: users.manager, approved_by_name: 'Budi Manager', whole: false },
      { kind: 'discount', mode: 'amount', value: 2000, amount: 2000, reason: 'Ulang tahun', given_by: users.cashier, approval: 'pin', approved_by: users.manager, approved_by_name: 'Budi Manager', whole: true },
    ])
  })

  it('kasir yang diberi izin Beri Diskon tidak perlu PIN', async () => {
    await as(users.owner, `select set_member_permission('${business}', '${users.cashier}', 'give_discount', true)`)
    const result = await record(users.cashier, {
      items: [{ menu_item_id: teh, qty: 1 }],
      order_discount: { mode: 'percent', value: 5000, reason: 'Promo', approval: own },
      payments: pay(5500),
      expected_total: 5500,
    })
    expect(result.total).toBe(5500)
    await as(users.owner, `select set_member_permission('${business}', '${users.cashier}', 'give_discount', null)`)
  })

  it('diskon melebihi nilai, alasan kosong, atau total tidak cocok ditolak', async () => {
    const item = (discount: unknown) => ({ items: [{ menu_item_id: teh, qty: 1, discount }], payments: pay(20000), expected_total: 0 })
    await expect(record(users.cashier, item({ mode: 'amount', value: 10001, reason: 'x', approval: pin(users.manager) }))).rejects.toThrow(/Diskon baris 1 tidak sah/)
    await expect(record(users.cashier, item({ mode: 'percent', value: 10001, reason: 'x', approval: pin(users.manager) }))).rejects.toThrow(/Diskon baris 1 tidak sah/)
    await expect(record(users.cashier, item({ mode: 'amount', value: 1000, reason: ' ', approval: pin(users.manager) }))).rejects.toThrow(/Isi alasan diskon/)
    await expect(record(users.cashier, item({ mode: 'amount', value: 1000, reason: 'x', approval: pin(users.manager) }))).rejects.toThrow(/berbeda dengan server/)
  })

  it('pesanan online tidak bisa didiskon', async () => {
    await expect(
      record(users.cashier, {
        order_type: 'online',
        channel_id: gofood,
        channel_order_ref: 'GF-1',
        queue_number: 1,
        items: [{ menu_item_id: teh, qty: 1 }],
        order_discount: { mode: 'amount', value: 1000, reason: 'x', approval: pin(users.manager) },
        expected_total: 0,
      }),
    ).rejects.toThrow(/Pesanan online tidak bisa diberi diskon/)
  })
})

describe('compliment', () => {
  it('baris compliment tidak ditagih, tidak kena pajak, dicatat dengan jenis dan HPP', async () => {
    // Kopi 15.000 + pajak 1.500 = 16.500; 2 Es Teh compliment (HPP 4.000).
    const result = await record(users.cashier, {
      items: [
        { menu_item_id: kopi, qty: 1 },
        { menu_item_id: teh, qty: 2, compliment: { type_id: officer, reason: 'Pemilik', approval: pin(users.manager) } },
      ],
      payments: pay(16500),
      expected_total: 16500,
    })
    expect(await one(users.cashier, `select gross, discount, tax, total from bills where order_id = '${result.order_id}'`)).toEqual({
      gross: 15000, discount: 0, tax: 1500, total: 16500,
    })
    expect(await one(users.cashier, `select kind, amount, cost, compliment_type_name, approved_by_name from sale_adjustments where order_id = '${result.order_id}'`)).toEqual({
      // Tahap S1: HPP manual tidak disalin ke compliment.
      kind: 'compliment', amount: 20000, cost: null, compliment_type_name: 'Officer Compliment', approved_by_name: 'Budi Manager',
    })
    expect(await one(users.cashier, `select compliment from order_items where order_id = '${result.order_id}' and line_no = 2`)).toEqual({ compliment: true })
  })

  it('seluruh pesanan compliment: total Rp0 tanpa pembayaran', async () => {
    const items = [{ menu_item_id: kopi, qty: 1, compliment: { type_id: officer, reason: 'Tamu', approval: pin(users.manager) } }]
    await expect(record(users.cashier, { items, payments: pay(0), expected_total: 0 })).rejects.toThrow(/Total Rp0; jangan isi pembayaran/)
    const result = await record(users.cashier, { items, payments: [], expected_total: 0 })
    expect(result).toMatchObject({ total: 0, change: 0 })
    expect(await rows(users.cashier, `select 1 from payments p join bills b on b.id = p.bill_id where b.order_id = '${result.order_id}'`)).toEqual([])
  })

  it('compliment perlu jenis, alasan, dan izin atau PIN; tidak lewat batas diskon', async () => {
    await as(users.owner, `update charge_settings set discount_free_bps = 10000 where outlet_id = '${outlet}'`)
    const sale = (compliment: unknown) => ({ items: [{ menu_item_id: kopi, qty: 1, compliment }], payments: [], expected_total: 0 })
    await expect(record(users.cashier, sale({ type_id: officer, reason: 'x', approval: limit }))).rejects.toThrow(/perlu izin Beri Compliment atau PIN/)
    await expect(record(users.cashier, sale({ type_id: officer, reason: 'x', approval: own }))).rejects.toThrow(/tidak sah/)
    await expect(record(users.cashier, sale({ type_id: randomUUID(), reason: 'x', approval: pin(users.manager) }))).rejects.toThrow(/Pilih jenis compliment/)
    await expect(record(users.cashier, sale({ type_id: officer, reason: '', approval: pin(users.manager) }))).rejects.toThrow(/Isi alasan compliment/)
    await expect(
      record(users.cashier, {
        items: [{ menu_item_id: kopi, qty: 1, compliment: { type_id: officer, reason: 'x', approval: pin(users.manager) }, discount: { mode: 'amount', value: 1, reason: 'x', approval: pin(users.manager) } }],
        payments: [],
        expected_total: 0,
      }),
    ).rejects.toThrow(/diskon dan compliment sekaligus/)
    await as(users.owner, `update charge_settings set discount_free_bps = 0 where outlet_id = '${outlet}'`)
  })
})

describe('penjualan susulan', () => {
  it('persetujuan yang tidak lagi sah tetap diterima dan ditandai', async () => {
    const result = await record(users.cashier, {
      shift_id: shiftId,
      offline: true,
      items: [{ menu_item_id: kopi, qty: 1, discount: { mode: 'amount', value: 5000, reason: 'Teman', approval: pin(users.waiter) } }],
      payments: pay(11000),
      expected_total: 11000,
      charges: { tax_bps: 1000, tax_included: false, service_bps: 0, service_included: false, service_taxable: true, cash_rounding_step: 100, discount_free_bps: 0 },
    })
    expect(result).toMatchObject({ approval_issue: true, price_mismatch: false })
    expect(await one(users.cashier, `select approval_valid, approved_by from sale_adjustments where order_id = '${result.order_id}'`)).toEqual({
      approval_valid: false, approved_by: users.waiter,
    })
  })

  it('batas diskon dari tablet dipakai, bedanya ditandai selisih', async () => {
    const result = await record(users.cashier, {
      shift_id: shiftId,
      offline: true,
      items: [{ menu_item_id: kopi, qty: 1, discount: { mode: 'percent', value: 2000, reason: 'Promo', approval: limit } }],
      payments: pay(13200),
      expected_total: 13200,
      charges: { tax_bps: 1000, tax_included: false, service_bps: 0, service_included: false, service_taxable: true, cash_rounding_step: 100, discount_free_bps: 2000 },
    })
    expect(result).toMatchObject({ approval_issue: false, price_mismatch: true })
  })
})

describe('data untuk akuntansi', () => {
  let day: string

  it('pajak PB1 bawaan tercatat di kolom PB1; kelompok pendapatan dan perlakuan service disalin ke pesanan', async () => {
    const result = await record(users.cashier, { items: [{ menu_item_id: teh, qty: 1 }], payments: pay(11000), expected_total: 11000 })
    expect(await one(users.cashier, `select tax_type, service_treatment from orders where id = '${result.order_id}'`)).toEqual({
      tax_type: 'pb1',
      service_treatment: 'payable',
    })
    const bill = await one(users.cashier, `select tax, tax_pb1, tax_ppn, business_day_id from bills where order_id = '${result.order_id}'`)
    expect(bill).toMatchObject({ tax: 1000, tax_pb1: 1000, tax_ppn: 0 })
    day = bill.business_day_id as string
    // Kategori dibuat tanpa memilih kelompok: bawaannya Makanan.
    expect(await one(users.cashier, `select revenue_group from order_items where order_id = '${result.order_id}'`)).toEqual({ revenue_group: 'food' })
  })

  it('outlet PPN dan kategori Minuman: pajak di kolom PPN, kelompok baris Minuman; penjualan lama tidak berubah', async () => {
    await as(users.owner, `update charge_settings set tax_type = 'ppn' where outlet_id = '${outlet}'`)
    await as(users.owner, `update menu_categories set revenue_group = 'beverage' where business_id = '${business}'`)
    const result = await record(users.cashier, { items: [{ menu_item_id: teh, qty: 1 }], payments: pay(11000), expected_total: 11000 })
    expect(await one(users.cashier, `select tax_type from orders where id = '${result.order_id}'`)).toEqual({ tax_type: 'ppn' })
    expect(await one(users.cashier, `select tax_pb1, tax_ppn from bills where order_id = '${result.order_id}'`)).toEqual({ tax_pb1: 0, tax_ppn: 1000 })
    expect(await one(users.cashier, `select revenue_group from order_items where order_id = '${result.order_id}'`)).toEqual({ revenue_group: 'beverage' })
    expect((await one(users.cashier, `select count(*)::int as n from order_items where revenue_group = 'food'`)).n).toBeGreaterThan(0)
    await as(users.owner, `update charge_settings set tax_type = 'pb1' where outlet_id = '${outlet}'`)
  })

  it('kelompok dan jenis pajak hanya menerima nilai yang dikenal; kasir tidak bisa mengubah', async () => {
    await expect(as(users.owner, `update menu_categories set revenue_group = 'drinks' where business_id = '${business}'`)).rejects.toThrow(/check constraint/)
    await expect(as(users.owner, `update charge_settings set tax_type = 'vat' where outlet_id = '${outlet}'`)).rejects.toThrow(/check constraint/)
    expect(await rows(users.cashier, `update menu_categories set revenue_group = 'other' where business_id = '${business}' returning id`)).toEqual([])
  })

  it('perlakuan service per usaha: hanya pemilik yang bisa mengubah, pesanan baru ikut', async () => {
    await expect(as(users.cashier, `select set_service_charge_treatment('${business}', 'revenue')`)).rejects.toThrow(/Hanya pemilik/)
    // Manager boleh atur pajak outlet, tapi pencatatan service berlaku untuk seluruh usaha.
    await expect(as(users.manager, `select set_service_charge_treatment('${business}', 'revenue')`)).rejects.toThrow(/Hanya pemilik/)
    await expect(as(users.owner, `select set_service_charge_treatment('${business}', 'tip')`)).rejects.toThrow(/Pilih perlakuan/)
    await as(users.owner, `select set_service_charge_treatment('${business}', 'revenue')`)
    expect(await one(users.owner, `select service_charge_treatment from businesses where id = '${business}'`)).toEqual({ service_charge_treatment: 'revenue' })
    const result = await record(users.cashier, { items: [{ menu_item_id: teh, qty: 1 }], payments: pay(11000), expected_total: 11000 })
    expect(await one(users.cashier, `select service_treatment from orders where id = '${result.order_id}'`)).toEqual({ service_treatment: 'revenue' })
    await as(users.owner, `select set_service_charge_treatment('${business}', 'payable')`)
  })

  it('peringatan HPP: menu aktif tanpa HPP dan menu terjual tanpa HPP di satu hari', async () => {
    expect(await one(users.manager, `select menu_cost_gaps('${business}') as r`)).toEqual({
      r: [{ menu_item_id: kopi, name: 'Kopi', category_name: 'Minuman' }],
    })
    await expect(as(users.cashier, `select menu_cost_gaps('${business}')`)).rejects.toThrow(/izin/)
    const gaps = (await one(users.owner, `select day_cost_gaps('${day}') as r`)).r as { lines: number; lines_without_cost: number; items: { name: string }[] }
    expect(gaps.lines_without_cost).toBeGreaterThan(0)
    // Tahap S1: penjualan baru tanpa HPP manual, jadi semua baris belum punya HPP.
    expect(gaps.lines).toBe(gaps.lines_without_cost)
    expect(gaps.items.map(i => i.name).sort()).toEqual(['Es Teh', 'Kopi'])
    await expect(as(users.waiter, `select day_cost_gaps('${day}')`)).rejects.toThrow(/izin/)
  })
})
