import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createDatabase, id } from './harness'

let db: Awaited<ReturnType<typeof createDatabase>>['db']
let as: Awaited<ReturnType<typeof createDatabase>>['as']

const users = {
  admin: id(1), owner: id(2), manager: id(3), cashier: id(4), waiter: id(5), otherOwner: id(6), manager2: id(7),
}
let business: string
let otherBusiness: string
let outlet: string
let outlet2: string
let otherOutlet: string

const rows = async (user: string | null, sql: string) => (await as(user, sql)).rows

async function createBusiness(name: string, code: string, ownerEmail: string) {
  const [row] = await rows(users.admin, `select create_business('${name}', 'Pusat', '${code}', 'Asia/Jakarta', '${ownerEmail}') as id`)
  return row!.id as string
}

async function accept(user: string) {
  const [invitation] = await rows(user, 'select id from my_invitations()')
  await as(user, `select accept_invitation('${invitation!.id}')`)
}

async function join(user: string, email: string, role: string, outlets: string[]) {
  await as(users.owner, `select invite_member('${business}', '${email}', '${role}', array[${outlets.map(o => `'${o}'`).join(',')}]::uuid[])`)
  await accept(user)
}

const areaId = async (outletId: string, name: string) =>
  (await db.query<{ id: string }>(`select id from table_areas where outlet_id = '${outletId}' and name = '${name}'`)).rows[0]!.id

const addTable = (user: string, name: string, area = 'Indoor', outletId = outlet) =>
  as(user, `insert into dining_tables (business_id, outlet_id, area_id, name)
    select business_id, outlet_id, id, '${name}' from table_areas where outlet_id = '${outletId}' and name = '${area}'
    returning id`)

const addArea = (user: string, name: string, outletId = outlet, target = business) =>
  as(user, `insert into table_areas (business_id, outlet_id, name) values ('${target}', '${outletId}', '${name}') returning id`)

const canManage = async (user: string) =>
  (await rows(user, `select can_i('${business}', 'manage_tables') as ok`))[0]!.ok

beforeAll(async () => {
  ;({ db, as } = await createDatabase())
  await db.exec(`
    insert into auth.users (id, email, email_confirmed_at) values
      ('${users.admin}', 'admin@uji.test', now()),
      ('${users.owner}', 'pemilik@uji.test', now()),
      ('${users.manager}', 'manager@uji.test', now()),
      ('${users.cashier}', 'kasir@uji.test', now()),
      ('${users.waiter}', 'pelayan@uji.test', now()),
      ('${users.otherOwner}', 'lain@uji.test', now()),
      ('${users.manager2}', 'manager2@uji.test', now());
    insert into app.platform_admins values ('${users.admin}');
  `)
  business = await createBusiness('Usaha Uji', 'U1', 'pemilik@uji.test')
  otherBusiness = await createBusiness('Usaha Lain', 'L1', 'lain@uji.test')
  await accept(users.owner)
  await accept(users.otherOwner)
  outlet = (await db.query<{ id: string }>(`select id from outlets where business_id = '${business}'`)).rows[0]!.id
  otherOutlet = (await db.query<{ id: string }>(`select id from outlets where business_id = '${otherBusiness}'`)).rows[0]!.id
  outlet2 = (await db.query<{ id: string }>(`insert into outlets (business_id, code, name) values ('${business}', 'U2', 'Dua') returning id`)).rows[0]!.id as string
  await join(users.manager, 'manager@uji.test', 'manager', [outlet])
  await join(users.cashier, 'kasir@uji.test', 'cashier', [outlet])
  await join(users.waiter, 'pelayan@uji.test', 'waiter', [outlet])
  await join(users.manager2, 'manager2@uji.test', 'manager', [outlet])
}, 60_000)

afterAll(() => db.close())

describe('area meja', () => {
  it('outlet baru otomatis punya Indoor dan Outdoor', async () => {
    for (const id of [outlet, outlet2, otherOutlet]) {
      const result = await db.query(`select name from table_areas where outlet_id = '${id}' order by name`)
      expect(result.rows).toEqual([{ name: 'Indoor' }, { name: 'Outdoor' }])
    }
  })

  it('manager bisa menambah, mengganti label, dan menghapus area kosong', async () => {
    const [row] = await (await addArea(users.manager, 'Lantai 2')).rows
    await as(users.manager, `update table_areas set name = 'Rooftop' where id = '${row!.id}'`)
    expect(await rows(users.manager, `select name from table_areas where id = '${row!.id}'`)).toEqual([{ name: 'Rooftop' }])
    await as(users.manager, `delete from table_areas where id = '${row!.id}'`)
    expect(await rows(users.manager, `select id from table_areas where id = '${row!.id}'`)).toEqual([])
  })

  it('label area tidak boleh kembar dalam satu outlet, tanpa melihat huruf besar kecil', async () => {
    await expect(addArea(users.owner, 'indoor')).rejects.toThrow(/duplicate key/)
    // Outlet lain boleh punya label yang sama.
    await addArea(users.owner, 'Teras', outlet)
    await addArea(users.owner, 'Teras', outlet2)
  })

  it('area yang masih berisi meja tidak bisa dihapus', async () => {
    await addTable(users.owner, 'T1', 'Outdoor')
    const outdoor = await areaId(outlet, 'Outdoor')
    await expect(as(users.owner, `delete from table_areas where id = '${outdoor}'`)).rejects.toThrow(/masih berisi meja/)
  })

  it('kasir dan pelayan tidak bisa mengelola area secara bawaan', async () => {
    for (const user of [users.cashier, users.waiter]) {
      await expect(addArea(user, 'Coba')).rejects.toThrow(/row-level security/)
    }
  })
})

describe('meja', () => {
  it('manager bisa menambah meja dan memindahkannya ke area lain', async () => {
    const [table] = await (await addTable(users.manager, 'A1')).rows
    const outdoor = await areaId(outlet, 'Outdoor')
    await as(users.manager, `update dining_tables set area_id = '${outdoor}' where id = '${table!.id}'`)
    expect(await rows(users.manager, `select area_id from dining_tables where id = '${table!.id}'`)).toEqual([{ area_id: outdoor }])
  })

  it('meja tidak bisa dipindah ke area milik outlet lain', async () => {
    const [table] = await (await addTable(users.owner, 'A2')).rows
    const foreign = await areaId(outlet2, 'Indoor')
    await expect(as(users.owner, `update dining_tables set area_id = '${foreign}' where id = '${table!.id}'`)).rejects.toThrow(/foreign key/)
  })

  it('manager tidak bisa mengatur meja outlet yang tidak boleh ia akses', async () => {
    const result = await addTable(users.manager, 'B1', 'Indoor', outlet2)
    expect(result.rows).toEqual([])
  })

  it('pemilik usaha lain tidak bisa mengatur meja usaha ini', async () => {
    await expect(addArea(users.otherOwner, 'Luar', outlet, business)).rejects.toThrow(/row-level security/)
    const result = await as(users.otherOwner, `update dining_tables set name = 'x' where business_id = '${business}' returning id`)
    expect(result.rows).toEqual([])
  })

  it('outlet dan usaha meja tidak bisa diubah', async () => {
    await expect(as(users.owner, `update dining_tables set outlet_id = '${outlet2}'`)).rejects.toThrow(/permission denied/)
  })

  it('perubahan meja dan area tercatat di jejak audit', async () => {
    const result = await db.query<{ table_name: string }>(
      `select distinct table_name from audit_log where business_id = '${business}' and table_name in ('dining_tables', 'table_areas') order by 1`,
    )
    expect(result.rows.map(r => r.table_name)).toEqual(['dining_tables', 'table_areas'])
  })
})

describe('izin atur meja', () => {
  it('bawaan: pemilik dan manager boleh, kasir dan pelayan tidak', async () => {
    expect(await canManage(users.owner)).toBe(true)
    expect(await canManage(users.manager)).toBe(true)
    expect(await canManage(users.cashier)).toBe(false)
    expect(await canManage(users.waiter)).toBe(false)
  })

  it('pemilik bisa mengizinkan satu peran, lalu meja bisa diatur kasir', async () => {
    await as(users.owner, `select set_role_permission('${business}', 'cashier', 'manage_tables', true)`)
    expect(await canManage(users.cashier)).toBe(true)
    await addTable(users.cashier, 'K1')
    await as(users.owner, `select set_role_permission('${business}', 'cashier', 'manage_tables', false)`)
    expect(await canManage(users.cashier)).toBe(false)
    await expect(addTable(users.cashier, 'K2')).rejects.toThrow(/row-level security/)
  })

  it('pengecualian per orang mengalahkan aturan peran', async () => {
    await as(users.owner, `select set_member_permission('${business}', '${users.manager2}', 'manage_tables', false)`)
    expect(await canManage(users.manager2)).toBe(false)
    expect(await canManage(users.manager)).toBe(true)
    await expect(addTable(users.manager2, 'M2')).rejects.toThrow(/row-level security/)

    await as(users.owner, `select set_member_permission('${business}', '${users.waiter}', 'manage_tables', true)`)
    expect(await canManage(users.waiter)).toBe(true)

    // null = kembali ikut peran.
    await as(users.owner, `select set_member_permission('${business}', '${users.manager2}', 'manage_tables', null)`)
    expect(await canManage(users.manager2)).toBe(true)
  })

  it('hanya pemilik yang bisa mengatur izin, termasuk untuk dirinya sendiri', async () => {
    await expect(
      as(users.manager, `select set_role_permission('${business}', 'cashier', 'manage_tables', true)`),
    ).rejects.toThrow(/Hanya pemilik/)
    await expect(
      as(users.cashier, `select set_member_permission('${business}', '${users.cashier}', 'manage_tables', true)`),
    ).rejects.toThrow(/Hanya pemilik/)
    await expect(
      as(users.otherOwner, `select set_role_permission('${business}', 'cashier', 'manage_tables', true)`),
    ).rejects.toThrow(/Hanya pemilik/)
  })

  it('izin tidak bisa ditulis langsung ke tabel', async () => {
    await expect(
      as(users.cashier, `insert into member_permissions values ('${business}', '${users.cashier}', 'manage_tables', true)`),
    ).rejects.toThrow(/permission denied/)
    await expect(
      as(users.owner, `insert into role_permissions values ('${business}', 'cashier', 'manage_tables', true)`),
    ).rejects.toThrow(/permission denied/)
  })

  it('izin pemilik tidak bisa dicabut', async () => {
    await expect(
      as(users.owner, `select set_role_permission('${business}', 'owner', 'manage_tables', false)`),
    ).rejects.toThrow(/pemilik tidak bisa diubah/)
    await expect(
      as(users.owner, `select set_member_permission('${business}', '${users.owner}', 'manage_tables', false)`),
    ).rejects.toThrow(/pemilik tidak bisa diubah/)
  })

  it('pengecualian hanya untuk anggota usaha ini', async () => {
    await expect(
      as(users.owner, `select set_member_permission('${business}', '${users.otherOwner}', 'manage_tables', true)`),
    ).rejects.toThrow(/Anggota tidak ditemukan/)
  })

  it('anggota nonaktif tidak punya izin', async () => {
    await as(users.owner, `select set_member_active('${business}', '${users.manager2}', false)`)
    expect(await canManage(users.manager2)).toBe(false)
    await as(users.owner, `select set_member_active('${business}', '${users.manager2}', true)`)
  })

  it('anggota hanya melihat pengecualian miliknya; pemilik melihat semua', async () => {
    expect(await rows(users.waiter, 'select user_id from member_permissions')).toEqual([{ user_id: users.waiter }])
    expect((await rows(users.owner, 'select user_id from member_permissions')).length).toBe(1)
  })

  it('langganan berakhir: izin dan meja hanya bisa dibaca', async () => {
    await db.exec(`update subscriptions set active_until = current_date - 2 where business_id = '${business}'`)
    try {
      await expect(
        as(users.owner, `select set_role_permission('${business}', 'cashier', 'manage_tables', true)`),
      ).rejects.toThrow(/Langganan tidak aktif/)
      await expect(addTable(users.owner, 'X9')).rejects.toThrow(/row-level security/)
      await expect(addArea(users.owner, 'X9')).rejects.toThrow(/row-level security/)
    } finally {
      await db.exec(`update subscriptions set active_until = null where business_id = '${business}'`)
    }
  })
})
