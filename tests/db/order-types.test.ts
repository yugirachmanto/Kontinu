import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createDatabase, id } from './harness'

let db: Awaited<ReturnType<typeof createDatabase>>['db']
let as: Awaited<ReturnType<typeof createDatabase>>['as']

const users = { admin: id(1), owner: id(2), manager: id(3), cashier: id(4), otherOwner: id(5) }
let business: string
let outlet: string
let outlet2: string

const rows = async (user: string | null, sql: string) => (await as(user, sql)).rows
const one = async (user: string | null, sql: string) => (await rows(user, sql))[0]!

async function createBusiness(name: string, code: string, ownerEmail: string) {
  return (await one(users.admin, `select create_business('${name}', 'Pusat', '${code}', 'Asia/Jakarta', '${ownerEmail}') as id`)).id as string
}

async function accept(user: string) {
  const invitation = await one(user, 'select id from my_invitations()')
  await as(user, `select accept_invitation('${invitation.id}')`)
}

async function join(user: string, email: string, role: string, outlets: string[]) {
  await as(users.owner, `select invite_member('${business}', '${email}', '${role}', array[${outlets.map(o => `'${o}'`).join(',')}]::uuid[])`)
  await accept(user)
}

const set = (user: string, outletId: string, type: string, change: string) =>
  as(user, `update order_type_settings set ${change} where outlet_id = '${outletId}' and order_type = '${type}'`)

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
  await createBusiness('Usaha Lain', 'L1', 'lain@uji.test')
  await accept(users.owner)
  await accept(users.otherOwner)
  outlet = (await db.query<{ id: string }>(`select id from outlets where business_id = '${business}'`)).rows[0]!.id
  outlet2 = (await db.query<{ id: string }>(`insert into outlets (business_id, code, name) values ('${business}', 'U2', 'Dua') returning id`)).rows[0]!.id as string
  await join(users.manager, 'manager@uji.test', 'manager', [outlet])
  await join(users.cashier, 'kasir@uji.test', 'cashier', [outlet])
}, 60_000)

afterAll(() => db.close())

describe('bawaan', () => {
  it('outlet baru punya tiga jenis pesanan dengan bawaan yang disepakati', async () => {
    expect(await rows(users.owner, `select order_type, enabled, queue_number, service_charge from order_type_settings
      where outlet_id = '${outlet2}' order by order_type`)).toEqual([
      { order_type: 'dine_in', enabled: true, queue_number: false, service_charge: true },
      { order_type: 'takeaway', enabled: true, queue_number: true, service_charge: false },
      { order_type: 'online', enabled: false, queue_number: true, service_charge: false },
    ])
  })

  it('klien tidak bisa menambah atau menghapus jenis pesanan', async () => {
    await expect(as(users.owner, `delete from order_type_settings where outlet_id = '${outlet}'`)).rejects.toThrow(/permission denied/)
    await expect(as(users.owner, `insert into order_type_settings (business_id, outlet_id, order_type, enabled, queue_number, service_charge)
      values ('${business}', '${outlet}', 'online', true, true, true)`)).rejects.toThrow(/permission denied/)
  })

  it('kasir membaca jenis pesanan outletnya saja', async () => {
    expect((await rows(users.cashier, 'select distinct outlet_id from order_type_settings'))).toEqual([{ outlet_id: outlet }])
  })
})

describe('izin', () => {
  it('ikut izin atur pajak & service: bawaan hanya pemilik', async () => {
    expect((await set(users.manager, outlet, 'online', 'enabled = true')).affectedRows).toBe(0)
    expect((await set(users.owner, outlet, 'online', 'enabled = true')).affectedRows).toBe(1)
  })

  it('manager yang diberi izin hanya mengubah outletnya', async () => {
    await as(users.owner, `select set_member_permission('${business}', '${users.manager}', 'manage_charges', true)`)
    expect((await set(users.manager, outlet, 'takeaway', 'service_charge = true')).affectedRows).toBe(1)
    expect((await set(users.manager, outlet2, 'takeaway', 'service_charge = true')).affectedRows).toBe(0)
  })

  it('pemilik usaha lain tidak bisa mengubah', async () => {
    expect((await set(users.otherOwner, outlet, 'online', 'enabled = false')).affectedRows).toBe(0)
  })

  it('perubahan tercatat di audit', async () => {
    const log = await rows(users.owner, `select actor_id from audit_log where table_name = 'order_type_settings' and action = 'UPDATE' order by id`)
    expect(log.map(r => r.actor_id)).toEqual([users.owner, users.manager])
  })
})

describe('minimal satu aktif', () => {
  it('mematikan semua sekaligus ditolak', async () => {
    await expect(as(users.owner, `update order_type_settings set enabled = false where outlet_id = '${outlet2}'`))
      .rejects.toThrow(/Minimal satu jenis pesanan harus aktif/)
  })

  it('mematikan satu per satu ditolak pada yang terakhir', async () => {
    await set(users.owner, outlet2, 'dine_in', 'enabled = false')
    await expect(set(users.owner, outlet2, 'takeaway', 'enabled = false')).rejects.toThrow(/Minimal satu jenis pesanan harus aktif/)
    // Bertukar dalam satu perintah tetap boleh selama hasil akhirnya ada yang aktif.
    await as(users.owner, `update order_type_settings set enabled = (order_type = 'dine_in') where outlet_id = '${outlet2}'`)
    expect(await rows(users.owner, `select order_type from order_type_settings where outlet_id = '${outlet2}' and enabled`))
      .toEqual([{ order_type: 'dine_in' }])
  })
})

describe('langganan', () => {
  it('berakhir: terbaca, perubahan ditolak', async () => {
    await db.exec(`update subscriptions set active_until = current_date - 2 where business_id = '${business}'`)
    expect((await set(users.owner, outlet, 'online', 'enabled = false')).affectedRows).toBe(0)
    expect((await rows(users.cashier, 'select 1 from order_type_settings')).length).toBe(3)
  })
})
