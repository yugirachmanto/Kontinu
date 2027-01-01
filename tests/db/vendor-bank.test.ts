import { beforeAll, describe, expect, it } from 'vitest'
import { createDatabase, id } from './harness'

// Rekening vendor, tempo terpisah dari cara bayar, dan jatuh tempo invoice.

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

describe('rekening vendor dan jatuh tempo', () => {
  const plus = async (day: string, n: number) => (await db.query<{ d: string }>(`select ('${day}'::date + ${n})::text as d`)).rows[0]!.d
  const due = async (invoice: string) => (await db.query<{ d: string | null }>(`select due_date::text as d from purchase_invoices where id = '${invoice}'`)).rows[0]!.d
  let bill: string

  /** Terima barang lalu verifikasi invoicenya. */
  async function invoiceFor(key: keyof typeof item, price: number, header: object = {}) {
    const po = await purchase([{ key, qty: 1, price }])
    const receipt = await received([{ order_line_id: po.line(key), qty: 1 }], { po: po.po })
    return (await verify([{ receipt_line_id: (await lineOf(receipt, key)).id, qty: 1, price }], { header })).id
  }

  it('tempo terpisah dari cara bayar; isian rekening diperiksa', async () => {
    await as(users.owner, `update vendors set payment_method = 'petty_cash', term_days = 7 where id = '${vendor}'`)
    expect(await fails(() => as(users.owner, `update vendors set payment_method = 'term' where id = '${vendor}'`))).toMatch(/check constraint/)
    expect(await fails(() => as(users.owner, `update vendors set bank_account = '12-34' where id = '${vendor}'`))).toMatch(/check constraint/)
    await as(users.owner, `update vendors set payment_method = 'bank', term_days = 14, bank_name = 'BCA', bank_account = '1234567890', bank_holder = 'PT Kopi' where id = '${vendor}'`)
  })

  it('jatuh tempo mengikuti tempo vendor, kecuali tertulis di invoice', async () => {
    const day = await today()
    bill = await invoiceFor('sirup', 100000, { invoice_date: day })
    expect(await due(bill)).toBe(await plus(day, 14))
    expect(await due(await invoiceFor('madu', 5000, { invoice_date: day, due_date: await plus(day, 30) }))).toBe(await plus(day, 30))
    const early = await plus(day, -1)
    expect(await fails(() => invoiceFor('cuka', 5000, { invoice_date: day, due_date: early }))).toMatch(/Jatuh tempo/)
    // Tempo vendor yang diubah belakangan tidak menggeser jatuh tempo invoice lama.
    await as(users.owner, `update vendors set term_days = null where id = '${vendor}'`)
    expect(await due(bill)).toBe(await plus(day, 14))
    expect(await due(await invoiceFor('garam', 5000, { invoice_date: day }))).toBeNull()
  })

  it('pembayaran bank menyimpan rekening tujuan saat itu', async () => {
    await as(users.owner, `select set_business_profile('${business}', '{"cash_accounts": [{"kind": "bank", "name": "BCA Uji"}]}'::jsonb)`)
    bca = (await db.query<{ id: string }>(`select id from coa_accounts where business_id = '${business}' and cash_kind = 'bank'`)).rows[0]!.id
    const payment = await pay([{ account_id: bca, amount: 100000 }], [{ invoice_id: bill, amount: 100000 }])
    await as(users.owner, `update vendors set bank_account = '99999999' where id = '${vendor}'`)
    const view = (await one(users.owner, `select vendor_payables('${outlet}') as r`)).r as {
      payments: { id: string; payee: string | null }[]
      vendors: { id: string; bank_account: string | null }[]
      invoices: { due_date: string | null }[]
    }
    expect(view.payments.find(p => p.id === payment)!.payee).toBe('BCA · 1234567890 · PT Kopi')
    expect(view.vendors.find(v => v.id === vendor)!.bank_account).toBe('99999999')
    expect(view.invoices.every(i => 'due_date' in i)).toBe(true)
  })

  it('nomor rekening hanya tampil bagi yang boleh membayar', async () => {
    const view = (await one(users.manager, `select vendor_payables('${outlet}') as r`)).r as { vendors: { bank_account: string | null }[] }
    expect(view.vendors.every(v => v.bank_account === null)).toBe(true)
  })

  it('pemegang Bayar Vendor saja membaca nama vendor; tanpa izin tidak', async () => {
    const names = `select name from vendors where business_id = '${business}'`
    expect(await rows(users.cashier, names)).toEqual([])
    await as(users.owner, `select set_member_permission('${business}', '${users.cashier}', 'pay_vendor', true)`)
    expect(await rows(users.cashier, names)).toEqual([{ name: 'PT Kopi' }])
    expect(await rows(users.otherOwner, names)).toEqual([])
  })
})
