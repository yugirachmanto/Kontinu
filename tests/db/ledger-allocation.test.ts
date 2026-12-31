import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createDatabase, id } from './harness'

// Tanggal hari ini menurut aplikasi (WIB). current_date database uji memakai UTC, berbeda pada 00.00-07.00 WIB.
const today = "(now() at time zone 'Asia/Jakarta')::date"

// Tahap A2d: pembagian biaya Pusat ke outlet (aturan persen dan bagi), draf, posting, dan Neraca Saldo
// Sebelum/Sesudah pembagian.

let db: Awaited<ReturnType<typeof createDatabase>>['db']
let as: Awaited<ReturnType<typeof createDatabase>>['as']

const users = { admin: id(1), owner: id(2), manager: id(3), ownerB: id(4) }
let business: string
let outlet1: string
let outlet2: string
let unit1: string
let unit2: string
let hq: string
let cash: string
let sales: string
let marketing: string
let rent: string
const month = '2026-10-01'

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

/** Jurnal langsung lewat sistem (bulan Oktober sudah terkunci untuk jurnal biasa). */
async function seed(date: string, unit: string, debit: string, credit: string, amount: number) {
  const j = (await sys(`insert into journals (business_id, journal_date, memo) values ('${business}', '${date}', 'Uji') returning id`))[0]!.id as string
  await sys(`insert into journal_lines (journal_id, business_id, unit_id, account_id, debit, credit) values
    ('${j}', '${business}', '${unit}', '${debit}', ${amount}, 0), ('${j}', '${business}', '${unit}', '${credit}', 0, ${amount})`)
}
const rule = (user: string, account: string, mode: string, percent: string) =>
  as(user, `select set_allocation_rule('${business}', '${account}', '${mode}', ${percent}) as id`)
const generate = async (user: string, m = month) => (await one(user, `select generate_allocation('${business}', '${m}'::date) as id`)).id as string
const runLines = async (run: string) =>
  (await sys(`select unit_id, account_id, amount::float as amount, mode from allocation_run_lines where run_id = '${run}' order by account_id, unit_id`)) as {
    unit_id: string
    account_id: string
    amount: number
    mode: string
  }[]
const balance = async (unit: string, account: string, before = false) =>
  Number(
    (
      (await one(users.owner, `select trial_balance('${business}', '${unit}', null, null, null, ${before}) as r`)).r as {
        rows: { account_id: string; debit: number; credit: number }[]
      }
    ).rows
      .filter(x => x.account_id === account)
      .reduce((n, x) => n + Number(x.debit) - Number(x.credit), 0),
  )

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
  outlet2 = (await db.query<{ id: string }>(`insert into outlets (business_id, code, name) values ('${business}', 'U2', 'Dua') returning id`)).rows[0]!.id as string
  await as(users.owner, `select invite_member('${business}', 'manager@uji.test', 'manager', array['${outlet1}']::uuid[])`)
  await as(users.manager, `select accept_invitation('${(await one(users.manager, 'select id from my_invitations()')).id}')`)
  await as(users.admin, `select admin_set_product('${business}', 'accounting', true, null)`)
  await as(users.admin, `select create_business('Usaha B', 'B', 'B1', 'Asia/Jakarta', 'pemilik-b@uji.test')`)
  await as(users.ownerB, `select accept_invitation('${(await one(users.ownerB, 'select id from my_invitations()')).id}')`)
  unit1 = (await sys(`select id from ledger_units where outlet_id = '${outlet1}'`))[0]!.id as string
  unit2 = (await sys(`select id from ledger_units where outlet_id = '${outlet2}'`))[0]!.id as string
  hq = (await sys(`select id from ledger_units where business_id = '${business}' and kind = 'hq'`))[0]!.id as string
  cash = (await sys(`select a.id from coa_roles r join coa_accounts a on a.id = r.account_id where r.business_id = '${business}' and r.role = 'cash_drawer'`))[0]!.id as string
  sales = (await sys(`select a.id from coa_roles r join coa_accounts a on a.id = r.account_id where r.business_id = '${business}' and r.role = 'sales_food'`))[0]!.id as string
  const expenses = await sys(`select id from coa_accounts where business_id = '${business}' and account_type = 'expense' and not is_header and active order by code limit 2`)
  marketing = expenses[0]!.id as string
  rent = expenses[1]!.id as string
  // Oktober 2026: Revenue outlet 1 = 3.000.000, outlet 2 = 1.000.000; Pusat membayar Marketing 400.000.
  await seed('2026-10-10', unit1, cash, sales, 3_000_000)
  await seed('2026-10-12', unit2, cash, sales, 1_000_000)
  await seed('2026-10-15', hq, marketing, cash, 400_000)
}, 60_000)

afterAll(async () => {
  await db.close()
})

describe('aturan', () => {
  it('pemilik mengatur aturan persen dan bagi; akun harus akun beban rinci', async () => {
    await rule(users.owner, marketing, 'percent', '2')
    expect(((await sys(`select mode, percent::float as p from allocation_rules where account_id = '${marketing}'`))[0]) as object).toEqual({ mode: 'percent', p: 2 })
    await rule(users.owner, marketing, 'share', 'null')
    expect((await sys(`select mode, percent from allocation_rules where account_id = '${marketing}'`))[0]).toEqual({ mode: 'share', percent: null })
    expect(await fails(users.owner, `select set_allocation_rule('${business}', '${sales}', 'share', null)`)).toMatch(/akun beban/)
    expect(await fails(users.owner, `select set_allocation_rule('${business}', '${marketing}', 'percent', null)`)).toMatch(/persen/)
    expect(await fails(users.owner, `select set_allocation_rule('${business}', '${marketing}', 'percent', 101)`)).toMatch(/persen/)
    expect(await fails(users.owner, `select set_allocation_rule('${business}', '${marketing}', 'lain', null)`)).toMatch(/Cara bagi/)
  })

  it('satu aturan per akun; aturan bisa dihapus', async () => {
    await rule(users.owner, rent, 'percent', '1.5')
    expect(Number((await sys(`select count(*) as n from allocation_rules where business_id = '${business}'`))[0]!.n)).toBe(2)
    await as(users.owner, `select remove_allocation_rule('${business}', '${rent}')`)
    expect(Number((await sys(`select count(*) as n from allocation_rules where business_id = '${business}'`))[0]!.n)).toBe(1)
  })
})

describe('draf alokasi: bagi saldo Pusat menurut porsi Revenue', () => {
  it('Marketing 400.000 dibagi 3:1 menjadi 300.000 dan 100.000', async () => {
    const run = await generate(users.owner)
    const lines = await runLines(run)
    expect(lines).toHaveLength(2)
    expect(lines.find(l => l.unit_id === unit1)!.amount).toBe(300_000)
    expect(lines.find(l => l.unit_id === unit2)!.amount).toBe(100_000)
    expect((await sys(`select total::float as t, status from allocation_runs where id = '${run}'`))[0]).toEqual({ t: 400_000, status: 'draft' })
    expect(Number((await sys(`select count(*) as n from journals where source = 'allocation'`))[0]!.n)).toBe(0)
  })

  it('membuat draf lagi mengganti draf lama', async () => {
    const first = (await sys(`select id from allocation_runs where status = 'draft'`))[0]!.id as string
    const second = await generate(users.owner)
    expect(second).not.toBe(first)
    expect((await sys(`select status from allocation_runs where id = '${first}'`))[0]!.status).toBe('superseded')
    expect(Number((await sys(`select count(*) as n from allocation_runs where status = 'draft'`))[0]!.n)).toBe(1)
  })

  it('pembulatan: sisa sen jatuh ke outlet terakhir sehingga jumlah pas', async () => {
    await seed('2026-05-10', unit1, cash, sales, 3_000_000)
    await seed('2026-05-11', unit2, cash, sales, 1_000_000)
    await seed('2026-05-12', hq, marketing, cash, 100.01)
    const lines = await runLines(await generate(users.owner, '2026-05-01'))
    expect(lines.reduce((n, l) => n + l.amount, 0)).toBeCloseTo(100.01, 2)
    expect(lines.find(l => l.unit_id === unit1)!.amount).toBeCloseTo(75.01, 2)
    expect(lines.find(l => l.unit_id === unit2)!.amount).toBeCloseTo(25, 2)
  })
})

describe('draf alokasi: persen dari Revenue', () => {
  it('Marketing 2 persen dari Revenue tiap outlet', async () => {
    await rule(users.owner, marketing, 'percent', '2')
    const run = await generate(users.owner)
    const lines = await runLines(run)
    expect(lines.find(l => l.unit_id === unit1)!.amount).toBe(60_000)
    expect(lines.find(l => l.unit_id === unit2)!.amount).toBe(20_000)
    expect(lines.every(l => l.mode === 'percent')).toBe(true)
  })
})

describe('posting', () => {
  it('posting membuat satu jurnal seimbang bersumber allocation, di bulan Final menaikkan versi', async () => {
    const run = (await sys(`select id from allocation_runs where status = 'draft' and month = '${month}'`))[0]!.id as string
    const j = (await one(users.owner, `select post_allocation_run('${run}') as id`)).id as string
    const journal = (await sys(`select journal_date::text as d, source, period_version, adjust_reason from journals where id = '${j}'`))[0]!
    expect(journal).toMatchObject({ d: '2026-10-31', source: 'allocation', period_version: 2 })
    expect(String(journal.adjust_reason)).toMatch(/Alokasi biaya Pusat/)
    const sum = (await sys(`select sum(debit)::float as d, sum(credit)::float as c from journal_lines where journal_id = '${j}'`))[0]!
    expect(sum.d).toBe(sum.c)
    expect((await sys(`select status from allocation_runs where id = '${run}'`))[0]!.status).toBe('posted')
    expect(Number((await sys(`select version from period_closings where month = '${month}' and business_id = '${business}'`))[0]!.version)).toBe(2)
  })

  it('saldo Marketing pindah dari Pusat ke outlet; Sebelum pembagian tidak berubah', async () => {
    // Pusat: 400.000 (Oktober) + 100,01 (Mei) dikurangi kredit 80.000 (alokasi Oktober) = 320.100,01. Outlet: 60.000 dan 20.000.
    expect(await balance(hq, marketing)).toBeCloseTo(320_100.01, 2)
    expect(await balance(unit1, marketing)).toBe(60_000)
    expect(await balance(unit2, marketing)).toBe(20_000)
    expect(await balance(hq, marketing, true)).toBeCloseTo(400_100.01, 2)
    expect(await balance(unit1, marketing, true)).toBe(0)
  })

  it('selisih antar unit ditutup Hutang dan Piutang antar outlet otomatis', async () => {
    const auto = await sys(`select count(*) as n from journal_lines l join journals j on j.id = l.journal_id where j.source = 'allocation' and l.auto`)
    expect(Number(auto[0]!.n)).toBeGreaterThan(0)
  })

  it('draf yang sudah diposting tidak bisa diposting atau ditolak lagi, dan bulan itu tidak bisa dibuat ulang', async () => {
    const run = (await sys(`select id from allocation_runs where status = 'posted' and month = '${month}'`))[0]!.id as string
    expect(await fails(users.owner, `select post_allocation_run('${run}')`)).toMatch(/sudah diproses/)
    expect(await fails(users.owner, `select reject_allocation_run('${run}', 'x')`)).toMatch(/sudah diproses/)
    expect(await fails(users.owner, `select generate_allocation('${business}', '${month}'::date)`)).toMatch(/sudah diposting/)
  })
})

describe('penolakan dan syarat', () => {
  it('menolak draf wajib beralasan', async () => {
    await seed('2026-09-10', unit1, cash, sales, 1_000_000)
    const run = await generate(users.owner, '2026-09-01')
    expect(await fails(users.owner, `select reject_allocation_run('${run}', '')`)).toMatch(/alasan/)
    await as(users.owner, `select reject_allocation_run('${run}', 'Angka belum final')`)
    expect((await sys(`select status, reason from allocation_runs where id = '${run}'`))[0]).toEqual({ status: 'rejected', reason: 'Angka belum final' })
  })

  it('bulan berjalan dan bulan tanpa Revenue ditolak', async () => {
    expect(await fails(users.owner, `select generate_allocation('${business}', ${today})`)).toMatch(/sudah lewat/)
    expect(await fails(users.owner, `select generate_allocation('${business}', '2026-08-01'::date)`)).toMatch(/Belum ada Revenue/)
  })

  it('draf jurnal penjualan yang belum diputuskan menahan pembagian bulan itu', async () => {
    await sys(`insert into business_days (id, business_id, outlet_id, business_date, opened_by)
      values ('00000000-0000-4000-8000-0000000000d1', '${business}', '${outlet1}', '2026-07-05', '${users.owner}')`)
    await sys(`insert into settlements (id, business_id, outlet_id, business_day_id, version, settled_by, checklist, summary)
      values ('00000000-0000-4000-8000-0000000000d2', '${business}', '${outlet1}', '00000000-0000-4000-8000-0000000000d1', 1, '${users.owner}', '{}', '{}')`)
    await sys(`insert into journal_drafts (id, business_id, unit_id, business_day_id, settlement_id, version, journal_date, memo)
      values ('00000000-0000-4000-8000-0000000000d3', '${business}', '${unit1}', '00000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-0000000000d2', 1, '2026-07-05', 'Draf')`)
    expect(await fails(users.owner, `select generate_allocation('${business}', '2026-07-01'::date)`)).toMatch(/1 draf jurnal bulan 07-2026/)
  })

  it('tanpa aturan atau saldo nol: tidak ada yang dibagi', async () => {
    await seed('2026-06-10', unit1, cash, sales, 1_000_000)
    await as(users.owner, `select remove_allocation_rule('${business}', '${marketing}')`)
    expect(await fails(users.owner, `select generate_allocation('${business}', '2026-06-01'::date)`)).toMatch(/Tidak ada yang dibagi/)
    await rule(users.owner, marketing, 'share', 'null')
    expect(await fails(users.owner, `select generate_allocation('${business}', '2026-06-01'::date)`)).toMatch(/Tidak ada yang dibagi/)
  })
})

describe('izin', () => {
  it('manager tanpa izin Kelola Accounting ditolak; dengan izin diterima', async () => {
    expect(await fails(users.manager, `select set_allocation_rule('${business}', '${marketing}', 'share', null)`)).toMatch(/Kelola Accounting/)
    expect(await fails(users.manager, `select generate_allocation('${business}', '2026-09-01'::date)`)).toMatch(/Kelola Accounting/)
    await as(users.owner, `select set_member_permission('${business}', '${users.manager}', 'manage_accounting', true)`)
    expect(await fails(users.manager, `select set_allocation_rule('${business}', '${marketing}', 'share', null)`)).toBe('berhasil')
    await as(users.owner, `select set_member_permission('${business}', '${users.manager}', 'manage_accounting', null)`)
  })

  it('pemilik usaha lain ditolak, dan tabel tidak bisa ditulis langsung', async () => {
    expect(await fails(users.ownerB, `select generate_allocation('${business}', '2026-09-01'::date)`)).toMatch(/pemilik usaha/)
    expect(await fails(users.ownerB, `select set_allocation_rule('${business}', '${marketing}', 'share', null)`)).toMatch(/pemilik usaha/)
    expect(await fails(users.owner, `insert into allocation_rules (business_id, account_id, mode) values ('${business}', '${rent}', 'share')`)).toMatch(/permission denied/)
    expect(await fails(users.owner, `update allocation_runs set status = 'posted'`)).toMatch(/permission denied/)
  })
})
