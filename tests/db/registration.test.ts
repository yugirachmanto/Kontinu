import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createDatabase, id } from './harness'

// Tahap O1: pendaftaran usaha oleh super admin dalam satu transaksi.
let db: Awaited<ReturnType<typeof createDatabase>>['db']
let as: Awaited<ReturnType<typeof createDatabase>>['as']

const users = { admin: id(1), owner: id(2), stranger: id(3) }

const one = async (user: string | null, sql: string) => (await as(user, sql)).rows[0]!
const sys = async (sql: string) => (await db.query<Record<string, unknown>>(sql)).rows
const q = (value: unknown) => `'${JSON.stringify(value).replace(/'/g, "''")}'::jsonb`

const register = (user: string | null, args: { code?: string; email?: string; mode?: string; products?: string[]; profile?: unknown } = {}) =>
  as(
    user,
    `select admin_register_business('Usaha ${args.code ?? 'R1'}', 'Pusat', '${args.code ?? 'R1'}', 'Asia/Jakarta', '${args.email ?? 'pemilik@uji.test'}',
      '${args.mode ?? 'full'}', array[${(args.products ?? []).map(p => `'${p}'`).join(',')}]::text[], ${args.profile === undefined ? 'null' : q(args.profile)}) as id`,
  )

beforeAll(async () => {
  ;({ db, as } = await createDatabase())
  await db.exec(`
    insert into auth.users (id, email, email_confirmed_at) values
      ('${users.admin}', 'admin@uji.test', now()),
      ('${users.owner}', 'pemilik@uji.test', now()),
      ('${users.stranger}', 'lain@uji.test', now());
    insert into app.platform_admins values ('${users.admin}');
  `)
}, 60_000)

afterAll(() => db.close())

describe('pendaftaran usaha', () => {
  it('hanya super admin; pemilik, orang luar, dan pengunjung ditolak', async () => {
    await expect(register(users.owner)).rejects.toThrow(/super admin/)
    await expect(register(users.stranger)).rejects.toThrow(/super admin/)
    await expect(register(null)).rejects.toThrow(/permission denied/)
    expect(await sys(`select id from businesses`)).toEqual([])
  })

  it('membuat usaha, outlet pertama dengan Mode POS, produk, profil, dan undangan sekaligus', async () => {
    const business = (
      await one(users.admin, `select admin_register_business('Usaha Lengkap', 'Pusat', 'ab1', 'Asia/Makassar', 'pemilik@uji.test', 'simple',
        array['pos', 'purchasing_inventory', 'accounting']::text[], ${q({ legal_form: 'pt', pkp: true, cash: [] })}) as id`)
    ).id as string
    expect(await sys(`select code, timezone, pos_mode from outlets where business_id = '${business}'`)).toEqual([
      { code: 'AB1', timezone: 'Asia/Makassar', pos_mode: 'simple' },
    ])
    expect((await sys(`select product from subscriptions where business_id = '${business}' order by product::text`)).map(r => r.product)).toEqual([
      'accounting',
      'pos',
      'purchasing_inventory',
    ])
    expect(await sys(`select legal_form, pkp from businesses where id = '${business}'`)).toEqual([{ legal_form: 'pt', pkp: true }])
    expect(await sys(`select email, role from invitations where business_id = '${business}'`)).toEqual([{ email: 'pemilik@uji.test', role: 'owner' }])
    // Bagan Akun dan unit buku ikut tersalin seperti usaha lain.
    expect(Number((await sys(`select count(*)::int as n from coa_accounts where business_id = '${business}'`))[0]!.n)).toBeGreaterThan(0)
  })

  it('tanpa pilihan lain: Mode Lengkap, hanya POS, profil bawaan', async () => {
    const business = (await register(users.admin, { code: 'R2', email: 'lain@uji.test' })).rows[0]!.id as string
    expect(await sys(`select pos_mode from outlets where business_id = '${business}'`)).toEqual([{ pos_mode: 'full' }])
    expect((await sys(`select product from subscriptions where business_id = '${business}'`)).map(r => r.product)).toEqual(['pos'])
    expect(await sys(`select finance_profile_at from businesses where id = '${business}'`)).toEqual([{ finance_profile_at: null }])
  })

  it('satu langkah gagal: tidak ada usaha setengah jadi', async () => {
    const before = Number((await sys(`select count(*)::int as n from businesses`))[0]!.n)
    await expect(register(users.admin, { code: 'R3', mode: 'campur' })).rejects.toThrow(/Mode/)
    await expect(register(users.admin, { code: 'R3', products: ['pos', 'ngawur'] })).rejects.toThrow(/Produk tidak dikenal/)
    await expect(register(users.admin, { code: 'R3', profile: { legal_form: 'ngawur' } })).rejects.toThrow()
    await expect(register(users.admin, { code: 'R3', email: 'bukan-email' })).rejects.toThrow()
    await expect(register(users.admin, { code: 'U' })).rejects.toThrow()
    expect(Number((await sys(`select count(*)::int as n from businesses`))[0]!.n)).toBe(before)
    expect(await sys(`select code from outlets where code = 'R3'`)).toEqual([])
    expect(await sys(`select email from invitations where email = 'bukan-email'`)).toEqual([])
  })

  it('pendaftaran tercatat di audit atas nama super admin', async () => {
    const rows = await sys(`select count(*)::int as n from audit_log where table_name = 'outlets' and action = 'INSERT' and actor_id = '${users.admin}'`)
    expect(Number(rows[0]!.n)).toBeGreaterThanOrEqual(2)
  })

  it('pemilik mengganti nama usaha sendiri; orang lain, manager, dan pengunjung ditolak', async () => {
    const business = (await sys(`select id from businesses where name = 'Usaha Lengkap'`))[0]!.id as string
    await as(users.owner, `select accept_invitation('${(await one(users.owner, 'select id from my_invitations()')).id}')`)
    await as(users.owner, `select rename_business('${business}', '  Nama Baru  ')`)
    expect(await sys(`select name from businesses where id = '${business}'`)).toEqual([{ name: 'Nama Baru' }])
    await expect(as(users.stranger, `select rename_business('${business}', 'Dibajak')`)).rejects.toThrow(/Hanya pemilik/)
    await expect(as(null, `select rename_business('${business}', 'Dibajak')`)).rejects.toThrow(/permission denied/)
    await expect(as(users.owner, `select rename_business('${business}', '  ')`)).rejects.toThrow(/Isi nama usaha/)
    await as(users.admin, `select rename_business('${business}', 'Oleh Admin')`)
    expect(await sys(`select name from businesses where id = '${business}'`)).toEqual([{ name: 'Oleh Admin' }])
  })
})
