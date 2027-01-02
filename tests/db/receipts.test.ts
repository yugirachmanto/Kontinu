import { beforeAll, describe, expect, it } from 'vitest'
import { configurableRoles, defaultPermission, permissions } from '../../src/lib/permissions'
import { createDatabase, id } from './harness'

// Tahap P2a: penerimaan barang (GR), verifikasi invoice, Moving Average, kartu stok, dan Saldo Awal.

let db: Awaited<ReturnType<typeof createDatabase>>['db']
let as: Awaited<ReturnType<typeof createDatabase>>['as']

const users = { admin: id(1), owner: id(2), manager: id(3), cashier: id(4), otherOwner: id(5), checker: id(6) }
let business: string
let outlet: string
let vendor: string
let kering: string
const item = {} as Record<'kopi' | 'susu' | 'gula' | 'teh' | 'sirup' | 'tepung' | 'madu' | 'cuka' | 'garam', string>
const uoms = {} as Record<'GRAM' | 'KG', string>

const rows = async (user: string | null, sql: string) => (await as(user, sql)).rows
const one = async (user: string | null, sql: string) => (await rows(user, sql))[0]!
const q = (value: unknown) => `'${JSON.stringify(value).replace(/'/g, "''")}'::jsonb`
const text = (value: string | null) => (value === null ? 'null' : `'${value}'`)
const fails = async (fn: () => Promise<unknown>) => {
  try {
    await fn()
  } catch (error) {
    return (error as Error).message
  }
  return 'berhasil'
}

/** Harga rata-rata sekarang per satuan stok (gram). */
const average = async (key: keyof typeof item) =>
  Number((await db.query<{ v: string }>(`select app.item_cost('${outlet}', '${item[key]}', current_date + 1) as v`)).rows[0]!.v)
const balance = async (key: keyof typeof item) =>
  Number((await db.query<{ v: string }>(`select app.stock_balance('${outlet}', '${item[key]}') as v`)).rows[0]!.v)
/** Pemakaian atau penambahan stok langsung, sebagai pengganti Settlement. */
const move = (key: keyof typeof item, qty: number, kind = 'usage') =>
  db.exec(`insert into stock_movements (business_id, outlet_id, item_id, kind, qty, occurred_on) values ('${business}', '${outlet}', '${item[key]}', '${kind}', ${qty}, app.business_date_now('${outlet}'))`)

const upload = async (user: string, path: string) => {
  await as(user, `insert into storage.objects (bucket_id, name) values ('purchase-docs', '${path}')`)
  return path
}
let files = 0
const photo = async (receipt: string, kind = 'nota', target: string | null = null, user = users.owner) => {
  const path = await upload(user, `${business}/${outlet}/gr/${receipt}/foto-uji-${++files}.jpg`)
  await as(user, `select add_receipt_photo('${receipt}', '${kind}', '${path}', ${text(target)})`)
}

async function purchase(lines: { key: keyof typeof item; qty: number; price: number }[], includeTax = false) {
  const request = (
    await one(users.owner, `select save_store_request('${outlet}', null, ${q(lines.map(l => ({ item_id: item[l.key], uom_id: uoms.KG, qty: l.qty })))}, null, null, true) as id`)
  ).id as string
  await as(users.owner, `select decide_store_request('${request}', 'approve', '')`)
  const open = await rows(users.owner, `select * from open_request_lines('${outlet}') where request_id = '${request}'`)
  const po = (
    await one(
      users.owner,
      `select create_purchase_order('${outlet}', '${vendor}', ${q(open.map(o => ({ request_line_id: o.line_id, qty: o.qty, price: lines.find(l => item[l.key] === o.item_id)!.price })))}, null, null, ${includeTax}) as id`,
    )
  ).id as string
  const poLines = await rows(users.owner, `select id, item_id from purchase_order_lines where order_id = '${po}'`)
  return { po, line: (key: keyof typeof item) => poLines.find(l => l.item_id === item[key])!.id as string }
}

const saveReceipt = async (lines: unknown[], options: { po?: string; reason?: string; user?: string; receipt?: string } = {}) =>
  (
    await one(
      options.user ?? users.owner,
      `select save_goods_receipt('${outlet}', ${text(options.receipt ?? null)}, ${text(options.po ?? null)}, ${options.po ? 'null' : `'${vendor}'`}, ${text(options.reason ?? null)}, null, ${q(lines)}) as id`,
    )
  ).id as string
const submit = (receipt: string, user = users.owner) => as(user, `select submit_goods_receipt('${receipt}')`)
const cancel = (receipt: string, user = users.owner, reason = 'salah catat') => as(user, `select cancel_goods_receipt('${receipt}', '${reason}')`)
const received = async (lines: unknown[], options: { po?: string; reason?: string; user?: string } = {}) => {
  const receipt = await saveReceipt(lines, options)
  await photo(receipt, 'nota', null, options.user ?? users.owner)
  await submit(receipt, options.user ?? users.owner)
  return receipt
}
const lineOf = async (receipt: string, key: keyof typeof item) =>
  (await db.query<{ id: string; unit_cost: string }>(`select id, unit_cost from goods_receipt_lines where receipt_id = '${receipt}' and item_id = '${item[key]}'`)).rows[0]!

const verify = async (lines: { receipt_line_id: string; qty: number; price: number }[], options: { user?: string; accept?: boolean; header?: object } = {}) => {
  const user = options.user ?? users.owner
  const path = await upload(user, `${business}/${outlet}/inv/invoice-uji-${++files}.pdf`)
  const header = { number: `INV-${files}`, invoice_date: new Date().toISOString().slice(0, 10), file_path: path, ...options.header }
  return (await one(user, `select verify_invoice('${outlet}', '${vendor}', ${q(header)}, ${q(lines)}, ${options.accept ?? false}) as r`)).r as {
    id: string
    status: string
    over: number
  }
}
const invoiceLine = async (invoice: string) =>
  (await db.query<Record<string, string>>(`select * from purchase_invoice_lines where invoice_id = '${invoice}'`)).rows[0]!

beforeAll(async () => {
  ;({ db, as } = await createDatabase())
  await db.exec(`
    insert into auth.users (id, email, email_confirmed_at) values
      ('${users.admin}', 'admin@uji.test', now()),
      ('${users.owner}', 'pemilik@uji.test', now()),
      ('${users.manager}', 'manager@uji.test', now()),
      ('${users.cashier}', 'kasir@uji.test', now()),
      ('${users.checker}', 'cek@uji.test', now()),
      ('${users.otherOwner}', 'lain@uji.test', now());
    insert into app.platform_admins values ('${users.admin}');
  `)
  business = (await one(users.admin, `select create_business('Usaha Uji', 'Pusat', 'U1', 'Asia/Jakarta', 'pemilik@uji.test') as id`)).id as string
  await as(users.owner, `select accept_invitation('${(await one(users.owner, 'select id from my_invitations()')).id}')`)
  await as(users.admin, `select create_business('Usaha Lain', 'Pusat', 'U2', 'Asia/Jakarta', 'lain@uji.test')`)
  await as(users.otherOwner, `select accept_invitation('${(await one(users.otherOwner, 'select id from my_invitations()')).id}')`)
  await as(users.admin, `select admin_set_product('${business}', 'purchasing_inventory', true, null)`)
  outlet = (await db.query<{ id: string }>(`select id from outlets where business_id = '${business}'`)).rows[0]!.id
  for (const [email, user, role] of [
    ['manager@uji.test', users.manager, 'manager'],
    ['kasir@uji.test', users.cashier, 'cashier'],
    ['cek@uji.test', users.checker, 'manager'],
  ] as const) {
    await as(users.owner, `select invite_member('${business}', '${email}', '${role}', array['${outlet}']::uuid[])`)
    await as(user, `select accept_invitation('${(await one(user, 'select id from my_invitations()')).id}')`)
  }
  await as(users.owner, `select set_member_permission('${business}', '${users.checker}', 'verify_invoice', true)`)

  for (const name of ['GRAM', 'KG'] as const) uoms[name] = (await one(users.owner, `select id from uoms where business_id = '${business}' and name = '${name}'`)).id as string
  kering = (await one(users.owner, `select id from item_categories where business_id = '${business}' and name = 'Bahan Kering'`)).id as string
  for (const [key, code] of [
    ['kopi', 'KOP-01'],
    ['susu', 'SUS-01'],
    ['gula', 'GUL-01'],
    ['teh', 'TEH-01'],
    ['sirup', 'SIR-01'],
    ['tepung', 'TEP-01'],
    ['madu', 'MAD-01'],
    ['cuka', 'CUK-01'],
    ['garam', 'GRM-01'],
  ] as const) {
    item[key] = (
      await one(users.owner, `insert into items (business_id, code, name, category_id, stock_uom_id) values ('${business}', '${code}', '${key}', '${kering}', '${uoms.GRAM}') returning id`)
    ).id as string
    await as(users.owner, `insert into item_purchase_uoms (business_id, item_id, uom_id, factor, valid_from) values ('${business}', '${item[key]}', '${uoms.KG}', 1000, '2026-01-01')`)
  }
  vendor = (await one(users.owner, `insert into vendors (business_id, name) values ('${business}', 'PT Kopi') returning id`)).id as string
}, 120000)

describe('penerimaan dengan PO', () => {
  let receipt: string

  it('Submit butuh foto bukti; stok dan harga rata-rata naik memakai harga PO', async () => {
    const po = await purchase([{ key: 'kopi', qty: 10, price: 40000 }])
    receipt = await saveReceipt([{ order_line_id: po.line('kopi'), qty: 10 }], { po: po.po })
    expect(await fails(() => submit(receipt))).toMatch(/foto bukti/)
    expect(await balance('kopi')).toBe(0)
    await photo(receipt, 'barang')
    await submit(receipt)
    expect(await balance('kopi')).toBe(10000)
    expect(await average('kopi')).toBe(40)
    expect(await one(users.owner, `select status, no_document from goods_receipts where id = '${receipt}'`)).toEqual({ status: 'submitted', no_document: true })
    expect(await fails(() => submit(receipt))).toMatch(/sudah di-Submit/)
  })

  it('selisih invoice dibagi menurut stok yang masih ada', async () => {
    await move('kopi', -6000)
    const line = await lineOf(receipt, 'kopi')
    const result = await verify([{ receipt_line_id: line.id, qty: 10, price: 42000 }])
    expect(result).toMatchObject({ status: 'verified', over: 0 })
    const saved = await invoiceLine(result.id)
    expect([Number(saved.to_stock), Number(saved.to_variance)]).toEqual([8000, 12000])
    expect(await average('kopi')).toBe(42)
    expect(await balance('kopi')).toBe(4000)
    expect(await fails(() => verify([{ receipt_line_id: line.id, qty: 1, price: 42000 }]))).toMatch(/sudah ditagih seluruhnya/)
    expect(await fails(() => cancel(receipt))).toMatch(/sudah ditagih/)
    // Membatalkan invoice mengembalikan harga rata-rata.
    await as(users.owner, `select decide_invoice('${result.id}', 'cancel', 'salah harga')`)
    expect(await average('kopi')).toBe(40)
  })

  it('batal GR ditolak bila stok sudah terpakai, dan mengeluarkan barang bila masih ada', async () => {
    expect(await fails(() => cancel(receipt))).toMatch(/kurang dari jumlah GR/)
    await move('kopi', 6000, 'count')
    await cancel(receipt)
    expect(await balance('kopi')).toBe(0)
    expect((await one(users.owner, `select status from goods_receipts where id = '${receipt}'`)).status).toBe('cancelled')
  })

  it('datang sebagian menyisakan PO; datang lebih wajib alasan; PO berisi barang tidak bisa dibatalkan', async () => {
    const po = await purchase([{ key: 'gula', qty: 10, price: 15000 }])
    await received([{ order_line_id: po.line('gula'), qty: 6 }], { po: po.po })
    const open = (await one(users.manager, `select receivable_orders('${outlet}') as r`)).r as { id: string; lines: { received: number }[] }[]
    expect(open.find(o => o.id === po.po)!.lines[0]!.received).toBe(6)
    expect(JSON.stringify(open)).not.toMatch(/price/)
    expect(await fails(() => as(users.owner, `select decide_purchase_order('${po.po}', 'cancel', 'batal')`))).toMatch(/sudah punya penerimaan/)
    const over = await saveReceipt([{ order_line_id: po.line('gula'), qty: 5 }], { po: po.po })
    await photo(over)
    expect(await fails(() => submit(over))).toMatch(/melebihi PO/)
    await saveReceipt([{ order_line_id: po.line('gula'), qty: 5, over_reason: 'kiriman lebih' }], { po: po.po, receipt: over })
    await submit(over)
    expect(await balance('gula')).toBe(11000)
    expect((await lineOf(over, 'gula')).unit_cost).toBe('15.000000')
    expect(await fails(() => as(users.owner, `select close_purchase_order('${po.po}', 'sisa')`))).toBe('berhasil')
    expect(await fails(() => saveReceipt([{ order_line_id: po.line('gula'), qty: 1 }], { po: po.po }))).toMatch(/sudah ditutup/)
  })

  it('barang ditolak tidak masuk stok dan butuh alasan serta foto', async () => {
    const po = await purchase([{ key: 'teh', qty: 3, price: 90000 }])
    const r = await saveReceipt([{ order_line_id: po.line('teh'), qty: 2, rejected_qty: 1 }], { po: po.po })
    await photo(r)
    expect(await fails(() => submit(r))).toMatch(/alasan dan foto/)
    await saveReceipt([{ order_line_id: po.line('teh'), qty: 2, rejected_qty: 1, reject_reason: 'bocor' }], { po: po.po, receipt: r })
    await photo(r, 'ditolak', item.teh)
    await submit(r)
    expect(await balance('teh')).toBe(2000)
  })

  it('invoice: tagihan lebih dicatat sebagai selisih jumlah, tagihan kurang tetap bisa ditagih lagi', async () => {
    const po = await purchase([{ key: 'tepung', qty: 10, price: 10000 }])
    const r = await received([{ order_line_id: po.line('tepung'), qty: 10 }], { po: po.po })
    const line = await lineOf(r, 'tepung')
    const first = await verify([{ receipt_line_id: line.id, qty: 4, price: 10000 }])
    expect(Number((await invoiceLine(first.id)).accepted_qty)).toBe(4)
    const unbilled = () => rows(users.owner, `select remaining from unbilled_receipt_lines('${outlet}') where line_id = '${line.id}'`)
    expect(Number((await unbilled())[0]!.remaining)).toBe(6)
    const second = await verify([{ receipt_line_id: line.id, qty: 8, price: 10000 }])
    expect([Number((await invoiceLine(second.id)).billed_qty), Number((await invoiceLine(second.id)).accepted_qty)]).toEqual([8, 6])
    expect(await unbilled()).toHaveLength(0)
  })

  it('di atas toleransi menunggu persetujuan; stok tidak berubah sampai disetujui', async () => {
    const po = await purchase([{ key: 'sirup', qty: 2, price: 50000 }])
    const r = await received([{ order_line_id: po.line('sirup'), qty: 2 }], { po: po.po })
    const line = await lineOf(r, 'sirup')
    const held = await verify([{ receipt_line_id: line.id, qty: 2, price: 60000 }], { user: users.checker })
    expect(held).toMatchObject({ status: 'pending_approval', over: 1 })
    expect(await average('sirup')).toBe(50)
    expect(await fails(() => as(users.checker, `select decide_invoice('${held.id}', 'approve', '')`))).toMatch(/izin menyetujui/)
    await as(users.owner, `select decide_invoice('${held.id}', 'approve', '')`)
    expect(await average('sirup')).toBe(60)
    await as(users.checker, `select decide_invoice('${held.id}', 'cancel', 'ulang')`)
    // Pemegang Kelola Purchasing harus mengonfirmasi dulu, juga untuk selisih turun.
    expect(await fails(() => verify([{ receipt_line_id: line.id, qty: 2, price: 40000 }]))).toMatch(/melebihi toleransi/)
    expect(await verify([{ receipt_line_id: line.id, qty: 2, price: 40000 }], { accept: true })).toMatchObject({ status: 'verified' })
    expect(await average('sirup')).toBe(40)
  })
})

describe('penerimaan tanpa PO', () => {
  it('item yang belum pernah dibeli wajib total harga; berikutnya memakai harga beli terakhir', async () => {
    const before = await balance('susu')
    const r = await saveReceipt([{ item_id: item.susu, uom_id: uoms.KG, qty: 2 }], { reason: 'habis mendadak', user: users.manager })
    await photo(r, 'nota', null, users.manager)
    expect(await fails(() => submit(r, users.manager))).toMatch(/belum pernah dibeli/)
    await saveReceipt([{ item_id: item.susu, uom_id: uoms.KG, qty: 2, total_price: 36000 }, { item_id: item.susu, uom_id: uoms.GRAM, qty: 500, bonus: true }], { reason: 'habis mendadak', user: users.manager, receipt: r })
    await submit(r, users.manager)
    expect(await balance('susu')).toBe(before + 2500)
    expect(await average('susu')).toBe(14.4)
    const next = await received([{ item_id: item.susu, uom_id: uoms.KG, qty: 1 }], { reason: 'lagi' })
    expect((await lineOf(next, 'susu')).unit_cost).toBe('18.000000')
  })

  it('alasan wajib', async () => {
    const r = await saveReceipt([{ item_id: item.susu, qty: 100 }])
    await photo(r)
    expect(await fails(() => submit(r))).toMatch(/alasan belanja/)
    await cancel(r)
  })
})

describe('PPN', () => {
  it('outlet PPN milik PKP: harga sementara dan invoice tanpa PPN masukan', async () => {
    await db.exec(`update businesses set pkp = true where id = '${business}';
      update charge_settings set tax_enabled = true, tax_bps = 1100, tax_type = 'ppn' where outlet_id = '${outlet}'`)
    const po = await purchase([{ key: 'teh', qty: 1, price: 111000 }], true)
    const r = await received([{ order_line_id: po.line('teh'), qty: 1 }], { po: po.po })
    const line = await lineOf(r, 'teh')
    expect(Number(line.unit_cost)).toBe(100)
    const result = await verify([{ receipt_line_id: line.id, qty: 1, price: 111000 }], { header: { prices_include_tax: true, tax: 11000 } })
    expect(Number((await invoiceLine(result.id)).net_unit_cost)).toBe(100)
    await db.exec(`update businesses set pkp = false where id = '${business}';
      update charge_settings set tax_enabled = false where outlet_id = '${outlet}'`)
  })
})

describe('izin dan akses', () => {
  it('cermin izin di aplikasi sama dengan database', async () => {
    for (const role of configurableRoles) {
      for (const permission of permissions) {
        const row = (await db.query<{ v: boolean }>(`select app.default_permission('${role}', '${permission}') as v`)).rows[0]!
        expect([role, permission, row.v]).toEqual([role, permission, defaultPermission[permission][role]])
      }
    }
  })

  it('penerima tidak melihat harga; kasir dan usaha lain tidak melihat apa pun', async () => {
    expect(await fails(() => as(users.manager, 'select unit_cost from goods_receipt_lines'))).toMatch(/permission denied/)
    expect(await fails(() => as(users.owner, 'select unit_cost from stock_movements'))).toMatch(/permission denied/)
    for (const user of [users.cashier, users.otherOwner]) {
      expect(await rows(user, 'select id from goods_receipts')).toHaveLength(0)
      expect(await rows(user, 'select id from purchase_invoices')).toHaveLength(0)
    }
    expect(await fails(() => saveReceipt([{ item_id: item.susu, qty: 1 }], { user: users.cashier, reason: 'x' }))).toMatch(/izin/)
    expect(await fails(() => verify([], { user: users.manager }))).toMatch(/row-level security/)
    expect(await fails(() => upload(users.otherOwner, `${business}/${outlet}/inv/lain-12345678.pdf`))).toMatch(/row-level security/)
    expect(await fails(() => as(users.owner, `update goods_receipts set status = 'draft'`))).toMatch(/permission denied/)
  })

  it('penerima hanya membatalkan sebelum tutup hari; verifikator kapan saja', async () => {
    const r = await received([{ item_id: item.susu, qty: 100 }], { reason: 'uji', user: users.manager })
    await db.exec(`update goods_receipts set received_on = received_on - 1 where id = '${r}'`)
    expect(await fails(() => cancel(r, users.manager))).toMatch(/Verifikator/)
    expect(await fails(() => cancel(r, users.checker))).toBe('berhasil')
  })

  it('kartu stok menampilkan sumber, saldo, dan harga rata-rata', async () => {
    const card = (await one(users.owner, `select stock_card('${outlet}', '${item.sirup}') as c`)).c as { kind: string; balance: number; average: number; source: string | null }[]
    expect(card[0]).toMatchObject({ kind: 'revalue', balance: 2000, average: 40 })
    expect(card.at(-1)).toMatchObject({ kind: 'receipt', balance: 2000, average: 50 })
    expect(card.at(-1)!.source).toMatch(/^GR-U1-/)
  })
})

describe('Saldo Awal', () => {
  it('opname pertama mengisi harga rata-rata, hanya bila belum ada GR atau pemakaian', async () => {
    const other = (await one(users.admin, `select admin_add_outlet('${business}', 'Cabang', 'C2', 'Asia/Jakarta') as id`)).id as string
    const count = (
      await one(users.manager, `select save_stock_count('${outlet}', null, ${q([{ item_id: item.kopi, qty: 1, price: 999 }])}, null) as id`)
    ).id as string
    // Outlet utama sudah punya GR: harga diabaikan.
    expect((await db.query<{ unit_price: string | null }>(`select unit_price from stock_count_lines where count_id = '${count}'`)).rows[0]!.unit_price).toBeNull()

    const opening = (await one(users.owner, `select save_stock_count('${other}', null, ${q([{ item_id: item.kopi, qty: 500, price: 45 }])}, null) as id`)).id as string
    await as(users.owner, `select submit_stock_count('${opening}')`)
    await db.exec(`insert into membership_outlets (business_id, user_id, outlet_id) values ('${business}', '${users.checker}', '${other}')`)
    await as(users.checker, `select approve_stock_count('${opening}')`)
    const v = (await db.query<{ v: string }>(`select app.item_cost('${other}', '${item.kopi}', current_date + 1) as v`)).rows[0]!.v
    expect(Number(v)).toBe(45)
  })
})

describe('batal GR yang menghabiskan stok', () => {
  /** Rata-rata apa adanya: null berarti belum ada harga. */
  const price = async (key: keyof typeof item) => {
    const v = (await db.query<{ v: string | null }>(`select app.item_cost('${outlet}', '${item[key]}', current_date + 1) as v`)).rows[0]!.v
    return v === null ? null : Number(v)
  }
  const paid = (key: keyof typeof item, qty: number, total: number) => ({ item_id: item[key], uom_id: uoms.KG, qty, total_price: total })
  const bonus = (key: keyof typeof item, qty: number) => ({ item_id: item[key], uom_id: uoms.KG, qty, bonus: true })
  const order = { reason: 'mendadak' }
  const card = async (key: keyof typeof item) => ((await one(users.owner, `select stock_card('${outlet}', '${item[key]}') as c`)).c as { average: number | null }[])[0]!.average

  it('tanpa riwayat sebelumnya: kembali tanpa harga, bukan Rp0 dan bukan harga yang batal', async () => {
    const receipt = await received([paid('madu', 2, 34000), bonus('madu', 5)], order)
    await cancel(receipt)
    expect(await balance('madu')).toBe(0)
    expect(await price('madu')).toBeNull()
    expect(await card('madu')).toBeNull()
  })

  it('batal sesudah batal lain tidak menghidupkan rata-rata lama', async () => {
    const again = await received([paid('madu', 1, 10000)], order)
    await cancel(again)
    expect(await balance('madu')).toBe(0)
    expect(await price('madu')).toBeNull()
    expect(await card('madu')).toBeNull()
  })

  it('kembali ke rata-rata sebelum GR itu', async () => {
    await received([paid('cuka', 1, 15000)], order)
    await move('cuka', -1000)
    const second = await received([paid('cuka', 2, 40000), bonus('cuka', 1)], order)
    await cancel(second)
    expect(await price('cuka')).toBe(15)
    expect(await card('cuka')).toBe(15)
  })

  it('memakai harga GR sah sesudahnya bila ada', async () => {
    const first = await received([paid('garam', 10, 100000)], order)
    const po = await purchase([{ key: 'garam', qty: 10, price: 30000 }])
    await received([{ order_line_id: po.line('garam'), qty: 10 }], { po: po.po })
    await move('garam', -10000)
    await cancel(first)
    expect(await balance('garam')).toBe(0)
    expect(await price('garam')).toBe(30)
  })
})
