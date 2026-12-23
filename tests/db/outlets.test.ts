import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createDatabase, id } from './harness'

let db: Awaited<ReturnType<typeof createDatabase>>['db']
let as: Awaited<ReturnType<typeof createDatabase>>['as']

const users = { admin: id(1), owner: id(2), manager: id(3), otherOwner: id(4) }
let business: string
let otherBusiness: string
let first: string

const rows = async (user: string | null, sql: string) => (await as(user, sql)).rows

async function createBusiness(name: string, code: string, ownerEmail: string) {
  const [row] = await rows(users.admin, `select create_business('${name}', 'Pusat', '${code}', 'Asia/Jakarta', '${ownerEmail}') as id`)
  return row!.id as string
}

async function accept(user: string) {
  const [invitation] = await rows(user, 'select id from my_invitations()')
  await as(user, `select accept_invitation('${invitation!.id}')`)
}

// Tahap O1: outlet baru hanya dibuat super admin Kontinu, bersama Mode POS-nya.
const addOutlet = (user: string, code: string, target = business, mode = 'full') =>
  as(user, `select admin_add_outlet('${target}', 'Cabang ${code}', '${code}', 'Asia/Jakarta', '${mode}') as id`)

beforeAll(async () => {
  ;({ db, as } = await createDatabase())
  await db.exec(`
    insert into auth.users (id, email, email_confirmed_at) values
      ('${users.admin}', 'admin@uji.test', now()),
      ('${users.owner}', 'pemilik@uji.test', now()),
      ('${users.manager}', 'manager@uji.test', now()),
      ('${users.otherOwner}', 'lain@uji.test', now());
    insert into app.platform_admins values ('${users.admin}');
  `)
  business = await createBusiness('Usaha Uji', 'U1', 'pemilik@uji.test')
  otherBusiness = await createBusiness('Usaha Lain', 'L1', 'lain@uji.test')
  await accept(users.owner)
  await accept(users.otherOwner)
  first = (await db.query<{ id: string }>(`select id from outlets where business_id = '${business}'`)).rows[0]!.id
  await as(users.owner, `select invite_member('${business}', 'manager@uji.test', 'manager', array['${first}']::uuid[])`)
  await accept(users.manager)
}, 60_000)

afterAll(() => db.close())

describe('pengaturan outlet', () => {
  it('super admin menambah outlet, dan outlet baru selalu aktif', async () => {
    await addOutlet(users.admin, 'U2')
    expect(await rows(users.owner, `select code, active, pos_mode from outlets where code = 'U2'`)).toEqual([{ code: 'U2', active: true, pos_mode: 'full' }])
    await addOutlet(users.admin, 'U4', business, 'simple')
    expect(await rows(users.owner, `select pos_mode from outlets where code = 'U4'`)).toEqual([{ pos_mode: 'simple' }])
  })

  it('pemilik tidak bisa menambah outlet sendiri, lewat fungsi maupun langsung', async () => {
    await expect(addOutlet(users.owner, 'U5')).rejects.toThrow(/super admin/)
    await expect(as(users.owner, `insert into outlets (business_id, code, name) values ('${business}', 'U5', 'X')`)).rejects.toThrow(/permission denied/)
    await expect(as(null, `select admin_add_outlet('${business}', 'X', 'U5', 'Asia/Jakarta')`)).rejects.toThrow(/permission denied/)
  })

  it('isian outlet yang tidak sah ditolak', async () => {
    await expect(addOutlet(users.admin, 'A')).rejects.toThrow(/Kode outlet/)
    await expect(addOutlet(users.admin, 'U5', business, 'campur')).rejects.toThrow(/Mode/)
    await expect(as(users.admin, `select admin_add_outlet(gen_random_uuid(), 'X', 'U5', 'Asia/Jakarta')`)).rejects.toThrow(/Usaha tidak ditemukan/)
    await expect(as(users.admin, `select admin_add_outlet('${business}', ' ', 'U5', 'Asia/Jakarta')`)).rejects.toThrow(/nama outlet/)
  })

  it('manager tidak bisa menambah atau mengubah outlet', async () => {
    await expect(addOutlet(users.manager, 'U3')).rejects.toThrow(/super admin/)
    const result = await as(users.manager, `update outlets set name = 'Ganti' where id = '${first}' returning id`)
    expect(result.rows).toEqual([])
  })

  it('pemilik usaha lain tidak bisa menambah outlet di sini', async () => {
    await expect(addOutlet(users.otherOwner, 'X1')).rejects.toThrow(/super admin/)
    const result = await as(users.otherOwner, `update outlets set name = 'Ganti' where id = '${first}' returning id`)
    expect(result.rows).toEqual([])
  })

  it('kode outlet tidak bisa diubah setelah dibuat', async () => {
    await expect(as(users.owner, `update outlets set code = 'ZZ' where id = '${first}'`)).rejects.toThrow(/permission denied/)
  })

  it('kode outlet harus unik dalam satu usaha', async () => {
    await expect(addOutlet(users.admin, 'U1')).rejects.toThrow(/duplicate key/)
  })

  it('pemilik bisa mengubah nama, zona waktu, dan jam ganti hari', async () => {
    await as(users.owner, `update outlets set name = 'Pusat Kota', timezone = 'Asia/Makassar', day_cutoff_minutes = 240 where id = '${first}'`)
    expect(await rows(users.owner, `select name, timezone, day_cutoff_minutes from outlets where id = '${first}'`)).toEqual([
      { name: 'Pusat Kota', timezone: 'Asia/Makassar', day_cutoff_minutes: 240 },
    ])
  })

  it('outlet aktif terakhir tidak bisa dinonaktifkan', async () => {
    await as(users.owner, `update outlets set active = false where business_id = '${business}' and code in ('U2', 'U4')`)
    await expect(as(users.owner, `update outlets set active = false where id = '${first}'`)).rejects.toThrow(/aktif terakhir/)
    await as(users.owner, `update outlets set active = true where business_id = '${business}' and code in ('U2', 'U4')`)
  })

  it('setiap perubahan outlet tercatat di jejak audit', async () => {
    const [row] = await rows(users.owner, `select count(*)::int as n from audit_log where table_name = 'outlets' and business_id = '${business}'`)
    expect(row!.n).toBeGreaterThanOrEqual(4)
  })

  it('langganan berakhir membuat outlet hanya bisa dibaca', async () => {
    await db.exec(`update subscriptions set active_until = current_date - 2 where business_id = '${business}'`)
    try {
      const result = await as(users.owner, `update outlets set name = 'Ganti' where id = '${first}' returning id`)
      expect(result.rows).toEqual([])
      expect((await rows(users.owner, 'select id from outlets')).length).toBe(3)
    } finally {
      await db.exec(`update subscriptions set active_until = null where business_id = '${business}'`)
    }
  })

  it('pemilik usaha lain tidak melihat outlet usaha ini', async () => {
    expect(await rows(users.otherOwner, 'select business_id from outlets')).toEqual([{ business_id: otherBusiness }])
  })
})
