import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createDatabase, id } from './harness'

// Tahap I3a: BoM dan harga bertanggal mundur, impor, setujui semua draf, Hitung Ulang HPP, onboarding.

let db: Awaited<ReturnType<typeof createDatabase>>['db']
let as: Awaited<ReturnType<typeof createDatabase>>['as']

const users = { admin: id(1), owner: id(2), cashier: id(3), otherOwner: id(4) }
let business: string
let outlet: string
let token: string
let shiftId: string
let cash: string
let seq = 0
const item = {} as Record<'kopi' | 'susu', string>
const menu = {} as Record<'kopi' | 'teh', string>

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
interface Recalc {
  applied: boolean
  lines_changed: number
  lines_still_open: number
  cost_before: number
  cost_after: number
  days: { changed: number; still_open: number }[]
}
const recalc = async (user: string, from: string, to: string, overwrite = false, apply = false, target: string | null = null) =>
  (
    await one(
      user,
      `select recalc_cost('${business}', ${target ? `'${target}'` : 'null'}, '${from}', '${to}', ${overwrite}, ${apply}) as r`,
    )
  ).r as Recalc

beforeAll(async () => {
  ;({ db, as } = await createDatabase())
  await db.exec(`
    insert into auth.users (id, email, email_confirmed_at) values
      ('${users.admin}', 'admin@uji.test', now()),
      ('${users.owner}', 'pemilik@uji.test', now()),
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
  await as(users.owner, `select invite_member('${business}', 'kasir@uji.test', 'cashier', array['${outlet}']::uuid[])`)
  await as(users.cashier, `select accept_invitation('${(await one(users.cashier, 'select id from my_invitations()')).id}')`)

  const cat = (await one(users.owner, `insert into menu_categories (business_id, name) values ('${business}', 'Menu') returning id`)).id
  for (const [key, name, price] of [
    ['kopi', 'Kopi', 18000],
    ['teh', 'Teh', 8000],
  ] as const) {
    menu[key] = (await one(users.owner, `insert into menu_items (business_id, category_id, name, price) values ('${business}', '${cat}', '${name}', ${price}) returning id`)).id as string
  }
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
  const device = (await one(users.owner, `select add_device('${outlet}', '') as id`)).id as string
  const code = (await db.query<{ code: string }>(`select code from device_pair_codes where device_id = '${device}'`)).rows[0]!.code
  token = ((await one(users.owner, `select claim_device('${code}') as r`)).r as { token: string }).token
  shiftId = randomUUID()
  await one(users.cashier, `select open_shift('${token}', jsonb_build_object('id', '${shiftId}', 'opening_cash', 0)) as r`)
}, 60_000)

afterAll(() => db.close())

describe('Hitung Ulang HPP', () => {
  let kopi: string
  let teh: string
  let dayId: string
  let day: string

  async function sell(target: string, total: number) {
    const body = {
      id: randomUUID(),
      order_type: 'dine_in',
      ordered_at: new Date().toISOString(),
      receipt_seq: ++seq,
      cashier_id: users.cashier,
      items: [{ menu_item_id: target, qty: 1 }],
      payments: [{ method_id: cash, tendered: total }],
      expected_total: total,
    }
    await one(users.cashier, `select record_sale('${token}', ${q(body)}) as r`)
    return body.id
  }
  const line = async (order: string) =>
    (await db.query<{ unit_cost: number | null; unit_direct_cost: number | null }>(`select unit_cost, unit_direct_cost from order_items where order_id = '${order}'`)).rows[0]!

  beforeAll(async () => {
    kopi = await sell(menu.kopi, 18000)
    teh = await sell(menu.teh, 8000)
    dayId = (await db.query<{ id: string }>(`select id from business_days where outlet_id = '${outlet}'`)).rows[0]!.id
    await one(users.cashier, `select close_shift('${token}', jsonb_build_object('id', '${shiftId}', 'counted_cash', 26000)) as r`)
    await as(users.owner, `select settle_day('${dayId}', null, true)`)
    day = await today()
  })

  it('tanpa BoM: semua baris tetap kosong', async () => {
    expect(await line(kopi)).toEqual({ unit_cost: null, unit_direct_cost: null })
    const r = await recalc(users.owner, day, day)
    expect(r.lines_changed).toBe(0)
    expect(r.lines_still_open).toBe(2)
  })

  it('BoM dan harga menyusul: pratinjau tidak mengubah, terapkan mengisi baris yang kosong saja', async () => {
    await as(users.owner, `select set_item_price('${item.kopi}', '${await uom('GRAM')}', 250, '${day}')`)
    const bom = (
      await one(users.owner, `select save_bom_draft('${business}', ${q({ menu_item_id: menu.kopi, kind: 'produced', lines: [{ action: 'add', item_id: item.kopi, qty: 18 }] })}) as id`)
    ).id
    await as(users.owner, `select approve_bom('${bom}', '${day}')`)

    const preview = await recalc(users.owner, day, day)
    expect(preview).toMatchObject({ applied: false, lines_changed: 1, lines_still_open: 1, cost_before: 0, cost_after: 4950 })
    expect(await line(kopi)).toEqual({ unit_cost: null, unit_direct_cost: null })

    const done = await recalc(users.owner, day, day, false, true)
    expect(done).toMatchObject({ applied: true, lines_changed: 1, lines_still_open: 1 })
    // 18 g x 250 = 4.500, ditambah biaya tidak langsung 10 persen.
    expect(await line(kopi)).toEqual({ unit_direct_cost: 4500, unit_cost: 4950 })
    expect(await line(teh)).toEqual({ unit_direct_cost: null, unit_cost: null })

    const history = await one(users.owner, `select lines_changed, cost_before::int as before, cost_after::int as after, overwrite from cost_recalcs where business_id = '${business}'`)
    expect(history).toEqual({ lines_changed: 1, before: 0, after: 4950, overwrite: false })
    const summary = (await db.query<{ same: boolean }>(`select summary = app.day_summary('${dayId}') as same from settlements where business_day_id = '${dayId}'`)).rows[0]!
    expect(summary.same).toBe(true)
  })

  it('hitung ulang kedua tidak mengubah apa pun, kecuali timpa semua', async () => {
    expect((await recalc(users.owner, day, day, false, true)).lines_changed).toBe(0)
    await as(users.owner, `select set_indirect_cost('${business}', 0)`)
    expect((await recalc(users.owner, day, day, false, true)).lines_changed).toBe(0)
    const over = await recalc(users.owner, day, day, true, true, outlet)
    expect(over.lines_changed).toBe(1)
    expect(await line(kopi)).toEqual({ unit_direct_cost: 4500, unit_cost: 4500 })
    expect((await rows(users.owner, `select id from cost_recalcs where business_id = '${business}'`)).length).toBe(2)
  })

  it('hanya pemilik; usaha lain dan kasir ditolak', async () => {
    for (const user of [users.cashier, users.otherOwner]) {
      expect(await fails(async () => recalc(user, day, day))).toMatch(/Hanya pemilik/)
      expect(await rows(user, `select id from cost_recalcs where business_id = '${business}'`)).toHaveLength(0)
    }
  })

  it('rentang tidak valid ditolak', async () => {
    expect(await fails(async () => recalc(users.owner, day, '2000-01-01'))).toMatch(/rentang tanggal/)
    expect(await fails(async () => recalc(users.owner, '2020-01-01', day))).toMatch(/paling awal|93 hari/)
  })
})

describe('tanggal mundur dan periode terkunci', () => {
  let lockFrom: string

  beforeAll(async () => {
    // Data penjualan tertua 60 hari lalu: batas bawah jadi awal periode yang masih terbuka.
    await db.exec(`
      insert into business_days (business_id, outlet_id, business_date, opened_by, closed_at, closed_by)
        values ('${business}', '${outlet}', app.business_today('${business}') - 60, '${users.owner}', now(), '${users.owner}');
    `)
    lockFrom = (await db.query<{ d: string }>(`select app.cost_floor('${business}')::text as d`)).rows[0]!.d
  })

  it('batas bawah: awal bulan yang belum dikunci, bukan 60 hari lalu', async () => {
    const r = (await db.query<{ ok: boolean }>(`select '${lockFrom}'::date = date_trunc('month', app.business_today('${business}') - 3)::date as ok`)).rows[0]!
    expect(r.ok).toBe(true)
  })

  it('harga awal boleh mundur sampai batas itu, tidak lebih awal', async () => {
    await as(users.owner, `insert into item_purchase_uoms (business_id, item_id, uom_id, factor, valid_from) values ('${business}', '${item.kopi}', '${await uom('KG')}', 1000, '${await today()}')`)
    // Satuan beli baru tercatat hari ini: tanggal mundur memakai isi pertama yang tercatat.
    await as(users.owner, `select set_item_price('${item.kopi}', '${await uom('KG')}', 250000, '${lockFrom}')`)
    expect((await one(users.owner, `select unit_price::int as p from item_prices where item_id = '${item.kopi}' and valid_from = '${lockFrom}'`)).p).toBe(250)
    const before = (await db.query<{ d: string }>(`select ('${lockFrom}'::date - 1)::text as d`)).rows[0]!.d
    expect(await fails(async () => as(users.owner, `select set_item_price('${item.kopi}', '${await uom('GRAM')}', 250, '${before}')`))).toMatch(/paling awal/)
  })

  it('BoM boleh bertanggal mundur sampai batas itu', async () => {
    const bom = (
      await one(users.owner, `select save_bom_draft('${business}', ${q({ menu_item_id: menu.teh, kind: 'produced', lines: [{ action: 'add', item_id: item.susu, qty: 100 }] })}) as id`)
    ).id
    const before = (await db.query<{ d: string }>(`select ('${lockFrom}'::date - 1)::text as d`)).rows[0]!.d
    expect(await fails(async () => as(users.owner, `select approve_bom('${bom}', '${before}')`))).toMatch(/paling awal/)
    await as(users.owner, `select approve_bom('${bom}', '${lockFrom}')`)
    expect((await one(users.owner, `select valid_from::text as d from boms where id = '${bom}'`)).d).toBe(lockFrom)
  })

  it('hitung ulang sebelum batas ditolak', async () => {
    const before = (await db.query<{ d: string }>(`select ('${lockFrom}'::date - 1)::text as d`)).rows[0]!.d
    expect(await fails(async () => recalc(users.owner, before, await today()))).toMatch(/paling awal/)
  })
})

describe('impor dan setujui semua draf', () => {
  it('impor Harga Awal: semua atau tidak sama sekali', async () => {
    const day = await today()
    const ok = (await one(users.owner, `select import_prices('${business}', ${q([{ code: 'kop-01', uom: 'gram', price: 300, starts: day }])}) as r`)).r
    expect(ok).toEqual({ saved: 1 })
    expect((await one(users.owner, `select unit_price::int as p from item_prices where item_id = '${item.kopi}' and valid_from = '${day}'`)).p).toBe(300)

    const bad = q([
      { code: 'SUS-01', uom: 'GRAM', price: 40, starts: day },
      { code: 'TIDAK-ADA', uom: 'GRAM', price: 1, starts: day },
    ])
    expect(await fails(async () => as(users.owner, `select import_prices('${business}', ${bad})`))).toMatch(/Baris 2: kode item TIDAK-ADA/)
    expect((await rows(users.owner, `select id from item_prices where item_id = '${item.susu}'`)).length).toBe(0)
    expect(await fails(async () => as(users.owner, `select import_prices('${business}', ${q([{ code: 'SUS-01', uom: 'KUBUS', price: 1 }])})`))).toMatch(/satuan KUBUS/)
    expect(await fails(async () => as(users.owner, `select import_prices('${business}', ${q([{ code: 'SUS-01', uom: 'GRAM', price: 0 }])})`))).toMatch(/Baris 1 \(SUS-01\)/)
  })

  it('impor BoM menjadi draf; setujui semua melewati yang tidak lengkap', async () => {
    const day = await today()
    const saved = (
      await one(
        users.owner,
        `select import_boms('${business}', ${q({
          menus: [
            { menu: 'kopi', kind: 'produced', lines: [{ item: 'KOP-01', qty: 20 }, { item: 'SUS-01', qty: 100 }] },
            { menu: 'Teh', kind: 'produced', lines: [] },
          ],
        })}) as r`,
      )
    ).r
    expect(saved).toEqual({ saved: 2 })
    expect((await rows(users.owner, `select id from boms where business_id = '${business}' and status = 'draft'`)).length).toBe(2)

    const r = (await one(users.owner, `select approve_all_boms('${business}', '${day}') as r`)).r as { approved: number; skipped: { name: string; reason: string }[] }
    expect(r.approved).toBe(1)
    expect(r.skipped).toEqual([{ name: 'Teh', reason: 'BoM masih kosong. Tambah bahan dulu.' }])
    expect((await one(users.owner, `select count(*)::int as n from boms where menu_item_id = '${menu.kopi}' and status = 'approved'`)).n).toBe(2)
  })

  it('impor BoM: menu atau item tidak dikenal ditolak', async () => {
    expect(await fails(async () => as(users.owner, `select import_boms('${business}', ${q({ menus: [{ menu: 'Bakso', lines: [] }] })})`))).toMatch(/Menu Bakso tidak ditemukan/)
    expect(
      await fails(async () => as(users.owner, `select import_boms('${business}', ${q({ menus: [{ menu: 'Kopi', lines: [{ item: 'XXX', qty: 1 }] }] })})`)),
    ).toMatch(/kode item XXX/)
  })

  it('kasir tidak bisa mengimpor atau menyetujui', async () => {
    for (const sql of [
      `select import_prices('${business}', ${q([{ code: 'KOP-01', uom: 'GRAM', price: 1 }])})`,
      `select import_boms('${business}', ${q({ menus: [{ menu: 'Kopi', lines: [] }] })})`,
      `select approve_all_boms('${business}', '2026-12-19')`,
    ]) {
      expect(await fails(async () => as(users.cashier, sql))).toMatch(/Tidak ada izin|Hanya pemilik/)
    }
  })
})

describe('ringkasan onboarding', () => {
  it('menghitung kemajuan', async () => {
    const r = (await one(users.owner, `select inventory_onboarding('${business}') as r`)).r as Record<string, number | string>
    expect(r).toMatchObject({ items: 2, items_stocked: 2, items_with_price: 1,
      bom_items_without_price: 1, menus: 2, menus_with_bom: 2, menus_with_draft: 0, indirect_cost_bps: 0 })
    expect(Number(r.sales_lines_without_cost)).toBeGreaterThanOrEqual(0)
  })

  it('kasir dan usaha lain ditolak; fungsi pembantu tertutup', async () => {
    for (const user of [users.cashier, users.otherOwner]) {
      expect(await fails(async () => as(user, `select inventory_onboarding('${business}')`))).toMatch(/tidak punya izin/)
    }
    for (const sql of [`select app.cost_floor('${business}')`, `select app.cost_lock_from('${business}')`]) {
      expect(await fails(async () => as(users.owner, sql))).toMatch(/permission denied/)
    }
  })
})
