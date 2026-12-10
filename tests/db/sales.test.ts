import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { calculateTotals } from '../../src/domain/bill'
import { channelPrice } from '../../src/lib/channels'
import { toChargeSettings, type ChargeRow } from '../../src/lib/charges'
import { createDatabase, id } from './harness'

let db: Awaited<ReturnType<typeof createDatabase>>['db']
let as: Awaited<ReturnType<typeof createDatabase>>['as']

const users = { admin: id(1), owner: id(2), cashier: id(3), waiter: id(4), otherOwner: id(5) }
let business: string
let outlet: string
let token: string
let teh: string
let kopi: string
let kue: string
let gula: { normal: string; less: string }
let topping: string
let gofood: string
const method: Record<string, string> = {}
let seq = 0
let queue = 0

const rows = async (user: string | null, sql: string) => (await as(user, sql)).rows
const one = async (user: string | null, sql: string) => (await rows(user, sql))[0]!
const q = (value: unknown) => `'${JSON.stringify(value).replace(/'/g, "''")}'::jsonb`

interface Line {
  menu_item_id: string
  qty: number
  modifiers?: string[]
  note?: string
}

interface Sale {
  id?: string
  order_type?: string
  items: Line[]
  payments?: { method_id: string; amount?: number; tendered?: number }[]
  expected_total: number
  channel_id?: string
  channel_order_ref?: string
  queue_number?: number
  receipt_seq?: number
  ordered_at?: string
}

async function record(user: string, sale: Sale, deviceToken = token) {
  const body = {
    id: sale.id ?? randomUUID(),
    order_type: sale.order_type ?? 'dine_in',
    ordered_at: sale.ordered_at ?? new Date().toISOString(),
    receipt_seq: sale.receipt_seq ?? ++seq,
    ...sale,
  }
  return (await one(user, `select record_sale('${deviceToken}', ${q(body)}) as r`)).r as Record<string, unknown>
}

async function chargeRow(): Promise<ChargeRow> {
  return (await db.query<ChargeRow>(`select * from charge_settings where outlet_id = '${outlet}'`)).rows[0]!
}

beforeAll(async () => {
  ;({ db, as } = await createDatabase())
  await db.exec(`
    insert into auth.users (id, email, email_confirmed_at) values
      ('${users.admin}', 'admin@uji.test', now()),
      ('${users.owner}', 'pemilik@uji.test', now()),
      ('${users.cashier}', 'kasir@uji.test', now()),
      ('${users.waiter}', 'pelayan@uji.test', now()),
      ('${users.otherOwner}', 'lain@uji.test', now());
    insert into app.platform_admins values ('${users.admin}');
  `)
  business = (await one(users.admin, `select create_business('Usaha Uji', 'Pusat', 'U1', 'Asia/Jakarta', 'pemilik@uji.test') as id`)).id as string
  await one(users.admin, `select create_business('Usaha Lain', 'Pusat', 'L1', 'Asia/Jakarta', 'lain@uji.test') as id`)
  for (const user of [users.owner, users.otherOwner]) {
    const invitation = await one(user, 'select id from my_invitations()')
    await as(user, `select accept_invitation('${invitation.id}')`)
  }
  outlet = (await db.query<{ id: string }>(`select id from outlets where business_id = '${business}'`)).rows[0]!.id
  for (const [user, email, role] of [[users.cashier, 'kasir@uji.test', 'cashier'], [users.waiter, 'pelayan@uji.test', 'waiter']] as const) {
    await as(users.owner, `select invite_member('${business}', '${email}', '${role}', array['${outlet}']::uuid[])`)
    const invitation = await one(user, 'select id from my_invitations()')
    await as(user, `select accept_invitation('${invitation.id}')`)
  }

  // Menu: Es Teh 8.000 (outlet 10.000), Kopi 15.000, Kue 12.000 (tidak dijual di outlet).
  const minuman = (await one(users.owner, `insert into menu_categories (business_id, name) values ('${business}', 'Minuman') returning id`)).id
  teh = (await one(users.owner, `insert into menu_items (business_id, category_id, name, price) values ('${business}', '${minuman}', 'Es Teh', 8000) returning id`)).id as string
  kopi = (await one(users.owner, `insert into menu_items (business_id, category_id, name, price) values ('${business}', '${minuman}', 'Kopi', 15000) returning id`)).id as string
  kue = (await one(users.owner, `insert into menu_items (business_id, category_id, name, price) values ('${business}', '${minuman}', 'Kue', 12000) returning id`)).id as string
  await as(users.owner, `insert into outlet_menu_items (business_id, outlet_id, menu_item_id, price, available) values
    ('${business}', '${outlet}', '${teh}', 10000, true), ('${business}', '${outlet}', '${kue}', null, false)`)
  // Gula wajib pilih satu; Topping boleh kosong.
  const gulaGroup = (await one(users.owner, `insert into modifier_groups (business_id, name, min_select, max_select) values ('${business}', 'Gula', 1, 1) returning id`)).id
  const toppingGroup = (await one(users.owner, `insert into modifier_groups (business_id, name, min_select, max_select) values ('${business}', 'Topping', 0, 2) returning id`)).id
  gula = {
    normal: (await one(users.owner, `insert into modifiers (business_id, group_id, name) values ('${business}', '${gulaGroup}', 'Normal') returning id`)).id as string,
    less: (await one(users.owner, `insert into modifiers (business_id, group_id, name) values ('${business}', '${gulaGroup}', 'Less') returning id`)).id as string,
  }
  topping = (await one(users.owner, `insert into modifiers (business_id, group_id, name, extra_price) values ('${business}', '${toppingGroup}', 'Boba', 3000) returning id`)).id as string
  await as(users.owner, `insert into item_modifier_groups (business_id, menu_item_id, group_id) values
    ('${business}', '${teh}', '${gulaGroup}'), ('${business}', '${teh}', '${toppingGroup}')`)

  // Kanal GoFood aktif dengan kenaikan 20%, dibulatkan ke atas Rp500; online aktif.
  gofood = (await one(users.owner, `select id from sales_channels where business_id = '${business}' and logo = 'gofood'`)).id as string
  await as(users.owner, `update sales_channels set markup_bps = 2000, rounding_step = 500 where id = '${gofood}'`)
  await as(users.owner, `insert into outlet_sales_channels (business_id, outlet_id, channel_id) values ('${business}', '${outlet}', '${gofood}')`)
  await as(users.owner, `update order_type_settings set enabled = true where outlet_id = '${outlet}' and order_type = 'online'`)

  for (const m of await rows(users.owner, `select id, kind from payment_methods where business_id = '${business}'`)) {
    method[m.kind as string] = m.id as string
  }

  const device = (await one(users.owner, `select add_device('${outlet}', '') as id`)).id as string
  const code = (await db.query<{ code: string }>(`select code from device_pair_codes where device_id = '${device}'`)).rows[0]!.code
  token = ((await one(users.owner, `select claim_device('${code}') as r`)).r as { token: string }).token
  await as(users.cashier, `select open_shift('${token}', jsonb_build_object('id', gen_random_uuid(), 'opening_cash', 100000))`)
}, 60_000)

afterAll(() => db.close())

describe('jual tunai', () => {
  it('harga dari outlet, pilihan tambahan ikut dihitung, nomor struk dari perangkat', async () => {
    // 2 x (Es Teh 10.000 + Boba 3.000) + 1 Kopi 15.000 = 41.000, tanpa pajak dan service.
    const result = await record(users.cashier, {
      items: [
        { menu_item_id: teh, qty: 2, modifiers: [gula.less, topping], note: 'Es sedikit' },
        { menu_item_id: kopi, qty: 1 },
      ],
      payments: [{ method_id: method.cash!, tendered: 50000 }],
      expected_total: 41000,
    })
    expect(result).toMatchObject({ total: 41000, change: 9000, cash_rounding: 0, repeated: false })
    expect(result.bill_number).toMatch(/^U1-K1-\d{6}-0001$/)
    const lines = await rows(users.cashier, `select name, qty, unit_price, modifiers_price, line_total, note from order_items
      where order_id = '${result.order_id}' order by line_no`)
    expect(lines).toEqual([
      { name: 'Es Teh', qty: 2, unit_price: 10000, modifiers_price: 3000, line_total: 26000, note: 'Es sedikit' },
      { name: 'Kopi', qty: 1, unit_price: 15000, modifiers_price: 0, line_total: 15000, note: null },
    ])
    expect(await rows(users.cashier, `select m.group_name, m.name, m.extra_price from order_item_modifiers m
      join order_items i on i.id = m.order_item_id where i.order_id = '${result.order_id}' order by m.name`)).toEqual([
      { group_name: 'Topping', name: 'Boba', extra_price: 3000 },
      { group_name: 'Gula', name: 'Less', extra_price: 0 },
    ])
  })

  it('kiriman ulang dengan ID yang sama diterima sekali', async () => {
    const sale = { id: randomUUID(), items: [{ menu_item_id: kopi, qty: 1 }], payments: [{ method_id: method.cash!, tendered: 15000 }], expected_total: 15000 }
    const first = await record(users.cashier, { ...sale, receipt_seq: ++seq })
    const again = await record(users.cashier, { ...sale, receipt_seq: seq })
    expect(again).toMatchObject({ order_id: first.order_id, bill_number: first.bill_number, repeated: true })
    expect((await one(users.cashier, `select count(*)::int as n from bills where order_id = '${sale.id}'`)).n).toBe(1)
  })

  it('total perangkat yang berbeda ditolak', async () => {
    await expect(record(users.cashier, {
      items: [{ menu_item_id: kopi, qty: 1 }], payments: [{ method_id: method.cash!, tendered: 20000 }], expected_total: 14000,
    })).rejects.toThrow(/berbeda dengan server \(Rp15000\)/)
  })
})

describe('pajak dan service sama dengan modul hitung', () => {
  const cases: [string, Partial<ChargeRow>][] = [
    ['pajak 10% belum termasuk', { tax_enabled: true, tax_bps: 1000, tax_included: false }],
    ['pajak 11% termasuk, service 5% belum termasuk dan kena pajak',
      { tax_enabled: true, tax_bps: 1100, tax_included: true, service_enabled: true, service_bps: 500, service_included: false, service_taxable: true }],
    ['pajak 10% dan service 7,5% sama-sama termasuk',
      { tax_enabled: true, tax_bps: 1000, tax_included: true, service_enabled: true, service_bps: 750, service_included: true, service_taxable: true }],
  ]

  it.each(cases)('%s', async (_, change) => {
    const sets = Object.entries({ tax_enabled: false, service_enabled: false, ...change }).map(([k, v]) => `${k} = ${v}`).join(', ')
    await as(users.owner, `update charge_settings set ${sets} where outlet_id = '${outlet}'`)
    const row = await chargeRow()
    const expected = calculateTotals(
      [{ id: 'a', qty: 3, unitPrice: 13000 }, { id: 'b', qty: 1, unitPrice: 15000 }],
      toChargeSettings(row, true),
    )
    const result = await record(users.cashier, {
      items: [{ menu_item_id: teh, qty: 3, modifiers: [gula.normal, topping] }, { menu_item_id: kopi, qty: 1 }],
      payments: [{ method_id: method.qris!, amount: expected.total }],
      expected_total: expected.total,
    })
    const bill = await one(users.cashier, `select gross, net, service, tax, total from bills where order_id = '${result.order_id}'`)
    expect(bill).toEqual({ gross: expected.gross, net: expected.net, service: expected.service, tax: expected.tax, total: expected.total })
  })

  it('bawa pulang: tanpa service, nomor antrean wajib', async () => {
    const row = await chargeRow()
    const expected = calculateTotals([{ id: 'a', qty: 1, unitPrice: 15000 }], toChargeSettings(row, false))
    const sale = { order_type: 'takeaway', items: [{ menu_item_id: kopi, qty: 1 }], payments: [{ method_id: method.transfer!, amount: expected.total }], expected_total: expected.total }
    await expect(record(users.cashier, sale)).rejects.toThrow(/Nomor antrean wajib/)
    const result = await record(users.cashier, { ...sale, queue_number: ++queue })
    expect(result).toMatchObject({ queue_number: 1, total: expected.total })
    expect((await one(users.cashier, `select service_bps from orders where id = '${result.order_id}'`)).service_bps).toBe(0)
    await expect(record(users.cashier, { ...sale, queue_number: queue })).rejects.toThrow(/antrean 1 sudah dipakai/)
    await as(users.owner, `update charge_settings set tax_enabled = false, service_enabled = false where outlet_id = '${outlet}'`)
  })
})

describe('bayar campur dan pembulatan tunai', () => {
  it('QRIS persis, sisa tunai dibulatkan ke bawah, kembalian dari tunai', async () => {
    await as(users.owner, `update charge_settings set cash_rounding_step = 500 where outlet_id = '${outlet}'`)
    // Total 41.000 - 10.300 QRIS = sisa 30.700 -> tunai 30.500 (pembulatan -200), bayar 50.000 kembali 19.500.
    const result = await record(users.cashier, {
      items: [{ menu_item_id: teh, qty: 2, modifiers: [gula.normal, topping] }, { menu_item_id: kopi, qty: 1 }],
      payments: [{ method_id: method.qris!, amount: 10300 }, { method_id: method.cash!, tendered: 50000 }],
      expected_total: 41000,
    })
    expect(result).toMatchObject({ total: 41000, cash_rounding: -200, change: 19500 })
    expect(await rows(users.cashier, `select p.kind, p.amount, p.tendered, p.change from payments p join bills b on b.id = p.bill_id
      where b.order_id = '${result.order_id}' order by p.kind`)).toEqual([
      { kind: 'cash', amount: 30500, tendered: 50000, change: 19500 },
      { kind: 'qris', amount: 10300, tendered: null, change: null },
    ])
  })

  it('non-tunai melebihi total, tunai kurang, dan kurang bayar ditolak', async () => {
    const base = { items: [{ menu_item_id: kopi, qty: 1 }], expected_total: 15000 }
    await expect(record(users.cashier, { ...base, payments: [{ method_id: method.card!, amount: 16000 }] })).rejects.toThrow(/melebihi total/)
    await expect(record(users.cashier, { ...base, payments: [{ method_id: method.cash!, tendered: 10000 }] })).rejects.toThrow(/kurang dari Rp15000/)
    await expect(record(users.cashier, { ...base, payments: [{ method_id: method.card!, amount: 5000 }] })).rejects.toThrow(/Kurang bayar Rp10000/)
    await expect(record(users.cashier, { ...base, payments: [{ method_id: method.channel!, amount: 15000 }] })).rejects.toThrow(/tidak aktif di outlet/)
  })
})

describe('tunai nonaktif di outlet', () => {
  it('pembayaran tunai ditolak, non-tunai tetap bisa; manager tanpa izin tidak bisa mengubah', async () => {
    const base = { items: [{ menu_item_id: kopi, qty: 1 }], expected_total: 15000 }
    // Kasir tidak punya izin atur pajak & service.
    await as(users.cashier, `update charge_settings set cash_enabled = false where outlet_id = '${outlet}'`)
    expect((await db.query<{ c: boolean }>(`select cash_enabled as c from charge_settings where outlet_id = '${outlet}'`)).rows[0]!.c).toBe(true)

    await as(users.owner, `update charge_settings set cash_enabled = false where outlet_id = '${outlet}'`)
    await expect(record(users.cashier, { ...base, payments: [{ method_id: method.cash!, tendered: 20000 }] })).rejects.toThrow(/Tunai tidak aktif/)
    const paid = await record(users.cashier, { ...base, payments: [{ method_id: method.qris!, amount: 15000 }] })
    expect(paid).toMatchObject({ total: 15000 })
    await as(users.owner, `update charge_settings set cash_enabled = true where outlet_id = '${outlet}'`)
    await expect(record(users.cashier, { ...base, payments: [{ method_id: method.cash!, tendered: 20000 }] })).resolves.toMatchObject({ change: 5000 })
  })
})

describe('pesanan online', () => {
  it('harga kanal (kenaikan 20%, bulat ke atas Rp500), dibayar lewat kanal, tidak masuk kas', async () => {
    // Kopi 15.000 x 1,2 = 18.000; Es Teh outlet 10.000 x 1,2 = 12.000, Boba tetap 3.000.
    const price = channelPrice(15000, null, { markup_bps: 2000, rounding_step: 500 })
    expect(price).toBe(18000)
    const sale = {
      order_type: 'online', channel_id: gofood, channel_order_ref: 'F-123',
      items: [{ menu_item_id: kopi, qty: 1 }, { menu_item_id: teh, qty: 1, modifiers: [gula.normal, topping] }],
      expected_total: 33000,
    }
    await expect(record(users.cashier, { ...sale, payments: [{ method_id: method.cash!, tendered: 40000 }], queue_number: ++queue }))
      .rejects.toThrow(/dibayar lewat kanal/)
    const result = await record(users.cashier, { ...sale, queue_number: queue })
    expect(result).toMatchObject({ total: 33000, change: 0 })
    expect(await rows(users.cashier, `select p.kind, p.amount from payments p join bills b on b.id = p.bill_id where b.order_id = '${result.order_id}'`))
      .toEqual([{ kind: 'channel', amount: 33000 }])
  })
})

describe('penolakan', () => {
  const sale = () => ({ items: [{ menu_item_id: kopi, qty: 1 }], payments: [{ method_id: method.cash!, tendered: 15000 }], expected_total: 15000 })

  it('pelayan tidak boleh menerima pembayaran', async () => {
    await expect(record(users.waiter, sale())).rejects.toThrow(/tidak punya izin terima pembayaran/)
  })

  it('menu yang tidak dijual di outlet ditolak', async () => {
    await expect(record(users.cashier, { ...sale(), items: [{ menu_item_id: kue, qty: 1 }] })).rejects.toThrow(/tidak dijual di outlet/)
  })

  it('pilihan wajib belum dipilih, atau pilihan dari menu lain, ditolak', async () => {
    await expect(record(users.cashier, { ...sale(), items: [{ menu_item_id: teh, qty: 1 }], expected_total: 10000 }))
      .rejects.toThrow(/belum sesuai aturan/)
    await expect(record(users.cashier, { ...sale(), items: [{ menu_item_id: kopi, qty: 1, modifiers: [topping] }], expected_total: 18000 }))
      .rejects.toThrow(/tidak berlaku untuk menu ini/)
  })

  it('jumlah nol dan nomor struk kembar ditolak', async () => {
    await expect(record(users.cashier, { ...sale(), items: [{ menu_item_id: kopi, qty: 0 }] })).rejects.toThrow(/harus 1 sampai 999/)
    await expect(record(users.cashier, { ...sale(), receipt_seq: 1 })).rejects.toThrow(/Nomor struk 1 sudah dipakai/)
  })

  it('pemilik usaha lain tidak melihat penjualan dan tidak bisa menulis langsung', async () => {
    for (const table of ['orders', 'order_items', 'order_item_modifiers', 'bills', 'payments']) {
      expect(await rows(users.otherOwner, `select 1 from ${table} where business_id = '${business}'`)).toEqual([])
    }
    await expect(as(users.owner, `update bills set total = 1`)).rejects.toThrow(/permission denied/)
    await expect(as(users.owner, `delete from payments`)).rejects.toThrow(/permission denied/)
  })
})

describe('lihat penjualan', () => {
  const tables = ['orders', 'order_items', 'order_item_modifiers', 'bills', 'payments']

  it('pemilik dan kasir melihat penjualan; pelayan tidak', async () => {
    for (const table of tables) {
      expect((await rows(users.owner, `select 1 from ${table} where business_id = '${business}'`)).length).toBeGreaterThan(0)
      expect((await rows(users.cashier, `select 1 from ${table} where business_id = '${business}'`)).length).toBeGreaterThan(0)
      expect(await rows(users.waiter, `select 1 from ${table} where business_id = '${business}'`)).toEqual([])
    }
  })

  it('nomor struk dan antrean berikutnya lewat server, juga tanpa izin lihat', async () => {
    const last = (await db.query<{ seq: number; queue: number }>(
      `select (select max(seq) from bills where business_id = '${business}') as seq,
              (select coalesce(max(queue_number), 0) from orders where business_id = '${business}') as queue`,
    )).rows[0]!
    await as(users.owner, `select set_member_permission('${business}', '${users.cashier}', 'view_sales', false)`)
    expect(await rows(users.cashier, `select 1 from bills where business_id = '${business}'`)).toEqual([])
    const next = (await one(users.cashier, `select next_sale_numbers('${token}') as r`)).r as Record<string, unknown>
    expect(next).toMatchObject({ next_seq: last.seq + 1, next_queue: last.queue + 1 })
    await as(users.owner, `select set_member_permission('${business}', '${users.cashier}', 'view_sales', true)`)
  })

  it('nomor berikutnya ditolak untuk pelayan dan token palsu', async () => {
    await expect(as(users.waiter, `select next_sale_numbers('${token}')`)).rejects.toThrow(/tidak punya izin terima pembayaran/)
    await expect(as(users.cashier, `select next_sale_numbers('palsu')`)).rejects.toThrow(/belum terpasang/)
  })
})

describe('tutup shift', () => {
  it('kas seharusnya = modal + tunai diterima; setelah ditutup penjualan ditolak', async () => {
    const cash = (await one(users.cashier, `select coalesce(sum(amount), 0)::bigint as n from payments where kind = 'cash' and business_id = '${business}'`)).n as number
    const closed = (await one(users.cashier, `select close_shift('${token}', jsonb_build_object('counted_cash', ${100000 + cash})) as r`)).r as Record<string, number>
    expect(closed).toMatchObject({ expected_cash: 100000 + cash, difference: 0 })
    await expect(record(users.cashier, sale0())).rejects.toThrow(/Shift penjualan ini tidak terbuka/)
  })
})

function sale0() {
  return { items: [{ menu_item_id: kopi, qty: 1 }], payments: [{ method_id: method.cash!, tendered: 15000 }], expected_total: 15000 }
}
