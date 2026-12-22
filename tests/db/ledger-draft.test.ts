import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createDatabase, id } from './harness'

// Tahap A2e: Settlement membuat draf jurnal penjualan dan HPP; pemilik memposting atau menolak;
// buka ulang hari mengganti draf dan membalik jurnal yang sudah diposting.

let db: Awaited<ReturnType<typeof createDatabase>>['db']
let as: Awaited<ReturnType<typeof createDatabase>>['as']

const users = { admin: id(1), owner: id(2), manager: id(3), cashier: id(4), ownerB: id(5) }
let business: string
let outlet: string
let token: string
let dayId: string
let unit: string
let kopi: string
let teh: string
let cash: string
let qris: string
let officer: string
let seq = 0

const sys = async (sql: string) => (await db.query<Record<string, unknown>>(sql)).rows
const one = async (user: string, sql: string) => (await as(user, sql)).rows[0]!
const q = (value: unknown) => `'${JSON.stringify(value).replace(/'/g, "''")}'::jsonb`
const fails = async (user: string, sql: string) => {
  try {
    await as(user, sql)
  } catch (error) {
    return (error as Error).message
  }
  return 'berhasil'
}
const pin = (approver: string) => ({ by: 'pin', approver_id: approver })

async function sell(sale: Record<string, unknown>) {
  const body = { id: randomUUID(), order_type: 'dine_in', ordered_at: new Date().toISOString(), receipt_seq: ++seq, cashier_id: users.cashier, ...sale }
  await one(users.cashier, `select record_sale('${token}', ${q(body)}) as r`)
  return (await sys(`select id from bills where order_id = '${body.id}'`))[0]!.id as string
}
const settle = () => one(users.manager, `select settle_day('${dayId}', null, true) as r`)
const reopen = () => one(users.owner, `select reopen_day('${dayId}', 'Koreksi') as r`)
const drafts = () => sys(`select * from journal_drafts where business_day_id = '${dayId}' order by version`)
const lines = (draft: string) =>
  sys(`select a.code, r.role, l.debit::numeric as debit, l.credit::numeric as credit, l.memo
    from journal_draft_lines l join coa_accounts a on a.id = l.account_id
    left join coa_roles r on r.account_id = l.account_id and r.business_id = l.business_id
    where l.draft_id = '${draft}' order by l.memo, a.code`)
const sum = (rows: Record<string, unknown>[], side: 'debit' | 'credit') => rows.reduce((n, r) => n + Number(r[side]), 0)
const byRole = (rows: Record<string, unknown>[], role: string) =>
  rows.filter(r => r.role === role).reduce((n, r) => n + Number(r.debit) - Number(r.credit), 0)

beforeAll(async () => {
  ;({ db, as } = await createDatabase())
  await db.exec(`
    insert into auth.users (id, email, email_confirmed_at) values
      ('${users.admin}', 'admin@uji.test', now()),
      ('${users.owner}', 'pemilik@uji.test', now()),
      ('${users.manager}', 'manager@uji.test', now()),
      ('${users.cashier}', 'kasir@uji.test', now()),
      ('${users.ownerB}', 'pemilik-b@uji.test', now());
    insert into app.platform_admins values ('${users.admin}');
  `)
  business = (await one(users.admin, `select create_business('Usaha Uji', 'Satu', 'U1', 'Asia/Jakarta', 'pemilik@uji.test') as id`)).id as string
  await as(users.owner, `select accept_invitation('${(await one(users.owner, 'select id from my_invitations()')).id}')`)
  outlet = (await sys(`select id from outlets where business_id = '${business}'`))[0]!.id as string
  await as(users.admin, `select admin_set_product('${business}', 'accounting', true, null)`)
  unit = (await sys(`select id from ledger_units where outlet_id = '${outlet}'`))[0]!.id as string
  for (const [user, email, role] of [
    [users.manager, 'manager@uji.test', 'manager'],
    [users.cashier, 'kasir@uji.test', 'cashier'],
  ] as const) {
    await as(users.owner, `select invite_member('${business}', '${email}', '${role}', array['${outlet}']::uuid[])`)
    await as(user, `select accept_invitation('${(await one(user, 'select id from my_invitations()')).id}')`)
  }
  await as(users.admin, `select create_business('Usaha B', 'B', 'B1', 'Asia/Jakarta', 'pemilik-b@uji.test')`)
  await as(users.ownerB, `select accept_invitation('${(await one(users.ownerB, 'select id from my_invitations()')).id}')`)

  const minuman = (await one(users.owner, `insert into menu_categories (business_id, name) values ('${business}', 'Minuman') returning id`)).id
  kopi = (await one(users.owner, `insert into menu_items (business_id, category_id, name, price) values ('${business}', '${minuman}', 'Kopi', 15000) returning id`)).id as string
  teh = (await one(users.owner, `insert into menu_items (business_id, category_id, name, price) values ('${business}', '${minuman}', 'Es Teh', 10000) returning id`)).id as string
  await as(users.owner, `update charge_settings set tax_enabled = true, tax_bps = 1000 where outlet_id = '${outlet}'`)
  officer = (await one(users.owner, `select id from compliment_types where business_id = '${business}' and name = 'Officer Compliment'`)).id as string
  cash = (await one(users.owner, `select id from payment_methods where business_id = '${business}' and kind = 'cash'`)).id as string
  qris = (await one(users.owner, `select id from payment_methods where business_id = '${business}' and kind = 'qris' order by name limit 1`)).id as string
  await as(users.owner, `insert into outlet_payment_methods (business_id, outlet_id, method_id) values ('${business}', '${outlet}', '${qris}') on conflict do nothing`)

  const device = (await one(users.owner, `select add_device('${outlet}', '') as id`)).id as string
  const code = (await sys(`select code from device_pair_codes where device_id = '${device}'`))[0]!.code as string
  token = ((await one(users.owner, `select claim_device('${code}') as r`)).r as { token: string }).token
  const shift = ((await one(users.cashier, `select open_shift('${token}', jsonb_build_object('id', gen_random_uuid(), 'opening_cash', 100000)) as r`)).r as { shift_id: string }).shift_id
  dayId = (await sys(`select business_day_id as id from shifts where id = '${shift}'`))[0]!.id as string

  // Kopi 2 = 33.000 (QRIS 20.000 + tunai 13.000); Es Teh 11.000 di-void utuh; Kopi + Es Teh compliment 16.500.
  await sell({ items: [{ menu_item_id: kopi, qty: 2 }], payments: [{ method_id: qris, amount: 20000 }, { method_id: cash, tendered: 13000 }], expected_total: 33000 })
  const voided = await sell({ items: [{ menu_item_id: teh, qty: 1 }], payments: [{ method_id: cash, tendered: 11000 }], expected_total: 11000 })
  await one(users.cashier, `select void_sale('${token}', ${q({
    id: randomUUID(), bill_id: voided, reason: 'wrong_input', approval: pin(users.manager), voided_by: users.cashier,
    expected_refund: 11000, refunds: [{ method_id: cash, amount: 11000 }],
  })}) as r`)
  await sell({
    items: [
      { menu_item_id: kopi, qty: 1 },
      { menu_item_id: teh, qty: 1, compliment: { type_id: officer, reason: 'Tamu owner', approval: pin(users.manager) } },
    ],
    payments: [{ method_id: cash, tendered: 16500 }],
    expected_total: 16500,
  })
  await one(users.cashier, `select close_shift('${token}', jsonb_build_object('shift_id', '${shift}', 'counted_cash', 100000 + 13000 + 16500)) as r`).catch(() => null)
}, 60_000)

afterAll(() => db.close())

const tb = async () =>
  ((await one(users.owner, `select trial_balance('${business}', '${unit}') as r`)).r as { rows: { account_id: string; debit: number; credit: number }[] }).rows
const tbTotal = (rows: { debit: number; credit: number }[], side: 'debit' | 'credit') => rows.reduce((n, r) => n + Number(r[side]), 0)

describe('draf dari Settlement', () => {
  let v1: string

  it('Settlement membuat satu draf seimbang: pembayaran, penjualan, pajak', async () => {
    await settle()
    const d = await drafts()
    expect(d).toHaveLength(1)
    expect(d[0]).toMatchObject({ status: 'draft', version: 1, unit_id: unit, rounding: '0.00', cost_variance: '0.00' })
    v1 = d[0]!.id as string
    const l = await lines(v1)
    expect(sum(l, 'debit')).toBe(sum(l, 'credit'))
    // Penjualan 3 kopi = 45.000 (es teh yang di-void dan compliment tidak ikut); PB1 10% = 4.500.
    expect(byRole(l, 'sales_food') + byRole(l, 'sales_beverage')).toBe(-45000)
    expect(byRole(l, 'pb1_payable')).toBe(-4500)
    // Uang masuk: QRIS 20.000 ke piutang QRIS, tunai 29.500 (13.000 + 11.000 + 16.500 - refund 11.000).
    expect(byRole(l, 'ar_payment_gateway')).toBe(20000)
    expect(byRole(l, 'cash_drawer')).toBe(29500)
    expect(sum(l, 'debit')).toBe(49500)
  })

  it('draf belum masuk Neraca Saldo, dan hanya pemilik yang melihatnya', async () => {
    expect(await tb()).toHaveLength(0)
    expect(await sys(`select 1 from journals where business_id = '${business}'`)).toHaveLength(0)
    expect((await as(users.owner, 'select id from journal_drafts')).rows).toHaveLength(1)
    expect((await as(users.manager, 'select id from journal_drafts')).rows).toHaveLength(0)
    expect((await as(users.ownerB, 'select id from journal_drafts')).rows).toHaveLength(0)
    expect((await as(users.manager, 'select id from journal_draft_lines')).rows).toHaveLength(0)
  })

  it('hanya pemilik usaha itu yang bisa memposting atau menolak', async () => {
    expect(await fails(users.manager, `select post_journal_draft('${v1}')`)).toMatch(/Hanya pemilik/)
    expect(await fails(users.ownerB, `select post_journal_draft('${v1}')`)).toMatch(/Hanya pemilik/)
    expect(await fails(users.ownerB, `select reject_journal_draft('${v1}', 'x')`)).toMatch(/Hanya pemilik/)
    expect(await fails(users.owner, `insert into journal_drafts (business_id) values ('${business}')`)).toMatch(/permission denied/)
    expect(await fails(users.owner, `update journal_drafts set status = 'posted'`)).toMatch(/permission denied/)
  })

  it('posting membuat jurnal tetap di unit outlet dan masuk Neraca Saldo', async () => {
    const j = (await one(users.owner, `select post_journal_draft('${v1}') as id`)).id as string
    expect((await sys(`select source from journals where id = '${j}'`))[0]!.source).toBe('settlement')
    const rows = await tb()
    expect(tbTotal(rows, 'debit')).toBe(49500)
    expect(tbTotal(rows, 'credit')).toBe(49500)
    expect((await drafts())[0]).toMatchObject({ status: 'posted', journal_id: j })
    expect(await fails(users.owner, `select post_journal_draft('${v1}')`)).toMatch(/sudah diproses/)
    expect(await fails(users.owner, `select reject_journal_draft('${v1}', 'x')`)).toMatch(/sudah diproses/)
  })

  it('buka ulang membalik jurnal yang sudah diposting; Settlement berikutnya membuat draf versi baru', async () => {
    await reopen()
    const d = await drafts()
    expect(d[0]).toMatchObject({ status: 'superseded' })
    expect(d[0]!.reversal_id).not.toBeNull()
    expect((await sys(`select source from journals where id = '${d[0]!.reversal_id}'`))[0]!.source).toBe('reversal')
    // Jurnal dan pembaliknya: debit dan kredit masing-masing 99.000, dan saldo tiap akun nol.
    const rows = await tb()
    expect(tbTotal(rows, 'debit')).toBe(99000)
    expect(tbTotal(rows, 'credit')).toBe(99000)
    const balances = await sys(
      `select account_id, sum(debit - credit) as net from journal_lines where business_id = '${business}' group by account_id having sum(debit - credit) <> 0`,
    )
    expect(balances).toHaveLength(0)
    await settle()
    const next = await drafts()
    expect(next).toHaveLength(2)
    expect(next[1]).toMatchObject({ status: 'draft', version: 2 })
  })

  it('draf yang belum diposting diganti saat buka ulang, dan bisa ditolak dengan alasan', async () => {
    const v2 = (await drafts())[1]!.id as string
    expect(await fails(users.owner, `select reject_journal_draft('${v2}', '  ')`)).toMatch(/alasan/)
    await as(users.owner, `select reject_journal_draft('${v2}', 'Angka belum cocok')`)
    expect((await drafts())[1]).toMatchObject({ status: 'rejected', reason: 'Angka belum cocok' })
    await reopen()
    await settle()
    const d = await drafts()
    expect(d).toHaveLength(3)
    expect(d[1]!.status).toBe('rejected')
    await reopen()
    expect((await drafts())[2]!.status).toBe('superseded')
    expect((await sys(`select count(*)::int as n from journals where business_id = '${business}' and source = 'reversal'`))[0]!.n).toBe(1)
  })

  it('baris draf tidak bisa diubah atau dihapus langsung', async () => {
    const lineId = (await sys('select id from journal_draft_lines limit 1'))[0]!.id
    expect(await fails(users.owner, `delete from journal_draft_lines where id = '${lineId}'`)).toMatch(/permission denied/)
    await expect(db.query(`update journal_draft_lines set debit = 1 where id = '${lineId}'`)).rejects.toThrow(/tidak bisa diubah/)
  })
})

describe('draf gagal dan HPP', () => {
  it('peran akun yang hilang membuat draf gagal, tetapi Settlement tetap berhasil', async () => {
    const role = (await sys(`select account_id from coa_roles where business_id = '${business}' and role = 'pb1_payable'`))[0]!.account_id
    await db.exec(`delete from coa_roles where business_id = '${business}' and role = 'pb1_payable'`)
    await settle()
    const d = await drafts()
    expect(d).toHaveLength(4)
    expect(d[3]).toMatchObject({ status: 'failed' })
    expect(d[3]!.error).toMatch(/pb1_payable/)
    expect((await sys(`select count(*)::int as n from settlements where business_day_id = '${dayId}' and reopened_at is null`))[0]!.n).toBe(1)
    expect(await fails(users.owner, `select post_journal_draft('${d[3]!.id}')`)).toMatch(/sudah diproses/)
    await db.exec(`insert into coa_roles (business_id, role, account_id) values ('${business}', 'pb1_payable', '${role}')`)
    await reopen()
    expect((await drafts())[3]!.status).toBe('superseded')
  })

  it('dengan Inventory: HPP menurut kelompok, compliment, biaya tidak langsung, dan persediaan keluar', async () => {
    await as(users.admin, `select admin_set_product('${business}', 'purchasing_inventory', true, null)`)
    const item = (
      await sys(`insert into items (business_id, code, name, category_id, stock_uom_id)
        select '${business}', 'KOPI-01', 'Biji Kopi', (select id from item_categories where business_id = '${business}' and name = 'Bahan Kering'),
          (select id from uoms where business_id = '${business}' and name = 'GRAM') returning id`)
    )[0]!.id
    await db.exec(`insert into item_prices (business_id, item_id, valid_from, uom_id, uom_price, factor)
      select '${business}', '${item}', current_date - 30, id, 15000, 1000 from uoms where business_id = '${business}' and name = 'KG'`)
    await settle()
    const settled = (await drafts())[4]!
    // Hapus draf awal (biaya baris masih kosong) dan buat ulang setelah biaya diisi, dengan fungsi pembuat yang sama.
    await db.exec('set session_replication_role = replica')
    await db.exec(`delete from journal_draft_lines where draft_id = '${settled.id}'; delete from journal_drafts where id = '${settled.id}'`)
    await db.exec('set session_replication_role = origin')
    await db.exec(`update order_items oi set unit_direct_cost = case when oi.compliment then 3000 else 4000 end,
        unit_cost = case when oi.compliment then 3300 else 4400 end
      from orders o where o.id = oi.order_id and o.business_day_id = '${dayId}'`)
    await db.exec(`delete from stock_movements where ref_id = '${dayId}'`)
    await db.exec(`insert into stock_movements (business_id, outlet_id, item_id, kind, qty, occurred_on, ref_id)
      select '${business}', '${outlet}', '${item}', 'usage', -1000, business_date, id from business_days where id = '${dayId}'`)
    await db.exec(`select app.build_day_draft_core('${dayId}', '${settled.settlement_id}')`)
    const d = (await drafts()).at(-1)!
    const l = await lines(d.id as string)
    expect(sum(l, 'debit')).toBe(sum(l, 'credit'))
    // Kopi 3 x 4.000 = 12.000, compliment 3.000, tidak langsung 3 x 400 + 300 = 1.500.
    expect(byRole(l, 'cogs_food') + byRole(l, 'cogs_beverage')).toBe(12000)
    expect(byRole(l, 'cogs_complimentary')).toBe(3000)
    expect(byRole(l, 'cogs_indirect')).toBe(1500)
    expect(byRole(l, 'overhead_applied')).toBe(-1500)
    // Persediaan keluar 1.000 gram x Rp15 = 15.000, sama dengan biaya langsung: tanpa selisih.
    expect(l.filter(r => r.memo === 'Pemakaian bahan').reduce((n, r) => n + Number(r.credit), 0)).toBe(15000)
    expect(d.cost_variance).toBe('0.00')
    await as(users.owner, `select post_journal_draft('${d.id}')`)
    const rows = await tb()
    expect(tbTotal(rows, 'debit')).toBe(tbTotal(rows, 'credit'))
  })
})

describe('diskon dan pembulatan', () => {
  it('diskon baris dan diskon pesanan masuk akun terpisah, drafnya tetap seimbang', async () => {
    await reopen()
    await db.exec(`insert into shifts (business_id, outlet_id, business_day_id, device_id, number, opened_by, opening_cash)
      select '${business}', '${outlet}', business_day_id, device_id, number + 1, opened_by, 0 from shifts where business_day_id = '${dayId}' order by number desc limit 1`)
    const bill = await sell({
      items: [{ menu_item_id: kopi, qty: 2, discount: { mode: 'percent', value: 1000, reason: 'Kopi tumpah', approval: pin(users.manager) } }],
      order_discount: { mode: 'amount', value: 2000, reason: 'Ulang tahun', approval: pin(users.manager) },
      payments: [{ method_id: cash, tendered: 30000 }],
      expected_total: 27500,
    }).catch(error => error as Error)
    expect(bill).toBeTypeOf('string')
    await db.exec(`update shifts set closed_at = now(), closed_by = opened_by, counted_cash = 0, expected_cash = 0 where business_day_id = '${dayId}' and closed_at is null`)
    await settle()
    const d = (await drafts()).at(-1)!
    expect(d.status).toBe('draft')
    const l = await lines(d.id as string)
    expect(sum(l, 'debit')).toBe(sum(l, 'credit'))
    expect(byRole(l, 'discount_item')).toBe(3000)
    expect(byRole(l, 'discount_bill')).toBe(2000)
  })
})
