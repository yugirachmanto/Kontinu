import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createDatabase, id } from './harness'

let db: Awaited<ReturnType<typeof createDatabase>>['db']
let as: Awaited<ReturnType<typeof createDatabase>>['as']

const users = { admin: id(1), owner: id(2), manager: id(3), cashier: id(4), otherOwner: id(5) }
let business: string
let outlet: string
let outlet2: string
let otherOutlet: string

const rows = async (user: string | null, sql: string) => (await as(user, sql)).rows
const one = async (user: string | null, sql: string) => (await rows(user, sql))[0]!

async function accept(user: string) {
  const invitation = await one(user, 'select id from my_invitations()')
  await as(user, `select accept_invitation('${invitation.id}')`)
}

async function join(user: string, email: string, role: string, outlets: string[]) {
  await as(users.owner, `select invite_member('${business}', '${email}', '${role}', array[${outlets.map(o => `'${o}'`).join(',')}]::uuid[])`)
  await accept(user)
}

/** Logo 16×2 titik: 2 byte per baris. */
const logo = Buffer.from([0xff, 0x00, 0x0f, 0xf0]).toString('base64')

const setAddress = async (user: string, outletId: string, address = 'Jl. Uji 1') =>
  (await rows(user, `update receipt_settings set address = '${address}' where outlet_id = '${outletId}' returning outlet_id`)).length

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
  const other = (await one(users.admin, `select create_business('Usaha Lain', 'Pusat', 'L1', 'Asia/Jakarta', 'lain@uji.test') as id`)).id as string
  await accept(users.owner)
  await accept(users.otherOwner)
  outlet = (await db.query<{ id: string }>(`select id from outlets where business_id = '${business}'`)).rows[0]!.id
  otherOutlet = (await db.query<{ id: string }>(`select id from outlets where business_id = '${other}'`)).rows[0]!.id
  outlet2 = (await db.query<{ id: string }>(`insert into outlets (business_id, code, name) values ('${business}', 'U2', 'Dua') returning id`)).rows[0]!.id as string
  await join(users.manager, 'manager@uji.test', 'manager', [outlet])
  await join(users.cashier, 'kasir@uji.test', 'cashier', [outlet])
}, 60_000)

afterAll(() => db.close())

describe('pengaturan struk', () => {
  it('setiap outlet, termasuk yang baru, punya pengaturan kosong', async () => {
    const result = await db.query(`select address, footer, logo from receipt_settings where outlet_id in ('${outlet}', '${outlet2}', '${otherOutlet}')`)
    expect(result.rows).toEqual(Array(3).fill({ address: '', footer: '', logo: null }))
  })

  it('klien tidak bisa menambah atau menghapus', async () => {
    await expect(as(users.owner, `delete from receipt_settings where outlet_id = '${outlet}'`)).rejects.toThrow(/permission denied/)
    await expect(as(users.owner, `insert into receipt_settings (business_id, outlet_id) values ('${business}', '${outlet}')`)).rejects.toThrow(/permission denied/)
  })

  it('pemilik dan manager boleh mengubah; kasir hanya membaca; manager hanya outletnya', async () => {
    expect(await setAddress(users.owner, outlet2)).toBe(1)
    expect(await setAddress(users.manager, outlet)).toBe(1)
    expect(await setAddress(users.manager, outlet2)).toBe(0)
    expect(await setAddress(users.cashier, outlet)).toBe(0)
    expect(await one(users.cashier, `select address from receipt_settings where outlet_id = '${outlet}'`)).toEqual({ address: 'Jl. Uji 1' })
  })

  it('izin bisa dicabut dari manager', async () => {
    await as(users.owner, `select set_role_permission('${business}', 'manager', 'manage_receipt', false)`)
    expect(await setAddress(users.manager, outlet, 'Jl. Lain')).toBe(0)
    await as(users.owner, `select set_role_permission('${business}', 'manager', 'manage_receipt', true)`)
  })

  it('usaha lain tidak melihat dan tidak bisa mengubah', async () => {
    expect(await rows(users.otherOwner, `select 1 from receipt_settings where outlet_id = '${outlet}'`)).toEqual([])
    expect(await setAddress(users.otherOwner, outlet)).toBe(0)
  })

  it('logo harus gambar siap cetak dengan ukuran yang cocok', async () => {
    const set = (sql: string) => as(users.owner, `update receipt_settings set ${sql} where outlet_id = '${outlet}'`)
    await set(`logo = '${logo}', logo_width = 16, logo_height = 2`)
    expect(await one(users.cashier, `select logo, logo_width, logo_height from receipt_settings where outlet_id = '${outlet}'`))
      .toEqual({ logo, logo_width: 16, logo_height: 2 })
    await expect(set(`logo_height = 3`)).rejects.toThrow(/check/)
    await expect(set(`logo_width = 12, logo_height = 2`)).rejects.toThrow(/check/)
    await expect(set(`logo = 'bukan base64!', logo_width = 16, logo_height = 2`)).rejects.toThrow(/check/)
    await expect(set(`logo = null`)).rejects.toThrow(/check/)
    await expect(set(`logo_width = 392, logo_height = 1, logo = '${Buffer.alloc(49).toString('base64')}'`)).rejects.toThrow(/check/)
    await set(`logo = null, logo_width = null, logo_height = null`)
  })

  it('teks dibatasi panjangnya', async () => {
    await expect(as(users.owner, `update receipt_settings set footer = '${'x'.repeat(161)}' where outlet_id = '${outlet}'`)).rejects.toThrow(/check/)
    await expect(as(users.owner, `update receipt_settings set tax_id = '${'1'.repeat(31)}' where outlet_id = '${outlet}'`)).rejects.toThrow(/check/)
  })
})
