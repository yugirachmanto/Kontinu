import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createDatabase, id } from './harness'

let db: Awaited<ReturnType<typeof createDatabase>>['db']
let as: Awaited<ReturnType<typeof createDatabase>>['as']

const users = { admin: id(1), owner: id(2), manager: id(3), cashier: id(4), waiter: id(5), otherOwner: id(6) }
let business: string
let outlet: string
let token: string
let tokenOther: string

const rows = async (user: string | null, sql: string) => (await as(user, sql)).rows
const one = async (user: string | null, sql: string) => (await rows(user, sql))[0]!

const salt = (n: number) => String(n).repeat(32).slice(0, 32)
const hash = (n: number) => String(n).repeat(64).slice(0, 64)
const setPin = (user: string, n: number, iterations = 150000, target = business) =>
  as(user, `select set_my_pin('${target}', '${salt(n)}', '${hash(n)}', ${iterations})`)

async function accept(user: string) {
  const invitation = await one(user, 'select id from my_invitations()')
  await as(user, `select accept_invitation('${invitation.id}')`)
}

async function pair(owner: string, outletId: string) {
  const device = (await one(owner, `select add_device('${outletId}', '') as id`)).id as string
  const code = (await db.query<{ code: string }>(`select code from device_pair_codes where device_id = '${device}'`)).rows[0]!.code
  return ((await one(owner, `select claim_device('${code}') as r`)).r as { token: string }).token
}

type Approver = { user_id: string; name: string; salt: string; hash: string; iterations: number; permissions: string[] }
const approvers = async (user: string, t = token) => (await one(user, `select device_approvers('${t}') as r`)).r as Approver[]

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
  business = (await one(users.admin, `select create_business('Usaha Uji', 'Pusat', 'U1', 'Asia/Jakarta', 'pemilik@uji.test') as id`)).id as string
  const other = (await one(users.admin, `select create_business('Usaha Lain', 'Pusat', 'L1', 'Asia/Jakarta', 'lain@uji.test') as id`)).id as string
  await accept(users.owner)
  await accept(users.otherOwner)
  outlet = (await db.query<{ id: string }>(`select id from outlets where business_id = '${business}'`)).rows[0]!.id
  const otherOutlet = (await db.query<{ id: string }>(`select id from outlets where business_id = '${other}'`)).rows[0]!.id
  for (const [user, email, role] of [
    [users.manager, 'manager@uji.test', 'manager'],
    [users.cashier, 'kasir@uji.test', 'cashier'],
    [users.waiter, 'pelayan@uji.test', 'waiter'],
  ] as const) {
    await as(users.owner, `select invite_member('${business}', '${email}', '${role}', array['${outlet}']::uuid[])`)
    await accept(user)
  }
  await db.exec(`update profiles set full_name = 'Budi Manager' where user_id = '${users.manager}'`)
  token = await pair(users.owner, outlet)
  tokenOther = await pair(users.otherOwner, otherOutlet)
}, 60_000)

afterAll(() => db.close())

describe('atur PIN', () => {
  it('hanya yang berizin menyetujui yang bisa mengatur PIN', async () => {
    await expect(setPin(users.cashier, 1)).rejects.toThrow(/tidak punya izin menyetujui/)
    await expect(setPin(users.waiter, 1)).rejects.toThrow(/tidak punya izin menyetujui/)
    await expect(setPin(users.otherOwner, 1)).rejects.toThrow(/tidak punya izin menyetujui/)
    await setPin(users.manager, 2)
    await setPin(users.owner, 3)
  })

  it('data PIN yang tidak sah ditolak', async () => {
    await expect(setPin(users.manager, 2, 1000)).rejects.toThrow(/Data PIN tidak sah/)
    await expect(as(users.manager, `select set_my_pin('${business}', 'xyz', '${hash(2)}', 150000)`)).rejects.toThrow(/Data PIN tidak sah/)
  })

  it('pemilik PIN hanya melihat waktu diaturnya; hash tidak terbaca', async () => {
    expect(await rows(users.manager, 'select user_id, updated_at from approver_pins')).toEqual([
      expect.objectContaining({ user_id: users.manager }),
    ])
    await expect(as(users.manager, 'select hash from approver_pins')).rejects.toThrow(/permission denied/)
    await expect(as(users.owner, 'select salt from approver_pins')).rejects.toThrow(/permission denied/)
    expect(await rows(users.cashier, 'select user_id from approver_pins')).toEqual([])
  })

  it('tidak bisa ditulis langsung', async () => {
    await expect(
      as(users.manager, `insert into approver_pins (business_id, user_id, salt, hash, iterations) values ('${business}', '${users.cashier}', '${salt(4)}', '${hash(4)}', 150000)`),
    ).rejects.toThrow(/permission denied/)
  })

  it('perubahan PIN tercatat di audit tanpa isi PIN', async () => {
    const audit = await db.query<{ action: string; old_data: unknown; new_data: unknown }>(
      `select action, old_data, new_data from audit_log where table_name = 'approver_pins' and actor_id = '${users.manager}'`,
    )
    expect(audit.rows).toEqual([{ action: 'SET_PIN', old_data: null, new_data: null }])
  })
})

describe('penyetuju di tablet', () => {
  it('kasir di perangkat outlet menerima penyetuju beserta hash dan izinnya', async () => {
    const list = await approvers(users.cashier)
    expect(list.map(a => a.name)).toEqual(['Budi Manager', 'pemilik@uji.test'])
    expect(list[0]).toMatchObject({ user_id: users.manager, salt: salt(2), hash: hash(2), iterations: 150000 })
    expect(list[0]!.permissions).toEqual(['give_discount', 'give_compliment', 'void_sale'])
  })

  it('pelayan dan usaha lain tidak bisa mengambil daftar', async () => {
    await expect(approvers(users.waiter)).rejects.toThrow(/tidak punya izin terima pembayaran/)
    await expect(approvers(users.otherOwner)).rejects.toThrow(/tidak punya izin terima pembayaran/)
    await expect(approvers(users.cashier, tokenOther)).rejects.toThrow(/tidak punya izin terima pembayaran/)
    await expect(approvers(users.cashier, 'palsu')).rejects.toThrow(/belum terpasang/)
  })

  it('izin yang dicabut tidak ikut; tanpa izin sama sekali tidak muncul', async () => {
    await as(users.owner, `select set_member_permission('${business}', '${users.manager}', 'give_compliment', false)`)
    expect((await approvers(users.cashier)).find(a => a.user_id === users.manager)!.permissions).toEqual(['give_discount', 'void_sale'])
    await as(users.owner, `select set_role_permission('${business}', 'manager', 'give_discount', false)`)
    await as(users.owner, `select set_role_permission('${business}', 'manager', 'void_sale', false)`)
    expect((await approvers(users.cashier)).map(a => a.user_id)).toEqual([users.owner])
    await as(users.owner, `select set_role_permission('${business}', 'manager', 'give_discount', true)`)
    await as(users.owner, `select set_role_permission('${business}', 'manager', 'void_sale', true)`)
    await as(users.owner, `select set_member_permission('${business}', '${users.manager}', 'give_compliment', null)`)
  })

  it('kasir yang diberi izin menjadi penyetuju setelah mengatur PIN', async () => {
    await as(users.owner, `select set_member_permission('${business}', '${users.cashier}', 'give_discount', true)`)
    expect((await approvers(users.cashier)).map(a => a.user_id)).not.toContain(users.cashier)
    await setPin(users.cashier, 5)
    expect((await approvers(users.cashier)).find(a => a.user_id === users.cashier)!.permissions).toEqual(['give_discount'])
  })

  it('anggota nonaktif tidak menjadi penyetuju', async () => {
    await as(users.owner, `select set_member_active('${business}', '${users.manager}', false)`)
    expect((await approvers(users.cashier)).map(a => a.user_id)).not.toContain(users.manager)
    await as(users.owner, `select set_member_active('${business}', '${users.manager}', true)`)
    expect((await approvers(users.cashier)).map(a => a.user_id)).toContain(users.manager)
  })

  it('hapus PIN', async () => {
    await as(users.manager, `select remove_my_pin('${business}')`)
    expect((await approvers(users.cashier)).map(a => a.user_id)).not.toContain(users.manager)
    expect(await rows(users.manager, 'select user_id from approver_pins')).toEqual([])
  })

  it('fungsi bantu penyetuju tidak bisa dipanggil langsung', async () => {
    await expect(
      as(users.cashier, `select app.can_approve('${business}', '${outlet}', '${users.cashier}', 'give_discount')`),
    ).rejects.toThrow(/permission denied/)
  })
})
