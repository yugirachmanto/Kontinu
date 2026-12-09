import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createDatabase, id } from './harness'

let db: Awaited<ReturnType<typeof createDatabase>>['db']
let as: Awaited<ReturnType<typeof createDatabase>>['as']

const users = { admin: id(1), owner: id(2), manager: id(3), cashier: id(4), waiter: id(5), otherOwner: id(6) }
let business: string
let outlet: string
let otherOutlet: string
let tokenK1: string
let tokenK2: string
let tokenOther: string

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

/** Tambah perangkat lalu pasang; kembalikan tokennya. */
async function pair(owner: string, outletId: string) {
  const device = (await one(owner, `select add_device('${outletId}', '') as id`)).id as string
  const code = (await db.query<{ code: string }>(`select code from device_pair_codes where device_id = '${device}'`)).rows[0]!.code
  return ((await one(owner, `select claim_device('${code}') as r`)).r as { token: string }).token
}

const open = async (user: string, token: string, cash: number) =>
  (await one(user, `select open_shift('${token}', jsonb_build_object('id', gen_random_uuid(), 'opening_cash', ${cash})) as r`)).r as Record<string, unknown>
const close = async (user: string, token: string, cash: number) =>
  (await one(user, `select close_shift('${token}', jsonb_build_object('counted_cash', ${cash})) as r`)).r as Record<string, unknown>
/** Settlement hari yang sedang terbuka; catatan selalu diisi karena uji ini meninggalkan selisih kas. */
const closeDay = async (user: string, outletId: string) =>
  (
    await one(
      user,
      `select settle_day((select id from business_days where outlet_id = '${outletId}' and closed_at is null), 'Selisih uji', true) ->> 'business_date' as d`,
    )
  ).d as string

const today = async () =>
  (await db.query<{ d: string }>(`select ((now() at time zone 'Asia/Jakarta') - make_interval(mins => day_cutoff_minutes))::date::text as d
    from outlets where id = '${outlet}'`)).rows[0]!.d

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
  business = await createBusiness('Usaha Uji', 'U1', 'pemilik@uji.test')
  const other = await createBusiness('Usaha Lain', 'L1', 'lain@uji.test')
  await accept(users.owner)
  await accept(users.otherOwner)
  outlet = (await db.query<{ id: string }>(`select id from outlets where business_id = '${business}'`)).rows[0]!.id
  otherOutlet = (await db.query<{ id: string }>(`select id from outlets where business_id = '${other}'`)).rows[0]!.id
  await join(users.manager, 'manager@uji.test', 'manager', [outlet])
  await join(users.cashier, 'kasir@uji.test', 'cashier', [outlet])
  await join(users.waiter, 'pelayan@uji.test', 'waiter', [outlet])
  tokenK1 = await pair(users.owner, outlet)
  tokenK2 = await pair(users.owner, outlet)
  tokenOther = await pair(users.otherOwner, otherOutlet)
}, 60_000)

afterAll(() => db.close())

describe('buka shift', () => {
  it('pelayan dan pemilik usaha lain tidak bisa membuka shift', async () => {
    await expect(open(users.waiter, tokenK1, 0)).rejects.toThrow(/tidak punya izin buka dan tutup shift/)
    await expect(open(users.otherOwner, tokenK1, 0)).rejects.toThrow(/tidak punya izin buka dan tutup shift/)
  })

  it('token salah ditolak', async () => {
    await expect(open(users.cashier, 'salah', 0)).rejects.toThrow(/belum terpasang atau sudah dicabut/)
  })

  it('modal awal negatif ditolak', async () => {
    await expect(open(users.cashier, tokenK1, -1)).rejects.toThrow(/Modal awal/)
  })

  it('kasir membuka shift pertama: hari bisnis dibuat dengan tanggal outlet', async () => {
    const shift = await open(users.cashier, tokenK1, 200000)
    expect(shift).toMatchObject({ number: 1, opening_cash: 200000, business_date: await today() })
    expect(await rows(users.cashier, `select business_date::text as d, closed_at from business_days where outlet_id = '${outlet}'`))
      .toEqual([{ d: await today(), closed_at: null }])
  })

  it('shift kedua tidak bisa dibuka selama yang pertama terbuka, dari perangkat mana pun', async () => {
    await expect(open(users.manager, tokenK2, 0)).rejects.toThrow(/Masih ada shift terbuka/)
  })

  it('kas seharusnya belum ada selama shift terbuka', async () => {
    expect(await rows(users.cashier, `select expected_cash, counted_cash from shifts where outlet_id = '${outlet}'`))
      .toEqual([{ expected_cash: null, counted_cash: null }])
  })

  it('klien tidak bisa menulis shift atau hari bisnis langsung', async () => {
    await expect(as(users.owner, `update shifts set opening_cash = 1`)).rejects.toThrow(/permission denied/)
    await expect(as(users.owner, `delete from business_days`)).rejects.toThrow(/permission denied/)
  })
})

describe('tutup shift', () => {
  it('hanya dari perangkat yang membuka shift', async () => {
    await expect(close(users.cashier, tokenK2, 200000)).rejects.toThrow(/dibuka di perangkat K1/)
  })

  it('hasil hitung dikirim dulu; kas seharusnya dan selisih dikembalikan setelahnya', async () => {
    const result = await close(users.cashier, tokenK1, 195000)
    expect(result).toMatchObject({ number: 1, opening_cash: 200000, expected_cash: 200000, counted_cash: 195000, difference: -5000 })
    expect(await one(users.manager, `select closed_by, expected_cash, counted_cash from shifts where outlet_id = '${outlet}'`))
      .toEqual({ closed_by: users.cashier, expected_cash: 200000, counted_cash: 195000 })
  })

  it('tidak ada shift terbuka: ditolak', async () => {
    await expect(close(users.cashier, tokenK1, 0)).rejects.toThrow(/Tidak ada shift terbuka/)
  })

  it('shift berikutnya di hari yang sama bernomor 2, dari perangkat lain', async () => {
    const shift = await open(users.manager, tokenK2, 100000)
    expect(shift).toMatchObject({ number: 2, business_date: await today() })
  })

  it('perangkat pembuka dicabut: shift boleh ditutup dari perangkat lain', async () => {
    const k2 = (await one(users.owner, `select id from devices where outlet_id = '${outlet}' and number = 2`)).id
    await as(users.owner, `select revoke_device('${k2}')`)
    await expect(open(users.cashier, tokenK2, 0)).rejects.toThrow(/sudah dicabut/)
    const result = await close(users.cashier, tokenK1, 100000)
    expect(result).toMatchObject({ number: 2, difference: 0 })
  })
})

describe('tutup hari', () => {
  it('pelayan tidak bisa menutup hari', async () => {
    await expect(closeDay(users.waiter, outlet)).rejects.toThrow(/tidak punya izin Settlement/)
  })

  it('tidak bisa ditutup selama ada shift terbuka', async () => {
    await open(users.cashier, tokenK1, 0)
    await expect(closeDay(users.manager, outlet)).rejects.toThrow(/Masih ada shift terbuka/)
    await close(users.cashier, tokenK1, 0)
  })

  it('pemilik usaha lain tidak bisa menutup hari outlet ini', async () => {
    await expect(closeDay(users.otherOwner, outlet)).rejects.toThrow(/tidak punya izin Settlement/)
  })

  it('manager menutup hari; shift baru di tanggal yang sama ditolak sampai jam ganti hari', async () => {
    expect(await closeDay(users.manager, outlet)).toBe(await today())
    await expect(one(users.manager, `select close_business_day('${outlet}')`)).rejects.toThrow(/Tidak ada hari bisnis yang terbuka/)
    await expect(open(users.cashier, tokenK1, 0)).rejects.toThrow(/sudah ditutup/)
  })
})

describe('pemisahan dan audit', () => {
  it('usaha lain tidak melihat shift dan hari bisnis outlet ini', async () => {
    expect(await rows(users.otherOwner, `select id from shifts where business_id = '${business}'`)).toEqual([])
    expect(await rows(users.otherOwner, `select id from business_days where business_id = '${business}'`)).toEqual([])
  })

  it('token dari usaha lain membuka shift di outlet usaha itu sendiri, bukan di sini', async () => {
    await expect(open(users.cashier, tokenOther, 0)).rejects.toThrow(/tidak punya izin buka dan tutup shift/)
  })

  it('buka dan tutup shift serta hari tercatat di audit atas nama pelakunya', async () => {
    const audit = await db.query<{ table_name: string; action: string; actor_id: string }>(
      `select table_name, action, actor_id from audit_log where business_id = '${business}'
        and table_name in ('shifts', 'business_days') order by at, id`,
    )
    expect(audit.rows[0]).toEqual({ table_name: 'business_days', action: 'INSERT', actor_id: users.cashier })
    expect(audit.rows.filter(r => r.table_name === 'shifts' && r.action === 'UPDATE').map(r => r.actor_id))
      .toEqual([users.cashier, users.cashier, users.cashier])
    expect(audit.rows.at(-1)).toEqual({ table_name: 'business_days', action: 'UPDATE', actor_id: users.manager })
  })
})

describe('modal bawaan', () => {
  it('pemilik mengatur modal bawaan; kasir tidak bisa', async () => {
    await as(users.owner, `update charge_settings set opening_cash = 200000 where outlet_id = '${outlet}'`)
    const denied = await as(users.cashier, `update charge_settings set opening_cash = 1 where outlet_id = '${outlet}'`)
    expect(denied.affectedRows).toBe(0)
    expect((await one(users.cashier, `select opening_cash from charge_settings where outlet_id = '${outlet}'`)).opening_cash).toBe(200000)
  })
})
