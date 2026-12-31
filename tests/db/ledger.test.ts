import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createDatabase, id } from './harness'

// Tanggal hari ini menurut aplikasi (WIB). current_date database uji memakai UTC, berbeda pada 00.00-07.00 WIB.
const today = "(now() at time zone 'Asia/Jakarta')::date"

// Tahap A2b: unit buku (outlet dan Pusat), jurnal tak berubah, Hutang dan Piutang antar outlet otomatis,
// pembatasan akun per outlet, Neraca Saldo per outlet, dan reklasifikasi ke anak "- Umum".

let db: Awaited<ReturnType<typeof createDatabase>>['db']
let as: Awaited<ReturnType<typeof createDatabase>>['as']

const users = { admin: id(1), owner: id(2), manager: id(3), stranger: id(4), ownerB: id(5) }
let business: string
let outlet1: string
let outlet2: string
let hq: string
let unit1: string
let unit2: string
let cash: string
let sales: string
let rent: string
let supplies: string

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
const line = (unit: string, account: string, side: 'debit' | 'credit', amount: number) => ({ unit_id: unit, account_id: account, [side]: amount })
const post = (user: string, lines: unknown[], date = today, memo = 'Uji', target = business) =>
  as(user, `select post_journal('${target}', ${date}, '${memo}', '${JSON.stringify(lines)}'::jsonb) as id`)
const tb = async (unit: string | null = null) =>
  (await one(users.owner, `select trial_balance('${business}', ${unit ? `'${unit}'` : 'null'}) as r`)).r as {
    units: { id: string; kind: string; code: string; name: string }[]
    rows: { account_id: string; unit_id: string; debit: number; credit: number }[]
  }
const net = (rows: { account_id: string; unit_id: string; debit: number; credit: number }[], account: string, unit?: string) =>
  rows.filter(r => r.account_id === account && (!unit || r.unit_id === unit)).reduce((n, r) => n + Number(r.debit) - Number(r.credit), 0)
const leaf = async (type: string, nth = 0) =>
  (await sys(`select id from coa_accounts where business_id = '${business}' and account_type = '${type}' and not is_header and active
    and level = 2 order by code offset ${nth} limit 1`))[0]!.id as string

beforeAll(async () => {
  ;({ db, as } = await createDatabase())
  await db.exec(`
    insert into auth.users (id, email, email_confirmed_at) values
      ('${users.admin}', 'admin@uji.test', now()),
      ('${users.owner}', 'pemilik@uji.test', now()),
      ('${users.manager}', 'manager@uji.test', now()),
      ('${users.stranger}', 'lain@uji.test', now()),
      ('${users.ownerB}', 'pemilik-b@uji.test', now());
    insert into app.platform_admins values ('${users.admin}');
  `)
  business = (await one(users.admin, `select create_business('Usaha Uji', 'Satu', 'U1', 'Asia/Jakarta', 'pemilik@uji.test') as id`)).id as string
  await as(users.owner, `select accept_invitation('${(await one(users.owner, 'select id from my_invitations()')).id}')`)
  outlet1 = (await sys(`select id from outlets where business_id = '${business}'`))[0]!.id as string
  await db.exec(`insert into outlets (business_id, code, name) values ('${business}', 'U2', 'Dua')`)
  outlet2 = (await sys(`select id from outlets where business_id = '${business}' and code = 'U2'`))[0]!.id as string
  await as(users.owner, `select invite_member('${business}', 'manager@uji.test', 'manager', array['${outlet1}']::uuid[])`)
  await as(users.manager, `select accept_invitation('${(await one(users.manager, 'select id from my_invitations()')).id}')`)
  const units = await sys(`select id, outlet_id, kind from ledger_units where business_id = '${business}'`)
  hq = units.find(u => u.kind === 'hq')!.id as string
  unit1 = units.find(u => u.outlet_id === outlet1)!.id as string
  unit2 = units.find(u => u.outlet_id === outlet2)!.id as string
  // Usaha B untuk uji silang.
  await as(users.admin, `select create_business('Usaha B', 'B', 'B1', 'Asia/Jakarta', 'pemilik-b@uji.test')`)
  await as(users.ownerB, `select accept_invitation('${(await one(users.ownerB, 'select id from my_invitations()')).id}')`)
}, 60_000)

afterAll(async () => {
  await db.close()
})

describe('unit buku', () => {
  it('tiap usaha punya satu Pusat dan tiap outlet satu unit; Pusat tidak ada di tabel outlets', async () => {
    const units = await sys(`select kind, outlet_id from ledger_units where business_id = '${business}' order by kind desc`)
    expect(units).toHaveLength(3)
    expect(units.filter(u => u.kind === 'hq')).toEqual([{ kind: 'hq', outlet_id: null }])
    expect((await sys(`select count(*)::int as n from outlets where business_id = '${business}'`))[0]!.n).toBe(2)
    await expect(db.exec(`insert into ledger_units (business_id, kind) values ('${business}', 'hq')`)).rejects.toThrow(/duplicate|unique/)
  })

  it('usaha tanpa jurnal pun punya unit Pusat dari awal', async () => {
    const n = (await sys(`select count(*)::int as n from businesses b where not exists (select 1 from ledger_units u where u.business_id = b.id and u.kind = 'hq')`))[0]!.n
    expect(n).toBe(0)
  })
})

describe('akses', () => {
  it('tanpa Accounting aktif pemilik tidak melihat dan tidak bisa menjurnal', async () => {
    expect((await as(users.owner, `select 1 from ledger_units where business_id = '${business}'`)).rows).toHaveLength(0)
    cash = (await sys(`select a.id from coa_roles r join coa_accounts a on a.id = r.account_id where r.business_id = '${business}' and r.role = 'cash_drawer'`))[0]!.id as string
    sales = (await sys(`select a.id from coa_roles r join coa_accounts a on a.id = r.account_id where r.business_id = '${business}' and r.role = 'sales_food'`))[0]!.id as string
    expect(await fails(users.owner, `select post_journal('${business}', ${today}, 'x', '[]'::jsonb)`)).toMatch(/Accounting aktif/)
    expect(await fails(users.owner, `select trial_balance('${business}')`)).toMatch(/Accounting aktif/)
  })

  it('setelah Accounting aktif hanya pemilik yang membaca dan menjurnal', async () => {
    await as(users.admin, `select admin_set_product('${business}', 'accounting', true, null)`)
    expect((await as(users.owner, `select 1 from ledger_units where business_id = '${business}'`)).rows).toHaveLength(3)
    expect((await as(users.manager, `select 1 from ledger_units where business_id = '${business}'`)).rows).toHaveLength(0)
    expect((await as(users.stranger, `select 1 from ledger_units where business_id = '${business}'`)).rows).toHaveLength(0)
    expect((await as(users.ownerB, `select 1 from ledger_units where business_id = '${business}'`)).rows).toHaveLength(0)
    const lines = [line(unit1, cash, 'debit', 1000), line(unit1, sales, 'credit', 1000)]
    expect(await fails(users.manager, `select post_journal('${business}', ${today}, 'x', '${JSON.stringify(lines)}'::jsonb)`)).toMatch(/pemilik/)
    expect(await fails(users.ownerB, `select post_journal('${business}', ${today}, 'x', '${JSON.stringify(lines)}'::jsonb)`)).toMatch(/pemilik/)
    expect(await fails(users.ownerB, `select trial_balance('${business}')`)).toMatch(/pemilik/)
    rent = await leaf('expense', 0)
    supplies = await leaf('expense', 1)
  })

  it('tidak ada tulis langsung ke jurnal, baris jurnal, unit, atau pembatasan akun', async () => {
    for (const sql of [
      `insert into journals (business_id, journal_date, memo) values ('${business}', ${today}, 'x')`,
      `update journal_lines set memo = 'x'`,
      `delete from journals`,
      `insert into ledger_units (business_id, kind) values ('${business}', 'hq')`,
      `insert into coa_account_outlets (business_id, account_id, unit_id) values ('${business}', '${cash}', '${unit1}')`,
    ]) {
      expect(await fails(users.owner, sql)).toMatch(/permission denied/)
    }
  })
})

describe('menjurnal', () => {
  it('jurnal seimbang dalam satu outlet masuk ke Neraca Saldo outlet itu', async () => {
    await post(users.owner, [line(unit1, cash, 'debit', 150000), line(unit1, sales, 'credit', 150000)], today, 'Penjualan uji')
    const all = await tb()
    expect(net(all.rows, cash, unit1)).toBe(150000)
    expect(net(all.rows, sales, unit1)).toBe(-150000)
    expect(all.units.map(u => u.code)).toEqual(['U1', 'U2', 'PUSAT'])
    const only = await tb(unit1)
    expect(only.units).toHaveLength(1)
    expect(net(only.rows, cash)).toBe(150000)
    expect(net((await tb(unit2)).rows, cash)).toBe(0)
  })

  it('menolak jurnal tidak seimbang, akun judul, unit asing, debit dan kredit sekaligus, dan tanggal depan', async () => {
    const header = (await sys(`select id from coa_accounts where business_id = '${business}' and is_header limit 1`))[0]!.id as string
    expect(await fails(users.owner, `select post_journal('${business}', ${today}, 'x', '${JSON.stringify([line(unit1, cash, 'debit', 100), line(unit1, sales, 'credit', 90)])}'::jsonb)`)).toMatch(/tidak seimbang/)
    expect(await fails(users.owner, `select post_journal('${business}', ${today}, 'x', '${JSON.stringify([line(unit1, header, 'debit', 100), line(unit1, sales, 'credit', 100)])}'::jsonb)`)).toMatch(/tidak bisa dijurnal/)
    const foreignUnit = (await sys(`select id from ledger_units where business_id <> '${business}' limit 1`))[0]!.id as string
    expect(await fails(users.owner, `select post_journal('${business}', ${today}, 'x', '${JSON.stringify([line(foreignUnit, cash, 'debit', 100), line(unit1, sales, 'credit', 100)])}'::jsonb)`)).toMatch(/pilih outlet/)
    expect(await fails(users.owner, `select post_journal('${business}', ${today}, 'x', '${JSON.stringify([{ unit_id: unit1, account_id: cash, debit: 100, credit: 100 }, line(unit1, sales, 'credit', 100)])}'::jsonb)`)).toMatch(/debit atau kredit saja/)
    expect(await fails(users.owner, `select post_journal('${business}', ${today} + 1, 'x', '${JSON.stringify([line(unit1, cash, 'debit', 100), line(unit1, sales, 'credit', 100)])}'::jsonb)`)).toMatch(/tanggal jurnal/)
    expect(await fails(users.owner, `select post_journal('${business}', ${today}, ' ', '${JSON.stringify([line(unit1, cash, 'debit', 100), line(unit1, sales, 'credit', 100)])}'::jsonb)`)).toMatch(/keterangan/)
  })

  it('jurnal tidak bisa diubah atau dihapus siapa pun, termasuk sistem', async () => {
    await expect(db.exec(`update journal_lines set memo = 'x'`)).rejects.toThrow(/tidak bisa diubah/)
    await expect(db.exec(`delete from journals`)).rejects.toThrow(/tidak bisa diubah/)
  })
})

describe('Hutang dan Piutang antar outlet', () => {
  it('rekening Pusat membayar sewa outlet: unit tetap seimbang dan Hutang sama dengan Piutang', async () => {
    const bank = await leaf('asset', 0)
    const j = (await post(users.owner, [line(unit1, rent, 'debit', 500000), line(hq, bank, 'credit', 500000)], today, 'Sewa dibayar Pusat')).rows[0]!.id as string
    const lines = await sys(`select unit_id, account_id, debit::float8 as debit, credit::float8 as credit, counterpart_unit_id, auto from journal_lines where journal_id = '${j}'`)
    expect(lines).toHaveLength(4)
    const byUnit = (unit: string) => lines.filter(l => l.unit_id === unit).reduce((n, l) => n + (l.debit as number) - (l.credit as number), 0)
    expect(byUnit(unit1)).toBe(0)
    expect(byUnit(hq)).toBe(0)
    const auto = lines.filter(l => l.auto)
    expect(auto).toHaveLength(2)
    expect(auto.find(l => l.unit_id === unit1)).toMatchObject({ credit: 500000, counterpart_unit_id: hq })
    expect(auto.find(l => l.unit_id === hq)).toMatchObject({ debit: 500000, counterpart_unit_id: unit1 })
    const payable = (await sys(`select account_id from coa_roles where business_id = '${business}' and role = 'ic_payable'`))[0]!.account_id as string
    const receivable = (await sys(`select account_id from coa_roles where business_id = '${business}' and role = 'ic_receivable'`))[0]!.account_id as string
    const all = await tb()
    expect(net(all.rows, payable) + net(all.rows, receivable)).toBe(0)
    expect(net(all.rows, payable)).toBe(-500000)
  })

  it('satu pembayaran untuk dua outlet dipecah per pasangan, semua unit seimbang', async () => {
    const bank = await leaf('asset', 0)
    const j = (await post(users.owner, [
      line(unit1, supplies, 'debit', 300000), line(unit2, supplies, 'debit', 200000), line(hq, bank, 'credit', 500000),
    ], today, 'Perlengkapan dibayar Pusat')).rows[0]!.id as string
    const sums = await sys(`select unit_id, sum(debit - credit)::float8 as net from journal_lines where journal_id = '${j}' group by unit_id`)
    expect(sums.every(s => s.net === 0)).toBe(true)
    const pairs = await sys(`select unit_id, counterpart_unit_id, debit::float8 as debit, credit::float8 as credit from journal_lines where journal_id = '${j}' and auto order by unit_id, debit`)
    expect(pairs).toHaveLength(4)
    const total = (await sys(`select sum(debit - credit)::float8 as n from journal_lines where business_id = '${business}'`))[0]!.n
    expect(total).toBe(0)
  })

  it('Neraca Saldo tiap unit seimbang walau jurnalnya lintas unit', async () => {
    const all = await tb()
    for (const unit of all.units) {
      const rows = all.rows.filter(r => r.unit_id === unit.id)
      const debit = rows.reduce((n, r) => n + Number(r.debit), 0)
      const credit = rows.reduce((n, r) => n + Number(r.credit), 0)
      expect(debit, unit.code).toBe(credit)
    }
  })
})

describe('akun dibatasi ke outlet', () => {
  it('akun yang dibatasi ke satu outlet ditolak di outlet lain', async () => {
    const petty = await leaf('asset', 1)
    await as(users.owner, `select set_account_units('${petty}', array['${unit1}']::uuid[])`)
    expect(await fails(users.owner, `select post_journal('${business}', ${today}, 'x', '${JSON.stringify([line(unit2, petty, 'debit', 10), line(unit2, sales, 'credit', 10)])}'::jsonb)`)).toMatch(/dibatasi/)
    await post(users.owner, [line(unit1, petty, 'debit', 10), line(unit1, sales, 'credit', 10)])
    // Sudah ada jurnal di outlet 1, jadi tidak bisa dipindah ke outlet 2 saja.
    expect(await fails(users.owner, `select set_account_units('${petty}', array['${unit2}']::uuid[])`)).toMatch(/sudah punya jurnal/)
    await as(users.owner, `select set_account_units('${petty}', '{}'::uuid[])`)
    await post(users.owner, [line(unit2, petty, 'debit', 10), line(unit2, sales, 'credit', 10)])
  })

  it('hanya pemilik; unit usaha lain dan akun judul ditolak', async () => {
    const petty = await leaf('asset', 1)
    expect(await fails(users.manager, `select set_account_units('${petty}', '{}'::uuid[])`)).toMatch(/pemilik/)
    expect(await fails(users.ownerB, `select set_account_units('${petty}', '{}'::uuid[])`)).toMatch(/pemilik/)
    const foreignUnit = (await sys(`select id from ledger_units where business_id <> '${business}' limit 1`))[0]!.id as string
    expect(await fails(users.owner, `select set_account_units('${petty}', array['${foreignUnit}']::uuid[])`)).toMatch(/tidak ditemukan/)
    const header = (await sys(`select id from coa_accounts where business_id = '${business}' and is_header limit 1`))[0]!.id as string
    expect(await fails(users.owner, `select set_account_units('${header}', '{}'::uuid[])`)).toMatch(/judul/)
  })
})

describe('reklasifikasi ke anak "- Umum"', () => {
  it('akun berjurnal yang mendapat anak: saldo per outlet pindah ke anak dan Neraca Saldo tetap seimbang', async () => {
    const before = await tb()
    const parent = (await sys(`select id, code from coa_accounts where id = '${supplies}'`))[0]!
    const beforeByUnit = [unit1, unit2, hq].map(u => net(before.rows, supplies, u))
    expect(beforeByUnit[0]).toBe(300000)
    expect(beforeByUnit[1]).toBe(200000)
    const kids = await sys(`select count(*)::int as n from coa_accounts where parent_id = '${supplies}'`)
    expect(kids[0]!.n).toBe(0)

    await as(users.owner, `insert into coa_accounts (business_id, parent_id, name) values ('${business}', '${supplies}', 'Perlengkapan Dapur')`)
    const child = (await sys(`select id, name from coa_accounts where parent_id = '${supplies}' and name like '% - Umum'`))[0]!
    expect(child.name).toMatch(/ - Umum$/)

    const after = await tb()
    expect([unit1, unit2, hq].map(u => net(after.rows, supplies, u))).toEqual([0, 0, 0])
    expect([unit1, unit2, hq].map(u => net(after.rows, child.id as string, u))).toEqual(beforeByUnit)
    for (const unit of after.units) {
      const rows = after.rows.filter(r => r.unit_id === unit.id)
      expect(rows.reduce((n, r) => n + Number(r.debit), 0), unit.code).toBe(rows.reduce((n, r) => n + Number(r.credit), 0))
    }
    const reclass = await sys(`select source, journal_date::text as d, memo from journals where source = 'reclass'`)
    expect(reclass).toHaveLength(1)
    expect(reclass[0]!.memo).toContain(parent.code as string)
    expect(await fails(users.owner, `select post_journal('${business}', ${today}, 'x', '${JSON.stringify([line(unit1, supplies, 'debit', 5), line(unit1, sales, 'credit', 5)])}'::jsonb)`)).toMatch(/tidak bisa dijurnal/)
  })

  it('akun yang pernah dijurnal tetap mendapat anak "- Umum" walau tanpa peran', async () => {
    const kids = await sys(`select name from coa_accounts where parent_id = '${rent}'`)
    expect(kids).toHaveLength(0)
    await as(users.owner, `insert into coa_accounts (business_id, parent_id, name) values ('${business}', '${rent}', 'Sewa Gerai')`)
    const names = (await sys(`select name from coa_accounts where parent_id = '${rent}' order by name`)).map(r => r.name as string)
    expect(names).toHaveLength(2)
    expect(names.some(n => n.endsWith(' - Umum'))).toBe(true)
    const all = await tb()
    expect(net(all.rows, rent, unit1)).toBe(0)
  })
})
