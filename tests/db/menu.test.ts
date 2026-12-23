import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createDatabase, id } from './harness'

let db: Awaited<ReturnType<typeof createDatabase>>['db']
let as: Awaited<ReturnType<typeof createDatabase>>['as']

const users = { admin: id(1), owner: id(2), manager: id(3), cashier: id(4), waiter: id(5), otherOwner: id(6) }
let business: string
let otherBusiness: string
let outlet: string
let outlet2: string

const rows = async (user: string | null, sql: string) => (await as(user, sql)).rows
const one = async (user: string | null, sql: string) => (await rows(user, sql))[0]!

async function createBusiness(name: string, code: string, ownerEmail: string) {
  const row = await one(users.admin, `select create_business('${name}', 'Pusat', '${code}', 'Asia/Jakarta', '${ownerEmail}') as id`)
  return row.id as string
}

async function accept(user: string) {
  const invitation = await one(user, 'select id from my_invitations()')
  await as(user, `select accept_invitation('${invitation.id}')`)
}

async function join(user: string, email: string, role: string, outlets: string[]) {
  await as(users.owner, `select invite_member('${business}', '${email}', '${role}', array[${outlets.map(o => `'${o}'`).join(',')}]::uuid[])`)
  await accept(user)
}

const addCategory = async (user: string, name: string, target = business) =>
  (await one(user, `insert into menu_categories (business_id, name) values ('${target}', '${name}') returning id`)).id as string

const addItem = async (user: string, category: string, name: string, price: number | string = 10000, target = business) =>
  (await one(user, `insert into menu_items (business_id, category_id, name, price)
    values ('${target}', '${category}', '${name}', ${price}) returning id`)).id as string

const addGroup = async (user: string, name: string, min = 0, max = 1, target = business) =>
  (await one(user, `insert into modifier_groups (business_id, name, min_select, max_select)
    values ('${target}', '${name}', ${min}, ${max}) returning id`)).id as string

const canEdit = async (user: string) => (await one(user, `select can_i('${business}', 'manage_menu') as ok`)).ok

beforeAll(async () => {
  ;({ db, as } = await createDatabase())
  await db.exec(`
    insert into auth.users (id, email, email_confirmed_at) values
      ('${users.admin}', 'admin@uji.test', now()),
      ('${users.owner}', 'pemilik@uji.test', now()),
      ('${users.manager}', 'manager@uji.test', now()),
      ('${users.cashier}', 'kasir@uji.test', now()),
      ('${users.waiter}', 'pelayan@uji.test', now()),
      ('${users.otherOwner}', 'lain@uji.test', now());
    insert into app.platform_admins values ('${users.admin}');
  `)
  business = await createBusiness('Usaha Uji', 'U1', 'pemilik@uji.test')
  otherBusiness = await createBusiness('Usaha Lain', 'L1', 'lain@uji.test')
  await accept(users.owner)
  await accept(users.otherOwner)
  outlet = (await db.query<{ id: string }>(`select id from outlets where business_id = '${business}'`)).rows[0]!.id
  outlet2 = (await db.query<{ id: string }>(`insert into outlets (business_id, code, name) values ('${business}', 'U2', 'Dua') returning id`)).rows[0]!.id as string
  await join(users.manager, 'manager@uji.test', 'manager', [outlet])
  await join(users.cashier, 'kasir@uji.test', 'cashier', [outlet])
  await join(users.waiter, 'pelayan@uji.test', 'waiter', [outlet])
}, 60_000)

afterAll(() => db.close())

describe('izin ubah menu', () => {
  it('bawaan: pemilik dan manager boleh, kasir dan pelayan tidak', async () => {
    expect(await canEdit(users.owner)).toBe(true)
    expect(await canEdit(users.manager)).toBe(true)
    expect(await canEdit(users.cashier)).toBe(false)
    expect(await canEdit(users.waiter)).toBe(false)
  })

  it('kasir membaca menu tetapi tidak bisa mengubahnya', async () => {
    const category = await addCategory(users.owner, 'Minuman')
    await addItem(users.owner, category, 'Es teh', 8000)
    expect(await rows(users.cashier, 'select name, price from menu_items')).toEqual([{ name: 'Es teh', price: 8000 }])
    await expect(addCategory(users.cashier, 'Makanan')).rejects.toThrow(/row-level security/)
    expect((await as(users.cashier, `update menu_items set price = 1`)).affectedRows).toBe(0)
  })

  it('pemilik bisa mencabut izin manager dan memberi izin ke satu kasir', async () => {
    await as(users.owner, `select set_role_permission('${business}', 'manager', 'manage_menu', false)`)
    await expect(addCategory(users.manager, 'Dicabut')).rejects.toThrow(/row-level security/)
    await as(users.owner, `select set_member_permission('${business}', '${users.cashier}', 'manage_menu', true)`)
    expect(await canEdit(users.cashier)).toBe(true)
    await addCategory(users.cashier, 'Dari kasir')
    // Kembalikan seperti semula.
    await as(users.owner, `select set_role_permission('${business}', 'manager', 'manage_menu', true)`)
    await as(users.owner, `select set_member_permission('${business}', '${users.cashier}', 'manage_menu', null)`)
    expect(await canEdit(users.cashier)).toBe(false)
  })

  it('izin meja tidak memberi izin menu', async () => {
    await as(users.owner, `select set_member_permission('${business}', '${users.waiter}', 'manage_tables', true)`)
    expect(await canEdit(users.waiter)).toBe(false)
  })
})

describe('kategori dan item', () => {
  it('menu tanpa harga, harga nol, atau tanpa kategori ditolak', async () => {
    const category = await addCategory(users.owner, 'Makanan')
    await expect(as(users.owner, `insert into menu_items (business_id, category_id, name) values ('${business}', '${category}', 'Nasi')`))
      .rejects.toThrow(/null value/)
    await expect(addItem(users.owner, category, 'Nasi', 0)).rejects.toThrow(/check constraint/)
    await expect(addItem(users.owner, category, 'Nasi', -500)).rejects.toThrow(/check constraint/)
    await expect(as(users.owner, `insert into menu_items (business_id, name, price) values ('${business}', 'Nasi', 5000)`))
      .rejects.toThrow(/null value/)
  })

  it('nama kategori dan nama menu tidak boleh kembar (huruf besar kecil diabaikan)', async () => {
    await expect(addCategory(users.owner, ' minuman ')).rejects.toThrow(/duplicate key/)
    const category = await addCategory(users.owner, 'Kopi')
    await addItem(users.owner, category, 'Kopi susu')
    await expect(addItem(users.owner, category, 'KOPI SUSU')).rejects.toThrow(/duplicate key/)
  })

  it('kategori berisi menu tidak bisa dihapus; kategori kosong bisa', async () => {
    const full = await addCategory(users.owner, 'Berisi')
    await addItem(users.owner, full, 'Roti bakar')
    await expect(as(users.owner, `delete from menu_categories where id = '${full}'`)).rejects.toThrow(/masih berisi menu/)
    const empty = await addCategory(users.owner, 'Kosong')
    expect((await as(users.manager, `delete from menu_categories where id = '${empty}'`)).affectedRows).toBe(1)
  })

  it('menu tidak bisa dihapus, hanya dinonaktifkan', async () => {
    await expect(as(users.owner, `delete from menu_items`)).rejects.toThrow(/permission denied/)
    expect((await as(users.manager, `update menu_items set active = false where name = 'Roti bakar'`)).affectedRows).toBe(1)
  })

  it('kategori dari usaha lain tidak bisa dipakai', async () => {
    const foreign = await addCategory(users.otherOwner, 'Asing', otherBusiness)
    await expect(addItem(users.owner, foreign, 'Selundupan')).rejects.toThrow(/foreign key/)
  })
})

describe('harga per outlet', () => {
  let item: string

  beforeAll(async () => {
    const category = await addCategory(users.owner, 'Outlet')
    item = await addItem(users.owner, category, 'Mie goreng', 20000)
  })

  it('manager mengatur harga dan ketersediaan di outletnya saja', async () => {
    await as(users.manager, `insert into outlet_menu_items (business_id, outlet_id, menu_item_id, price)
      values ('${business}', '${outlet}', '${item}', 22000)`)
    await expect(as(users.manager, `insert into outlet_menu_items (business_id, outlet_id, menu_item_id, available)
      values ('${business}', '${outlet2}', '${item}', false)`)).rejects.toThrow(/row-level security/)
    await as(users.owner, `insert into outlet_menu_items (business_id, outlet_id, menu_item_id, available)
      values ('${business}', '${outlet2}', '${item}', false)`)
    expect(await rows(users.owner, `select price, available from outlet_menu_items where menu_item_id = '${item}' order by price nulls last`))
      .toEqual([{ price: 22000, available: true }, { price: null, available: false }])
  })

  it('harga kosong berarti ikut harga dasar; pengaturan bisa dihapus', async () => {
    expect((await as(users.manager, `update outlet_menu_items set price = null where outlet_id = '${outlet}' and menu_item_id = '${item}'`)).affectedRows).toBe(1)
    expect((await as(users.manager, `delete from outlet_menu_items where outlet_id = '${outlet}' and menu_item_id = '${item}'`)).affectedRows).toBe(1)
    expect((await as(users.manager, `delete from outlet_menu_items where outlet_id = '${outlet2}'`)).affectedRows).toBe(0)
  })

  it('kasir tidak bisa mengubah harga outlet', async () => {
    await expect(as(users.cashier, `insert into outlet_menu_items (business_id, outlet_id, menu_item_id, price)
      values ('${business}', '${outlet}', '${item}', 1000)`)).rejects.toThrow(/row-level security/)
  })
})

describe('pilihan tambahan', () => {
  it('minimal tidak boleh melebihi maksimal; maksimal minimal 1', async () => {
    await expect(addGroup(users.owner, 'Salah', 2, 1)).rejects.toThrow(/check constraint/)
    await expect(addGroup(users.owner, 'Nol', 0, 0)).rejects.toThrow(/check constraint/)
  })

  it('tambahan harga tidak boleh negatif; nol boleh', async () => {
    const group = await addGroup(users.owner, 'Level pedas', 1, 1)
    await as(users.owner, `insert into modifiers (business_id, group_id, name) values ('${business}', '${group}', 'Sedang')`)
    await expect(as(users.owner, `insert into modifiers (business_id, group_id, name, extra_price)
      values ('${business}', '${group}', 'Diskon', -1000)`)).rejects.toThrow(/check constraint/)
  })

  it('menu dipasangi grup pilihan dan bisa dilepas', async () => {
    const category = await addCategory(users.owner, 'Pedas')
    const item = await addItem(users.owner, category, 'Ayam geprek', 18000)
    const group = await addGroup(users.owner, 'Topping', 0, 3)
    await as(users.manager, `insert into item_modifier_groups (business_id, menu_item_id, group_id)
      values ('${business}', '${item}', '${group}')`)
    expect(await rows(users.cashier, `select group_id from item_modifier_groups where menu_item_id = '${item}'`))
      .toEqual([{ group_id: group }])
    expect((await as(users.manager, `delete from item_modifier_groups where menu_item_id = '${item}'`)).affectedRows).toBe(1)
  })

  it('grup pilihan usaha lain tidak bisa dipasang', async () => {
    const category = await addCategory(users.owner, 'Silang')
    const item = await addItem(users.owner, category, 'Es jeruk')
    const foreign = await addGroup(users.otherOwner, 'Gula', 0, 1, otherBusiness)
    await expect(as(users.owner, `insert into item_modifier_groups (business_id, menu_item_id, group_id)
      values ('${business}', '${item}', '${foreign}')`)).rejects.toThrow(/foreign key/)
  })

  it('kasir tidak bisa membuat grup pilihan', async () => {
    await expect(addGroup(users.cashier, 'Kasir')).rejects.toThrow(/row-level security/)
  })
})

describe('audit dan langganan', () => {
  it('perubahan kategori tercatat dengan pelakunya', async () => {
    const log = await rows(users.owner, `select actor_id from audit_log where table_name = 'menu_categories' and action = 'DELETE'`)
    expect(log).toEqual([{ actor_id: users.manager }])
  })

  it('langganan POS berakhir: menu tetap terbaca, perubahan ditolak', async () => {
    await db.exec(`update subscriptions set active_until = current_date - 2 where business_id = '${business}'`)
    await expect(addCategory(users.owner, 'Telat')).rejects.toThrow(/row-level security/)
    await expect(addGroup(users.owner, 'Telat')).rejects.toThrow(/row-level security/)
    expect((await as(users.owner, `update menu_items set price = 1`)).affectedRows).toBe(0)
    expect((await rows(users.cashier, 'select 1 from menu_items')).length).toBeGreaterThan(0)
  })
})
