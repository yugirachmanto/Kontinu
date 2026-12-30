import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createDatabase, id } from './harness'

// Tahap I1: Item Master, satuan, kategori dengan akun persediaan, satuan beli berversi, item per
// outlet, izin, dan impor.

let db: Awaited<ReturnType<typeof createDatabase>>['db']
let as: Awaited<ReturnType<typeof createDatabase>>['as']

const users = { admin: id(1), owner: id(2), cashier: id(3), otherOwner: id(4), manager: id(5) }
let business: string
let other: string
let outlet: string

const rows = async (user: string | null, sql: string) => (await as(user, sql)).rows
const one = async (user: string | null, sql: string) => (await rows(user, sql))[0]!
const q = (value: unknown) => `'${JSON.stringify(value).replace(/'/g, "''")}'::jsonb`
const fails = async (user: string | null, sql: string) => {
  try {
    await as(user, sql)
  } catch (error) {
    return (error as Error).message
  }
  return 'berhasil'
}

const uom = async (name: string, at = business) => (await one(users.owner, `select id from uoms where business_id = '${at}' and name = upper('${name}')`)).id as string
const category = async (name: string) => (await one(users.owner, `select id from item_categories where business_id = '${business}' and name = '${name}'`)).id as string

async function addItem(code: string, name: string, cat: string, stock: string, extra = '') {
  return (
    await one(
      users.owner,
      `insert into items (business_id, code, name, category_id, stock_uom_id${extra ? ', subcategory_id' : ''})
       values ('${business}', '${code}', '${name}', '${cat}', '${stock}'${extra ? `, '${extra}'` : ''}) returning id`,
    )
  ).id as string
}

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
  other = (await one(users.admin, `select create_business('Usaha Lain', 'Pusat', 'U2', 'Asia/Jakarta', 'lain@uji.test') as id`)).id as string
  await as(users.otherOwner, `select accept_invitation('${(await one(users.otherOwner, 'select id from my_invitations()')).id}')`)
  outlet = (await db.query<{ id: string }>(`select id from outlets where business_id = '${business}'`)).rows[0]!.id
  for (const [email, role] of [
    ['kasir@uji.test', 'cashier'],
    ['manager@uji.test', 'manager'],
  ] as const) {
    await as(users.owner, `select invite_member('${business}', '${email}', '${role}', array['${outlet}']::uuid[])`)
  }
  await as(users.cashier, `select accept_invitation('${(await one(users.cashier, 'select id from my_invitations()')).id}')`)
  await as(users.manager, `select accept_invitation('${(await one(users.manager, 'select id from my_invitations()')).id}')`)
}, 60_000)

afterAll(() => db.close())

describe('tanpa Inventory', () => {
  it('data Item Master tidak terbaca dan tidak bisa ditambah', async () => {
    expect(await rows(users.owner, `select id from uoms where business_id = '${business}'`)).toEqual([])
    expect(await fails(users.owner, `insert into uoms (business_id, name) values ('${business}', 'sak')`)).toMatch(/row-level security/)
  })

  it('impor ditolak', async () => {
    expect(await fails(users.owner, `select import_items('${business}', ${q({ items: [] })})`)).toMatch(/Inventory tidak aktif/)
  })
})

describe('dengan Inventory', () => {
  beforeAll(async () => {
    await as(users.admin, `select admin_set_product('${business}', 'purchasing_inventory', true, null)`)
    await as(users.admin, `select admin_set_product('${other}', 'purchasing_inventory', true, null)`)
  })

  it('satuan dan kategori bawaan terisi; kategori terpetakan ke akun persediaan', async () => {
    expect((await rows(users.owner, `select name from uoms where business_id = '${business}' order by position`)).map(r => r.name)).toEqual([
      'GRAM',
      'KG',
      'ML',
      'LITER',
      'PCS',
      'BUTIR',
      'IKAT',
      'BUNGKUS',
    ])
    const cats = await rows(
      users.owner,
      `select c.name, a.template_code from item_categories c left join coa_accounts a on a.id = c.inventory_account_id
       where c.business_id = '${business}' order by c.position`,
    )
    expect(cats).toHaveLength(9)
    expect(cats[0]).toEqual({ name: 'Bahan Kering', template_code: '1.3.01.001' })
    expect(cats.every(c => c.template_code)).toBe(true)
  })

  it('usaha lain tidak terlihat', async () => {
    expect(await rows(users.owner, `select id from uoms where business_id = '${other}'`)).toEqual([])
    expect(await fails(users.owner, `insert into uoms (business_id, name) values ('${other}', 'sak')`)).toMatch(/row-level security/)
  })

  it('kasir membaca tetapi tidak bisa mengubah; manager bisa', async () => {
    expect((await rows(users.cashier, `select id from uoms where business_id = '${business}'`)).length).toBe(8)
    expect(await fails(users.cashier, `insert into uoms (business_id, name) values ('${business}', 'sak')`)).toMatch(/row-level security/)
    await as(users.manager, `insert into uoms (business_id, name) values ('${business}', 'sak')`)
    expect(await fails(users.owner, `insert into uoms (business_id, name) values ('${business}', ' SAK ')`)).toMatch(/duplicate|unique/)
    // Nama satuan selalu disimpan huruf besar, juga saat diubah.
    expect((await one(users.owner, `select name from uoms where business_id = '${business}' and name = 'SAK'`)).name).toBe('SAK')
    await as(users.owner, `update uoms set name = ' Karung ' where business_id = '${business}' and name = 'SAK'`)
    expect((await one(users.owner, `select name from uoms where business_id = '${business}' and name = 'KARUNG'`)).name).toBe('KARUNG')
    await as(users.owner, `update uoms set name = 'sak' where business_id = '${business}' and name = 'KARUNG'`)
  })

  it('subkategori hanya dua tingkat dan tanpa akun sendiri', async () => {
    const kering = await category('Bahan Kering')
    const beras = (await one(users.owner, `insert into item_categories (business_id, parent_id, name) values ('${business}', '${kering}', 'Beras & Tepung') returning id`)).id
    expect(await fails(users.owner, `insert into item_categories (business_id, parent_id, name) values ('${business}', '${beras}', 'Beras Premium')`)).toMatch(
      /tidak di bawah subkategori/,
    )
    const account = (await one(users.owner, `select inventory_account_id from item_categories where id = '${kering}'`)).inventory_account_id
    expect(
      await fails(users.owner, `insert into item_categories (business_id, parent_id, name, inventory_account_id) values ('${business}', '${kering}', 'Gula', '${account}')`),
    ).toMatch(/check/)
  })

  it('akun persediaan harus akun aset bukan judul', async () => {
    const header = (await one(users.owner, `select id from coa_accounts where business_id = '${business}' and template_code = '1.3.00.000'`)).id
    const revenue = (await one(users.owner, `select id from coa_accounts where business_id = '${business}' and account_type = 'revenue' and not is_header limit 1`)).id
    const kering = await category('Bahan Kering')
    expect(await fails(users.owner, `update item_categories set inventory_account_id = '${header}' where id = '${kering}'`)).toMatch(/akun aset/)
    expect(await fails(users.owner, `update item_categories set inventory_account_id = '${revenue}' where id = '${kering}'`)).toMatch(/akun aset/)
  })

  it('item: kode unik tanpa beda huruf, subkategori harus di bawah kategori', async () => {
    const kering = await category('Bahan Kering')
    const protein = await category('Protein')
    const beras = await category('Beras & Tepung')
    await addItem('BRS-01', 'Beras', kering, await uom('gram'), beras)
    expect(await fails(users.owner, `insert into items (business_id, code, name, category_id, stock_uom_id) values ('${business}', ' brs-01 ', 'Beras 2', '${kering}', '${await uom('gram')}')`)).toMatch(
      /duplicate|unique/,
    )
    expect(
      await fails(
        users.owner,
        `insert into items (business_id, code, name, category_id, subcategory_id, stock_uom_id) values ('${business}', 'X1', 'Ayam', '${protein}', '${beras}', '${await uom('gram')}')`,
      ),
    ).toMatch(/subkategori harus berada di bawah/)
    expect(await fails(users.owner, `insert into items (business_id, code, name, category_id, stock_uom_id) values ('${business}', 'X2', 'Ayam', '${beras}', '${await uom('gram')}')`)).toMatch(
      /bukan subkategori/,
    )
  })

  it('item baru aktif di semua outlet; outlet baru mendapat semua item', async () => {
    const beras = (await one(users.owner, `select id from items where code = 'BRS-01'`)).id
    expect(await rows(users.owner, `select outlet_id, active from item_outlets where item_id = '${beras}'`)).toEqual([{ outlet_id: outlet, active: true }])
    const second = (await db.query<{ id: string }>(`insert into outlets (business_id, code, name, timezone) values ('${business}', 'U1B', 'Cabang', 'Asia/Jakarta') returning id`)).rows[0]!.id
    expect((await rows(users.owner, `select active from item_outlets where item_id = '${beras}' and outlet_id = '${second}'`)).length).toBe(1)
    await as(users.owner, `update item_outlets set active = false where item_id = '${beras}' and outlet_id = '${second}'`)
    expect((await one(users.owner, `select active from item_outlets where item_id = '${beras}' and outlet_id = '${second}'`)).active).toBe(false)
  })

  it('satuan beli berversi; satuan stok selalu 1; konversi lama tetap', async () => {
    const beras = (await one(users.owner, `select id from items where code = 'BRS-01'`)).id as string
    const sak = await uom('sak')
    const gram = await uom('gram')
    expect(await fails(users.owner, `insert into item_purchase_uoms (business_id, item_id, uom_id, factor) values ('${business}', '${beras}', '${gram}', 1)`)).toMatch(
      /tidak perlu didaftarkan/,
    )
    await as(users.owner, `insert into item_purchase_uoms (business_id, item_id, uom_id, factor, valid_from) values ('${business}', '${beras}', '${sak}', 5000, '2026-01-01')`)
    await as(users.owner, `insert into item_purchase_uoms (business_id, item_id, uom_id, factor, valid_from) values ('${business}', '${beras}', '${sak}', 4500, '2026-06-01')`)
    const factor = async (at: string, u = sak) => (await db.query<{ f: string }>(`select app.purchase_factor('${beras}', '${u}', '${at}') as f`)).rows[0]!.f
    expect(Number(await factor('2026-03-01'))).toBe(5000)
    expect(Number(await factor('2026-07-01'))).toBe(4500)
    expect(Number(await factor('2026-07-01', gram))).toBe(1)
    expect(await factor('2025-12-01')).toBeNull()
    // Baris lama tidak bisa diubah.
    expect(await fails(users.owner, `update item_purchase_uoms set factor = 1 where item_id = '${beras}'`)).toMatch(/permission denied/)
  })

  it('satuan stok terkunci setelah ada satuan beli; satuan beli bawaan harus terdaftar', async () => {
    const beras = (await one(users.owner, `select id from items where code = 'BRS-01'`)).id as string
    expect(await fails(users.owner, `update items set stock_uom_id = '${await uom('kg')}' where id = '${beras}'`)).toMatch(/tidak bisa diganti/)
    expect(await fails(users.owner, `update items set default_purchase_uom_id = '${await uom('pcs')}' where id = '${beras}'`)).toMatch(/satuan beli bawaan/)
    await as(users.owner, `update items set default_purchase_uom_id = '${await uom('sak')}' where id = '${beras}'`)
    // Satuan beli terakhir dihapus: bawaan ikut lepas.
    await as(users.owner, `delete from item_purchase_uoms where item_id = '${beras}'`)
    expect((await one(users.owner, `select default_purchase_uom_id from items where id = '${beras}'`)).default_purchase_uom_id).toBeNull()
  })

  it('satuan dan kategori yang masih dipakai item aktif tidak bisa dinonaktifkan', async () => {
    expect(await fails(users.owner, `update uoms set active = false where id = '${await uom('gram')}'`)).toMatch(/masih jadi satuan stok 1 item/)
    expect(await fails(users.owner, `update item_categories set active = false where id = '${await category('Bahan Kering')}'`)).toMatch(/masih dipakai 1 item/)
    await as(users.owner, `update uoms set active = false where id = '${await uom('ikat')}'`)
  })

  it('perubahan tercatat di jejak audit', async () => {
    const n = Number(
      (await db.query<{ n: string }>(`select count(*) as n from audit_log where business_id = '${business}' and table_name = 'items' and actor_id = '${users.owner}'`)).rows[0]!.n,
    )
    expect(n).toBeGreaterThan(0)
  })
})

describe('impor', () => {
  it('membuat satuan, kategori, subkategori, item, dan satuan beli sekaligus', async () => {
    const kering = await category('Bahan Kering')
    const payload = {
      uoms: [{ key: 'u1', name: 'dus' }],
      categories: [
        { key: 'c1', name: 'Mie & Pasta', parent: kering },
        { key: 'c2', name: 'Peralatan', parent: null },
      ],
      items: [
        {
          code: 'MIE-01',
          name: 'Mie Instan',
          category: kering,
          subcategory: 'new:c1',
          stock_uom: await uom('pcs'),
          active: true,
          on_existing: 'skip',
          purchase: [
            { uom: 'new:u1', factor: 40 },
            { uom: await uom('bungkus'), factor: 5 },
          ],
          default_purchase: 'new:u1',
        },
        { code: 'SPN-01', name: 'Spons', category: 'new:c2', subcategory: null, stock_uom: await uom('pcs'), active: true, on_existing: 'skip', purchase: [] },
        { code: 'brs-01', name: 'Beras Baru', category: kering, subcategory: null, stock_uom: await uom('gram'), active: true, on_existing: 'skip', purchase: [] },
      ],
    }
    expect((await one(users.owner, `select import_items('${business}', ${q(payload)}) as r`)).r).toEqual({ created: 2, updated: 0, skipped: 1 })
    const mie = await one(
      users.owner,
      `select i.id, d.name as def, s.name as sub from items i left join uoms d on d.id = i.default_purchase_uom_id left join item_categories s on s.id = i.subcategory_id where i.code = 'MIE-01'`,
    )
    expect(mie).toMatchObject({ def: 'DUS', sub: 'Mie & Pasta' })
    expect(Number((await db.query<{ f: string }>(`select app.purchase_factor('${mie.id}', '${await uom('dus')}', app.today()) as f`)).rows[0]!.f)).toBe(40)
    expect((await one(users.owner, `select name from items where code = 'BRS-01'`)).name).toBe('Beras')
  })

  it('menimpa item lama; isi kemasan berbeda menjadi baris baru hari ini', async () => {
    const kering = await category('Bahan Kering')
    const mie = (await one(users.owner, `select id from items where code = 'MIE-01'`)).id as string
    await db.exec(`update item_purchase_uoms set valid_from = '2026-01-01' where item_id = '${mie}'`)
    const payload = {
      items: [
        {
          code: 'mie-01',
          name: 'Mie Instan Goreng',
          category: kering,
          subcategory: null,
          stock_uom: await uom('pcs'),
          active: true,
          on_existing: 'update',
          purchase: [
            { uom: await uom('dus'), factor: 36 },
            { uom: await uom('bungkus'), factor: 5 },
          ],
        },
      ],
    }
    expect((await one(users.owner, `select import_items('${business}', ${q(payload)}) as r`)).r).toEqual({ created: 0, updated: 1, skipped: 0 })
    const versions = await rows(users.owner, `select u.name, p.factor::float as factor from item_purchase_uoms p join uoms u on u.id = p.uom_id where p.item_id = '${mie}' order by u.name, p.valid_from`)
    expect(versions).toEqual([
      { name: 'BUNGKUS', factor: 5 },
      { name: 'DUS', factor: 40 },
      { name: 'DUS', factor: 36 },
    ])
    expect((await one(users.owner, `select name, subcategory_id from items where id = '${mie}'`)).name).toBe('Mie Instan Goreng')
  })

  it('gagal di tengah: tidak ada yang tersimpan', async () => {
    const before = Number((await one(users.owner, `select count(*) as n from items where business_id = '${business}'`)).n)
    const payload = {
      uoms: [{ key: 'u9', name: 'karung' }],
      items: [
        { code: 'OK-01', name: 'Gula', category: await category('Bahan Kering'), stock_uom: await uom('gram'), purchase: [] },
        { code: 'BAD-01', name: 'Salah', category: await category('Beras & Tepung'), stock_uom: await uom('gram'), purchase: [] },
      ],
    }
    expect(await fails(users.owner, `select import_items('${business}', ${q(payload)})`)).toMatch(/BAD-01/)
    expect(Number((await one(users.owner, `select count(*) as n from items where business_id = '${business}'`)).n)).toBe(before)
    expect(await rows(users.owner, `select id from uoms where name = 'KARUNG'`)).toEqual([])
  })

  it('kasir dan usaha lain ditolak; ref dari usaha lain ditolak', async () => {
    const payload = { items: [{ code: 'Z1', name: 'Z', category: await category('Bahan Kering'), stock_uom: await uom('gram'), purchase: [] }] }
    expect(await fails(users.cashier, `select import_items('${business}', ${q(payload)})`)).toMatch(/izin Kelola Item Master/)
    expect(await fails(users.otherOwner, `select import_items('${business}', ${q(payload)})`)).toMatch(/izin Kelola Item Master/)
    const otherGram = (await db.query<{ id: string }>(`select id from uoms where business_id = '${other}' and name = 'GRAM'`)).rows[0]!.id
    const foreign = { items: [{ code: 'Z1', name: 'Z', category: await category('Bahan Kering'), stock_uom: otherGram, purchase: [] }] }
    expect(await fails(users.owner, `select import_items('${business}', ${q(foreign)})`)).toMatch(/foreign key/)
  })

  it('anon tidak bisa memanggil impor', async () => {
    expect(await fails(null, `select import_items('${business}', ${q({ items: [] })})`)).toMatch(/permission denied/)
  })
})
