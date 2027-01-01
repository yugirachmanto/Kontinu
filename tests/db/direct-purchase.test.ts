import { beforeAll, describe, expect, it } from 'vitest'
import { configurableRoles, defaultPermission, permissions } from '../../src/lib/permissions'
import { createDatabase, id } from './harness'

// Tahap P2c-2: Terima dan Bayar (butir 24, 61-63).

let db: Awaited<ReturnType<typeof createDatabase>>['db']
let as: Awaited<ReturnType<typeof createDatabase>>['as']

const users = { admin: id(1), owner: id(2), manager: id(3), buyer: id(4), otherOwner: id(5), cashier: id(6) }
let business: string
let outlet: string
let bca: string
let vendor: string
let kg: string

const rows = async (user: string | null, sql: string) => (await as(user, sql)).rows
const one = async (user: string | null, sql: string) => (await rows(user, sql))[0]!
const q = (value: unknown) => `'${JSON.stringify(value).replace(/'/g, "''")}'::jsonb`
const fails = async (fn: () => Promise<unknown>) => {
  try {
    await fn()
  } catch (error) {
    return (error as Error).message
  }
  return 'berhasil'
}
const scalar = async (sql: string) => Number((await db.query<{ v: string }>(`select (${sql}) as v`)).rows[0]!.v)
/** Saldo debit dikurangi kredit untuk satu peran akun. */
const account = (role: string) =>
  scalar(`select coalesce(sum(l.debit - l.credit), 0) from journal_lines l join coa_roles r on r.account_id = l.account_id
    and r.business_id = l.business_id where l.business_id = '${business}' and r.role = '${role}'`)

let files = 0
const upload = async (user: string, folder: string) => {
  const path = `${business}/${outlet}/${folder}/berkas-uji-${++files}.jpg`
  await as(user, `insert into storage.objects (bucket_id, name) values ('purchase-docs', '${path}')`)
  return path
}
let items = 0
const newItem = async () => {
  items += 1
  const gram = (await one(users.owner, `select id from uoms where business_id = '${business}' and name = 'GRAM'`)).id as string
  const kering = (await one(users.owner, `select id from item_categories where business_id = '${business}' and name = 'Bahan Kering'`)).id as string
  const item = (await one(users.owner, `insert into items (business_id, code, name, category_id, stock_uom_id) values ('${business}', 'TB-${items}', 'Barang ${items}', '${kering}', '${gram}') returning id`)).id as string
  await as(users.owner, `insert into item_purchase_uoms (business_id, item_id, uom_id, factor, valid_from) values ('${business}', '${item}', '${kg}', 1000, '2026-01-01')`)
  return item
}
type Options = { user?: string; paid?: boolean; source?: 'petty' | 'bank'; total?: number; qty?: number; item?: string; confirm?: boolean }
const buy = async ({ user = users.buyer, paid = true, source = 'petty', total = 100000, qty = 1, item, confirm = true }: Options = {}) => {
  const line = item ?? (await newItem())
  const header = {
    vendor_id: vendor,
    reason: 'stok habis',
    photo_path: await upload(user, 'direct'),
    paid,
    source,
    account_id: source === 'bank' ? bca : null,
    proof_path: source === 'bank' ? await upload(users.owner, 'pay') : null,
  }
  const done = (await one(user, `select direct_purchase('${outlet}', ${q(header)}, ${q([{ item_id: line, uom_id: kg, qty, total_price: total }])}, ${confirm}) as id`)).id as string
  const row = (await db.query<Record<string, any>>(`select * from direct_purchases where id = '${done}'`)).rows[0]!
  return { ...row, item: line } as Record<string, any>
}
const average = (item: string) => scalar(`select app.item_cost('${outlet}', '${item}', app.today() + 1)`)
const view = async (user = users.owner) => (await one(user, `select direct_purchase_view('${outlet}') as v`)).v as Record<string, any>
const unbalanced = () => scalar(`select count(*) from (select journal_id from journal_lines group by 1 having sum(debit) <> sum(credit)) x`)

beforeAll(async () => {
  ;({ db, as } = await createDatabase())
  await db.exec(`
    insert into auth.users (id, email, email_confirmed_at) values
      ('${users.admin}', 'admin@uji.test', now()),
      ('${users.owner}', 'pemilik@uji.test', now()),
      ('${users.manager}', 'manager@uji.test', now()),
      ('${users.buyer}', 'belanja@uji.test', now()),
      ('${users.cashier}', 'kasir@uji.test', now()),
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
    ['belanja@uji.test', users.buyer, 'cashier'],
    ['kasir@uji.test', users.cashier, 'cashier'],
  ] as const) {
    await as(users.owner, `select invite_member('${business}', '${email}', '${role}', array['${outlet}']::uuid[])`)
    await as(user, `select accept_invitation('${(await one(user, 'select id from my_invitations()')).id}')`)
  }
  // Staf belanja: hanya izin Terima dan Bayar, tanpa Terima Barang atau Petty Cash.
  await as(users.owner, `select set_member_permission('${business}', '${users.buyer}', 'direct_purchase', true)`)
  await as(users.owner, `select set_business_profile('${business}', '{"cash_accounts": [{"kind": "bank", "name": "BCA Uji"}]}'::jsonb)`)
  bca = (await db.query<{ id: string }>(`select id from coa_accounts where business_id = '${business}' and name = 'BCA Uji'`)).rows[0]!.id
  kg = (await one(users.owner, `select id from uoms where business_id = '${business}' and name = 'KG'`)).id as string
  vendor = (await one(users.owner, `insert into vendors (business_id, name) values ('${business}', 'Pasar') returning id`)).id as string
  await as(users.owner, `select save_petty_settings('${outlet}', 2000000, null, 50000)`)
  await as(users.owner, `select set_petty_opening('${outlet}', 500000)`)
}, 120000)

describe('sudah dibayar dari Petty Cash', () => {
  it('stok, invoice, dan pembayaran tercatat sekaligus dengan harga nota', async () => {
    const first = await buy({ total: 100000, qty: 3 })
    expect(first).toMatchObject({ paid: true, source: 'petty', status: 'recorded', over_limit: false })
    expect(Number(first.total)).toBe(100000)
    expect(await average(first.item)).toBeCloseTo(100000 / 3000, 4)
    expect(await scalar(`select payable from purchase_invoices where id = '${first.invoice_id}'`)).toBe(100000)
    expect(await scalar(`select app.invoice_paid('${first.invoice_id}')`)).toBe(100000)
    expect(await scalar(`select app.petty_cash('${outlet}')`)).toBe(400000)
    expect(await account('ap_trade')).toBe(0)
    expect(await account('grni')).toBe(0)
    expect(await unbalanced()).toBe(0)

    // Barang yang sudah pernah dibeli: tetap memakai harga nota, bukan harga beli terakhir.
    const again = await buy({ item: first.item, total: 60000, qty: 1 })
    expect(await average(first.item)).toBeCloseTo((100000 + 60000) / 4000, 3)
    expect(Number(again.total)).toBe(60000)
  })

  it('bank perlu izin Bayar Vendor', async () => {
    expect(await fails(() => buy({ source: 'bank' }))).toMatch(/Bayar Vendor/)
    const done = await buy({ user: users.owner, source: 'bank', total: 75000 })
    expect(done).toMatchObject({ source: 'bank', status: 'recorded' })
    expect(await account('ap_trade')).toBe(0)
  })

  it('izinnya hanya berlaku di layar ini', async () => {
    const item = await newItem()
    expect(await fails(() => as(users.buyer, `select save_goods_receipt('${outlet}', null, null, '${vendor}', 'x', null, ${q([{ item_id: item, uom_id: kg, qty: 1, total_price: 1000 }])})`))).toMatch(/izin/)
    expect(await fails(() => buy({ user: users.cashier }))).toMatch(/izin|security/)
  })
})

describe('belum dibayar', () => {
  it('menjadi penerimaan tanpa invoice, ditagih lewat jalur biasa', async () => {
    const done = await buy({ paid: false, total: 40000 })
    expect(done).toMatchObject({ paid: false, invoice_id: null, payment_id: null, status: 'recorded' })
    expect(await account('grni')).toBe(-40000)
    expect(await average(done.item)).toBeCloseTo(40, 4)
  })
})

describe('membatalkan (butir 52)', () => {
  it('pembayaran, lalu invoice, lalu penerimaan lewat jalur biasa', async () => {
    const cash = await scalar(`select app.petty_cash('${outlet}')`)
    const done = await buy({ total: 25000 })
    expect(await fails(() => as(users.owner, `select cancel_goods_receipt('${done.receipt_id}', 'salah')`))).toMatch(/invoice/i)
    await as(users.owner, `select cancel_vendor_payment('${done.payment_id}', 'salah input')`)
    await as(users.owner, `select decide_invoice('${done.invoice_id}', 'cancel', 'salah input')`)
    await as(users.owner, `select cancel_goods_receipt('${done.receipt_id}', 'salah input')`)
    expect(await scalar(`select app.petty_cash('${outlet}')`)).toBe(cash)
    expect((await view()).rows.find((r: { id: string }) => r.id === done.id).cancelled).toBe(true)
    expect(await unbalanced()).toBe(0)
  })
})

describe('batas dan persetujuan (butir 62-63)', () => {
  it('di atas batas: tetap tercatat, menunggu persetujuan; ditolak hanya ditandai', async () => {
    expect(await fails(() => as(users.manager, `select save_direct_limits('${business}', 50000, null)`))).toMatch(/Hanya pemilik/)
    await as(users.owner, `select save_direct_limits('${business}', 50000, null)`)
    const over = await buy({ total: 80000 })
    expect(over).toMatchObject({ status: 'pending', over_limit: true })
    const cash = await scalar(`select app.petty_cash('${outlet}')`)
    const journals = await scalar(`select count(*) from journals`)
    expect(await fails(() => as(users.buyer, `select decide_direct_purchase('${over.id}', true, null)`))).toMatch(/izin/)
    expect(await fails(() => as(users.owner, `select decide_direct_purchase('${over.id}', false, '')`))).toMatch(/alasan/)
    await as(users.owner, `select decide_direct_purchase('${over.id}', false, 'tidak perlu')`)
    expect(await scalar(`select app.petty_cash('${outlet}')`)).toBe(cash)
    expect(await scalar(`select count(*) from journals`)).toBe(journals)
    const report = (await one(users.owner, `select direct_purchase_report('${business}', '${over.purchase_date.toISOString().slice(0, 10)}') as r`)).r as Record<string, unknown>[]
    expect(report).toHaveLength(1)
    expect(report[0]).toMatchObject({ count: 1, total: 80000, rejected: 1, approved: 0, pending: 0 })
    expect(await fails(() => as(users.manager, `select direct_purchase_report('${business}', current_date)`))).toMatch(/Hanya pemilik/)
  })

  it('batas per hari menghitung yang sudah dibayar hari itu', async () => {
    const spent = await scalar(`select sum(d.total) from direct_purchases d join goods_receipts r on r.id = d.receipt_id and r.status = 'submitted' where d.paid`)
    await as(users.owner, `select save_direct_limits('${business}', null, ${spent + 30000})`)
    expect((await buy({ total: 30000 })).status).toBe('recorded')
    expect((await buy({ total: 1000 })).status).toBe('pending')
    expect((await buy({ paid: false, total: 999000 })).status).toBe('recorded')
    await as(users.owner, `select save_direct_limits('${business}', null, null)`)
  })
})

describe('tinjauan dan isolasi', () => {
  it('Manager meninjau; bukan miliknya sendiri', async () => {
    const mine = await buy({ user: users.manager, total: 1000 })
    const other = await buy({ total: 1000 })
    expect(await fails(() => as(users.manager, `select review_direct_purchase('${mine.id}')`))).toMatch(/sendiri/)
    expect(await fails(() => as(users.buyer, `select review_direct_purchase('${other.id}')`))).toMatch(/Manager/)
    await as(users.manager, `select review_direct_purchase('${other.id}')`)
    expect(await fails(() => as(users.manager, `select review_direct_purchase('${other.id}')`))).toMatch(/sudah ditinjau/)
    const seen = await view(users.manager)
    expect(seen.rows.find((r: { id: string }) => r.id === other.id).reviewed_by).toBeTruthy()
  })

  it('usaha lain, kasir, dan anon tidak melihat atau menulis', async () => {
    for (const user of [users.otherOwner, users.cashier]) {
      expect(await rows(user, 'select * from direct_purchases')).toHaveLength(0)
      expect(await fails(() => view(user))).toMatch(/izin/)
    }
    expect(await fails(() => rows(null, 'select * from direct_purchases'))).toMatch(/permission denied/)
    expect(await fails(() => as(users.manager, `update direct_purchases set status = 'approved'`))).toMatch(/permission denied/)
  })

  it('izin bawaan', () => {
    expect(permissions).toContain('direct_purchase')
    for (const role of configurableRoles) expect(defaultPermission.direct_purchase[role]).toBe(role === 'manager')
  })
})
