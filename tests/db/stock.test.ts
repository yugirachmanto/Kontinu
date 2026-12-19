import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createDatabase, id } from './harness'

// Tahap I3b: stok masuk manual, pemakaian dari BoM saat Settlement, opname (Stock Awal), izin.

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
const stockIn = (user: string, lines: unknown[], note: string | null = null) =>
  as(user, `select record_stock_in('${outlet}', ${q(lines)}, ${note ? `'${note}'` : 'null'})`)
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

describe('izin', () => {
  it('bawaan: pemilik dan manager; kasir tidak', async () => {
    for (const [user, ok] of [
      [users.owner, true],
      [users.manager, true],
      [users.cashier, false],
    ] as const) {
      for (const p of ['manage_stock', 'approve_count']) {
        expect((await one(user, `select can_i('${business}', '${p}') as ok`)).ok).toBe(ok)
      }
    }
  })
})

describe('stok masuk manual', () => {
  it('mencatat dalam satuan stok, dengan konversi satuan beli', async () => {
    await stockIn(users.manager, [
      { item_id: item.kopi, qty: 2, uom_id: await uom('KG') },
      { item_id: item.susu, qty: 500 },
    ], 'belanja pagi')
    expect(await balance(item.kopi)).toBe(2000)
    expect(await balance(item.susu)).toBe(500)
  })

  it('semua atau tidak sama sekali; pesan menyebut nomor baris', async () => {
    const msg = await fails(() => stockIn(users.manager, [{ item_id: item.kopi, qty: 5 }, { item_id: item.susu, qty: 0 }]))
    expect(msg).toMatch(/Baris 2.*jumlah lebih dari nol/)
    expect(await balance(item.kopi)).toBe(2000)
  })

  it('item langsung dibebankan tidak distok; item ganda ditolak', async () => {
    expect(await fails(() => stockIn(users.manager, [{ item_id: item.sayur, qty: 5 }]))).toMatch(/langsung dibebankan/)
    expect(await fails(() => stockIn(users.manager, [{ item_id: item.kopi, qty: 1 }, { item_id: item.kopi, qty: 1 }]))).toMatch(/dua kali/)
  })

  it('kasir dan usaha lain ditolak', async () => {
    expect(await fails(() => stockIn(users.cashier, [{ item_id: item.kopi, qty: 1 }]))).toMatch(/izin untuk stok/)
    expect(await fails(() => stockIn(users.otherOwner, [{ item_id: item.kopi, qty: 1 }]))).toMatch(/izin untuk stok/)
  })

  it('stok tidak bisa ditulis langsung', async () => {
    expect(await fails(() => as(users.owner, `insert into stock_movements (business_id, outlet_id, item_id, kind, qty, occurred_on) values ('${business}', '${outlet}', '${item.kopi}', 'in', 5, current_date)`))).toMatch(/permission|policy|row-level/i)
    expect(await fails(() => as(users.owner, `delete from stock_movements`))).toMatch(/permission|policy|row-level/i)
  })
})

describe('opname dan Stock Awal', () => {
  let first: string

  it('Stock Awal: penghitung tidak bisa menyetujui sendiri, termasuk pemilik', async () => {
    first = await saveCount(users.manager, [{ item_id: item.kopi, qty: 1800 }, { item_id: item.susu, qty: 500 }])
    await as(users.manager, `select submit_stock_count('${first}')`)
    expect(await fails(() => as(users.manager, `select approve_stock_count('${first}')`))).toMatch(/orang lain/)
    expect(await fails(() => as(users.cashier, `select approve_stock_count('${first}')`))).toMatch(/izin untuk stok/)
    expect(await fails(() => as(users.owner, `select save_stock_count('${outlet}', '${first}', '[]'::jsonb, null)`))).toMatch(/Hanya penghitung/)
  })

  it('pemilik menyetujui: opname pertama menjadi Stock Awal, selisih dicatat', async () => {
    const r = (await one(users.owner, `select approve_stock_count('${first}') as r`)).r as { opening: boolean; adjusted: number }
    expect(r).toEqual({ opening: true, adjusted: 1 })
    expect(await balance(item.kopi)).toBe(1800)
    const c = await one(users.owner, `select is_opening, status from stock_counts where id = '${first}'`)
    expect(c).toEqual({ is_opening: true, status: 'approved' })
    const l = await one(users.owner, `select system_qty::int as s, counted_qty::int as c from stock_count_lines where count_id = '${first}' and item_id = '${item.kopi}'`)
    expect(l).toEqual({ s: 2000, c: 1800 })
    const m = await one(users.owner, `select kind, qty::int as qty from stock_movements where ref_id = '${first}'`)
    expect(m).toEqual({ kind: 'opening', qty: -200 })
  })

  it('satu opname terbuka per outlet; yang disetujui tidak bisa diubah', async () => {
    const second = await saveCount(users.owner, [{ item_id: item.kopi, qty: 1700 }])
    expect(await fails(() => saveCount(users.manager, []))).toMatch(/belum selesai/)
    expect(await fails(() => as(users.owner, `select approve_stock_count('${first}')`))).toMatch(/sudah diajukan/)
    expect(await fails(() => as(users.owner, `select submit_stock_count('${first}')`))).toMatch(/Hanya penghitung|sudah diajukan/)
    await as(users.owner, `select cancel_stock_count('${second}')`)
    expect((await one(users.owner, `select status from stock_counts where id = '${second}'`)).status).toBe('cancelled')
  })

  it('opname berikutnya bukan Stock Awal; ditolak harus beralasan dan tidak mengubah stok', async () => {
    const c = await saveCount(users.owner, [{ item_id: item.kopi, qty: 1500 }])
    expect(await fails(() => as(users.owner, `select submit_stock_count('${randomUUID()}')`))).toMatch(/tidak ditemukan/)
    await as(users.owner, `select submit_stock_count('${c}')`)
    expect(await fails(() => as(users.manager, `select reject_stock_count('${c}', '  ')`))).toMatch(/alasan/)
    await as(users.manager, `select reject_stock_count('${c}', 'Hitung ulang rak 2')`)
    expect(await balance(item.kopi)).toBe(1800)
    expect((await one(users.owner, `select status, reject_reason from stock_counts where id = '${c}'`))).toEqual({ status: 'rejected', reject_reason: 'Hitung ulang rak 2' })

    const d = await saveCount(users.manager, [{ item_id: item.kopi, qty: 1500 }])
    await as(users.manager, `select submit_stock_count('${d}')`)
    const r = (await one(users.owner, `select approve_stock_count('${d}') as r`)).r as { opening: boolean }
    expect(r.opening).toBe(false)
    expect(await balance(item.kopi)).toBe(1500)
    expect((await one(users.owner, `select kind from stock_movements where ref_id = '${d}'`)).kind).toBe('count')
  })

  it('opname kosong tidak bisa diajukan; item langsung dibebankan ditolak', async () => {
    expect(await fails(() => saveCount(users.manager, [{ item_id: item.sayur, qty: 3 }]))).toMatch(/langsung dibebankan/)
    const e = await saveCount(users.manager, [])
    expect(await fails(() => as(users.manager, `select submit_stock_count('${e}')`))).toMatch(/masih kosong/)
    await as(users.manager, `select cancel_stock_count('${e}')`)
  })

  it('opname yang ditinggalkan bisa dibatalkan penyetuju; yang tak berizin tetap ditolak', async () => {
    const c = await saveCount(users.manager, [{ item_id: item.susu, qty: 300 }])
    expect(await fails(() => as(users.cashier, `select cancel_stock_count('${c}')`))).toMatch(/izin untuk stok/)
    expect(await fails(() => as(users.otherOwner, `select cancel_stock_count('${c}')`))).toMatch(/izin untuk stok/)
    await as(users.owner, `select cancel_stock_count('${c}')`)
    expect(await one(users.owner, `select status, decided_by from stock_counts where id = '${c}'`)).toEqual({ status: 'cancelled', decided_by: users.owner })
    await as(users.owner, `select set_role_permission('${business}', 'manager', 'approve_count', false)`)
    const d = await saveCount(users.owner, [{ item_id: item.susu, qty: 300 }])
    expect(await fails(() => as(users.manager, `select cancel_stock_count('${d}')`))).toMatch(/izin untuk stok/)
    await as(users.owner, `select cancel_stock_count('${d}')`)
    await as(users.owner, `select set_role_permission('${business}', 'manager', 'approve_count', true)`)
  })

  it('izin Setujui Opname bisa dicabut dari manager', async () => {
    await as(users.owner, `select set_role_permission('${business}', 'manager', 'approve_count', false)`)
    const c = await saveCount(users.owner, [{ item_id: item.susu, qty: 400 }])
    await as(users.owner, `select submit_stock_count('${c}')`)
    expect(await fails(() => as(users.manager, `select approve_stock_count('${c}')`))).toMatch(/izin untuk stok/)
    await as(users.owner, `select set_role_permission('${business}', 'manager', 'approve_count', true)`)
    await as(users.manager, `select approve_stock_count('${c}')`)
    expect(await balance(item.susu)).toBe(400)
  })
})

describe('pemakaian dari BoM saat Settlement', () => {
  let dayId: string

  async function sell(total: number) {
    const body = {
      id: randomUUID(),
      order_type: 'dine_in',
      ordered_at: new Date().toISOString(),
      receipt_seq: ++seq,
      cashier_id: users.cashier,
      items: [{ menu_item_id: menu.kopi, qty: 2 }],
      payments: [{ method_id: cash, tendered: total }],
      expected_total: total,
    }
    await one(users.cashier, `select record_sale('${token}', ${q(body)}) as r`)
  }

  beforeAll(async () => {
    const day = await today()
    await as(users.owner, `select set_item_price('${item.kopi}', '${await uom('GRAM')}', 250, '${day}')`)
    const bom = (
      await one(users.owner, `select save_bom_draft('${business}', ${q({ menu_item_id: menu.kopi, kind: 'produced', lines: [{ action: 'add', item_id: item.kopi, qty: 18 }, { action: 'add', item_id: item.sayur, qty: 5 }] })}) as id`)
    ).id
    await as(users.owner, `select approve_bom('${bom}', '${day}')`)
    await sell(36000)
    dayId = (await db.query<{ id: string }>(`select id from business_days where outlet_id = '${outlet}' and closed_at is null`)).rows[0]!.id
    await one(users.cashier, `select close_shift('${token}', jsonb_build_object('id', '${shiftId}', 'counted_cash', 36000)) as r`)
  })

  it('Settlement mengurangi stok sesuai BoM; item langsung dibebankan tidak ikut', async () => {
    const before = await balance(item.kopi)
    await as(users.owner, `select settle_day('${dayId}', null, true)`)
    expect(await balance(item.kopi)).toBe(before - 36)
    const used = await db.query<{ item_id: string; qty: string }>(`select item_id, qty from stock_movements where kind = 'usage' and ref_id = '${dayId}'`)
    expect(used.rows).toHaveLength(1)
    expect(Number(used.rows[0]!.qty)).toBe(-36)
  })

  it('buka ulang membuang pemakaian; Settlement lagi mencatatnya sekali saja', async () => {
    const before = await balance(item.kopi)
    await as(users.owner, `select reopen_day('${dayId}', 'koreksi')`)
    expect(await balance(item.kopi)).toBe(before + 36)
    await as(users.owner, `select settle_day('${dayId}', null, true)`)
    expect(await balance(item.kopi)).toBe(before)
    await as(users.owner, `select reopen_day('${dayId}', 'koreksi lagi')`)
    await as(users.owner, `select settle_day('${dayId}', null, true)`)
    expect(await balance(item.kopi)).toBe(before)
  })
})

describe('ringkasan stok', () => {
  it('memuat stok, tanda negatif, dan nilai bagi yang boleh melihat biaya', async () => {
    await stockIn(users.owner, [{ item_id: item.susu, qty: 10 }])
    await db.exec(`insert into stock_movements (business_id, outlet_id, item_id, kind, qty, occurred_on) values ('${business}', '${outlet}', '${item.susu}', 'count', -5000, current_date)`)
    const o = (await one(users.owner, `select stock_overview('${outlet}') as o`)).o as {
      opening_done: boolean
      items: { code: string; qty: number; negative: boolean; value: number | null }[]
    }
    expect(o.opening_done).toBe(true)
    expect(o.items.map(i => i.code)).toEqual(['KOP-01', 'SUS-01'])
    expect(o.items.find(i => i.code === 'SUS-01')!.negative).toBe(true)
    expect(o.items.find(i => i.code === 'KOP-01')!.value).not.toBeNull()
  })

  it('kasir dan usaha lain tidak bisa melihat', async () => {
    expect(await fails(() => as(users.cashier, `select stock_overview('${outlet}')`))).toMatch(/izin melihat stok/)
    expect(await fails(() => as(users.otherOwner, `select stock_overview('${outlet}')`))).toMatch(/izin melihat stok/)
    expect(await rows(users.cashier, `select id from stock_movements`)).toHaveLength(0)
    expect(await rows(users.otherOwner, `select id from stock_counts`)).toHaveLength(0)
  })
})
