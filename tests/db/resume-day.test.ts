import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createDatabase, id } from './harness'

// Bug: Settlement lewat tengah malam (jam ganti hari 00:00) menutup hari bisnis yang sedang
// berjalan, dan shift baru ditolak sampai ganti hari berikutnya. resume_day membuka lagi hari itu.

let db: Awaited<ReturnType<typeof createDatabase>>['db']
let as: Awaited<ReturnType<typeof createDatabase>>['as']

const users = { admin: id(1), owner: id(2), cashier: id(3), waiter: id(4), otherOwner: id(5) }
let business: string
let outlet: string
let token: string
let otherToken: string

const one = async (user: string | null, sql: string) => (await as(user, sql)).rows[0]!
const sys = async (sql: string) => (await db.query<Record<string, unknown>>(sql)).rows
const lit = (value: string | null) => (value === null ? 'null' : `'${value.replace(/'/g, "''")}'`)

const openShift = async (t = token) =>
  ((await one(users.cashier, `select open_shift('${t}', jsonb_build_object('id', gen_random_uuid(), 'opening_cash', 0)) as r`)).r as { shift_id: string }).shift_id
const closeShift = (shift: string, t = token) =>
  one(users.cashier, `select close_shift('${t}', jsonb_build_object('id', '${shift}', 'counted_cash', 0)) as r`)
const dayOf = async (shift: string) => (await sys(`select business_day_id as id from shifts where id = '${shift}'`))[0]!.id as string
const settle = async (day: string) => (await one(users.cashier, `select settle_day('${day}', null, true) as r`)).r as { version: number }
const resume = async (user: string, reason: string | null, t = token) =>
  (await one(user, `select resume_day('${t}', ${lit(reason)}) as r`)).r as { business_day_id: string; state: string }

async function pair(target: string, owner: string) {
  const device = (await one(owner, `select add_device('${target}', '') as id`)).id as string
  const code = (await sys(`select code from device_pair_codes where device_id = '${device}'`))[0]!.code as string
  return ((await one(owner, `select claim_device('${code}') as r`)).r as { token: string }).token
}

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
  business = (await one(users.admin, `select create_business('Usaha Uji', 'Pusat', 'U1', 'Asia/Jakarta', 'pemilik@uji.test') as id`)).id as string
  await as(users.owner, `select accept_invitation('${(await one(users.owner, 'select id from my_invitations()')).id}')`)
  const other = (await one(users.admin, `select create_business('Usaha Lain', 'Pusat', 'U2', 'Asia/Jakarta', 'lain@uji.test') as id`)).id as string
  await as(users.otherOwner, `select accept_invitation('${(await one(users.otherOwner, 'select id from my_invitations()')).id}')`)
  outlet = (await sys(`select id from outlets where business_id = '${business}'`))[0]!.id as string
  for (const [user, email, role] of [
    [users.cashier, 'kasir@uji.test', 'cashier'],
    [users.waiter, 'pelayan@uji.test', 'waiter'],
  ] as const) {
    await as(users.owner, `select invite_member('${business}', '${email}', '${role}', array['${outlet}']::uuid[])`)
    await as(user, `select accept_invitation('${(await one(user, 'select id from my_invitations()')).id}')`)
  }
  token = await pair(outlet, users.owner)
  const otherOutlet = (await sys(`select id from outlets where business_id = '${other}'`))[0]!.id as string
  otherToken = await pair(otherOutlet, users.otherOwner)
}, 60_000)

afterAll(() => db.close())

describe('outlet baru', () => {
  it('jam ganti hari bawaan 04:00', async () => {
    expect((await sys(`select day_cutoff_minutes from outlets where id = '${outlet}'`))[0]!.day_cutoff_minutes).toBe(240)
  })
})

describe('Buka Ulang Hari setelah Settlement', () => {
  let day: string

  it('hari yang sudah di-Settlement menolak shift baru', async () => {
    const shift = await openShift()
    day = await dayOf(shift)
    await closeShift(shift)
    expect((await settle(day)).version).toBe(1)
    await expect(openShift()).rejects.toThrow(/sudah ditutup/)
  })

  it('perlu izin Settlement, alasan, dan perangkat outlet sendiri', async () => {
    await expect(resume(users.waiter, 'Salah tekan Settlement')).rejects.toThrow(/tidak punya izin/)
    await expect(resume(users.otherOwner, 'Salah tekan Settlement')).rejects.toThrow()
    await expect(resume(users.cashier, '  ')).rejects.toThrow(/Isi alasan/)
    await expect(resume(users.cashier, 'x'.repeat(281))).rejects.toThrow(/280 karakter/)
    await expect(as(null, `select resume_day('${token}', 'Salah tekan')`)).rejects.toThrow()
  })

  it('kasir berizin Settlement membuka lagi; versi Settlement ditandai batal, outbox tercatat, shift bisa dibuka', async () => {
    const r = await resume(users.cashier, 'Settlement lewat tengah malam')
    expect(r).toMatchObject({ business_day_id: day, state: 'open' })
    expect((await sys(`select closed_at, closed_by, reopened_at from business_days where id = '${day}'`))[0]).toEqual({
      closed_at: null,
      closed_by: null,
      reopened_at: null,
    })
    expect((await sys(`select version, reopen_reason from settlements where business_day_id = '${day}'`))[0]).toEqual({
      version: 1,
      reopen_reason: 'Settlement lewat tengah malam',
    })
    const events = await sys(`select payload from outbox_events where outlet_id = '${outlet}' and kind = 'day_reopened'`)
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({ payload: { business_day_id: day, reason: 'Settlement lewat tengah malam', resumed: true } })

    const shift = await openShift()
    expect(await dayOf(shift)).toBe(day)
    await closeShift(shift)
  })

  it('selama hari masih terbuka, tidak perlu dibuka ulang', async () => {
    await expect(resume(users.cashier, 'Lagi')).rejects.toThrow(/masih terbuka/)
  })

  it('Settlement berikutnya menjadi versi baru', async () => {
    expect((await settle(day)).version).toBe(2)
  })

  it('pemilik dengan izin Buka Ulang Hari juga bisa', async () => {
    await resume(users.owner, 'Tambah penjualan susulan')
    expect((await settle(day)).version).toBe(3)
  })

  it('hanya hari ini: hari kemarin yang sudah ditutup tidak dibuka lewat kasir', async () => {
    await db.exec(`update business_days set business_date = business_date - 1 where id = '${day}'`)
    await expect(resume(users.cashier, 'Buka kemarin')).rejects.toThrow(/belum dibuka/)
    // Shift hari ini langsung bisa dibuka karena tanggalnya baru.
    const shift = await openShift()
    expect(await dayOf(shift)).not.toBe(day)
    await closeShift(shift)
  })

  it('perangkat usaha lain tidak bisa dipakai untuk usaha ini', async () => {
    await expect(resume(users.cashier, 'Coba', otherToken)).rejects.toThrow()
  })
})
