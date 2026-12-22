import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createDatabase, id } from './harness'

// Tahap A2a: CoA bawaan level 1 dan 2, akun sistem level 3 per produk, akun yang mendapat anak
// menjadi judul dengan anak "- Umum". Usaha lama (coa_layout legacy) diuji di coa.test.ts.

let db: Awaited<ReturnType<typeof createDatabase>>['db']
let as: Awaited<ReturnType<typeof createDatabase>>['as']

const users = { admin: id(1), owner: id(2), manager: id(3), stranger: id(4) }
let business: string
let outlet: string

const sys = async (sql: string) => (await db.query<Record<string, unknown>>(sql)).rows
const one = async (user: string, sql: string) => (await as(user, sql)).rows[0]!
const fails = async (user: string, sql: string) => {
  try {
    await as(user, sql)
  } catch (error) {
    return (error as Error).message
  }
  return 'berhasil'
}
const account = async (code: string, target = business) =>
  (await sys(`select * from coa_accounts where business_id = '${target}' and code = '${code}'`))[0]!
const children = async (parent: string) =>
  sys(`select code, name, level, is_header from coa_accounts where parent_id = '${parent}' order by code`)
const roleAccount = async (role: string, target = business) =>
  (await sys(`select a.id, a.code, a.name from coa_roles r join coa_accounts a on a.id = r.account_id
    where r.business_id = '${target}' and r.role = '${role}'`))[0]
const add = (user: string, parent: string, name: string, target = business) =>
  as(user, `insert into coa_accounts (business_id, parent_id, name) values ('${target}', '${parent}', '${name}') returning id`)
const counts = async (target = business) =>
  (await sys(`select count(*)::int as total, count(*) filter (where level = 1)::int as l1, count(*) filter (where level = 2)::int as l2,
    count(*) filter (where level = 3)::int as l3 from coa_accounts where business_id = '${target}'`))[0]!
const roleCount = async (target = business) =>
  (await sys(`select count(*)::int as n from coa_roles where business_id = '${target}'`))[0]!.n as number
const product = (target: string, name: string) => as(users.admin, `select admin_set_product('${target}', '${name}', true, null)`)

beforeAll(async () => {
  ;({ db, as } = await createDatabase())
  await db.exec(`
    insert into auth.users (id, email, email_confirmed_at) values
      ('${users.admin}', 'admin@uji.test', now()),
      ('${users.owner}', 'pemilik@uji.test', now()),
      ('${users.manager}', 'manager@uji.test', now()),
      ('${users.stranger}', 'lain@uji.test', now());
    insert into app.platform_admins values ('${users.admin}');
  `)
  business = (await one(users.admin, `select create_business('Usaha Uji', 'Pusat', 'U1', 'Asia/Jakarta', 'pemilik@uji.test') as id`)).id as string
  await as(users.owner, `select accept_invitation('${(await one(users.owner, 'select id from my_invitations()')).id}')`)
  outlet = (await sys(`select id from outlets where business_id = '${business}'`))[0]!.id as string
  await as(users.owner, `select invite_member('${business}', 'manager@uji.test', 'manager', array['${outlet}']::uuid[])`)
  await as(users.manager, `select accept_invitation('${(await one(users.manager, 'select id from my_invitations()')).id}')`)
}, 60_000)

afterAll(async () => {
  await db.close()
})

describe('template dan akun sistem', () => {
  it('template punya 9 akun level 1, 25 level 2, dan semua peran punya produk dan induk level 2', async () => {
    const t = (await sys(`select count(*) filter (where code ~ '^[1-9]\\.0\\.00\\.000$')::int as l1,
      count(*) filter (where code ~ '^[1-9]\\.[1-9]\\.00\\.000$')::int as l2,
      count(*) filter (where system_role is not null)::int as roles,
      count(*) filter (where system_role is not null and system_product is null)::int as no_product from app.coa_template`))[0]!
    expect(t).toEqual({ l1: 9, l2: 25, roles: 79, no_product: 0 })
    const noParent = await sys(`select t.code from app.coa_template t where t.system_role is not null
      and not exists (select 1 from app.coa_template p where p.code = substr(t.code, 1, 3) || '.00.000')`)
    expect(noParent).toEqual([])
  })

  it('usaha baru dengan POS: 34 akun template, 26 akun sistem, dan 3 piutang kanal', async () => {
    expect(await counts()).toEqual({ total: 63, l1: 9, l2: 25, l3: 29 })
    expect((await sys(`select layout.coa_layout from (select coa_layout from businesses where id = '${business}') layout`))[0]).toEqual({ coa_layout: 'compact' })
    expect(await roleCount()).toBe(26)
    expect(await roleAccount('cash_drawer')).toMatchObject({ code: '1.1.01.001' })
    expect(await roleAccount('sales_food')).toMatchObject({ code: '4.1.01.001' })
    expect(await roleAccount('pb1_payable')).toMatchObject({ code: '2.1.02.001' })
    // Peran produk lain belum ada.
    expect(await roleAccount('inv_dry_goods')).toBeUndefined()
    expect(await roleAccount('retained_earnings')).toBeUndefined()
  })

  it('akun sistem level 3 di bawah level 2; induknya menjadi judul, level 2 tanpa anak tetap akun rinci', async () => {
    const cash = await account('1.1.01.001')
    expect(cash).toMatchObject({ level: 3, is_header: false, template_code: '1.1.01.001' })
    const parent = await account('1.1.00.000')
    expect(parent).toMatchObject({ level: 2, is_header: true })
    expect(cash.parent_id).toBe(parent.id)
    // Level 2 yang belum punya anak adalah akun rinci.
    const leaf = (await sys(`select count(*)::int as n from coa_accounts a where business_id = '${business}' and level = 2
      and not is_header and not exists (select 1 from coa_accounts c where c.parent_id = a.id)`))[0]!.n as number
    const headers = (await sys(`select count(*)::int as n from coa_accounts a where business_id = '${business}' and level = 2
      and is_header and not exists (select 1 from coa_accounts c where c.parent_id = a.id)`))[0]!.n as number
    expect(leaf).toBeGreaterThan(0)
    expect(headers).toBe(0)
    expect((await account('1.0.00.000')).is_header).toBe(true)
  })

  it('menambah Inventory membuat akun sistemnya dan memetakan kategori item bawaan', async () => {
    await product(business, 'purchasing_inventory')
    expect(await roleCount()).toBe(59)
    expect(await roleAccount('inv_dry_goods')).toMatchObject({ code: '1.3.01.001' })
    expect(await roleAccount('cogs_food')).toMatchObject({ code: '5.1.01.001' })
    const mapped = await sys(`select c.name, a.template_code from item_categories c join coa_accounts a on a.id = c.inventory_account_id
      where c.business_id = '${business}' and c.parent_id is null order by c.position`)
    expect(mapped).toHaveLength(9)
    expect(mapped[0]).toEqual({ name: 'Bahan Kering', template_code: '1.3.01.001' })
  })

  it('menambah Accounting melengkapi 79 peran; menjalankan ulang tidak menggandakan', async () => {
    await product(business, 'accounting')
    expect(await roleCount()).toBe(79)
    const before = await counts()
    await db.exec(`select app.ensure_system_accounts('${business}')`)
    await product(business, 'accounting')
    expect(await counts()).toEqual(before)
    expect(await roleAccount('retained_earnings')).toMatchObject({ code: '3.1.02.001' })
    // Nama akun modal mengikuti bentuk usaha (perorangan).
    expect((await account('3.1.01.002')).name).toBe("Owner's Capital")
  })

  it('akun PPN ikut status PKP', async () => {
    expect((await account('1.4.02.001')).active).toBe(false)
    expect((await account('2.1.02.002')).active).toBe(false)
    await as(users.owner, `select set_business_profile('${business}', '{"pkp": true}'::jsonb)`)
    expect((await account('1.4.02.001')).active).toBe(true)
    expect((await account('2.1.02.002')).active).toBe(true)
  })

  it('usaha dengan tata letak lama tetap menyalin 257 akun', async () => {
    const legacy = (await sys(`insert into businesses (name, coa_layout) values ('Usaha Lama', 'legacy') returning id`))[0]!.id as string
    const n = (await sys(`select count(*) filter (where template_code is not null)::int as template,
      count(*) filter (where level = 4)::int as l4 from coa_accounts where business_id = '${legacy}'`))[0]!
    expect(n.template).toBe(257)
    expect(n.l4).toBeGreaterThan(100)
    expect(await roleCount(legacy)).toBe(79)
  })

  it('pemilik tidak bisa mengubah tata letak atau level akun', async () => {
    expect(await fails(users.owner, `update businesses set coa_layout = 'legacy' where id = '${business}'`)).toMatch(/permission denied/)
    expect(await fails(users.owner, `update coa_accounts set level = 1 where business_id = '${business}'`)).toMatch(/permission denied/)
    expect(
      await fails(users.owner, `insert into coa_accounts (business_id, parent_id, name, level) values ('${business}', '${(await account('6.6.00.000')).id}', 'X', 1)`),
    ).toMatch(/permission denied/)
  })
})

describe('menambah akun', () => {
  // Level 2 yang masih akun rinci: belum punya akun sistem di bawahnya.
  let leaf: string
  let leaf2: string
  beforeAll(async () => {
    const found = await sys(`select code from coa_accounts a where business_id = '${business}' and level = 2 and not is_header
      and account_type = 'expense' order by code limit 2`)
    leaf = found[0]!.code as string
    leaf2 = found[1]!.code as string
  })

  it('level 2 rinci mendapat anak: menjadi judul, anak "- Umum" dibuat, akun baru di level 3', async () => {
    const parent = await account(leaf)
    expect(parent.is_header).toBe(false)
    const { rows } = await add(users.owner, parent.id as string, 'Biaya Parkir')
    expect(rows).toHaveLength(1)
    expect((await account(leaf)).is_header).toBe(true)
    const kids = await children(parent.id as string)
    expect(kids.map(k => k.name)).toEqual([`${parent.name} - Umum`, 'Biaya Parkir'].sort((a, b) => ((kids.find(k => k.name === a)!.code as string) < (kids.find(k => k.name === b)!.code as string) ? -1 : 1)))
    expect(kids).toHaveLength(2)
    for (const kid of kids) {
      expect(kid.level).toBe(3)
      expect(kid.is_header).toBe(false)
      expect(kid.code as string).toMatch(/^[1-9]\.[1-9]\.[0-9]{2}\.000$/)
    }
    expect(new Set(kids.map(k => k.code)).size).toBe(2)
  })

  it('anak kedua tidak membuat "- Umum" lagi', async () => {
    const parent = await account(leaf)
    await add(users.owner, parent.id as string, 'Biaya Kebersihan')
    const kids = await children(parent.id as string)
    expect(kids).toHaveLength(3)
    expect(kids.filter(k => (k.name as string).endsWith(' - Umum'))).toHaveLength(1)
  })

  it('kode level 3 tidak memakai nomor kelompok template', async () => {
    const parent = await account(leaf)
    const templateGroups = (await sys(`select distinct substr(code, 5, 2) as cc from app.coa_template where code like '${leaf.slice(0, 4)}%' and code !~ '\\.00\\.000$'`)).map(r => r.cc)
    for (const kid of await children(parent.id as string)) {
      expect(templateGroups).not.toContain((kid.code as string).slice(4, 6))
    }
  })

  it('akun level 3 (judul kode .000) mendapat anak level 4 dengan kode G.S.CC.NNN', async () => {
    const parent = (await children((await account(leaf)).id as string)).find(k => k.name === 'Biaya Parkir')!
    const parentId = (await account(parent.code as string)).id as string
    await add(users.owner, parentId, 'Parkir Valet')
    const kids = await children(parentId)
    expect(kids.map(k => k.name).sort()).toEqual(['Biaya Parkir - Umum', 'Parkir Valet'])
    for (const kid of kids) {
      expect(kid.level).toBe(4)
      expect((kid.code as string).slice(0, 7)).toBe((parent.code as string).slice(0, 7))
    }
    expect((await account(parent.code as string)).is_header).toBe(true)
  })

  it('akun level 4 tidak bisa punya anak', async () => {
    const leaf = (await sys(`select id from coa_accounts where business_id = '${business}' and name = 'Parkir Valet'`))[0]!.id as string
    expect(await fails(users.owner, `insert into coa_accounts (business_id, parent_id, name) values ('${business}', '${leaf}', 'Dalam')`)).toMatch(/level 4/)
  })

  it('akun sistem mendapat anak: peran, metode bayar, dan kategori item pindah ke anak "- Umum"', async () => {
    const cash = await account('1.1.01.001')
    const cashMethod = (await sys(`select id from payment_methods where business_id = '${business}' and kind = 'cash'`))[0]!.id
    await as(users.owner, `insert into payment_method_accounts (business_id, method_id, account_id) values ('${business}', '${cashMethod}', '${cash.id}')`)
    const dry = await account('1.3.01.001')

    await add(users.owner, cash.id as string, 'Kas Kasir 1')
    await add(users.owner, dry.id as string, 'Gudang Kering Atas')

    expect((await account('1.1.01.001')).is_header).toBe(true)
    const general = (await children(cash.id as string)).find(k => (k.name as string).endsWith(' - Umum'))!
    expect(general.name).toBe(`${cash.name} - Umum`)
    expect(general.level).toBe(4)
    expect(general.code).toBe('1.1.01.004')
    expect((await roleAccount('cash_drawer'))!.id).toBe((await account('1.1.01.004')).id)
    expect((await sys(`select account_id from payment_method_accounts where method_id = '${cashMethod}'`))[0]!.account_id).toBe((await account('1.1.01.004')).id)

    // Akun persediaan kategori ikut pindah, dan item tetap sah.
    const general2 = (await children(dry.id as string)).find(k => (k.name as string).endsWith(' - Umum'))!
    const cat = (await sys(`select inventory_account_id from item_categories where business_id = '${business}' and name = 'Bahan Kering'`))[0]!
    expect(cat.inventory_account_id).toBe((await account(general2.code as string)).id)
    expect((await roleAccount('inv_dry_goods'))!.code).toBe(general2.code)
  })

  it('kode baru tidak bentrok dengan akun sistem yang dibuat belakangan', async () => {
    // Anak di bawah Petty Cash dipakai sebelum akun sistem lain di kelompok 1.1.01 ada: nomor template dilewati.
    const kids = await sys(`select code from coa_accounts where business_id = '${business}' and code like '1.1.01.%' order by code`)
    const codes = kids.map(k => k.code as string)
    expect(new Set(codes).size).toBe(codes.length)
    expect(codes).toContain('1.1.01.004')
    expect(codes).toContain('1.1.01.005')
  })

  it('rekening bank, e-wallet, dan piutang kanal tidak bisa punya anak', async () => {
    await as(users.owner, `select set_business_profile('${business}', '{"cash_accounts": [{"kind": "bank", "name": "BCA Operasional"}]}'::jsonb)`)
    const bank = (await sys(`select id, code, level from coa_accounts where business_id = '${business}' and cash_kind = 'bank'`))[0]!
    expect(bank.level).toBe(3)
    expect((bank.code as string).startsWith('1.1.')).toBe(true)
    expect(await fails(users.owner, `insert into coa_accounts (business_id, parent_id, name) values ('${business}', '${bank.id}', 'Anak')`)).toMatch(/Rekening bank/)
    const channel = (await sys(`select id from coa_accounts where business_id = '${business}' and sales_channel_id is not null limit 1`))[0]!.id
    expect(await fails(users.owner, `insert into coa_accounts (business_id, parent_id, name) values ('${business}', '${channel}', 'Anak')`)).toMatch(/Rekening bank/)
  })

  it('rekening bank pertama menjadi rekening utama, dan akun kanal baru ada di level 3', async () => {
    const bank = (await sys(`select id from coa_accounts where business_id = '${business}' and cash_kind = 'bank'`))[0]!.id
    expect((await roleAccount('bank_default'))!.id).toBe(bank)
    const ch = await one(users.owner, `insert into sales_channels (business_id, name) values ('${business}', 'Maxim Food') returning id`)
    const acc = (await sys(`select code, level, name from coa_accounts where sales_channel_id = '${ch.id}'`))[0]!
    expect(acc).toMatchObject({ level: 3, name: 'AR - Maxim Food' })
    expect(acc.code as string).toMatch(/^1\.2\.[0-9]{2}\.000$/)
  })

  it('akun induk nonaktif, usaha lain, dan peran manager ditolak', async () => {
    const parent = await account(leaf2)
    expect(await fails(users.manager, `insert into coa_accounts (business_id, parent_id, name) values ('${business}', '${parent.id}', 'Boleh?')`)).toMatch(/row-level security/)
    expect(await fails(users.stranger, `insert into coa_accounts (business_id, parent_id, name) values ('${business}', '${parent.id}', 'Boleh?')`)).toMatch(/row-level security/)
    expect(await fails(users.owner, `insert into coa_accounts (business_id, parent_id, name) values ('${business}', null, 'Tanpa Induk')`)).toMatch(/induk/)
    await as(users.owner, `update coa_accounts set active = false where id = '${parent.id}'`)
    expect(await fails(users.owner, `insert into coa_accounts (business_id, parent_id, name) values ('${business}', '${parent.id}', 'Nonaktif')`)).toMatch(/nonaktif/)
  })

  it('level 1 mendapat anak level 2 dengan kode G.S.00.000; level 1 penuh ditolak', async () => {
    const root = await account('8.0.00.000')
    const before = (await children(root.id as string)).length
    await add(users.owner, root.id as string, 'Pendapatan Sewa')
    const kids = await children(root.id as string)
    expect(kids).toHaveLength(before + 1)
    const added = kids.find(k => k.name === 'Pendapatan Sewa')!
    expect(added.level).toBe(2)
    expect(added.is_header).toBe(false)
    expect(added.code as string).toMatch(/^8\.[1-9]\.00\.000$/)
    expect((await account('8.0.00.000')).is_header).toBe(true)
  })

  it('akun baru level 2 yang dipakai bisa diisi anak lagi, dan akun tidak bisa dihapus', async () => {
    expect(await fails(users.owner, `delete from coa_accounts where business_id = '${business}'`)).toMatch(/permission denied/)
    const added = (await sys(`select id from coa_accounts where business_id = '${business}' and name = 'Pendapatan Sewa'`))[0]!.id as string
    await add(users.owner, added, 'Sewa Booth')
    expect((await children(added)).map(k => k.name).sort()).toEqual(['Pendapatan Sewa - Umum', 'Sewa Booth'])
  })
})
