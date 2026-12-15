import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createDatabase, id } from './harness'

// Tahap C1: pax, identitas pelanggan, MDR perkiraan dan Sales Collect, foto serah terima uang.
let db: Awaited<ReturnType<typeof createDatabase>>['db']
let as: Awaited<ReturnType<typeof createDatabase>>['as']

const users = { admin: id(1), owner: id(2), manager: id(3), cashier: id(4), otherOwner: id(6) }
let business: string
let outlet: string
let token: string
let shiftId: string
let kopi: string
let teh: string
let cash: string
let qris: string
let seq = 0

const rows = async (user: string | null, sql: string) => (await as(user, sql)).rows
const one = async (user: string | null, sql: string) => (await rows(user, sql))[0]!
const q = (value: unknown) => `'${JSON.stringify(value).replace(/'/g, "''")}'::jsonb`

function saleBody(sale: Record<string, unknown>) {
  return { id: randomUUID(), order_type: 'dine_in', ordered_at: new Date().toISOString(), receipt_seq: ++seq, cashier_id: users.cashier, ...sale }
}
async function sell(sale: Record<string, unknown>) {
  const body = saleBody(sale)
  await one(users.cashier, `select record_sale('${token}', ${q(body)}) as r`)
  return body.id as string
}
const order = async (orderId: string) =>
  (await db.query<{ pax: number | null; pic_name: string | null; customer_phone: string | null; identity_refused: boolean }>(
    `select pax, pic_name, customer_phone, identity_refused from orders where id = '${orderId}'`,
  )).rows[0]!

const orders: Record<string, string> = {}

beforeAll(async () => {
  ;({ db, as } = await createDatabase())
  await db.exec(`
    insert into auth.users (id, email, email_confirmed_at) values
      ('${users.admin}', 'admin@uji.test', now()),
      ('${users.owner}', 'pemilik@uji.test', now()),
      ('${users.manager}', 'manager@uji.test', now()),
      ('${users.cashier}', 'kasir@uji.test', now()),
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
  ] as const) {
    await as(users.owner, `select invite_member('${business}', '${email}', '${role}', array['${outlet}']::uuid[])`)
    await as(user, `select accept_invitation('${(await one(user, 'select id from my_invitations()')).id}')`)
  }
  const minuman = (await one(users.owner, `insert into menu_categories (business_id, name) values ('${business}', 'Minuman') returning id`)).id
  kopi = (await one(users.owner, `insert into menu_items (business_id, category_id, name, price) values ('${business}', '${minuman}', 'Kopi', 15000) returning id`)).id as string
  teh = (await one(users.owner, `insert into menu_items (business_id, category_id, name, price) values ('${business}', '${minuman}', 'Es Teh', 10000) returning id`)).id as string
  // Pajak 10% di luar harga.
  await as(users.owner, `update charge_settings set tax_enabled = true, tax_bps = 1000 where outlet_id = '${outlet}'`)
  cash = (await one(users.owner, `select id from payment_methods where business_id = '${business}' and kind = 'cash'`)).id as string
  qris = (await one(users.owner, `select id from payment_methods where business_id = '${business}' and kind = 'qris' order by name limit 1`)).id as string
  await as(users.owner, `insert into outlet_payment_methods (business_id, outlet_id, method_id) values ('${business}', '${outlet}', '${qris}') on conflict do nothing`)
  // MDR QRIS 0,7%.
  await as(users.owner, `update payment_methods set mdr_estimate_pct = 0.7 where id = '${qris}'`)

  const device = (await one(users.owner, `select add_device('${outlet}', '') as id`)).id as string
  const code = (await db.query<{ code: string }>(`select code from device_pair_codes where device_id = '${device}'`)).rows[0]!.code
  token = ((await one(users.owner, `select claim_device('${code}') as r`)).r as { token: string }).token
  shiftId = ((await one(users.cashier, `select open_shift('${token}', jsonb_build_object('id', gen_random_uuid(), 'opening_cash', 100000)) as r`)).r as { shift_id: string }).shift_id

  // A: makan di tempat 3 orang, Kopi 2 = 33.000 QRIS, pelanggan Budi.
  orders.a = await sell({ items: [{ menu_item_id: kopi, qty: 2 }], payments: [{ method_id: qris, amount: 33000 }], expected_total: 33000, pax: 3, pic_name: ' Budi ', customer_phone: '0812-3456-7890' })
  // B: bawa pulang, pax dikirim 5 tetap dihitung 1; pelanggan menolak (0).
  orders.b = await sell({ order_type: 'takeaway', queue_number: 1, items: [{ menu_item_id: teh, qty: 1 }], payments: [{ method_id: cash, tendered: 11000 }], expected_total: 11000, pax: 5, customer_phone: '0' })
  // C: perangkat lama, tanpa field baru.
  orders.c = await sell({ items: [{ menu_item_id: kopi, qty: 1 }], payments: [{ method_id: cash, tendered: 16500 }], expected_total: 16500 })
  // D: pax tidak sah diabaikan (penjualan tetap diterima); nomor sama dengan A dalam bentuk lain.
  orders.d = await sell({ items: [{ menu_item_id: kopi, qty: 1 }], payments: [{ method_id: qris, amount: 16500 }], expected_total: 16500, pax: 0, pic_name: 'Budi S', customer_phone: '+62 812 3456 7890' })
}, 60_000)

afterAll(() => db.close())

describe('pax dan identitas pelanggan', () => {
  it('pax: makan di tempat dari kiriman, bawa pulang 1, perangkat lama dan angka tidak sah kosong', async () => {
    expect((await order(orders.a!)).pax).toBe(3)
    expect((await order(orders.b!)).pax).toBe(1)
    expect((await order(orders.c!)).pax).toBeNull()
    expect((await order(orders.d!)).pax).toBeNull()
  })

  it('nomor dinormalkan ke 62..., 0 berarti menolak', async () => {
    expect(await order(orders.a!)).toMatchObject({ pic_name: 'Budi', customer_phone: '6281234567890', identity_refused: false })
    expect(await order(orders.b!)).toMatchObject({ customer_phone: null, identity_refused: true })
    expect(await order(orders.c!)).toMatchObject({ pic_name: null, customer_phone: null, identity_refused: false })
  })

  it('pelanggan dicatat sekali per nomor; nama terakhir dipakai, kunjungan pertama tetap', async () => {
    const list = await db.query<{ phone: string; name: string; first_order_id: string }>(`select phone, name, first_order_id from customers where business_id = '${business}'`)
    expect(list.rows).toEqual([{ phone: '6281234567890', name: 'Budi S', first_order_id: orders.a }])
  })

  it('kiriman ulang tidak mengubah apa pun', async () => {
    const body = saleBody({ items: [{ menu_item_id: teh, qty: 1 }], payments: [{ method_id: cash, tendered: 11000 }], expected_total: 11000, pax: 2, customer_phone: '081299990000' })
    await one(users.cashier, `select record_sale('${token}', ${q(body)}) as r`)
    await one(users.cashier, `select record_sale('${token}', ${q({ ...body, pax: 9, customer_phone: '081288880000' })}) as r`)
    expect(await order(body.id)).toMatchObject({ pax: 2, customer_phone: '6281299990000' })
    expect((await db.query(`select 1 from customers where phone = '6281288880000'`)).rows).toHaveLength(0)
  })

  it('daftar pelanggan hanya untuk pemilik dan manager', async () => {
    expect(await rows(users.owner, `select phone from customers`)).toHaveLength(2)
    expect(await rows(users.manager, `select phone from customers`)).toHaveLength(2)
    expect(await rows(users.cashier, `select phone from customers`)).toHaveLength(0)
    expect(await rows(users.otherOwner, `select phone from customers`)).toHaveLength(0)
    await expect(as(users.owner, `insert into customers (business_id, phone, first_order_id, first_seen_at, last_seen_at) values ('${business}', '6281111111', '${orders.a}', now(), now())`)).rejects.toThrow(/permission denied/)
  })

  it('aturan identitas: pemilik boleh mengubah, manager dan usaha lain ditolak', async () => {
    await as(users.owner, `select set_customer_identity_mode('${business}', 'required')`)
    expect((await one(users.cashier, `select customer_identity_mode from businesses where id = '${business}'`)).customer_identity_mode).toBe('required')
    await expect(as(users.manager, `select set_customer_identity_mode('${business}', 'off')`)).rejects.toThrow(/izin/)
    await expect(as(users.otherOwner, `select set_customer_identity_mode('${business}', 'off')`)).rejects.toThrow(/izin/)
    await expect(as(users.owner, `select set_customer_identity_mode('${business}', 'kadang')`)).rejects.toThrow(/tidak dikenal/)
  })
})

describe('MDR perkiraan dan Sales Collect', () => {
  it('MDR tunai selalu nol', async () => {
    await expect(as(users.owner, `update payment_methods set mdr_estimate_pct = 1 where id = '${cash}'`)).rejects.toThrow(/payment_methods_cash_no_mdr/)
  })

  it('laporan Sales Collect: rumus dari keputusan-alur, belum Settlement', async () => {
    const d = (await db.query<{ d: string }>(`select business_date::text as d from business_days limit 1`)).rows[0]!.d
    const r = (await one(users.owner, `select sales_report('${business}', null, '${d}', '${d}', 'collect') as r`)).r as { collect: Record<string, unknown>[] }
    // Item Sales 80.000 + pajak di luar harga 8.000 = Gross Sales 88.000. MDR QRIS 0,7% x 49.500 = 347
    // (dibulatkan). Pax: 3 + 1 + 2; dua penjualan tanpa pax tidak dihitung.
    expect(r.collect).toEqual([
      expect.objectContaining({
        date: d, outlet: 'U1', status: 'belum',
        gross_sales: 88000, discounts: 0, voids: 0, mdr_estimate: 347, sales_collect: 87653,
        tax: 8000, service: 0, revenue: 79653, transactions: 5, pax: 6, pax_transactions: 3,
      }),
    ])
    await expect(as(users.cashier, `select sales_report('${business}', null, '${d}', '${d}', 'collect')`)).rejects.toThrow(/Lihat Ringkasan Lengkap/)
  })

  it('Sales Collect untuk Rata-rata per Pax hanya dari transaksi yang pax-nya tercatat', async () => {
    const d = (await db.query<{ d: string }>(`select business_date::text as d from business_days limit 1`)).rows[0]!.d
    const r = (await one(users.owner, `select sales_report('${business}', null, '${d}', '${d}', 'collect') as r`)).r as { collect: Record<string, unknown>[] }
    // A 33.000 − MDR 231 (0,7%), B 11.000 tunai, kiriman ulang 11.000 tunai. C dan D (tanpa pax) tidak ikut.
    expect(r.collect[0]).toMatchObject({ sales_collect: 87653, pax: 6, pax_transactions: 3, pax_sales_collect: 54769 })
  })

  it('bila semua transaksi punya pax, Sales Collect-nya sama dengan Sales Collect harian', async () => {
    // Fungsi app tidak bisa dipanggil pengguna; dicek langsung, perubahan dibatalkan.
    const ids = (await db.query<{ id: string }>(`select id from orders where pax is null`)).rows.map(r => r.id)
    await db.query(`begin`)
    try {
      await db.query(`update orders set pax = 1 where id = any($1::uuid[])`, [ids])
      const r = (await db.query<{ r: Record<string, number> }>(`select app.sales_collect(array['${outlet}']::uuid[], current_date - 30, current_date + 30) as r`)).rows[0]!.r
      expect(r.pax_transactions).toBe(r.transactions)
      expect(r.pax_sales_collect).toBe(r.sales_collect)
    } finally {
      await db.query(`rollback`)
    }
  })
})

describe('foto serah terima dan Settlement', () => {
  const day = async () => (await db.query<{ id: string }>(`select id from business_days where outlet_id = '${outlet}'`)).rows[0]!.id
  const photo = async (dayId: string, version = 1) => `${business}/${outlet}/${dayId}/${version}.jpg`

  it('unggah hanya ke path hari bisnis yang ada, oleh yang boleh Settlement', async () => {
    const d = await day()
    await expect(as(users.otherOwner, `insert into storage.objects (bucket_id, name) values ('settlement-handover', '${await photo(d)}')`)).rejects.toThrow(/row-level security/)
    await expect(as(users.owner, `insert into storage.objects (bucket_id, name) values ('settlement-handover', '${business}/${outlet}/${randomUUID()}/1.jpg')`)).rejects.toThrow(/row-level security/)
    await expect(as(users.owner, `insert into storage.objects (bucket_id, name) values ('settlement-handover', '${business}/${outlet}/${d}/x.png')`)).rejects.toThrow(/row-level security/)
  })

  it('mode Wajib menahan Settlement sampai foto versi ini ada; ringkasan menyimpan Sales Collect', async () => {
    const d = await day()
    // Kas seharusnya 100.000 + 11.000 + 16.500 + 11.000 = 138.500.
    await one(users.cashier, `select close_shift('${token}', jsonb_build_object('id', '${shiftId}', 'counted_cash', 138500)) as r`)
    await as(users.owner, `update outlets set handover_photo = 'required' where id = '${outlet}'`)
    await expect(as(users.manager, `select settle_day('${d}', null, true)`)).rejects.toThrow(/foto serah terima/)
    await as(users.manager, `insert into storage.objects (bucket_id, name) values ('settlement-handover', '${await photo(d)}')`)
    const r = (await one(users.manager, `select settle_day('${d}', null, true) as r`)).r as { version: number; handover_photo_path: string; summary: Record<string, unknown> }
    expect(r.version).toBe(1)
    expect(r.handover_photo_path).toBe(await photo(d))
    expect(r.summary.sales_collect_status).toBe('sementara')
    expect(r.summary.sales_collect).toMatchObject({ gross_sales: 88000, mdr_estimate: 347, sales_collect: 87653, revenue: 79653, transactions: 5, pax: 6 })
    // Ringkasan lama tidak berubah.
    expect(r.summary).toMatchObject({ total: 88000, tax: 8000 })
    const s = (await db.query<{ handover_photo_path: string; sales_collect_status: string }>(`select handover_photo_path, sales_collect_status from settlements where business_day_id = '${d}'`)).rows[0]!
    expect(s).toEqual({ handover_photo_path: await photo(d), sales_collect_status: 'sementara' })
    // Pemilik dan manager bisa melihat fotonya; usaha lain tidak.
    expect(await rows(users.owner, `select name from storage.objects where bucket_id = 'settlement-handover'`)).toHaveLength(1)
    expect(await rows(users.otherOwner, `select name from storage.objects where bucket_id = 'settlement-handover'`)).toHaveLength(0)
    const report = (await one(users.owner, `select sales_report('${business}', null, current_date - 1, current_date + 1, 'collect') as r`)).r as { collect: { status: string }[] }
    expect(report.collect[0]!.status).toBe('sementara')
  })

  it('fungsi lama tidak bisa dipanggil langsung', async () => {
    await expect(as(users.owner, `select app.record_sale_core('${token}', '{}'::jsonb)`)).rejects.toThrow(/permission denied/)
    await expect(as(users.owner, `select app.settle_day_core('${randomUUID()}', null, true)`)).rejects.toThrow(/permission denied/)
    await expect(as(users.owner, `select app.sales_collect(array['${outlet}']::uuid[], current_date, current_date)`)).rejects.toThrow(/permission denied/)
  })
})
