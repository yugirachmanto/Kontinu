import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createDatabase, id } from './harness'

// HPP di layar BoM dan Menu per outlet (HPP-1 sampai HPP-5): harga satu outlet sama dengan
// Settlement; Semua Outlet ditimbang stok; tanpa stok memakai harga beli terakhir; belum pernah
// dibeli memakai harga awal.

let db: Awaited<ReturnType<typeof createDatabase>>['db']
let as: Awaited<ReturnType<typeof createDatabase>>['as']

const users = { admin: id(1), owner: id(2), cashier: id(3), otherOwner: id(4), manager: id(5) }
let business: string
let first: string
let second: string
const item: Record<string, string> = {}
let menu: string

const one = async (user: string | null, sql: string) => (await as(user, sql)).rows[0]!
const q = (value: unknown) => `'${JSON.stringify(value)}'::jsonb`
const today = async () => (await db.query<{ d: string }>(`select app.business_today('${business}')::text as d`)).rows[0]!.d

interface Costs {
  menus: { id: string; direct: number | null; reason: string | null; min: number | null; max: number | null; initial: string[]; expensed: string[] }[]
  items: Record<string, { price: number | null; source: string | null; initial: number | null }> | null
}
const costs = async (user: string, outlet?: string) =>
  (await one(user, `select bom_costs('${business}', ${outlet ? `'${outlet}'` : 'null'}, true) as r`)).r as Costs
const mine = async (outlet?: string) => (await costs(users.owner, outlet)).menus.find(m => m.id === menu)!

// Pergerakan langsung ke tabel: trigger menghitung rata-ratanya.
const move = async (outlet: string, key: string, kind: string, qty: number, unitCost: number | null = null) =>
  db.query(
    `insert into stock_movements (business_id, outlet_id, item_id, kind, qty, unit_cost, occurred_on, ref_id)
     values ($1, $2, $3, $4, $5, $6, app.business_today($1), gen_random_uuid())`,
    [business, outlet, item[key], kind, qty, unitCost],
  )

beforeAll(async () => {
  ;({ db, as } = await createDatabase())
  await db.exec(`
    insert into auth.users (id, email, email_confirmed_at) values
      ('${users.admin}', 'admin@uji.test', now()),
      ('${users.owner}', 'pemilik@uji.test', now()),
      ('${users.cashier}', 'kasir@uji.test', now()),
      ('${users.otherOwner}', 'lain@uji.test', now()),
      ('${users.manager}', 'manager@uji.test', now());
    insert into app.platform_admins values ('${users.admin}');
  `)
  business = (await one(users.admin, `select create_business('Usaha Uji', 'Pusat', 'U1', 'Asia/Jakarta', 'pemilik@uji.test') as id`)).id as string
  await as(users.owner, `select accept_invitation('${(await one(users.owner, 'select id from my_invitations()')).id}')`)
  await one(users.admin, `select create_business('Usaha Lain', 'Pusat', 'U3', 'Asia/Jakarta', 'lain@uji.test') as id`)
  await as(users.otherOwner, `select accept_invitation('${(await one(users.otherOwner, 'select id from my_invitations()')).id}')`)
  await as(users.admin, `select admin_set_product('${business}', 'purchasing_inventory', true, null)`)
  first = (await db.query<{ id: string }>(`select id from outlets where business_id = '${business}'`)).rows[0]!.id
  second = (await db.query<{ id: string }>(`insert into outlets (business_id, code, name) values ('${business}', 'U2', 'Cabang') returning id`)).rows[0]!.id
  for (const [email, role, user] of [
    ['kasir@uji.test', 'cashier', users.cashier],
    ['manager@uji.test', 'manager', users.manager],
  ] as const) {
    await as(users.owner, `select invite_member('${business}', '${email}', '${role}', array['${first}']::uuid[])`)
    await as(user, `select accept_invitation('${(await one(user, 'select id from my_invitations()')).id}')`)
  }

  const cat = (await one(users.owner, `insert into menu_categories (business_id, name) values ('${business}', 'Menu') returning id`)).id
  menu = (await one(users.owner, `insert into menu_items (business_id, category_id, name, price) values ('${business}', '${cat}', 'Latte', 25000) returning id`))
    .id as string
  const dry = (await one(users.owner, `select id from item_categories where business_id = '${business}' and name = 'Bahan Kering'`)).id
  const uom = async (name: string) => (await one(users.owner, `select id from uoms where business_id = '${business}' and name = '${name}'`)).id as string
  for (const [key, code, name, unit, price] of [
    ['kopi', 'KOP-01', 'Kopi Biji', 'GRAM', 200],
    ['susu', 'SUS-01', 'Susu Segar', 'ML', 20],
  ] as const) {
    item[key] = (
      await one(users.owner, `insert into items (business_id, code, name, category_id, stock_uom_id) values ('${business}', '${code}', '${name}', '${dry}', '${await uom(unit)}') returning id`)
    ).id as string
    await as(users.owner, `select set_item_price('${item[key]}', '${await uom(unit)}', ${price}, '${await today()}')`)
  }
  const bom = (
    await one(users.owner, `select save_bom_draft('${business}', ${q({ menu_item_id: menu, kind: 'produced', lines: [{ item_id: item.kopi, qty: 10 }, { item_id: item.susu, qty: 100 }] })}) as id`)
  ).id
  await as(users.owner, `select approve_bom('${bom}', '${await today()}')`)
}, 60_000)

afterAll(() => db.close())

describe('HPP per outlet', () => {
  it('belum ada pembelian: harga awal, ditandai', async () => {
    const m = await mine()
    expect(Number(m.direct)).toBe(10 * 200 + 100 * 20)
    expect(m.initial.sort()).toEqual([item.kopi, item.susu].sort())
  })

  it('satu outlet memakai rata-ratanya; Semua Outlet ditimbang stok dan memberi rentang', async () => {
    await move(first, 'kopi', 'receipt', 300, 300)
    await move(second, 'kopi', 'receipt', 100, 500)
    expect(Number((await mine(first)).direct)).toBe(10 * 300 + 100 * 20)
    expect(Number((await mine(second)).direct)).toBe(10 * 500 + 100 * 20)
    const all = await mine()
    expect(Number(all.direct)).toBe(10 * 350 + 100 * 20)
    expect([Number(all.min), Number(all.max)]).toEqual([5000, 7000])
    // Susu belum pernah dibeli di mana pun.
    expect(all.initial).toEqual([item.susu])
  })

  it('outlet tanpa stok tidak ikut ditimbang; habis semua memakai harga beli terakhir', async () => {
    await move(second, 'kopi', 'usage', -100)
    expect((await costs(users.owner)).items![item.kopi!]).toMatchObject({ source: 'average' })
    expect(Number((await costs(users.owner)).items![item.kopi!]!.price)).toBe(300)
    await move(first, 'kopi', 'usage', -400)
    expect(Number((await costs(users.owner)).items![item.kopi!]!.price)).toBe(400)
    // Satu outlet dengan stok minus tetap sama dengan Settlement.
    expect(Number((await costs(users.owner, first)).items![item.kopi!]!.price)).toBe(300)
  })

  it('manajer hanya outletnya; kasir dan usaha lain ditolak', async () => {
    // Manajer hanya memegang outlet pertama, jadi Semua Outlet berarti outlet itu.
    expect(Number((await costs(users.manager)).items![item.kopi!]!.price)).toBe(300)
    await expect(costs(users.manager, second)).rejects.toThrow(/akses ke outlet/)
    await expect(costs(users.cashier)).rejects.toThrow(/izin melihat HPP/)
    await expect(costs(users.otherOwner)).rejects.toThrow(/izin melihat HPP/)
  })
})
