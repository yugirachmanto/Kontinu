import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { roleGroups } from '../../src/lib/coa'
import { createDatabase, id } from './harness'

let db: Awaited<ReturnType<typeof createDatabase>>['db']
let as: Awaited<ReturnType<typeof createDatabase>>['as']

const users = { admin: id(1), owner: id(2), manager: id(3), cashier: id(4), stranger: id(5) }
let business: string
let other: string
let outlet: string

const rows = async (user: string | null, sql: string) => (await as(user, sql)).rows
const one = async (user: string | null, sql: string) => (await rows(user, sql))[0]!
const q = (value: unknown) => `'${JSON.stringify(value).replace(/'/g, "''")}'::jsonb`
const sys = async (sql: string) => (await db.query<Record<string, unknown>>(sql)).rows

const account = async (code: string, target = business) =>
  (await sys(`select * from coa_accounts where business_id = '${target}' and code = '${code}'`))[0]!
const roleAccount = async (role: string, target = business) =>
  (await sys(`select a.code, a.name from coa_roles r join coa_accounts a on a.id = r.account_id
    where r.business_id = '${target}' and r.role = '${role}'`))[0]!
const profile = (user: string, value: unknown, target = business) =>
  as(user, `select set_business_profile('${target}', ${q(value)})`)

beforeAll(async () => {
  ;({ db, as } = await createDatabase())
  // Usaha baru memakai CoA ringkas (coa-compact.test.ts). Berkas ini menguji CoA lama yang masih
  // dipakai usaha yang sudah ada.
  await db.exec(`alter table public.businesses alter column coa_layout set default 'legacy'`)
  await db.exec(`
    insert into auth.users (id, email, email_confirmed_at) values
      ('${users.admin}', 'admin@uji.test', now()),
      ('${users.owner}', 'pemilik@uji.test', now()),
      ('${users.manager}', 'manager@uji.test', now()),
      ('${users.cashier}', 'kasir@uji.test', now()),
      ('${users.stranger}', 'lain@uji.test', now());
    insert into app.platform_admins values ('${users.admin}');
  `)
  business = (await one(users.admin, `select create_business('Usaha Uji', 'Pusat', 'U1', 'Asia/Jakarta', 'pemilik@uji.test') as id`)).id as string
  await as(users.owner, `select accept_invitation('${(await one(users.owner, 'select id from my_invitations()')).id}')`)
  outlet = (await sys(`select id from outlets where business_id = '${business}'`))[0]!.id as string
  for (const [user, email, role] of [
    [users.manager, 'manager@uji.test', 'manager'],
    [users.cashier, 'kasir@uji.test', 'cashier'],
  ] as const) {
    await as(users.owner, `select invite_member('${business}', '${email}', '${role}', array['${outlet}']::uuid[])`)
    await as(user, `select accept_invitation('${(await one(user, 'select id from my_invitations()')).id}')`)
  }
  other = (await one(users.admin, `select create_business('Usaha Lain', 'Satu', 'L1', 'Asia/Jakarta', 'lain@uji.test') as id`)).id as string
  await as(users.stranger, `select accept_invitation('${(await one(users.stranger, 'select id from my_invitations()')).id}')`)
}, 60_000)

afterAll(async () => {
  await db.close()
})

describe('CoA bawaan', () => {
  it('disalin saat usaha dibuat: 257 akun template dan 3 piutang kanal', async () => {
    const counts = (await sys(`select count(*) filter (where template_code is not null)::int as template,
      count(*) filter (where sales_channel_id is not null)::int as channels from coa_accounts where business_id = '${business}'`))[0]!
    expect(counts).toEqual({ template: 257, channels: 3 })
    const roles = (await sys(`select count(*)::int as n from coa_roles where business_id = '${business}'`))[0]!.n
    expect(roles).toBe((await sys(`select count(*)::int as n from app.coa_template where system_role is not null`))[0]!.n)
    expect(await roleAccount('cash_drawer')).toMatchObject({ code: '1.1.01.001' })
    expect(await roleAccount('service_charge_revenue')).toMatchObject({ code: '4.1.02.005' })
  })

  it('setiap akun punya kelompok di usaha yang sama, kecuali kelompok teratas', async () => {
    const orphans = await sys(`select a.code from coa_accounts a left join coa_accounts p on p.id = a.parent_id
      where a.business_id = '${business}' and (a.parent_id is null) <> (a.code like '_.0.00.000')`)
    expect(orphans).toEqual([])
  })

  it('akun kanal mengikuti kanal: nonaktif sampai kanal dipakai di outlet', async () => {
    const gofood = (await sys(`select id from sales_channels where business_id = '${business}' and logo = 'gofood'`))[0]!.id
    const before = (await sys(`select code, name, active from coa_accounts where sales_channel_id = '${gofood}'`))[0]!
    expect(before).toMatchObject({ name: 'AR - GoFood', active: false })
    expect(before.code).toMatch(/^1\.2\.01\.00[6-8]$/)
    await as(users.owner, `insert into outlet_sales_channels (business_id, outlet_id, channel_id) values ('${business}', '${outlet}', '${gofood}')`)
    expect((await sys(`select active from coa_accounts where sales_channel_id = '${gofood}'`))[0]!.active).toBe(true)
  })

  it('kanal baru langsung mendapat akun, dan namanya ikut bila diganti', async () => {
    const ch = (await one(users.owner, `insert into sales_channels (business_id, name) values ('${business}', 'Maxim Food') returning id`)).id
    expect((await sys(`select name from coa_accounts where sales_channel_id = '${ch}'`))[0]!.name).toBe('AR - Maxim Food')
    await as(users.owner, `update sales_channels set name = 'Maxim' where id = '${ch}'`)
    expect((await sys(`select name from coa_accounts where sales_channel_id = '${ch}'`))[0]!.name).toBe('AR - Maxim')
  })

  it('bawaan usaha perorangan non-PKP: akun modal perorangan, PPN nonaktif', async () => {
    expect((await account('3.1.01.002')).name).toBe("Owner's Capital")
    expect((await account('3.1.02.003')).name).toBe("Owner's Drawing (Prive)")
    expect((await account('3.1.01.001')).active).toBe(false)
    expect((await account('1.4.02.001')).active).toBe(false)
    expect((await account('2.1.02.002')).active).toBe(false)
  })

  it('setiap peran template tampil di halaman Peran Akun', async () => {
    const roles = (await sys(`select system_role from app.coa_template where system_role is not null`)).map(r => r.system_role)
    expect(roles.filter(r => !roleGroups.some(g => g.roles.includes(r as string)))).toEqual([])
  })

  it('seed_coa tidak menyalin dua kali', async () => {
    await db.exec(`select app.seed_coa('${business}')`)
    expect((await sys(`select count(*)::int as n from coa_accounts where business_id = '${business}' and template_code is not null`))[0]!.n).toBe(257)
  })
})

describe('Profil keuangan', () => {
  it('super admin mengisi saat pendaftaran, memakai logo kanal', async () => {
    await profile(users.admin, {
      legal_form: 'pt',
      pkp: true,
      cash_accounts: [
        { kind: 'bank', name: 'BCA Operasional' },
        { kind: 'ewallet', name: 'GoPay Merchant' },
        { kind: 'bank', name: 'Mandiri' },
      ],
      channels: ['grabfood'],
    })
    const b = (await sys(`select legal_form, pkp, finance_profile_at is not null as saved from businesses where id = '${business}'`))[0]!
    expect(b).toEqual({ legal_form: 'pt', pkp: true, saved: true })
    expect((await account('3.1.01.001')).active).toBe(true)
    expect((await account('3.1.02.003')).name).toBe('Dividend')
    expect((await account('1.4.02.001')).active).toBe(true)
    expect((await account('2.1.02.002')).active).toBe(true)
    expect(await account('1.1.02.004')).toMatchObject({ name: 'BCA Operasional', cash_kind: 'bank', account_type: 'asset' })
    expect(await account('1.1.03.001')).toMatchObject({ name: 'GoPay Merchant', cash_kind: 'ewallet' })
    expect(await account('1.1.02.005')).toMatchObject({ name: 'Mandiri' })
    expect(await roleAccount('bank_default')).toMatchObject({ name: 'BCA Operasional' })
    const grab = (await sys(`select a.active from coa_accounts a join sales_channels c on c.id = a.sales_channel_id
      where c.business_id = '${business}' and c.logo = 'grabfood'`))[0]!
    expect(grab.active).toBe(true)
  })

  it('pemilik mengubah: rekening yang dihapus dari daftar nonaktif, rekening utama pindah', async () => {
    const bca = (await account('1.1.02.004')).id
    const mandiri = (await account('1.1.02.005')).id
    await profile(users.owner, { cash_accounts: [{ id: mandiri, kind: 'bank', name: 'Mandiri Utama' }], legal_form: 'cv', pkp: false })
    expect((await account('1.1.02.004')).active).toBe(false)
    expect((await account('1.1.03.001')).active).toBe(false)
    expect(await roleAccount('bank_default')).toMatchObject({ name: 'Mandiri Utama' })
    expect((await account('3.1.01.002')).name).toBe("Partners' Capital")
    expect((await account('3.1.01.001')).active).toBe(false)
    expect((await account('1.4.02.001')).active).toBe(false)
    // Rekening lama bisa dipakai lagi dengan id-nya.
    await profile(users.owner, { cash_accounts: [{ id: bca, kind: 'bank', name: 'BCA' }, { id: mandiri, kind: 'bank', name: 'Mandiri Utama' }] })
    expect((await account('1.1.02.004')).active).toBe(true)
    expect(await roleAccount('bank_default')).toMatchObject({ name: 'BCA' })
  })

  it('tanpa rekening, peran bank kembali ke akun bank bawaan', async () => {
    await profile(users.owner, { cash_accounts: [] })
    expect(await roleAccount('bank_default')).toMatchObject({ code: '1.1.02.001' })
  })

  it('nama akun modal yang diganti pemilik tidak ditimpa', async () => {
    await as(users.owner, `update coa_accounts set name = 'Modal Pak Budi' where business_id = '${business}' and code = '3.1.01.002'`)
    await profile(users.owner, { legal_form: 'perorangan' })
    expect((await account('3.1.01.002')).name).toBe('Modal Pak Budi')
    expect((await account('3.1.01.003')).name).toBe('Additional Owner Contribution')
  })

  it('outlet beralih ke PPN mengaktifkan PPN keluaran walau bukan PKP', async () => {
    expect((await account('2.1.02.002')).active).toBe(false)
    await as(users.owner, `update charge_settings set tax_type = 'ppn' where outlet_id = '${outlet}'`)
    expect((await account('2.1.02.002')).active).toBe(true)
    expect((await account('1.4.02.001')).active).toBe(false)
    await as(users.owner, `update charge_settings set tax_type = 'pb1' where outlet_id = '${outlet}'`)
  })

  it('kanal baru dari profil: dibuat, mendapat akun piutang aktif; nama yang sudah ada dipakai ulang', async () => {
    const before = (await sys(`select count(*)::int as n from sales_channels where business_id = '${business}'`))[0]!.n as number
    await profile(users.owner, { new_channels: ['Grab Mart', 'maxim', '  '] })
    const channels = await sys(`select c.name, c.logo, a.active, a.code like '1.2.01.%' as receivable
      from sales_channels c join coa_accounts a on a.sales_channel_id = c.id
      where c.business_id = '${business}' and lower(c.name) in ('grab mart', 'maxim') order by c.name`)
    expect(channels).toEqual([
      { name: 'Grab Mart', logo: null, active: true, receivable: true },
      { name: 'Maxim', logo: null, active: true, receivable: true },
    ])
    expect((await sys(`select count(*)::int as n from sales_channels where business_id = '${business}'`))[0]!.n).toBe(before + 1)

    // Daftar channels sesudahnya menyalakan dan mematikan; kanal baru di panggilan yang sama tetap menyala.
    const mart = (await sys(`select id from sales_channels where business_id = '${business}' and name = 'Grab Mart'`))[0]!.id
    await profile(users.owner, { channels: [], new_channels: ['Lalamove Food'] })
    const state = await sys(`select c.name, a.active from sales_channels c join coa_accounts a on a.sales_channel_id = c.id
      where c.business_id = '${business}' and c.name in ('Grab Mart', 'Lalamove Food') order by c.name`)
    expect(state).toEqual([
      { name: 'Grab Mart', active: false },
      { name: 'Lalamove Food', active: true },
    ])
    await profile(users.owner, { channels: [mart] })
    expect((await sys(`select active from coa_accounts where sales_channel_id = '${mart}'`))[0]!.active).toBe(true)

    await expect(profile(users.owner, { new_channels: ['x'.repeat(41)] })).rejects.toThrow(/terlalu panjang/)
  })

  it('hanya pemilik usaha itu atau super admin', async () => {
    for (const user of [users.manager, users.cashier, users.stranger]) {
      await expect(profile(user, { pkp: true })).rejects.toThrow(/pemilik usaha/)
    }
    await expect(as(null, `select set_business_profile('${business}', '{}')`)).rejects.toThrow()
    await expect(profile(users.owner, { legal_form: 'firma' })).rejects.toThrow(/bentuk usaha/)
    await expect(profile(users.owner, { cash_accounts: [{ kind: 'bank', name: ' ' }] })).rejects.toThrow(/nama setiap rekening/)
    const foreign = (await account('1.1.02.001', other)).id
    await expect(profile(users.owner, { cash_accounts: [{ id: foreign, kind: 'bank', name: 'X' }] })).rejects.toThrow(/tidak ditemukan/)
  })
})

describe('Mengubah Bagan Akun', () => {
  it('pemilik menambah akun di kelompok rinci; kode dan jenis dari kelompok', async () => {
    const parent = (await account('6.6.01.000')).id
    const added = await one(users.owner, `insert into coa_accounts (business_id, parent_id, name) values ('${business}', '${parent}', 'Biaya Musik')
      returning code, account_type, normal_balance, is_header, active`)
    expect(added).toEqual({ code: '6.6.01.011', account_type: 'expense', normal_balance: 'debit', is_header: false, active: true })
  })

  it('tidak bisa menambah di kelompok besar atau di akun biasa', async () => {
    const big = (await account('6.6.00.000')).id
    const leaf = (await account('6.6.01.001')).id
    await expect(as(users.owner, `insert into coa_accounts (business_id, parent_id, name) values ('${business}', '${big}', 'X')`)).rejects.toThrow(/rinci/)
    await expect(as(users.owner, `insert into coa_accounts (business_id, parent_id, name) values ('${business}', '${leaf}', 'X')`)).rejects.toThrow(/kelompok/)
  })

  it('kolom selain nama dan status tidak bisa diubah pengguna', async () => {
    await expect(as(users.owner, `update coa_accounts set code = '6.6.01.099' where business_id = '${business}' and code = '6.6.01.011'`)).rejects.toThrow(/permission denied/)
    await expect(as(users.owner, `update coa_accounts set account_type = 'asset' where business_id = '${business}' and code = '6.6.01.011'`)).rejects.toThrow(/permission denied/)
    await expect(as(users.owner, `delete from coa_accounts where business_id = '${business}' and code = '6.6.01.011'`)).rejects.toThrow(/permission denied/)
  })

  it('akun berperan tidak bisa dinonaktifkan; setelah perannya dipindah, bisa', async () => {
    await expect(as(users.owner, `update coa_accounts set active = false where business_id = '${business}' and code = '1.1.01.001'`)).rejects.toThrow(/peran cash_drawer/)
    const petty = (await account('1.1.01.002')).id
    await as(users.owner, `update coa_roles set account_id = '${petty}' where business_id = '${business}' and role = 'cash_drawer'`)
    await as(users.owner, `update coa_accounts set active = false where business_id = '${business}' and code = '1.1.01.001'`)
    expect((await account('1.1.01.001')).active).toBe(false)
  })

  it('peran hanya ke akun aktif berjenis sama', async () => {
    const expense = (await account('6.6.01.009')).id
    const header = (await account('1.1.01.000')).id
    const inactive = (await account('1.1.01.001')).id
    await expect(as(users.owner, `update coa_roles set account_id = '${expense}' where business_id = '${business}' and role = 'cash_drawer'`)).rejects.toThrow(/berjenis asset/)
    await expect(as(users.owner, `update coa_roles set account_id = '${header}' where business_id = '${business}' and role = 'cash_drawer'`)).rejects.toThrow(/bukan kelompok/)
    await expect(as(users.owner, `update coa_roles set account_id = '${inactive}' where business_id = '${business}' and role = 'cash_drawer'`)).rejects.toThrow(/bukan kelompok/)
    await expect(as(users.owner, `update coa_roles set role = 'x' where business_id = '${business}' and role = 'cash_drawer'`)).rejects.toThrow(/permission denied/)
  })

  it('kelompok dengan akun aktif tidak bisa dinonaktifkan', async () => {
    await expect(as(users.owner, `update coa_accounts set active = false where business_id = '${business}' and code = '6.6.01.000'`)).rejects.toThrow(/masih punya akun aktif/)
  })
})

describe('Metode bayar ke akun', () => {
  it('bawaan menurut jenis, lalu bisa dipetakan sendiri ke akun aset', async () => {
    const methods = await sys(`select m.kind::text as kind, a.code from payment_methods m
      join coa_accounts a on a.id = app.payment_method_account(m.id) where m.business_id = '${business}' order by m.kind`)
    expect(Object.fromEntries(methods.map(m => [m.kind, m.code]))).toEqual({
      cash: '1.1.01.002', // peran kas laci dipindah di tes sebelumnya
      qris: '1.2.01.003',
      transfer: '1.1.02.001', // tanpa rekening dari profil, kembali ke akun bank bawaan
      card: '1.2.01.003',
      channel: '1.2.01.002',
    })
    const qris = (await sys(`select id from payment_methods where business_id = '${business}' and kind = 'qris'`))[0]!.id
    const bca = (await account('1.1.02.004')).id
    await profile(users.owner, { cash_accounts: [{ id: bca, kind: 'bank', name: 'BCA' }] })
    const expense = (await account('6.6.01.009')).id
    const map = (account: unknown) =>
      as(users.owner, `insert into payment_method_accounts (business_id, method_id, account_id) values ('${business}', '${qris}', '${account}')`)
    await expect(map(expense)).rejects.toThrow(/kas, bank, e-wallet, atau piutang/)
    // Aset lain seperti persediaan dan akumulasi penyusutan juga bukan tempat uang masuk.
    await expect(map((await account('1.3.04.001')).id)).rejects.toThrow(/kas, bank, e-wallet, atau piutang/)
    await expect(map((await account('1.6.04.002')).id)).rejects.toThrow(/kas, bank, e-wallet, atau piutang/)
    await as(users.owner, `insert into payment_method_accounts (business_id, method_id, account_id) values ('${business}', '${qris}', '${bca}')`)
    expect((await sys(`select a.code from coa_accounts a where a.id = app.payment_method_account('${qris}')`))[0]!.code).toBe('1.1.02.004')
    // Akun yang dipakai metode bayar tidak bisa dinonaktifkan, juga lewat profil.
    await expect(profile(users.owner, { cash_accounts: [] })).rejects.toThrow(/dipakai metode bayar/)
    await as(users.owner, `delete from payment_method_accounts where method_id = '${qris}'`)
  })

  it('metode bayar dari usaha lain atau akun usaha lain ditolak', async () => {
    const qris = (await sys(`select id from payment_methods where business_id = '${business}' and kind = 'qris'`))[0]!.id
    const foreign = (await account('1.1.01.001', other)).id
    await expect(as(users.owner, `insert into payment_method_accounts (business_id, method_id, account_id) values ('${business}', '${qris}', '${foreign}')`)).rejects.toThrow()
  })

  it('service charge mengikuti perlakuan usaha', async () => {
    const code = async () => (await sys(`select a.code from coa_accounts a where a.id = app.coa_account('${business}', 'service_charge')`))[0]!.code
    expect(await code()).toBe('2.1.03.001')
    // Diubah pemilik lewat Profil Keuangan, satu simpan bersama isian lain.
    await profile(users.owner, { service_charge_treatment: 'revenue' })
    expect(await code()).toBe('4.1.02.005')
    expect((await sys(`select service_charge_treatment from businesses where id = '${business}'`))[0]!.service_charge_treatment).toBe('revenue')
    // Isian lain yang ditolak membatalkan seluruh simpan, termasuk pencatatan service.
    await expect(profile(users.owner, { service_charge_treatment: 'payable', legal_form: 'firma' })).rejects.toThrow(/bentuk usaha/)
    expect(await code()).toBe('4.1.02.005')
    await expect(profile(users.owner, { service_charge_treatment: 'tip' })).rejects.toThrow(/service charge/)
    // Profil tanpa kunci ini tidak mengubahnya.
    await profile(users.owner, { pkp: false })
    expect(await code()).toBe('4.1.02.005')
    await expect(profile(users.manager, { service_charge_treatment: 'payable' })).rejects.toThrow(/pemilik usaha/)
    await as(users.owner, `select set_service_charge_treatment('${business}', 'payable')`)
    expect(await code()).toBe('2.1.03.001')
  })
})

describe('Hak baca', () => {
  it('pemilik dan manager membaca; kasir dan usaha lain tidak', async () => {
    const count = async (user: string, table: string) =>
      (await one(user, `select count(*)::int as n from ${table} where business_id = '${business}'`)).n
    for (const table of ['coa_accounts', 'coa_roles', 'payment_method_accounts']) {
      expect(await count(users.cashier, table)).toBe(0)
      expect(await count(users.stranger, table)).toBe(0)
    }
    expect(await count(users.manager, 'coa_accounts')).toBeGreaterThan(257)
    expect(await count(users.owner, 'coa_roles')).toBeGreaterThan(70)
  })

  it('manager tidak bisa mengubah', async () => {
    const changed = await rows(users.manager, `update coa_accounts set name = 'X' where business_id = '${business}' and code = '6.6.01.011' returning id`)
    expect(changed).toEqual([])
  })

  it('template tidak terbaca lewat API', async () => {
    await expect(as(users.owner, 'select * from app.coa_template')).rejects.toThrow(/permission denied/)
  })

  it('salinan template tidak memenuhi jejak audit, perubahan pengguna tercatat', async () => {
    const audits = (await sys(`select count(*)::int as n from audit_log where table_name = 'coa_accounts' and business_id = '${other}'`))[0]!.n
    expect(audits).toBeLessThan(10)
    const mine = (await sys(`select count(*)::int as n from audit_log where table_name = 'coa_accounts' and business_id = '${business}' and actor_id = '${users.owner}'`))[0]!.n
    expect(mine).toBeGreaterThan(0)
  })
})
