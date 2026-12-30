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

const addDevice = async (user: string, outletId: string, name = '') =>
  (await one(user, `select add_device('${outletId}', '${name}') as id`)).id as string

const codeOf = async (device: string) =>
  (await db.query<{ code: string }>(`select code from device_pair_codes where device_id = '${device}'`)).rows[0]?.code

const claim = async (user: string, code: string) =>
  (await one(user, `select claim_device('${code}') as r`)).r as Record<string, unknown>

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

describe('menambah perangkat', () => {
  it('manager menambah perangkat: nomor berurutan, nama bawaan, kode pasangan 6 karakter', async () => {
    const first = await addDevice(users.manager, outlet)
    const second = await addDevice(users.manager, outlet, 'Kasir Depan')
    expect(await rows(users.manager, `select number, name, is_primary, paired_at from devices where outlet_id = '${outlet}' order by number`)).toEqual([
      { number: 1, name: 'Kasir 1', is_primary: false, paired_at: null },
      { number: 2, name: 'Kasir Depan', is_primary: false, paired_at: null },
    ])
    const code = (await one(users.manager, `select code, expires_at > now() + interval '14 minutes' as fresh
      from device_pair_codes where device_id = '${first}'`))
    expect(code.code).toMatch(/^[A-HJ-NP-Z2-9]{6}$/)
    expect(code.fresh).toBe(true)
    expect(await codeOf(second)).toMatch(/^[A-HJ-NP-Z2-9]{6}$/)
  })

  it('kasir melihat daftar perangkat, tetapi tidak kode pasangan, dan tidak bisa menambah', async () => {
    expect((await rows(users.cashier, `select id from devices where outlet_id = '${outlet}'`)).length).toBe(2)
    expect(await rows(users.cashier, 'select code from device_pair_codes')).toEqual([])
    await expect(as(users.cashier, `select add_device('${outlet}', '')`)).rejects.toThrow(/tidak punya izin kelola perangkat/)
  })

  it('manager tidak bisa menambah perangkat di outlet yang tidak ia pegang; pemilik bisa', async () => {
    await expect(as(users.manager, `select add_device('${outlet2}', '')`)).rejects.toThrow(/tidak punya izin kelola perangkat/)
    const device = await addDevice(users.owner, outlet2)
    expect((await one(users.owner, `select number from devices where id = '${device}'`)).number).toBe(1)
  })

  it('pemilik usaha lain tidak bisa menambah perangkat', async () => {
    await expect(as(users.otherOwner, `select add_device('${outlet}', '')`)).rejects.toThrow(/tidak punya izin kelola perangkat/)
  })

  it('izin bisa dicabut dari manager', async () => {
    await as(users.owner, `select set_role_permission('${business}', 'manager', 'manage_devices', false)`)
    await expect(as(users.manager, `select add_device('${outlet}', '')`)).rejects.toThrow(/tidak punya izin kelola perangkat/)
    expect(await rows(users.manager, 'select code from device_pair_codes')).toEqual([])
    await as(users.owner, `select set_role_permission('${business}', 'manager', 'manage_devices', true)`)
  })

  it('hash token tidak bisa dibaca dan kolom lain tidak bisa diubah langsung', async () => {
    await expect(as(users.owner, 'select token_hash from devices')).rejects.toThrow(/permission denied/)
    await expect(as(users.owner, `update devices set is_primary = true where outlet_id = '${outlet}'`)).rejects.toThrow(/permission denied/)
    await expect(as(users.owner, `insert into devices (business_id, outlet_id, number, name) values ('${business}', '${outlet}', 50, 'x')`))
      .rejects.toThrow(/permission denied/)
  })
})

describe('memasang perangkat', () => {
  let first: string
  let second: string
  let token: string

  beforeAll(async () => {
    const list = await rows(users.owner, `select id from devices where outlet_id = '${outlet}' order by number`)
    first = list[0]!.id as string
    second = list[1]!.id as string
  })

  it('kasir memasang dengan kode (huruf kecil dan tanda hubung diterima); perangkat pertama jadi kasir utama', async () => {
    const code = (await codeOf(first))!
    const result = await claim(users.cashier, `${code.slice(0, 3).toLowerCase()}-${code.slice(3)}`)
    expect(result).toMatchObject({ device_id: first, outlet_id: outlet, outlet_code: 'U1', number: 1, name: 'Kasir 1', is_primary: true })
    token = result.token as string
    expect(token).toMatch(/^[0-9a-f]{64}$/)
    const stored = await db.query<{ ok: boolean }>(
      `select token_hash = sha256(convert_to('${token}', 'UTF8')) as ok from devices where id = '${first}'`,
    )
    expect(stored.rows[0]!.ok).toBe(true)
    expect(await codeOf(first)).toBeUndefined()
  })

  it('kode yang sudah dipakai tidak bisa dipakai lagi', async () => {
    await expect(as(users.cashier, `select claim_device('ABCDEF')`)).rejects.toThrow(/Kode salah atau sudah kedaluwarsa/)
  })

  it('kode kedaluwarsa ditolak', async () => {
    const code = (await codeOf(second))!
    await db.exec(`update device_pair_codes set expires_at = now() - interval '1 minute' where device_id = '${second}'`)
    await expect(as(users.cashier, `select claim_device('${code}')`)).rejects.toThrow(/Kode salah atau sudah kedaluwarsa/)
  })

  it('kode baru bisa dibuat untuk perangkat yang belum dipasang, dan kode lama tidak berlaku', async () => {
    const old = (await codeOf(second))!
    await as(users.manager, `select renew_pair_code('${second}')`)
    const fresh = (await codeOf(second))!
    expect(fresh).not.toBe(old)
    await expect(as(users.manager, `select renew_pair_code('${first}')`)).rejects.toThrow(/sudah dipasang/)
  })

  it('orang dari usaha lain atau tanpa akses outlet tidak bisa memasang', async () => {
    const code = (await codeOf(second))!
    await expect(as(users.otherOwner, `select claim_device('${code}')`)).rejects.toThrow(/tidak punya akses ke outlet/)
    const elsewhere = (await one(users.owner, `select id from devices where outlet_id = '${outlet2}'`)).id as string
    await expect(as(users.cashier, `select claim_device('${(await codeOf(elsewhere))!}')`)).rejects.toThrow(/tidak punya akses ke outlet/)
    await expect(as(null, `select claim_device('${code}')`)).rejects.toThrow(/permission denied/)
  })

  it('perangkat kedua tidak otomatis jadi kasir utama', async () => {
    const result = await claim(users.manager, (await codeOf(second))!)
    expect(result.is_primary).toBe(false)
    expect(result.token).not.toBe(token)
  })
})

describe('mengelola perangkat', () => {
  let first: string
  let second: string

  beforeAll(async () => {
    const list = await rows(users.owner, `select id from devices where outlet_id = '${outlet}' order by number`)
    first = list[0]!.id as string
    second = list[1]!.id as string
  })

  const primaries = async () =>
    (await rows(users.owner, `select number from devices where outlet_id = '${outlet}' and is_primary order by number`)).map(r => r.number)

  it('kasir utama dipindah; selalu hanya satu per outlet', async () => {
    await as(users.manager, `select set_primary_device('${second}')`)
    expect(await primaries()).toEqual([2])
    await as(users.manager, `select set_primary_device('${first}')`)
    expect(await primaries()).toEqual([1])
  })

  it('kasir tidak bisa memindah kasir utama', async () => {
    await expect(as(users.cashier, `select set_primary_device('${second}')`)).rejects.toThrow(/tidak punya izin kelola perangkat/)
  })

  it('nama bisa diganti oleh pengelola, tidak oleh kasir', async () => {
    const renamed = await as(users.manager, `update devices set name = 'Kasir Bar' where id = '${second}'`)
    expect(renamed.affectedRows).toBe(1)
    const blocked = await as(users.cashier, `update devices set name = 'x' where id = '${second}'`)
    expect(blocked.affectedRows).toBe(0)
  })

  it('perangkat yang sudah dipasang tidak bisa dihapus, hanya dicabut', async () => {
    const removed = await as(users.owner, `delete from devices where id = '${first}'`)
    expect(removed.affectedRows).toBe(0)
    await as(users.manager, `select revoke_device('${first}')`)
    const row = await db.query<Record<string, unknown>>(
      `select token_hash, is_primary, revoked_at is not null as revoked from devices where id = '${first}'`,
    )
    expect(row.rows[0]).toEqual({ token_hash: null, is_primary: false, revoked: true })
    await expect(as(users.manager, `select revoke_device('${first}')`)).rejects.toThrow(/sudah dicabut/)
    await expect(as(users.manager, `select set_primary_device('${first}')`)).rejects.toThrow(/belum dicabut/)
  })

  it('perangkat yang belum dipasang bisa dihapus, dan nomornya tidak bentrok', async () => {
    const pending = await addDevice(users.manager, outlet)
    expect((await one(users.manager, `select number from devices where id = '${pending}'`)).number).toBe(3)
    await expect(as(users.manager, `select revoke_device('${pending}')`)).rejects.toThrow(/belum dipasang/)
    const removed = await as(users.manager, `delete from devices where id = '${pending}'`)
    expect(removed.affectedRows).toBe(1)
    expect(await codeOf(pending)).toBeUndefined()
  })

  it('perubahan perangkat tercatat di audit', async () => {
    const audit = await db.query<{ action: string }>(
      `select action from audit_log where table_name = 'devices' and new_data ->> 'id' = '${first}' order by id`,
    )
    expect(audit.rows.map(r => r.action)).toContain('INSERT')
    expect(audit.rows.map(r => r.action)).toContain('UPDATE')
  })
})
