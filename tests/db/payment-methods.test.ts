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

const methodId = async (kind: string) =>
  (await db.query<{ id: string }>(`select id from payment_methods where business_id = '${business}' and kind = '${kind}'`)).rows[0]!.id

const activeAt = async (outletId: string) =>
  (await db.query<{ name: string }>(`select m.name from outlet_payment_methods o join payment_methods m on m.id = o.method_id
    where o.outlet_id = '${outletId}' order by m.name`)).rows.map(r => r.name)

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
  it('usaha baru punya lima metode, dua di antaranya sistem', async () => {
    expect(await rows(users.cashier, `select name, kind from payment_methods where business_id = '${business}' order by kind`)).toEqual([
      { name: 'Tunai', kind: 'cash' },
      { name: 'QRIS', kind: 'qris' },
      { name: 'Transfer Bank', kind: 'transfer' },
      { name: 'Kartu Debit/Kredit', kind: 'card' },
      { name: 'Lewat Kanal', kind: 'channel' },
    ])
  })

  it('outlet pertama dan outlet baru langsung mengaktifkan metode non-sistem', async () => {
    const expected = ['Kartu Debit/Kredit', 'QRIS', 'Transfer Bank']
    expect(await activeAt(outlet)).toEqual(expected)
    expect(await activeAt(outlet2)).toEqual(expected)
  })

  it('kasir melihat metode di outletnya', async () => {
    expect((await rows(users.cashier, `select method_id from outlet_payment_methods where outlet_id = '${outlet}'`)).length).toBe(3)
    expect(await rows(users.cashier, `select method_id from outlet_payment_methods where outlet_id = '${outlet2}'`)).toEqual([])
  })
})

describe('izin', () => {
  it('manager tidak bisa mengatur metode bayar secara bawaan', async () => {
    await expect(as(users.manager, `insert into payment_methods (business_id, name, kind) values ('${business}', 'OVO', 'other')`))
      .rejects.toThrow(/row-level security/)
    const renamed = await as(users.manager, `update payment_methods set name = 'x' where business_id = '${business}' and kind = 'qris'`)
    expect(renamed.affectedRows).toBe(0)
  })

  it('manager yang diberi izin bisa mengatur, hanya di outletnya', async () => {
    await as(users.owner, `select set_member_permission('${business}', '${users.manager}', 'manage_charges', true)`)
    const card = await methodId('card')
    const own = await as(users.manager, `delete from outlet_payment_methods where outlet_id = '${outlet}' and method_id = '${card}'`)
    const other = await as(users.manager, `delete from outlet_payment_methods where outlet_id = '${outlet2}' and method_id = '${card}'`)
    expect([own.affectedRows, other.affectedRows]).toEqual([1, 0])
    await as(users.manager, `insert into outlet_payment_methods (business_id, outlet_id, method_id) values ('${business}', '${outlet}', '${card}')`)
    await as(users.owner, `select set_member_permission('${business}', '${users.manager}', 'manage_charges', null)`)
  })

  it('pemilik usaha lain tidak bisa melihat atau mengubah', async () => {
    expect(await rows(users.otherOwner, `select id from payment_methods where business_id = '${business}'`)).toEqual([])
    const renamed = await as(users.otherOwner, `update payment_methods set name = 'x' where business_id = '${business}'`)
    expect(renamed.affectedRows).toBe(0)
  })
})

describe('metode sistem dan metode tambahan', () => {
  it('pemilik menambah metode lain dan mengaktifkannya di outlet', async () => {
    const ovo = (await one(users.owner, `insert into payment_methods (business_id, name, kind) values ('${business}', 'OVO', 'other') returning id`)).id
    await as(users.owner, `insert into outlet_payment_methods (business_id, outlet_id, method_id) values ('${business}', '${outlet}', '${ovo}')`)
    expect(await activeAt(outlet)).toContain('OVO')
  })

  it('nama ganda ditolak, tanpa membedakan huruf besar', async () => {
    await expect(as(users.owner, `insert into payment_methods (business_id, name, kind) values ('${business}', ' ovo ', 'other')`))
      .rejects.toThrow(/unique|duplicate/)
  })

  it('tunai dan lewat kanal tidak bisa ditambah, diaktifkan per outlet, atau dihapus', async () => {
    await expect(as(users.owner, `insert into payment_methods (business_id, name, kind) values ('${business}', 'Tunai 2', 'cash')`))
      .rejects.toThrow(/row-level security/)
    await expect(
      as(users.owner, `insert into outlet_payment_methods (business_id, outlet_id, method_id) values ('${business}', '${outlet}', '${await methodId('cash')}')`),
    ).rejects.toThrow(/selalu tersedia/)
    await expect(as(users.owner, `delete from payment_methods where id = '${await methodId('channel')}'`)).rejects.toThrow(/tidak bisa dihapus/)
  })

  it('nama metode sistem boleh diganti, jenisnya tidak', async () => {
    const renamed = await as(users.owner, `update payment_methods set name = 'Cash' where id = '${await methodId('cash')}'`)
    expect(renamed.affectedRows).toBe(1)
    await expect(as(users.owner, `update payment_methods set kind = 'qris' where id = '${await methodId('cash')}'`)).rejects.toThrow(/permission denied/)
  })

  it('metode yang masih aktif di outlet tidak bisa dihapus; setelah dinonaktifkan bisa', async () => {
    const ovo = (await one(users.owner, `select id from payment_methods where business_id = '${business}' and name = 'OVO'`)).id
    await expect(as(users.owner, `delete from payment_methods where id = '${ovo}'`)).rejects.toThrow(/masih aktif di outlet/)
    await as(users.owner, `delete from outlet_payment_methods where method_id = '${ovo}'`)
    const removed = await as(users.owner, `delete from payment_methods where id = '${ovo}'`)
    expect(removed.affectedRows).toBe(1)
  })

  it('perubahan tercatat di audit', async () => {
    const audit = await db.query<{ table_name: string }>(
      `select distinct table_name from audit_log where business_id = '${business}' and table_name like '%payment_methods' order by 1`,
    )
    expect(audit.rows.map(r => r.table_name)).toEqual(['outlet_payment_methods', 'payment_methods'])
  })
})
