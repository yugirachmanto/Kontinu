import { beforeAll, describe, expect, it } from 'vitest'
import { createDatabase, id } from './harness'

let db: Awaited<ReturnType<typeof createDatabase>>['db']
let as: Awaited<ReturnType<typeof createDatabase>>['as']

const users = { admin: id(1), owner: id(2), cashier: id(4), waiter: id(5), otherOwner: id(6) }
let outlet: string
let token: string
let shift: string

const one = async (user: string | null, sql: string) => (await as(user, sql)).rows[0]!

const correct = (user: string | null, amount: string, reason = 'Salah ketik', target = shift) =>
  as(user, `select correct_shift_cash('${target}', ${amount}, '${reason}')`)
const counted = async () => Number((await db.query<{ c: string }>(`select counted_cash as c from shifts where id = '${shift}'`)).rows[0]!.c)
const settle = () =>
  as(users.owner, `select settle_day((select id from business_days where outlet_id = '${outlet}'), 'Selisih uji', true)`)

beforeAll(async () => {
  ;({ db, as } = await createDatabase())
  await db.exec(`
    insert into auth.users (id, email, email_confirmed_at) values
      ('${users.admin}', 'admin@uji.test', now()),
      ('${users.owner}', 'pemilik@uji.test', now()),
      ('${users.cashier}', 'kasir@uji.test', now()),
      ('${users.waiter}', 'pelayan@uji.test', now()),
      ('${users.otherOwner}', 'lain@uji.test', now());
    insert into app.platform_admins values ('${users.admin}');
  `)
  const business = (await one(users.admin, `select create_business('Usaha Uji', 'Pusat', 'U1', 'Asia/Jakarta', 'pemilik@uji.test') as id`)).id as string
  await one(users.admin, `select create_business('Usaha Lain', 'Pusat', 'L1', 'Asia/Jakarta', 'lain@uji.test') as id`)
  for (const user of [users.owner, users.otherOwner]) {
    const invitation = await one(user, 'select id from my_invitations()')
    await as(user, `select accept_invitation('${invitation.id}')`)
  }
  outlet = (await db.query<{ id: string }>(`select id from outlets where business_id = '${business}'`)).rows[0]!.id
  await as(users.owner, `select invite_member('${business}', 'kasir@uji.test', 'cashier', array['${outlet}']::uuid[])`)
  const invitation = await one(users.cashier, 'select id from my_invitations()')
  await as(users.cashier, `select accept_invitation('${invitation.id}')`)
  await as(users.owner, `select invite_member('${business}', 'pelayan@uji.test', 'waiter', array['${outlet}']::uuid[])`)
  const other = await one(users.waiter, 'select id from my_invitations()')
  await as(users.waiter, `select accept_invitation('${other.id}')`)
  const device = (await one(users.owner, `select add_device('${outlet}', '') as id`)).id as string
  const code = (await db.query<{ code: string }>(`select code from device_pair_codes where device_id = '${device}'`)).rows[0]!.code
  token = ((await one(users.owner, `select claim_device('${code}') as r`)).r as { token: string }).token
  shift = id(77)
  await as(users.cashier, `select open_shift('${token}', jsonb_build_object('id', '${shift}', 'opening_cash', 100000))`)
}, 60_000)

describe('koreksi hitungan kas', () => {
  it('ditolak selama shift masih terbuka', async () => {
    await expect(correct(users.owner, '100000')).rejects.toThrow('masih terbuka')
    await as(users.cashier, `select close_shift('${token}', jsonb_build_object('counted_cash', 10000))`)
  })

  it('hanya yang berizin Settlement di usaha itu', async () => {
    await expect(correct(users.waiter, '100000')).rejects.toThrow('tidak punya izin')
    await expect(correct(users.otherOwner, '100000')).rejects.toThrow('tidak punya izin')
    await expect(correct(null, '100000')).rejects.toThrow()
    expect(await counted()).toBe(10000)
  })

  it('memeriksa angka dan alasan', async () => {
    await expect(correct(users.owner, '-1')).rejects.toThrow('Isi hasil hitung kas')
    await expect(correct(users.owner, 'null')).rejects.toThrow('Isi hasil hitung kas')
    await expect(correct(users.owner, '100000', '  ')).rejects.toThrow('Isi alasan')
    await expect(correct(users.owner, '100000', 'x'.repeat(281))).rejects.toThrow('paling banyak 280')
    await expect(correct(users.owner, '10000')).rejects.toThrow('sama')
  })

  it('mengganti hitungan, menyimpan angka lama, kas seharusnya tetap', async () => {
    await correct(users.owner, '100000', 'Kurang satu nol')
    expect(await counted()).toBe(100000)
    const row = await one(users.owner, `select old_counted, new_counted, reason, corrected_by from shift_cash_corrections where shift_id = '${shift}'`)
    expect([Number(row.old_counted), Number(row.new_counted), row.reason, row.corrected_by]).toEqual([10000, 100000, 'Kurang satu nol', users.owner])
    const s = await one(users.owner, `select expected_cash from shifts where id = '${shift}'`)
    expect(Number(s.expected_cash)).toBe(100000)
    expect((await as(users.otherOwner, 'select 1 from shift_cash_corrections')).rows).toHaveLength(0)
  })

  it('catatannya tidak bisa ditulis langsung', async () => {
    await expect(as(users.owner, `update shift_cash_corrections set reason = 'lain'`)).rejects.toThrow()
    await expect(as(users.owner, 'delete from shift_cash_corrections')).rejects.toThrow()
  })

  it('ditolak sesudah Settlement, boleh lagi setelah hari dibuka ulang', async () => {
    await settle()
    await expect(correct(users.owner, '99000')).rejects.toThrow('sudah di-Settlement')
    await as(users.owner, `select reopen_day((select id from business_days where outlet_id = '${outlet}'), 'Koreksi kas')`)
    await correct(users.owner, '99000')
    expect(await counted()).toBe(99000)
  })

  it('kasir boleh karena berizin Settlement, dan namanya tercatat', async () => {
    await correct(users.cashier, '98000', 'Hitung ulang')
    const row = await one(users.owner, `select corrected_by from shift_cash_corrections where reason = 'Hitung ulang'`)
    expect(row.corrected_by).toBe(users.cashier)
  })
})
