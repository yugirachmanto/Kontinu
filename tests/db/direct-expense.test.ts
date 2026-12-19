import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createDatabase, id } from './harness'

// Tahap I2b: kategori item yang langsung dibebankan saat dibeli (sayur & buah, air, kemasan, guest
// supplies). Bahannya tetap boleh di BoM, biayanya 0 saat Settlement.

let db: Awaited<ReturnType<typeof createDatabase>>['db']
let as: Awaited<ReturnType<typeof createDatabase>>['as']

const users = { admin: id(1), owner: id(2), cashier: id(3), otherOwner: id(4) }
let business: string
let outlet: string
let token: string
let shiftId: string
let cash: string
let buah: string
let seq = 0
const item = {} as Record<'jeruk' | 'tomat' | 'mayo' | 'tepung', string>
const menu = {} as Record<'jus' | 'salad' | 'roti', string>

const rows = async (user: string | null, sql: string) => (await as(user, sql)).rows
const one = async (user: string | null, sql: string) => (await rows(user, sql))[0]!
const q = (value: unknown) => `'${JSON.stringify(value).replace(/'/g, "''")}'::jsonb`
const today = async () => (await db.query<{ d: string }>(`select app.business_today('${business}')::text as d`)).rows[0]!.d
const uom = async (name: string) => (await one(users.owner, `select id from uoms where business_id = '${business}' and name = '${name}'`)).id as string
const account = async (template: string) =>
  (await one(users.owner, `select id from coa_accounts where business_id = '${business}' and template_code = '${template}'`)).id as string
const category = async (name: string) => (await one(users.owner, `select id from item_categories where business_id = '${business}' and name = '${name}'`)).id as string
const fails = async (fn: () => Promise<unknown>) => {
  try {
    await fn()
  } catch (error) {
    return (error as Error).message
  }
  return 'berhasil'
}
const bomFor = async (target: string, lines: Record<string, unknown>[]) => {
  const bom = (await one(users.owner, `select save_bom_draft('${business}', ${q({ menu_item_id: target, kind: 'produced', lines })}) as id`)).id
  await as(users.owner, `select approve_bom('${bom}', '${await today()}')`)
}
const costOf = async (target: string) => {
  const overview = (await one(users.owner, `select bom_overview('${business}') as r`)).r as {
    menus: { id: string; cost: { direct: number | null; reason: string | null } | null }[]
  }
  return overview.menus.find(m => m.id === target)!.cost
}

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
    ['jus', 'Jus Jeruk', 20000],
    ['salad', 'Salad', 30000],
    ['roti', 'Roti Tomat', 15000],
  ] as const) {
    menu[key] = (await one(users.owner, `insert into menu_items (business_id, category_id, name, price) values ('${business}', '${cat}', '${name}', ${price}) returning id`))
      .id as string
  }
  cash = (await one(users.owner, `select id from payment_methods where business_id = '${business}' and kind = 'cash'`)).id as string

  buah = await category('Buah & Sayur')
  const kering = await category('Bahan Kering')
  for (const [key, code, name, unit, cat] of [
    ['jeruk', 'BUA-01', 'Jeruk Peras', 'GRAM', buah],
    ['tomat', 'BUA-02', 'Tomat', 'GRAM', buah],
    ['mayo', 'SAU-01', 'Mayones', 'GRAM', kering],
    ['tepung', 'TEP-01', 'Tepung', 'GRAM', kering],
  ] as const) {
    item[key] = (
      await one(
        users.owner,
        `insert into items (business_id, code, name, category_id, stock_uom_id) values ('${business}', '${code}', '${name}', '${cat}', '${await uom(unit)}') returning id`,
      )
    ).id as string
  }
  await as(users.owner, `select set_item_price('${item.mayo}', '${await uom('GRAM')}', 40, '${await today()}')`)

  const device = (await one(users.owner, `select add_device('${outlet}', '') as id`)).id as string
  const code = (await db.query<{ code: string }>(`select code from device_pair_codes where device_id = '${device}'`)).rows[0]!.code
  token = ((await one(users.owner, `select claim_device('${code}') as r`)).r as { token: string }).token
  shiftId = randomUUID()
  await one(users.cashier, `select open_shift('${token}', jsonb_build_object('id', '${shiftId}', 'opening_cash', 0)) as r`)
}, 60_000)

afterAll(() => db.close())

describe('perlakuan biaya di kategori', () => {
  it('bawaan Persediaan', async () => {
    expect((await one(users.owner, `select cost_treatment, expense_account_id from item_categories where id = '${buah}'`)).cost_treatment).toBe('inventory')
  })

  it('Langsung Dibebankan butuh akun HPP atau beban, dan akun persediaan dikosongkan', async () => {
    const fruit = await account('5.1.01.002')
    expect(await fails(async () => as(users.owner, `update item_categories set cost_treatment = 'expense', expense_account_id = '${fruit}' where id = '${buah}'`))).toMatch(
      /item_categories_inventory_account_only/,
    )
    expect(
      await fails(async () =>
        as(users.owner, `update item_categories set cost_treatment = 'expense', inventory_account_id = null, expense_account_id = '${await account('1.3.01.006')}' where id = '${buah}'`),
      ),
    ).toMatch(/akun HPP atau beban/)
    expect(
      await fails(async () =>
        as(users.owner, `update item_categories set cost_treatment = 'expense', inventory_account_id = null, expense_account_id = '${await account('5.1.00.000')}' where id = '${buah}'`),
      ),
    ).toMatch(/bukan akun judul/)
    expect(await fails(async () => as(users.owner, `update item_categories set expense_account_id = '${fruit}' where id = '${buah}'`))).toMatch(
      /item_categories_expense_account_only/,
    )
    await as(users.owner, `update item_categories set cost_treatment = 'expense', inventory_account_id = null, expense_account_id = '${fruit}' where id = '${buah}'`)
    expect((await one(users.owner, `select cost_treatment from item_categories where id = '${buah}'`)).cost_treatment).toBe('expense')
  })

  it('subkategori tidak punya perlakuan sendiri', async () => {
    const sub = (await one(users.owner, `insert into item_categories (business_id, parent_id, name) values ('${business}', '${buah}', 'Buah Impor') returning id`)).id
    expect(await fails(async () => as(users.owner, `update item_categories set cost_treatment = 'expense' where id = '${sub}'`))).toMatch(
      /item_categories_treatment_on_top/,
    )
  })

  it('kasir dan usaha lain tidak bisa mengubah perlakuan', async () => {
    for (const user of [users.cashier, users.otherOwner]) {
      const changed = await rows(user, `update item_categories set cost_treatment = 'inventory', expense_account_id = null where id = '${buah}' returning id`)
      expect(changed).toHaveLength(0)
    }
  })
})

describe('BoM dan HPP', () => {
  let jus: string
  let salad: string
  let roti: string
  let dayId: string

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
    (await db.query<{ unit_cost: number | null; unit_direct_cost: number | null }>(`select unit_cost, unit_direct_cost from order_items where order_id = '${order}'`))
      .rows[0]!

  beforeAll(async () => {
    await bomFor(menu.jus, [{ action: 'add', item_id: item.jeruk, qty: 250 }])
    await bomFor(menu.salad, [
      { action: 'add', item_id: item.tomat, qty: 100 },
      { action: 'add', item_id: item.mayo, qty: 30 },
    ])
    await bomFor(menu.roti, [
      { action: 'add', item_id: item.tomat, qty: 50 },
      { action: 'add', item_id: item.tepung, qty: 100 },
    ])
  })

  it('bahan langsung dibebankan bernilai 0 dan tidak perlu harga awal', async () => {
    // Semua bahan langsung dibebankan: HPP 0 dan lengkap.
    expect(await costOf(menu.jus)).toEqual({ direct: 0, reason: null })
    // Campuran: hanya bahan persediaan yang dihitung, 30 g x 40.
    expect(await costOf(menu.salad)).toEqual({ direct: 1200, reason: null })
    // Bahan persediaan tanpa harga tetap membuat HPP belum lengkap.
    expect(await costOf(menu.roti)).toEqual({ direct: null, reason: 'no_price' })
  })

  it('Settlement: HPP 0 untuk menu yang semua bahannya langsung dibebankan; tidak masuk cek HPP', async () => {
    jus = await sell(menu.jus, 20000)
    salad = await sell(menu.salad, 30000)
    roti = await sell(menu.roti, 15000)
    dayId = (await db.query<{ id: string }>(`select id from business_days where outlet_id = '${outlet}'`)).rows[0]!.id
    const gaps = (await one(users.owner, `select day_cost_gaps('${dayId}') as r`)).r as { lines_without_cost: number; items: { name: string; reason: string }[] }
    expect(gaps.items.map(i => [i.name, i.reason])).toEqual([['Roti Tomat', 'no_price']])

    await one(users.cashier, `select close_shift('${token}', jsonb_build_object('id', '${shiftId}', 'counted_cash', 65000)) as r`)
    await as(users.owner, `select settle_day('${dayId}', null, true)`)
    expect(await line(jus)).toEqual({ unit_direct_cost: 0, unit_cost: 0 })
    // 1.200 + biaya tidak langsung 10 persen.
    expect(await line(salad)).toEqual({ unit_direct_cost: 1200, unit_cost: 1320 })
    expect(await line(roti)).toEqual({ unit_direct_cost: null, unit_cost: null })
  })

  it('kembali ke Persediaan: bahan itu butuh harga awal lagi', async () => {
    await as(users.owner, `update item_categories set cost_treatment = 'inventory', expense_account_id = null where id = '${buah}'`)
    expect(await costOf(menu.jus)).toEqual({ direct: null, reason: 'no_price' })
    // Hari yang sudah Settlement tidak berubah.
    expect(await line(jus)).toEqual({ unit_direct_cost: 0, unit_cost: 0 })
  })

  it('fungsi pembantu tidak terbuka untuk pengguna', async () => {
    for (const sql of [`select app.item_expensed('${item.jeruk}')`, `select app.check_expense_account('${business}', null)`]) {
      expect(await fails(async () => as(users.owner, sql))).toMatch(/permission denied/)
    }
  })
})

describe('hari ini mengikuti hari bisnis outlet', () => {
  it('lewat tengah malam sebelum jam ganti hari: BoM dan harga awal boleh bertanggal hari bisnis yang masih berjalan', async () => {
    // Jam ganti hari 23.59: hari bisnis hampir selalu masih kemarin menurut kalender.
    await as(users.owner, `update outlets set day_cutoff_minutes = 1439 where id = '${outlet}'`)
    const r = (
      await db.query<{ outlet_day: string; day: string; before: string }>(
        `select app.business_date_now('${outlet}')::text as outlet_day, app.business_today('${business}')::text as day, (app.business_today('${business}') - 1)::text as before`,
      )
    ).rows[0]!
    expect(r.day).toBe(r.outlet_day)
    await as(users.owner, `select set_item_price('${item.tepung}', '${await uom('GRAM')}', 12, '${r.day}')`)
    expect(await fails(async () => as(users.owner, `select set_item_price('${item.tepung}', '${await uom('GRAM')}', 12, '${r.before}')`))).toMatch(/tidak bisa mundur/)
    const bom = (await one(users.owner, `select save_bom_draft('${business}', ${q({ menu_item_id: menu.roti, kind: 'produced', lines: [{ action: 'add', item_id: item.tepung, qty: 100 }] })}) as id`)).id
    expect(await fails(async () => as(users.owner, `select approve_bom('${bom}', '${r.before}')`))).toMatch(/mulai hari ini/)
    await as(users.owner, `select approve_bom('${bom}', '${r.day}')`)
    expect(await costOf(menu.roti)).toEqual({ direct: 1200, reason: null })
  })
})
