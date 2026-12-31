import { beforeAll, describe, expect, it } from 'vitest'
import { configurableRoles, defaultPermission, permissions } from '../../src/lib/permissions'
import { createDatabase, id } from './harness'

// Tahap P2c-1: jurnal GR dan invoice, GR Susulan, pembayaran vendor, dan Lebih Bayar.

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
  await as(users.admin, `select admin_set_product('${business}', 'accounting', true, null)`)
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

const today = async () => (await db.query<{ d: string }>(`select app.business_date_now('${outlet}')::text as d`)).rows[0]!.d
const daysAgo = async (n: number) => (await db.query<{ d: string }>(`select (app.business_date_now('${outlet}') - ${n})::text as d`)).rows[0]!.d
/** Saldo debit dikurangi kredit untuk satu peran akun. */
const account = async (role: string) =>
  Number((await db.query<{ v: string }>(`select coalesce(sum(l.debit - l.credit), 0) as v from journal_lines l
    join coa_roles r on r.account_id = l.account_id and r.business_id = l.business_id where l.business_id = '${business}' and r.role = '${role}'`)).rows[0]!.v)
const balances = async () => ({
  persediaan: await account('inv_dry_goods'), grni: await account('grni'), hutang: await account('ap_trade'),
  selisih: await account('ppv'), lebih: await account('vendor_overpayment'), opname: await account('inventory_variance'),
})
let bca: string
let kas: string
const proof = async (user = users.owner) => upload(user, `${business}/${outlet}/pay/bukti-uji-${++files}.jpg`)
type Source = { account_id: string | null; amount: number }
const pay = async (sources: Source[], allocations: { invoice_id: string; amount: number }[], options: { user?: string; confirm?: boolean; reason?: string; path?: string | null } = {}) => {
  const user = options.user ?? users.owner
  const path = options.path !== undefined ? options.path : await proof(user)
  const header = { paid_on: await today(), proof_path: path, excess_reason: options.reason ?? null }
  return (await one(user, `select pay_vendor('${outlet}', '${vendor}', ${q(header)}, ${q(sources)}, ${q(allocations)}, ${options.confirm ?? false}) as id`)).id as string
}
const credit = async () => Number((await db.query<{ v: string }>(`select app.vendor_credit('${outlet}', '${vendor}') as v`)).rows[0]!.v)

describe('jurnal pembelian', () => {
  let receipt: string
  let invoice: string

  it('GR menjurnal Persediaan ke Barang Diterima Belum Ditagih', async () => {
    const po = await purchase([{ key: 'kopi', qty: 10, price: 40000 }])
    receipt = await received([{ order_line_id: po.line('kopi'), qty: 10 }], { po: po.po })
    expect(await balances()).toMatchObject({ persediaan: 400000, grni: -400000, hutang: 0 })
    expect(await one(users.owner, `select (inventory_check('${business}') -> 0 ->> 'book')::numeric as book, (inventory_check('${business}') -> 0 ->> 'stock')::numeric as stock`)).toEqual({ book: '400000.00', stock: '400000.00' })
  })

  it('invoice memindahkan ke Hutang Usaha; selisih harga dibagi persediaan dan Selisih Harga Beli', async () => {
    await move('kopi', -6000)
    const line = await lineOf(receipt, 'kopi')
    invoice = (await verify([{ receipt_line_id: line.id, qty: 10, price: 42000 }])).id
    expect(await balances()).toMatchObject({ persediaan: 408000, grni: 0, hutang: -420000, selisih: 12000 })
    expect(Number((await one(users.owner, `select payable from purchase_invoices where id = '${invoice}'`)).payable)).toBe(420000)
  })

  it('batal invoice dan batal GR membalik jurnalnya', async () => {
    const po = await purchase([{ key: 'susu', qty: 2, price: 10000 }])
    const other = await received([{ order_line_id: po.line('susu'), qty: 2 }], { po: po.po })
    const before = await balances()
    const second = await verify([{ receipt_line_id: (await lineOf(other, 'susu')).id, qty: 2, price: 10500 }])
    await as(users.owner, `select decide_invoice('${second.id}', 'cancel', 'salah')`)
    expect(await balances()).toEqual(before)
    await cancel(other)
    expect((await balances()).grni).toBe(before.grni + 20000)
    expect((await balances()).persediaan).toBe(before.persediaan - 20000)
  })

  it('invoice bertahap tidak menyisakan pembulatan di Barang Diterima Belum Ditagih', async () => {
    const po = await purchase([{ key: 'gula', qty: 3, price: 10000 }])
    const r = await received([{ order_line_id: po.line('gula'), qty: 3 }], { po: po.po })
    const line = await lineOf(r, 'gula')
    for (const qty of [1, 1, 1]) await verify([{ receipt_line_id: line.id, qty, price: 10000 }])
    expect((await balances()).grni).toBe(0)
  })

  it('GR bertanggal sebelum opname menjadi GR Susulan: stok dan harga rata-rata tidak berubah', async () => {
    await db.exec(`
      with c as (insert into stock_counts (business_id, outlet_id, count_date, status, created_by, submitted_at, decided_by, decided_at)
        values ('${business}', '${outlet}', app.business_date_now('${outlet}') - 1, 'approved', '${users.manager}', now(), '${users.owner}', now()) returning id)
      insert into stock_count_lines (count_id, business_id, item_id, counted_qty) select id, '${business}', '${item.teh}', 0 from c`)
    const before = await balances()
    const po = await purchase([{ key: 'teh', qty: 1, price: 50000 }])
    const r = await saveReceipt([{ order_line_id: po.line('teh'), qty: 1 }], { po: po.po })
    await photo(r)
    await as(users.owner, `select set_receipt_date('${r}', '${await daysAgo(3)}', null)`)
    expect(await fails(() => submit(r))).toMatch(/GR Susulan/)
    await as(users.owner, `select set_receipt_date('${r}', '${await daysAgo(3)}', 'nota terlambat')`)
    await submit(r)
    expect(await balance('teh')).toBe(0)
    const card = (await one(users.owner, `select stock_card('${outlet}', '${item.teh}') as r`)).r as { kind: string; source: string }[]
    expect(card.map(c => c.kind)).toEqual(['late_correction', 'receipt_late'])
    expect(card.every(c => c.source?.startsWith('GR'))).toBe(true)
    expect((await balances()).persediaan).toBe(before.persediaan)
    expect((await balances()).opname).toBe(before.opname + 50000)
    await verify([{ receipt_line_id: (await lineOf(r, 'teh')).id, qty: 1, price: 52000 }])
    expect((await balances()).opname).toBe(before.opname + 52000)
    expect((await balances()).selisih).toBe(before.selisih)
  })

  it('tanggal dokumen di bulan Final diposting di bulan terbuka', async () => {
    const po = await purchase([{ key: 'madu', qty: 1, price: 1000 }])
    const r = await saveReceipt([{ order_line_id: po.line('madu'), qty: 1 }], { po: po.po })
    await photo(r)
    await as(users.owner, `select set_receipt_date('${r}', '2026-01-15', null)`)
    await submit(r)
    const j = (await db.query<{ document_date: string; late: boolean }>(`select document_date::text, journal_date > date '2026-01-31' as late from journals where ref_id = '${r}'`)).rows[0]!
    expect(j).toEqual({ document_date: '2026-01-15', late: true })
  })

  describe('pembayaran', () => {
    let big: string
    let payment: string

    it('menolak yang tidak berizin, tanpa bukti, dan melebihi sisa', async () => {
      await as(users.owner, `select set_business_profile('${business}', '{"cash_accounts": [{"kind": "bank", "name": "BCA Uji"}, {"kind": "ewallet", "name": "Dompet Uji"}]}'::jsonb)`)
      const accounts = await db.query<{ id: string; name: string }>(`select id, name from coa_accounts where business_id = '${business}' and cash_kind is not null`)
      bca = accounts.rows.find(a => a.name === 'BCA Uji')!.id
      kas = accounts.rows.find(a => a.name === 'Dompet Uji')!.id
      const po = await purchase([{ key: 'sirup', qty: 10, price: 100000 }])
      const r = await received([{ order_line_id: po.line('sirup'), qty: 10 }], { po: po.po })
      big = (await verify([{ receipt_line_id: (await lineOf(r, 'sirup')).id, qty: 10, price: 100000 }])).id
      const lines = [{ invoice_id: big, amount: 1000000 }]
      expect(await fails(() => pay([{ account_id: bca, amount: 1000000 }], lines, { user: users.manager, path: null }))).toMatch(/izin/)
      expect(await fails(() => pay([{ account_id: bca, amount: 1000000 }], lines, { path: null }))).toMatch(/bukti transfer/)
      expect(await fails(() => pay([{ account_id: bca, amount: 1000001 }], [{ invoice_id: big, amount: 1000001 }]))).toMatch(/melebihi sisa/)
      expect(await fails(() => pay([{ account_id: bca, amount: 500000 }], lines))).toMatch(/kurang/)
    })

    it('beberapa sumber, sebagian, dan beberapa invoice', async () => {
      const before = await balances()
      payment = await pay([{ account_id: bca, amount: 300000 }, { account_id: kas, amount: 200000 }],
        [{ invoice_id: big, amount: 80000 }, { invoice_id: invoice, amount: 420000 }])
      expect((await balances()).hutang).toBe(before.hutang + 500000)
      const list = (await one(users.owner, `select vendor_payables('${outlet}') as r`)).r as { invoices: { id: string; paid: number; payable: number }[] }
      expect(list.invoices.find(i => i.id === invoice)).toBeUndefined()
      expect(Number(list.invoices.find(i => i.id === big)!.paid)).toBe(80000)
      expect(await fails(() => as(users.owner, `select decide_invoice('${big}', 'cancel', 'x')`))).toMatch(/sudah dibayar/)
    })

    it('nominal yang sama ke vendor yang sama perlu konfirmasi', async () => {
      expect(await fails(() => pay([{ account_id: bca, amount: 500000 }], [{ invoice_id: big, amount: 500000 }]))).toMatch(/nominal yang sama/)
    })

    it('kelebihan transfer menjadi Lebih Bayar, bisa dipakai dan dikembalikan', async () => {
      expect(await fails(() => pay([{ account_id: bca, amount: 600000 }], [{ invoice_id: big, amount: 100000 }]))).toMatch(/alasan lebih bayar/)
      const over = await pay([{ account_id: bca, amount: 600000 }], [{ invoice_id: big, amount: 100000 }], { reason: 'transfer dobel' })
      expect(await credit()).toBe(500000)
      expect((await balances()).lebih).toBe(500000)
      const used = await pay([{ account_id: null, amount: 200000 }], [{ invoice_id: big, amount: 200000 }], { path: null })
      expect(await credit()).toBe(300000)
      expect(await fails(() => as(users.owner, `select cancel_vendor_payment('${over}', 'x')`))).toMatch(/sudah dipakai/)
      const refund = async (amount: number) =>
        as(users.owner, `select receive_vendor_refund('${outlet}', '${vendor}', ${q({ received_on: await today(), account_id: bca, amount, proof_path: await proof() })})`)
      expect(await fails(() => refund(300001))).toMatch(/melebihi saldo/)
      await refund(300000)
      expect(await credit()).toBe(0)
      expect((await balances()).lebih).toBe(0)
      const refundId = (await db.query<{ id: string }>(`select id from vendor_refunds where business_id = '${business}'`)).rows[0]!.id
      await as(users.owner, `select cancel_vendor_refund('${refundId}', 'salah catat')`)
      await as(users.owner, `select cancel_vendor_payment('${used}', 'salah catat')`)
      await as(users.owner, `select cancel_vendor_payment('${over}', 'salah catat')`)
      expect((await balances()).lebih).toBe(0)
    })

    it('membatalkan pembayaran membalik jurnal dan membuka lagi tagihannya', async () => {
      const before = await balances()
      await as(users.owner, `select cancel_vendor_payment('${payment}', 'salah catat')`)
      expect((await balances()).hutang).toBe(before.hutang - 500000)
      await as(users.owner, `select decide_invoice('${big}', 'cancel', 'salah')`)
      expect(await fails(() => as(users.owner, `select cancel_vendor_payment('${payment}', 'lagi')`))).toMatch(/sudah dibatalkan/)
    })

    it('usaha lain dan anon tidak bisa membaca atau memanggil', async () => {
      expect(await rows(users.otherOwner, 'select id from vendor_payments')).toEqual([])
      expect(await fails(() => as(users.otherOwner, `select vendor_payables('${outlet}')`))).toMatch(/izin/)
      expect(await fails(() => as(null, `select vendor_payables('${outlet}')`))).toMatch(/permission denied/)
      expect(await fails(() => as(users.owner, `insert into vendor_payments (business_id) values ('${business}')`))).toMatch(/permission denied/)
      expect(await fails(() => as(users.owner, `select app.post_system_journal('${business}', null, 'purchase', current_date, 'x', '[]', 'x', null)`))).toMatch(/permission denied/)
    })
  })

  it('izin Bayar Vendor bawaan hanya pemilik', () => {
    expect(permissions).toContain('pay_vendor')
    for (const role of configurableRoles) expect(defaultPermission.pay_vendor[role]).toBe(false)
  })
})
