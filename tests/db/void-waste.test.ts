import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createDatabase, id } from './harness'

// Void: porsi sudah dibuat menjadi Waste; belum dibuat dan di-void sesudah opname menjadi Koreksi Opname.

let db: Awaited<ReturnType<typeof createDatabase>>['db']
let as: Awaited<ReturnType<typeof createDatabase>>['as']

const users = { admin: id(1), owner: id(2), manager: id(3), cashier: id(4), otherOwner: id(5) }
let business: string
let outlet: string
let token: string
let shiftId: string
let cash: string
let seq = 0
const item = {} as Record<'kopi' | 'susu' | 'sayur', string>
const menu = {} as Record<'kopi', string>

const rows = async (user: string | null, sql: string) => (await as(user, sql)).rows
const one = async (user: string | null, sql: string) => (await rows(user, sql))[0]!
const q = (value: unknown) => `'${JSON.stringify(value).replace(/'/g, "''")}'::jsonb`
const today = async () => (await db.query<{ d: string }>(`select app.business_today('${business}')::text as d`)).rows[0]!.d
const uom = async (name: string) => (await one(users.owner, `select id from uoms where business_id = '${business}' and name = '${name}'`)).id as string
const fails = async (fn: () => Promise<unknown>) => {
  try {
    await fn()
  } catch (error) {
    return (error as Error).message
  }
  return 'berhasil'
}
const balance = async (target: string) =>
  Number((await db.query<{ b: string }>(`select app.stock_balance('${outlet}', '${target}') as b`)).rows[0]!.b)
/** Pergerakan masuk langsung dalam satuan stok, pengganti penerimaan barang (diuji di receipts.test.ts). */
const stockIn = async (lines: { item_id: string; qty: number }[]) => {
  for (const l of lines) {
    await db.exec(`insert into stock_movements (business_id, outlet_id, item_id, kind, qty, occurred_on) values ('${business}', '${outlet}', '${l.item_id}', 'in', ${l.qty}, app.business_date_now('${outlet}'))`)
  }
}
const saveCount = async (user: string, lines: unknown[], target: string | null = null) =>
  (await one(user, `select save_stock_count('${outlet}', ${target ? `'${target}'` : 'null'}, ${q(lines)}, null) as id`)).id as string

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
  const other = (await one(users.admin, `select create_business('Usaha Lain', 'Pusat', 'U2', 'Asia/Jakarta', 'lain@uji.test') as id`)).id as string
  await as(users.otherOwner, `select accept_invitation('${(await one(users.otherOwner, 'select id from my_invitations()')).id}')`)
  for (const b of [business, other]) await as(users.admin, `select admin_set_product('${b}', 'purchasing_inventory', true, null)`)
  await as(users.admin, `select admin_set_product('${business}', 'accounting', true, null)`)
  outlet = (await db.query<{ id: string }>(`select id from outlets where business_id = '${business}'`)).rows[0]!.id
  for (const [email, user, role] of [
    ['manager@uji.test', users.manager, 'manager'],
    ['kasir@uji.test', users.cashier, 'cashier'],
  ] as const) {
    await as(users.owner, `select invite_member('${business}', '${email}', '${role}', array['${outlet}']::uuid[])`)
    await as(user, `select accept_invitation('${(await one(user, 'select id from my_invitations()')).id}')`)
  }

  const cat = (await one(users.owner, `insert into menu_categories (business_id, name) values ('${business}', 'Menu') returning id`)).id
  menu.kopi = (await one(users.owner, `insert into menu_items (business_id, category_id, name, price) values ('${business}', '${cat}', 'Kopi', 18000) returning id`)).id as string
  cash = (await one(users.owner, `select id from payment_methods where business_id = '${business}' and kind = 'cash'`)).id as string
  const kering = (await one(users.owner, `select id from item_categories where business_id = '${business}' and name = 'Bahan Kering'`)).id as string
  for (const [key, code, name] of [
    ['kopi', 'KOP-01', 'Biji Kopi'],
    ['susu', 'SUS-01', 'Susu'],
  ] as const) {
    item[key] = (
      await one(users.owner, `insert into items (business_id, code, name, category_id, stock_uom_id) values ('${business}', '${code}', '${name}', '${kering}', '${await uom('GRAM')}') returning id`)
    ).id as string
  }
  // Kategori langsung dibebankan: itemnya tidak distok.
  const expenseCat = (await one(users.owner, `select id from item_categories where business_id = '${business}' and cost_treatment = 'expense' limit 1`))?.id as string | undefined
  const cat2 =
    expenseCat ??
    ((await one(users.owner, `insert into item_categories (business_id, name, cost_treatment) values ('${business}', 'Sayur Uji', 'expense') returning id`)).id as string)
  item.sayur = (
    await one(users.owner, `insert into items (business_id, code, name, category_id, stock_uom_id) values ('${business}', 'SAY-01', 'Sayur', '${cat2}', '${await uom('GRAM')}') returning id`)
  ).id as string
  await as(users.owner, `insert into item_purchase_uoms (business_id, item_id, uom_id, factor, valid_from) values ('${business}', '${item.kopi}', '${await uom('KG')}', 1000, '${await today()}')`)

  const device = (await one(users.owner, `select add_device('${outlet}', '') as id`)).id as string
  const code = (await db.query<{ code: string }>(`select code from device_pair_codes where device_id = '${device}'`)).rows[0]!.code
  token = ((await one(users.owner, `select claim_device('${code}') as r`)).r as { token: string }).token
  shiftId = randomUUID()
  await one(users.cashier, `select open_shift('${token}', jsonb_build_object('id', '${shiftId}', 'opening_cash', 0)) as r`)
}, 60_000)

afterAll(() => db.close())

const now = () => new Date().toISOString()
const pause = () => new Promise(r => setTimeout(r, 30))

async function sell(qty: number, orderedAt = now()) {
  const id = randomUUID()
  const body = {
    id,
    order_type: 'dine_in',
    ordered_at: orderedAt,
    receipt_seq: ++seq,
    cashier_id: users.cashier,
    items: [{ menu_item_id: menu.kopi, qty }],
    payments: [{ method_id: cash, tendered: qty * 18000 }],
    expected_total: qty * 18000,
  }
  await one(users.cashier, `select record_sale('${token}', ${q(body)}) as r`)
  return id
}
const dayId = async () => (await db.query<{ id: string }>(`select id from business_days where outlet_id = '${outlet}' and closed_at is null`)).rows[0]!.id
const count = async (qty: number, extra: Record<string, unknown> = {}) => {
  const c = await saveCount(users.manager, [{ item_id: item.kopi, qty, ...extra }])
  await as(users.manager, `select submit_stock_count('${c}')`)
  return c
}
const approve = (c: string) => as(users.owner, `select approve_stock_count('${c}')`)
const line = async (c: string) => one(users.owner, `select system_qty::int as s, counted_qty::int as c from stock_count_lines where count_id = '${c}' and item_id = '${item.kopi}'`)
const settle = async (day: string) => as(users.owner, `select settle_day('${day}', null, true)`)
const closeShift = async () => {
  const total = (await db.query<{ n: string }>(`select app.shift_expected_cash('${shiftId}') as n`)).rows[0]!.n
  await one(users.cashier, `select close_shift('${token}', jsonb_build_object('id', '${shiftId}', 'counted_cash', ${total})) as r`)
}

beforeAll(async () => {
  const day = await today()
  await as(users.owner, `select set_item_price('${item.kopi}', '${await uom('GRAM')}', 250, '${day}')`)
  const bom = (await one(users.owner, `select save_bom_draft('${business}', ${q({ menu_item_id: menu.kopi, kind: 'produced', lines: [{ action: 'add', item_id: item.kopi, qty: 18 }] })}) as id`)).id
  await as(users.owner, `select approve_bom('${bom}', '${day}')`)
  await stockIn([{ item_id: item.kopi, qty: 1000 }])
})

/** Void satu porsi dari pesanan itu, dengan jawaban "sudah dibuat?" bila ada. */
async function voidOne(order: string, reason: string, made?: boolean) {
  const bill = (await db.query<{ id: string }>(`select id from bills where order_id = '${order}'`)).rows[0]!.id
  const line = (await db.query<{ id: string }>(`select id from order_items where order_id = '${order}'`)).rows[0]!.id
  const request = {
    id: randomUUID(),
    bill_id: bill,
    lines: [{ order_item_id: line, qty: 1 }],
    reason,
    made,
    approval: { by: 'own' },
    refunds: [{ method_id: cash, amount: 18000 }],
    expected_refund: 18000,
    voided_at: now(),
    voided_by: users.owner,
    shift_id: shiftId,
  }
  await as(users.owner, `select void_sale_office(${q(request)})`)
}
const moves = (kind: string) => rows(users.owner, `select qty::int as q from stock_movements where kind = '${kind}'`)
const at = async (target: string) =>
  Number((await db.query<{ b: string }>(`select app.stock_balance_at('${outlet}', '${target}', now()) as b`)).rows[0]!.b)

describe('void dan stok', () => {
  let day: string

  it('void sesudah dibuat menjadi Waste, void salah input tidak memakai bahan', async () => {
    const a = await sell(2)
    const b = await sell(2)
    await voidOne(a, 'customer_cancel', true)
    await voidOne(b, 'wrong_input', false)
    day = await dayId()
    // 1000 - 3 porsi terpakai/terbuang.
    expect(await at(item.kopi)).toBe(946)
  })

  it('void belum dibuat sesudah opname disetujui tidak menambah stok; void sudah dibuat tetap Waste', async () => {
    const c1 = await sell(2)
    const c2 = await sell(2)
    await pause()
    // Rak: porsi c1 yang salah input masih utuh di rak (belum dibuat), porsi c2 sudah dipakai.
    const c = await count(892)
    await approve(c)
    expect(await line(c)).toEqual({ s: 874, c: 892 })
    await pause()
    await voidOne(c1, 'wrong_input', false)
    await voidOne(c2, 'complaint')
    expect(await at(item.kopi)).toBe(892)
    await closeShift()
    await settle(day)
    expect(await balance(item.kopi)).toBe(892)
    expect(await moves('count_fix')).toEqual([{ q: -18 }])
    expect(await moves('waste')).toEqual([{ q: -36 }])
    await as(users.owner, `select reopen_day('${day}', 'koreksi')`)
    expect(await rows(users.owner, `select id from stock_movements where kind in ('usage', 'waste', 'count_fix')`)).toHaveLength(0)
    await settle(day)
    expect(await balance(item.kopi)).toBe(892)
    expect(await moves('count_fix')).toEqual([{ q: -18 }])
  })

  it('opname sesudah void melihat stok yang sama dan tidak menggandakan koreksi', async () => {
    await as(users.owner, `select reopen_day('${day}', 'opname lagi')`)
    const c = await count(892)
    await approve(c)
    expect(await line(c)).toEqual({ s: 892, c: 892 })
    await settle(day)
    expect(await balance(item.kopi)).toBe(892)
    expect(await moves('count_fix')).toEqual([{ q: -18 }])
  })

  it('jurnal Settlement mencatat biaya waste', async () => {
    const lines = await db.query<{ role: string; debit: string }>(
      `select l.memo as role, l.debit from journal_draft_lines l join journal_drafts d on d.id = l.draft_id
       where d.business_day_id = '${day}' and l.memo = 'Waste dari void' and d.settlement_id = (select id from settlements where business_day_id = '${day}' order by version desc limit 1)`,
    )
    expect(lines.rows.map(r => [r.role, Number(r.debit)])).toEqual([['Waste dari void', 9000]])
  })
})
