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
let kopi: string
let teh: string
let officer: string
let cash: string
let qris: string
let seq = 0

const rows = async (user: string | null, sql: string) => (await as(user, sql)).rows
const one = async (user: string | null, sql: string) => (await rows(user, sql))[0]!
const q = (value: unknown) => `'${JSON.stringify(value).replace(/'/g, "''")}'::jsonb`
const pin = (approver: string) => ({ by: 'pin', approver_id: approver })

async function sell(sale: Record<string, unknown>) {
  const body = { id: randomUUID(), order_type: 'dine_in', ordered_at: new Date().toISOString(), receipt_seq: ++seq, cashier_id: users.cashier, ...sale }
  await one(users.cashier, `select record_sale('${token}', ${q(body)}) as r`)
  return (await db.query<{ id: string }>(`select id from bills where order_id = '${body.id}'`)).rows[0]!.id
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
  await as(users.manager, `insert into menu_costs (business_id, menu_item_id, cost) values ('${business}', '${teh}', 4000)`)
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

type Totals = { item_sales: number; void_value: number; receipts: number; gross: number; discount: number; net: number; tax: number; total: number; compliment: number; voids: number; refund: number }
type Breakdown = {
  by_method: { name: string; kind: string; amount: number }[]
  by_category: { name: string; qty: number; value: number }[]
  by_order_type: { order_type: string; receipts: number; net: number }[]
  by_channel: { name: string; receipts: number; net: number }[]
  channels_active: boolean
  top_menu: { name: string; qty: number; value: number }[]
  bottom_menu: { name: string; qty: number; value: number }[]
  unsold_count: number
  unsold: string[]
}
type Dash = {
  outlets: number
  current: Totals
  previous: Totals
  previous_until: string | null
  unsettled: { days: number; receipts: number }
  breakdown: Breakdown
  by_day: { date: string; net: number; receipts: number }[]
  by_hour: { hour: number; net: number }[]
}

const today = async () => (await db.query<{ d: string }>(`select business_date::text as d from business_days limit 1`)).rows[0]!.d
const dash = async (user: string, outletId: string | null, from: string, to: string) =>
  (await one(user, `select sales_dashboard('${business}', ${outletId ? `'${outletId}'` : 'null'}, '${from}', '${to}') as r`)).r as Dash

describe('ringkasan penjualan', () => {
  it('angka utama sesudah void, sama dengan Settlement', async () => {
    const d = await today()
    const r = await dash(users.owner, null, d, d)
    // Kopi 2 (30.000 + pajak 3.000) dan Kopi 1 (15.000 + 1.500); Es Teh yang di-void menjadi nol.
    expect(r.current).toMatchObject({ receipts: 2, gross: 45000, discount: 0, net: 45000, tax: 4500, total: 49500, compliment: 10000, voids: 1, refund: 11000 })
    // Item Sales 55.000 (Kopi 3 + Es Teh 1; compliment tidak dihitung), Void 10.000 (Es Teh, harga menu).
    // Item Sales − Diskon − Void = 45.000; pajak 10% di luar harga menambah 4.500 menjadi Revenue Gross 49.500.
    expect(r.current).toMatchObject({ item_sales: 55000, void_value: 10000 })
    expect(r.current.item_sales - r.current.void_value).toBe(r.current.gross)
    expect(r.outlets).toBe(1)
    expect(r.previous).toMatchObject({ receipts: 0, net: 0 })
    const settled = (await db.query<{ s: Record<string, number> }>(`select app.day_summary(id) as s from business_days limit 1`)).rows[0]!.s
    expect(r.current.net).toBe(settled.net)
    expect(r.current.total).toBe(settled.total)
  })

  it('per hari mengisi tanggal kosong; per jam 24 baris', async () => {
    const d = await today()
    const from = (await db.query<{ d: string }>(`select ('${d}'::date - 2)::text as d`)).rows[0]!.d
    const r = await dash(users.owner, outlet, from, d)
    expect(r.by_day.map(x => x.net)).toEqual([0, 0, 45000])
    expect(r.by_day.at(-1)!.receipts).toBe(2)
    expect(r.by_day.at(-1)!.date.slice(0, 10)).toBe(d)
    expect(r.by_hour).toHaveLength(24)
    expect(r.by_hour.reduce((s, h) => s + h.net, 0)).toBe(45000)
  })

  it('ringkasan lengkap untuk pemilik dan manager; kasir, pelayan, dan usaha lain ditolak', async () => {
    const d = await today()
    expect((await dash(users.manager, null, d, d)).current.net).toBe(45000)
    await expect(dash(users.cashier, null, d, d)).rejects.toThrow(/tidak punya izin Lihat Ringkasan Lengkap/)
    await expect(dash(users.waiter, null, d, d)).rejects.toThrow(/tidak punya izin Lihat Ringkasan Lengkap/)
    await expect(dash(users.otherOwner, null, d, d)).rejects.toThrow(/tidak punya izin Lihat Ringkasan Lengkap/)
    await expect(dash(users.otherOwner, outlet, d, d)).rejects.toThrow(/tidak punya izin/)
  })

  it('kasir mendapat ringkasan jumlah hari ini tanpa rupiah', async () => {
    const r = (await one(users.cashier, `select sales_count_summary('${business}', '${outlet}') as r`)).r as Record<string, unknown>
    expect(Object.keys(r).sort()).toEqual(['date', 'items', 'receipts', 'top_menu', 'voids'])
    expect(r.date).toBe(await today())
    // Kopi 2 dan Kopi 1 terjual, Es Teh compliment 1 (tetap porsi), Es Teh yang di-void tidak dihitung.
    expect(r).toMatchObject({ receipts: 2, voids: 1 })
    const top = r.top_menu as { name: string; qty: number }[]
    expect(top[0]).toEqual({ name: 'Kopi', qty: 3 })
    expect(top.every(m => Object.keys(m).sort().join() === 'name,qty')).toBe(true)
    expect(r.items).toBe(top.reduce((s, m) => s + m.qty, 0))
  })

  it('ringkasan jumlah: pelayan, outlet lain, dan usaha lain ditolak', async () => {
    const call = (user: string, b: string, o: string | null) =>
      one(user, `select sales_count_summary('${b}', ${o ? `'${o}'` : 'null'}) as r`)
    await expect(call(users.waiter, business, outlet)).rejects.toThrow(/tidak punya izin Lihat Penjualan/)
    await expect(call(users.cashier, business, null)).rejects.toThrow(/tidak punya akses/)
    await expect(call(users.otherOwner, business, outlet)).rejects.toThrow(/tidak punya izin/)
    const otherOutlet = (await db.query<{ id: string }>(`select id from outlets where business_id <> '${business}' limit 1`)).rows[0]!.id
    await expect(call(users.cashier, business, otherOutlet)).rejects.toThrow(/tidak punya akses/)
  })

  it('rincian metode bayar, kategori, jenis pesanan; kanal hanya bila aktif', async () => {
    const d = await today()
    const b = (await dash(users.owner, null, d, d)).breakdown
    // Tunai 13.000 + 11.000 + 16.500, dikurangi refund 11.000; total sama dengan Total penjualan.
    expect(b.by_method.map(m => [m.kind, m.amount])).toEqual([
      ['cash', 29500],
      ['qris', 20000],
    ])
    // Kopi 3 + Es Teh compliment 1 (bernilai nol); Es Teh yang di-void tidak dihitung.
    expect(b.by_category).toEqual([{ name: 'Minuman', qty: 4, value: 45000 }])
    expect(b.by_order_type).toEqual([{ order_type: 'dine_in', receipts: 2, net: 45000 }])
    expect(b.by_channel).toEqual([])
    expect(b.channels_active).toBe(false)

    // Pesanan Online aktif dan satu kanal dipasang di outlet: rincian kanal ditampilkan.
    const channel = (await db.query<{ id: string }>(`select id from sales_channels where business_id = '${business}' limit 1`)).rows[0]!.id
    await db.query(`insert into outlet_sales_channels (business_id, outlet_id, channel_id) values ('${business}', '${outlet}', '${channel}') on conflict do nothing`)
    await db.query(`update order_type_settings set enabled = true where outlet_id = '${outlet}' and order_type = 'online'`)
    expect((await dash(users.owner, null, d, d)).breakdown.channels_active).toBe(true)
    await db.query(`update order_type_settings set enabled = false where outlet_id = '${outlet}' and order_type = 'online'`)
  })

  it('struk belum Settlement ditandai; Hari Ini dibanding kemarin sampai jam yang sama', async () => {
    const d = await today()
    const r = await dash(users.owner, null, d, d)
    expect(r.unsettled).toEqual({ days: 1, receipts: 2 })
    const jakarta = (await db.query<{ d: string }>(`select (now() at time zone 'Asia/Jakarta')::date::text as d`)).rows[0]!.d
    if (d === jakarta) expect(r.previous_until).not.toBeNull()
    const from = (await db.query<{ d: string }>(`select ('${d}'::date - 1)::text as d`)).rows[0]!.d
    expect((await dash(users.owner, null, from, d)).previous_until).toBeNull()

    // Batas waktu: struk yang dibayar sesudah batas tidak dihitung.
    const totals = async (until: string) =>
      (await db.query<{ n: number }>(`select (app.dashboard_totals(array['${outlet}']::uuid[], '${d}', '${d}', ${until}) ->> 'receipts')::int as n`)).rows[0]!.n
    expect(await totals(`now() - interval '1 hour'`)).toBe(0)
    expect(await totals(`now()`)).toBe(2)
  })

  it('menu terlaris, paling sedikit terjual, dan tidak terjual', async () => {
    const d = await today()
    const b = (await dash(users.owner, null, d, d)).breakdown
    // Kopi 3 porsi; Es Teh 1 porsi compliment (nilai nol). Yang di-void tidak dihitung.
    expect(b.top_menu).toEqual([
      { name: 'Kopi', qty: 3, value: 45000 },
      { name: 'Es Teh', qty: 1, value: 0 },
    ])
    // Hanya dua menu terjual: semuanya masuk lima teratas.
    expect(b.bottom_menu).toEqual([])
    // Menu baru dengan harga di outlet tetapi belum terjual.
    const roti = (await one(users.owner, `insert into menu_items (business_id, category_id, name, price) select '${business}', category_id, 'Roti Bakar', 20000 from menu_items where id = '${kopi}' returning id`)).id as string
    const after = (await dash(users.owner, null, d, d)).breakdown
    expect(after.unsold).toContain('Roti Bakar')
    expect(after.unsold_count).toBeGreaterThanOrEqual(1)
    await db.query(`update menu_items set active = false where id = '${roti}'`)
    expect((await dash(users.owner, null, d, d)).breakdown.unsold).not.toContain('Roti Bakar')
  })

  it('rentang tidak valid ditolak', async () => {
    await expect(dash(users.owner, null, '2026-12-09', '2026-12-01')).rejects.toThrow(/Rentang tanggal tidak valid/)
    await expect(dash(users.owner, null, '2025-01-01', '2026-12-01')).rejects.toThrow(/paling lama satu tahun/)
  })

  it('fungsi pembantu tidak bisa dipanggil langsung', async () => {
    await expect(as(users.owner, `select app.dashboard_totals(array['${outlet}']::uuid[], current_date, current_date)`)).rejects.toThrow(/permission denied/)
  })
})

describe('laporan', () => {
  const report = async (user: string, kind: string, from: string, to: string, outletId: string | null = null) =>
    (await one(user, `select sales_report('${business}', ${outletId ? `'${outletId}'` : 'null'}, '${from}', '${to}', '${kind}') as r`)).r as Record<string, unknown>

  it('harian: satu baris per tanggal, sama dengan Ringkasan, belum Settlement ditandai', async () => {
    const d = await today()
    const r = await report(users.owner, 'harian', d, d)
    const days = r.days as (Totals & { date: string; settled: boolean })[]
    expect(days).toHaveLength(1)
    const totals = (await dash(users.owner, null, d, d)).current
    expect(days[0]).toMatchObject({ date: d, settled: false, receipts: totals.receipts, net: totals.net, total: totals.total, item_sales: totals.item_sales })
    expect((await report(users.owner, 'harian', '2020-01-01', '2020-01-31')).days).toEqual([])
  })

  it('menu: porsi, compliment, dan nilai per menu; pilihan tambahan terpisah', async () => {
    const d = await today()
    const r = await report(users.owner, 'menu', d, d)
    const menu = r.menu as { name: string; qty: number; compliment_qty: number; value: number; category: string }[]
    expect(menu.find(m => m.name === 'Kopi')).toMatchObject({ category: 'Minuman', qty: 3, compliment_qty: 0, value: 45000 })
    expect(menu.find(m => m.name === 'Es Teh')).toMatchObject({ qty: 0, compliment_qty: 1, value: 0 })
    expect(r.modifiers).toEqual([])
  })

  it('metode bayar per tanggal dikurangi refund, sama dengan rincian Ringkasan', async () => {
    const d = await today()
    const methods = (await report(users.owner, 'metode', d, d)).methods as { date: string; kind: string; amount: number }[]
    const byMethod = (await dash(users.owner, null, d, d)).breakdown.by_method
    expect(methods.map(m => [m.kind, m.amount]).sort()).toEqual(byMethod.map(m => [m.kind, m.amount]).sort())
  })

  it('diskon & void per orang: pemberi dan penyetuju PIN', async () => {
    const d = await today()
    await db.query(`update profiles set full_name = 'Kasir Uji' where user_id = '${users.cashier}'`)
    await db.query(`update profiles set full_name = 'Manager Uji' where user_id = '${users.manager}'`)
    const r = await report(users.owner, 'staf', d, d)
    const people = r.people as Record<string, unknown>[]
    // Es Teh compliment (10.000) dan void Es Teh 11.000 (termasuk pajak), keduanya oleh kasir.
    expect(people).toEqual([
      { name: 'Kasir Uji', discounts: 0, discount_amount: 0, compliments: 1, compliment_amount: 10000, voids: 1, void_amount: 11000, refund: 11000 },
    ])
    expect(r.approvers).toEqual([{ name: 'Manager Uji', discounts: 0, compliments: 1, voids: 1 }])
  })

  it('pajak & service per bulan dan outlet, sama dengan Ringkasan', async () => {
    const d = await today()
    const totals = (await dash(users.owner, null, d, d)).current
    expect((await report(users.owner, 'pajak', d, d)).months).toEqual([
      // Semua struk berpajak 10% tanpa service: DPP = Revenue Net.
      { month: d.slice(0, 7), outlet: 'U1', receipts: totals.receipts, net: totals.net, service: 0, dpp: totals.net, tax: totals.tax, total: totals.total },
    ])
  })

  it('DPP pajak hanya dari struk yang dikenai pajak', async () => {
    const d = await today()
    // Tandai pesanan Kopi 16.500 seolah tanpa pajak (tarif 0): Revenue Net 15.000 keluar dari DPP.
    const order = (await db.query<{ id: string }>(`select o.id from orders o join bills b on b.order_id = o.id where b.total = 16500`)).rows[0]!.id
    await db.exec(`update orders set tax_bps = 0 where id = '${order}'`)
    try {
      const [m] = (await report(users.owner, 'pajak', d, d)).months as { net: number; dpp: number }[]
      expect(m!.dpp).toBe(m!.net - 15000)
    } finally {
      await db.exec(`update orders set tax_bps = 1000 where id = '${order}'`)
    }
  })

  it('perbandingan outlet: angka utama per outlet', async () => {
    const d = await today()
    const totals = (await dash(users.owner, null, d, d)).current
    const byOutlet = (await report(users.owner, 'outlet', d, d)).by_outlet as (Totals & { code: string; name: string })[]
    expect(byOutlet).toHaveLength(1)
    expect(byOutlet[0]).toMatchObject({ code: 'U1', name: 'Pusat', receipts: totals.receipts, net: totals.net, refund: totals.refund })
  })

  it('selisih kas per shift: kosong sebelum ditutup, lalu dihitung − seharusnya', async () => {
    const d = await today()
    type Shift = { number: number; opening_cash: number; expected_cash: number | null; counted_cash: number | null; difference: number | null; closed_by: string | null }
    const before = (await report(users.owner, 'kas', d, d)).shifts as Shift[]
    expect(before).toHaveLength(1)
    expect(before[0]).toMatchObject({ opening_cash: 100000, expected_cash: null, difference: null })
    // Seharusnya 100.000 + 13.000 + 11.000 − 11.000 (refund) + 16.500 = 129.500; dihitung 129.000.
    await one(users.cashier, `select close_shift('${token}', jsonb_build_object('id', '${shiftId}', 'counted_cash', 129000)) as r`)
    const after = (await report(users.owner, 'kas', d, d)).shifts as Shift[]
    expect(after[0]).toMatchObject({ expected_cash: 129500, counted_cash: 129000, difference: -500, closed_by: 'Kasir Uji' })
  })

  it('izin sama dengan Ringkasan lengkap; jenis laporan tidak dikenal ditolak', async () => {
    const d = await today()
    expect((await report(users.manager, 'harian', d, d)).days).toBeDefined()
    await expect(report(users.cashier, 'harian', d, d)).rejects.toThrow(/izin Lihat Ringkasan Lengkap/)
    await expect(report(users.waiter, 'harian', d, d)).rejects.toThrow(/izin Lihat Ringkasan Lengkap/)
    await expect(report(users.otherOwner, 'harian', d, d)).rejects.toThrow(/izin Lihat Ringkasan Lengkap/)
    await expect(report(users.owner, 'stok', d, d)).rejects.toThrow(/tidak dikenal/)
    await expect(report(users.owner, 'harian', d, '2020-01-01')).rejects.toThrow(/tidak valid/)
  })
})
