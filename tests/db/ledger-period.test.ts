import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createDatabase, id } from './harness'

// Tanggal hari ini menurut aplikasi (WIB). current_date database uji memakai UTC, berbeda pada 00.00-07.00 WIB.
const today = "(now() at time zone 'Asia/Jakarta')::date"

// Tahap A2c: kunci bulan Final (otomatis tanggal 4, atau Tutup Bulan), Adjusting Journal dengan versi bulan,
// dan izin Kelola Accounting untuk manager.

let db: Awaited<ReturnType<typeof createDatabase>>['db']
let as: Awaited<ReturnType<typeof createDatabase>>['as']

const users = { admin: id(1), owner: id(2), manager: id(3), ownerB: id(4) }
let business: string
let outlet1: string
let unit1: string
let cash: string
let sales: string
// Tanggal paling awal yang masih terbuka, dan sebuah tanggal di bulan terkunci.
let openFrom: string
let lockedDay: string
let lockedMonth: string

const sys = async (sql: string) => (await db.query<Record<string, unknown>>(sql)).rows
const one = async (user: string, sql: string) => (await as(user, sql)).rows[0]!
const fails = async (user: string, sql: string) => {
  try {
    await as(user, sql)
  } catch (error) {
    return (error as Error).message
  }
  return 'berhasil'
}
const lines = (amount = 1000) => JSON.stringify([
  { unit_id: unit1, account_id: cash, debit: amount },
  { unit_id: unit1, account_id: sales, credit: amount },
])
const postOn = (user: string, date: string, memo = 'Uji') =>
  as(user, `select post_journal('${business}', '${date}'::date, '${memo}', '${lines()}'::jsonb) as id`)
const adjust = (user: string, date: string, why = 'Salah akun', amount = 1000) =>
  as(user, `select post_adjusting_journal('${business}', '${date}'::date, 'Koreksi', '${lines(amount)}'::jsonb, '${why}') as id`)
const status = async () =>
  (await one(users.owner, `select period_status('${business}') as r`)).r as {
    open_from: string
    months: { month: string; locked: boolean; how: string | null; version: number; pending_drafts: number }[]
  }
const tbNet = async (version: number | null, from?: string, to?: string) => {
  const r = (await one(users.owner, `select trial_balance('${business}', null, ${from ? `'${from}'` : 'null'}, ${to ? `'${to}'` : 'null'}, ${version ?? 'null'}) as r`)).r as {
    rows: { account_id: string; debit: number; credit: number }[]
  }
  return r.rows.filter(x => x.account_id === cash).reduce((n, x) => n + Number(x.debit) - Number(x.credit), 0)
}

beforeAll(async () => {
  ;({ db, as } = await createDatabase())
  await db.exec(`
    insert into auth.users (id, email, email_confirmed_at) values
      ('${users.admin}', 'admin@uji.test', now()),
      ('${users.owner}', 'pemilik@uji.test', now()),
      ('${users.manager}', 'manager@uji.test', now()),
      ('${users.ownerB}', 'pemilik-b@uji.test', now());
    insert into app.platform_admins values ('${users.admin}');
  `)
  business = (await one(users.admin, `select create_business('Usaha Uji', 'Satu', 'U1', 'Asia/Jakarta', 'pemilik@uji.test') as id`)).id as string
  await as(users.owner, `select accept_invitation('${(await one(users.owner, 'select id from my_invitations()')).id}')`)
  outlet1 = (await sys(`select id from outlets where business_id = '${business}'`))[0]!.id as string
  await as(users.owner, `select invite_member('${business}', 'manager@uji.test', 'manager', array['${outlet1}']::uuid[])`)
  await as(users.manager, `select accept_invitation('${(await one(users.manager, 'select id from my_invitations()')).id}')`)
  await as(users.admin, `select admin_set_product('${business}', 'accounting', true, null)`)
  await as(users.admin, `select create_business('Usaha B', 'B', 'B1', 'Asia/Jakarta', 'pemilik-b@uji.test')`)
  await as(users.ownerB, `select accept_invitation('${(await one(users.ownerB, 'select id from my_invitations()')).id}')`)
  unit1 = (await sys(`select id from ledger_units where outlet_id = '${outlet1}'`))[0]!.id as string
  cash = (await sys(`select a.id from coa_roles r join coa_accounts a on a.id = r.account_id where r.business_id = '${business}' and r.role = 'cash_drawer'`))[0]!.id as string
  sales = (await sys(`select a.id from coa_roles r join coa_accounts a on a.id = r.account_id where r.business_id = '${business}' and r.role = 'sales_food'`))[0]!.id as string
  openFrom = String((await sys(`select app.open_from()::text as d`))[0]!.d)
  lockedDay = String((await sys(`select (app.open_from() - interval '1 day')::date::text as d`))[0]!.d)
  lockedMonth = String((await sys(`select date_trunc('month', '${lockedDay}'::date)::date::text as d`))[0]!.d)
}, 60_000)

afterAll(async () => {
  await db.close()
})

describe('aturan kunci', () => {
  it('bulan terkunci mulai tanggal 4 bulan berikutnya; sebelumnya bulan lalu masih terbuka', async () => {
    const check = async (today: string) => String((await sys(`select app.open_from('${today}'::date)::text as d`))[0]!.d)
    expect(await check('2026-12-03')).toBe('2026-11-01')
    expect(await check('2026-12-04')).toBe('2026-12-01')
    expect(await check('2026-12-31')).toBe('2026-12-01')
    expect(await check('2026-01-02')).toBe('2025-12-01')
  })

  it('jurnal biasa hari ini diterima; jurnal bertanggal di bulan terkunci ditolak', async () => {
    await postOn(users.owner, openFrom, 'Terbuka')
    expect(await fails(users.owner, `select post_journal('${business}', '${lockedDay}'::date, 'x', '${lines()}'::jsonb)`)).toMatch(/sudah Final/)
    expect(await fails(users.owner, `select post_journal('${business}', '2026-01-15'::date, 'x', '${lines()}'::jsonb)`)).toMatch(/sudah Final/)
  })

  it('Adjusting Journal untuk bulan terbuka ditolak', async () => {
    expect(await fails(users.owner, `select post_adjusting_journal('${business}', ${today}, 'x', '${lines()}'::jsonb, 'alasan')`)).toMatch(/masih terbuka/)
  })

  it('reklasifikasi bertanggal hari ini tidak pernah terkunci', async () => {
    expect((await sys(`select app.period_locked('${business}', app.today()) as l`))[0]!.l).toBe(false)
  })
})

describe('Adjusting Journal', () => {
  it('wajib beralasan', async () => {
    expect(await fails(users.owner, `select post_adjusting_journal('${business}', '${lockedDay}'::date, 'x', '${lines()}'::jsonb, '')`)).toMatch(/alasan/)
    expect(await fails(users.owner, `select post_adjusting_journal('${business}', '${lockedDay}'::date, 'x', '${lines()}'::jsonb, '${'a'.repeat(281)}')`)).toMatch(/alasan/)
  })

  it('menaikkan versi bulan dan mencatat alasan; jurnal lama tetap', async () => {
    expect((await sys(`select count(*)::int as n from period_closings where business_id = '${business}'`))[0]!.n).toBe(0)
    await adjust(users.owner, lockedDay, 'Salah akun')
    await adjust(users.owner, lockedDay, 'Salah jumlah', 500)
    const row = (await sys(`select version, how from period_closings where business_id = '${business}' and month = '${lockedMonth}'`))[0]!
    expect(row).toEqual({ version: 3, how: 'auto' })
    const js = await sys(`select source, period_version, adjust_reason from journals where business_id = '${business}' and source = 'adjusting' order by period_version`)
    expect(js).toEqual([
      { source: 'adjusting', period_version: 2, adjust_reason: 'Salah akun' },
      { source: 'adjusting', period_version: 3, adjust_reason: 'Salah jumlah' },
    ])
    const open = await sys(`select period_version from journals where business_id = '${business}' and source = 'manual'`)
    expect(open).toEqual([{ period_version: null }])
  })

  it('Neraca Saldo bisa dibaca per versi bulan Final', async () => {
    const from = lockedMonth
    const to = lockedDay
    expect(await tbNet(1, from, to)).toBe(0)
    expect(await tbNet(2, from, to)).toBe(1000)
    expect(await tbNet(3, from, to)).toBe(1500)
    expect(await tbNet(null, from, to)).toBe(1500)
  })

  it('daftar bulan menunjukkan status dan versi', async () => {
    const s = await status()
    const m = s.months.find(x => x.month === lockedMonth)!
    expect(m).toMatchObject({ locked: true, how: 'auto', version: 3, pending_drafts: 0 })
    expect(s.open_from).toBe(openFrom)
    expect(s.months[0]!.month >= s.months[s.months.length - 1]!.month).toBe(true)
  })

  it('tidak bisa diubah atau dihapus', async () => {
    await expect(db.exec(`delete from journals where source = 'adjusting'`)).rejects.toThrow(/tidak bisa diubah/)
    await expect(db.exec(`update journals set adjust_reason = 'x' where source = 'adjusting'`)).rejects.toThrow(/tidak bisa diubah/)
  })
})

describe('draf Settlement dan pembalik di bulan terkunci', () => {
  const core = (source: string, date: string) =>
    sys(`with s as (select set_config('app.journal_source', '${source}', true))
      select app.post_journal_core('${business}', '${date}'::date, 'Sistem', '${lines()}'::jsonb) as id from s`)

  it('jurnal dari Settlement atau pembalik di bulan terkunci menjadi koreksi otomatis', async () => {
    await core('settlement', lockedDay)
    await core('reversal', lockedDay)
    const js = await sys(`select source, period_version, adjust_reason from journals where business_id = '${business}' and source in ('settlement', 'reversal') order by period_version`)
    expect(js).toEqual([
      { source: 'settlement', period_version: 4, adjust_reason: 'Draf Settlement diposting sesudah bulan Final' },
      { source: 'reversal', period_version: 5, adjust_reason: 'Pembalik Buka Ulang Hari sesudah bulan Final' },
    ])
  })

  it('di bulan terbuka tidak menaikkan versi', async () => {
    await core('settlement', openFrom)
    const row = (await sys(`select period_version from journals where business_id = '${business}' and source = 'settlement' and journal_date = '${openFrom}'`))[0]!
    expect(row.period_version).toBeNull()
  })
})

describe('Tutup Bulan', () => {
  it('bulan berjalan tidak bisa ditutup', async () => {
    expect(await fails(users.owner, `select close_period('${business}', ${today})`)).toMatch(/sudah lewat/)
  })

  it('bulan yang sudah terkunci tidak bisa ditutup lagi', async () => {
    expect(await fails(users.owner, `select close_period('${business}', '${lockedMonth}'::date)`)).toMatch(/sudah Final/)
  })

  it('bulan lalu yang masih terbuka (sebelum tanggal 4) bisa ditutup lebih awal', async () => {
    const stillOpen = (await sys(`select date_trunc('month', app.today() - interval '1 month')::date::text as d, app.open_from() < date_trunc('month', app.today()) as early`))[0]!
    if (!stillOpen.early) {
      // Hari ini sudah lewat tanggal 4: bulan lalu terkunci otomatis, jadi tidak bisa ditutup manual.
      expect(await fails(users.owner, `select close_period('${business}', '${stillOpen.d}'::date)`)).toMatch(/sudah Final/)
      return
    }
    await as(users.owner, `select close_period('${business}', '${stillOpen.d}'::date)`)
    const row = (await sys(`select how, version, closed_by from period_closings where business_id = '${business}' and month = '${stillOpen.d}'`))[0]!
    expect(row).toEqual({ how: 'manual', version: 1, closed_by: users.owner })
    expect(await fails(users.owner, `select post_journal('${business}', '${stillOpen.d}'::date, 'x', '${lines()}'::jsonb)`)).toMatch(/sudah Final/)
  })
})

describe('izin Kelola Accounting', () => {
  it('manager tanpa izin tidak membaca atau menjurnal; pemilik bisa memberi dan mencabut izin', async () => {
    expect(await fails(users.manager, `select close_period('${business}', '${lockedMonth}'::date)`)).toMatch(/pemilik usaha/)
    expect(await fails(users.manager, `select post_adjusting_journal('${business}', '${lockedDay}'::date, 'x', '${lines()}'::jsonb, 'a')`)).toMatch(/pemilik usaha/)
    expect(await fails(users.manager, `select period_status('${business}')`)).toMatch(/pemilik usaha/)
    expect((await as(users.manager, `select 1 from journals where business_id = '${business}'`)).rows).toHaveLength(0)

    await as(users.owner, `select set_member_permission('${business}', '${users.manager}', 'manage_accounting', true)`)
    expect((await as(users.manager, `select 1 from journals where business_id = '${business}'`)).rows.length).toBeGreaterThan(0)
    await as(users.manager, `select post_adjusting_journal('${business}', '${lockedDay}'::date, 'Koreksi', '${lines()}'::jsonb, 'Oleh manager')`)
    expect(await fails(users.manager, `select post_journal('${business}', '${lockedDay}'::date, 'x', '${lines()}'::jsonb)`)).toMatch(/sudah Final/)

    await as(users.owner, `select set_member_permission('${business}', '${users.manager}', 'manage_accounting', false)`)
    expect(await fails(users.manager, `select period_status('${business}')`)).toMatch(/pemilik usaha/)
  })

  it('izin juga bisa diberikan lewat peran manager', async () => {
    // Pengecualian per orang dari uji sebelumnya dilepas supaya mengikuti peran lagi.
    await as(users.owner, `select set_member_permission('${business}', '${users.manager}', 'manage_accounting', null)`)
    await as(users.owner, `select set_role_permission('${business}', 'manager', 'manage_accounting', true)`)
    expect((await as(users.manager, `select period_status('${business}') as r`)).rows).toHaveLength(1)
    await as(users.owner, `select set_role_permission('${business}', 'manager', 'manage_accounting', false)`)
    expect(await fails(users.manager, `select period_status('${business}')`)).toMatch(/pemilik usaha/)
  })

  it('pemilik usaha lain tidak bisa menutup bulan, mengoreksi, atau membaca', async () => {
    expect(await fails(users.ownerB, `select close_period('${business}', '${lockedMonth}'::date)`)).toMatch(/pemilik usaha/)
    expect(await fails(users.ownerB, `select post_adjusting_journal('${business}', '${lockedDay}'::date, 'x', '${lines()}'::jsonb, 'a')`)).toMatch(/pemilik usaha/)
    expect(await fails(users.ownerB, `select period_status('${business}')`)).toMatch(/pemilik usaha/)
    expect((await as(users.ownerB, `select 1 from period_closings where business_id = '${business}'`)).rows).toHaveLength(0)
  })

  it('tidak ada tulis langsung ke period_closings', async () => {
    expect(await fails(users.owner, `insert into period_closings (business_id, month, how) values ('${business}', '2020-01-01', 'manual')`)).toMatch(/permission denied/)
    expect(await fails(users.owner, `update period_closings set version = 1 where business_id = '${business}'`)).toMatch(/permission denied/)
  })

  it('Kelola Accounting bukan izin bawaan siapa pun selain pemilik', async () => {
    expect((await sys(`select app.default_permission('manager', 'manage_accounting') as a, app.default_permission('owner', 'manage_accounting') as o`))[0]).toEqual({ a: false, o: true })
  })
})

describe('Tutup Bulan sebelum tanggal 4 (jam dipalsukan)', () => {
  const setToday = (day: string) =>
    db.exec(`create or replace function app.today() returns date language sql stable set search_path = '' as $$ select '${day}'::date $$`)

  afterAll(async () => {
    await db.exec(`create or replace function app.today() returns date language sql stable set search_path = '' as $$
      select (now() at time zone 'Asia/Jakarta')::date $$`)
  })

  it('bulan lalu masih terbuka sampai ditutup; sesudah ditutup menolak jurnal biasa dan menerima Adjusting', async () => {
    await setToday('2026-02-02')
    const oct = '2025-12-31'
    const nov = '2026-01-20'
    expect(await fails(users.owner, `select post_journal('${business}', '${oct}'::date, 'x', '${lines()}'::jsonb)`)).toMatch(/sudah Final/)
    await postOn(users.owner, nov, 'November terbuka')
    expect((await sys(`select app.period_locked('${business}', '${nov}'::date) as l`))[0]!.l).toBe(false)

    await as(users.owner, `select close_period('${business}', '2026-01-05'::date)`)
    const row = (await sys(`select how, version, closed_by from period_closings where business_id = '${business}' and month = '2026-01-01'`))[0]!
    expect(row).toEqual({ how: 'manual', version: 1, closed_by: users.owner })
    expect(await fails(users.owner, `select post_journal('${business}', '${nov}'::date, 'x', '${lines()}'::jsonb)`)).toMatch(/sudah Final/)
    expect(await fails(users.owner, `select close_period('${business}', '2026-01-01'::date)`)).toMatch(/sudah Final/)
    expect(await fails(users.owner, `select close_period('${business}', '2026-02-01'::date)`)).toMatch(/sudah lewat/)

    await adjust(users.owner, nov, 'Salah catat')
    expect((await sys(`select version from period_closings where business_id = '${business}' and month = '2026-01-01'`))[0]!.version).toBe(2)
    const s = (await one(users.owner, `select period_status('${business}') as r`)).r as { months: { month: string; locked: boolean; how: string; version: number }[] }
    expect(s.months.find(m => m.month === '2026-01-01')).toMatchObject({ locked: true, how: 'manual', version: 2 })
  })

  it('bulan lain juga bisa ditutup lebih awal sebelum tanggal 4', async () => {
    // Tahun jauh di depan: tes sebelumnya menutup bulan lalu menurut tanggal asli.
    await setToday('2099-01-02')
    // Satu draf yang belum diputuskan menahan penutupan bulannya.
    await sys(`insert into business_days (id, business_id, outlet_id, business_date, opened_by)
      values ('00000000-0000-4000-8000-0000000000d1', '${business}', '${outlet1}', '2098-12-10', '${users.owner}')`)
    await sys(`insert into settlements (id, business_id, outlet_id, business_day_id, version, settled_by, checklist, summary)
      values ('00000000-0000-4000-8000-0000000000d2', '${business}', '${outlet1}', '00000000-0000-4000-8000-0000000000d1', 1, '${users.owner}', '{}', '{}')`)
    await sys(`insert into journal_drafts (id, business_id, unit_id, business_day_id, settlement_id, version, journal_date, memo)
      values ('00000000-0000-4000-8000-0000000000d3', '${business}', '${unit1}', '00000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-0000000000d2', 1, '2098-12-10', 'Draf')`)
    expect(await fails(users.owner, `select close_period('${business}', '2098-12-01'::date)`)).toMatch(/1 draf jurnal bulan 12-2098/)
    await sys(`update journal_drafts set status = 'rejected', reason = 'Uji' where id = '00000000-0000-4000-8000-0000000000d3'`)
    await as(users.owner, `select close_period('${business}', '2098-12-01'::date)`)
    expect((await sys(`select how from period_closings where business_id = '${business}' and month = '2098-12-01'`))[0]!.how).toBe('manual')
  })
})
