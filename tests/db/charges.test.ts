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

const setTax = (user: string, outletId: string, bps = 1000) =>
  as(user, `update charge_settings set tax_enabled = true, tax_bps = ${bps} where outlet_id = '${outletId}'`)

const canEdit = async (user: string) => (await one(user, `select can_i('${business}', 'manage_charges') as ok`)).ok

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
  business = await createBusiness('Usaha Uji', 'U1', 'pemilik@uji.test')
  const other = await createBusiness('Usaha Lain', 'L1', 'lain@uji.test')
  await accept(users.owner)
  await accept(users.otherOwner)
  outlet = (await db.query<{ id: string }>(`select id from outlets where business_id = '${business}'`)).rows[0]!.id
  otherOutlet = (await db.query<{ id: string }>(`select id from outlets where business_id = '${other}'`)).rows[0]!.id
  outlet2 = (await db.query<{ id: string }>(`insert into outlets (business_id, code, name) values ('${business}', 'U2', 'Dua') returning id`)).rows[0]!.id as string
  await join(users.manager, 'manager@uji.test', 'manager', [outlet])
  await join(users.cashier, 'kasir@uji.test', 'cashier', [outlet])
}, 60_000)

afterAll(() => db.close())

describe('pengaturan bawaan', () => {
  it('setiap outlet, termasuk yang baru, punya pengaturan dengan semua nonaktif', async () => {
    const result = await db.query(`select tax_enabled, service_enabled, cash_rounding_step from charge_settings
      where outlet_id in ('${outlet}', '${outlet2}', '${otherOutlet}')`)
    expect(result.rows).toEqual(Array(3).fill({ tax_enabled: false, service_enabled: false, cash_rounding_step: 100 }))
  })

  it('klien tidak bisa menambah atau menghapus pengaturan', async () => {
    await expect(as(users.owner, `delete from charge_settings where outlet_id = '${outlet}'`)).rejects.toThrow(/permission denied/)
    await expect(as(users.owner, `insert into charge_settings (business_id, outlet_id) values ('${business}', '${outlet}')`))
      .rejects.toThrow(/permission denied/)
  })

  it('kasir membaca pengaturan outletnya saja', async () => {
    expect(await rows(users.cashier, 'select outlet_id from charge_settings')).toEqual([{ outlet_id: outlet }])
  })
})

describe('izin atur pajak & service', () => {
  it('bawaan: hanya pemilik', async () => {
    expect(await canEdit(users.owner)).toBe(true)
    expect(await canEdit(users.manager)).toBe(false)
    expect((await setTax(users.manager, outlet)).affectedRows).toBe(0)
    expect((await setTax(users.owner, outlet)).affectedRows).toBe(1)
  })

  it('pemilik memberi izin ke manager; manager hanya di outletnya', async () => {
    await as(users.owner, `select set_member_permission('${business}', '${users.manager}', 'manage_charges', true)`)
    expect((await setTax(users.manager, outlet, 1100)).affectedRows).toBe(1)
    expect((await setTax(users.manager, outlet2, 1100)).affectedRows).toBe(0)
  })

  it('pemilik lain tidak bisa mengubah outlet usaha ini', async () => {
    expect((await setTax(users.otherOwner, outlet, 500)).affectedRows).toBe(0)
  })

  it('perubahan tercatat di audit dengan pelakunya', async () => {
    const log = await rows(users.owner, `select actor_id from audit_log where table_name = 'charge_settings' and action = 'UPDATE' order by id`)
    expect(log.map(r => r.actor_id)).toEqual([users.owner, users.manager])
  })
})

describe('isian yang ditolak', () => {
  it.each([
    ['pajak aktif tanpa tarif', 'tax_enabled = true, tax_bps = 0'],
    ['service aktif tanpa tarif', 'service_enabled = true, service_bps = 0'],
    ['tarif di atas 100%', 'tax_bps = 10001'],
    ['tarif negatif', 'service_bps = -1'],
    ['kelipatan pembulatan tidak dikenal', 'cash_rounding_step = 250'],
  ])('%s', async (_, change) => {
    await expect(as(users.owner, `update charge_settings set ${change} where outlet_id = '${outlet2}'`)).rejects.toThrow(/check constraint/)
  })

  it('tarif tersimpan walau pajak dimatikan', async () => {
    await as(users.owner, `update charge_settings set tax_enabled = false where outlet_id = '${outlet}'`)
    expect(await one(users.owner, `select tax_enabled, tax_bps from charge_settings where outlet_id = '${outlet}'`))
      .toEqual({ tax_enabled: false, tax_bps: 1100 })
  })
})

describe('langganan', () => {
  it('berakhir: pengaturan terbaca, perubahan ditolak', async () => {
    await db.exec(`update subscriptions set active_until = current_date - 2 where business_id = '${business}'`)
    expect((await setTax(users.owner, outlet, 1200)).affectedRows).toBe(0)
    expect(await rows(users.cashier, 'select tax_bps from charge_settings')).toEqual([{ tax_bps: 1100 }])
  })
})
