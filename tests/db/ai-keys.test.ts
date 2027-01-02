import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createDatabase, id } from './harness'

// Sambungan AI platform: hanya super admin, dan key tidak pernah keluar dari Vault.
let db: Awaited<ReturnType<typeof createDatabase>>['db']
let as: Awaited<ReturnType<typeof createDatabase>>['as']

const users = { admin: id(1), owner: id(2) }
const sys = async (sql: string) => (await db.query<Record<string, unknown>>(sql)).rows
const first = 'sk-uji-pertama-0000000000AAAA'
const second = 'sk-uji-kedua-000000000000BBBB'

const save = (user: string | null, args: { target?: string; provider?: string; label?: string; model?: string; key?: string | null } = {}) =>
  as(
    user,
    `select admin_save_ai_key(${args.target ? `'${args.target}'` : 'null'}, '${args.provider ?? 'anthropic'}', '${args.label ?? 'Claude'}',
      '${args.model ?? 'claude-haiku-5-5'}', 0.1, 0.5, ${args.key === null ? 'null' : `'${args.key ?? first}'`}) as id`,
  ).then(r => r.rows[0]!.id as string)
const list = async () => (await as(users.admin, 'select * from admin_ai_keys()')).rows

beforeAll(async () => {
  ;({ db, as } = await createDatabase())
  await db.exec(`
    insert into auth.users (id, email, email_confirmed_at) values
      ('${users.admin}', 'admin@uji.test', now()), ('${users.owner}', 'pemilik@uji.test', now());
    insert into app.platform_admins values ('${users.admin}');
  `)
}, 60_000)
afterAll(async () => db.close())

describe('sambungan AI', () => {
  it('ditolak untuk selain super admin', async () => {
    await expect(save(users.owner)).rejects.toThrow('Hanya super admin')
    await expect(save(null)).rejects.toThrow('permission denied')
    await expect(as(users.owner, 'select * from admin_ai_keys()')).rejects.toThrow('Hanya super admin')
    await expect(as(users.admin, 'select * from ai_keys')).rejects.toThrow('permission denied')
    await expect(as(users.admin, 'select * from vault.decrypted_secrets')).rejects.toThrow('permission denied')
  })

  it('menyimpan key tanpa pernah mengembalikannya, dan mempertahankannya saat diubah', async () => {
    const key = await save(users.admin)
    const [row] = await list()
    expect(row).toMatchObject({ id: key, last4: 'AAAA', role: null })
    expect(JSON.stringify(row)).not.toContain(first)

    await save(users.admin, { target: key, label: 'Claude Hemat', key: null })
    expect((await list())[0]).toMatchObject({ label: 'Claude Hemat', last4: 'AAAA' })
    await save(users.admin, { target: key, key: second })
    expect((await list())[0]).toMatchObject({ last4: 'BBBB' })
    expect(await sys('select secret from vault.secrets')).toEqual([{ secret: second }])
    // Ganti penyedia harus dengan key baru.
    await expect(save(users.admin, { target: key, provider: 'openai', key: null })).rejects.toThrow('Tempel API key')
  })

  it('hanya satu utama dan satu cadangan; hapus ikut membuang key', async () => {
    const [a] = await list()
    const b = await save(users.admin, { provider: 'gemini', label: 'Gemini', model: 'gemini-uji', key: first })
    await as(users.admin, `select admin_set_ai_role('${a!.id}', 'primary')`)
    await as(users.admin, `select admin_set_ai_role('${b}', 'primary')`)
    expect((await list()).map(r => [r.id, r.role])).toEqual([[b, 'primary'], [a!.id, null]])
    await as(users.admin, `select admin_set_ai_role('${a!.id}', 'backup')`)
    expect((await list()).map(r => r.role)).toEqual(['primary', 'backup'])

    await as(users.admin, `select admin_delete_ai_key('${b}')`)
    expect((await list()).map(r => r.id)).toEqual([a!.id])
    expect(await sys('select count(*)::int as n from vault.secrets')).toEqual([{ n: 1 }])
  })

  it('menolak isian yang salah', async () => {
    await expect(save(users.admin, { model: 'model dengan spasi' })).rejects.toThrow('Nama model')
    await expect(save(users.admin, { key: 'pendek' })).rejects.toThrow('tidak terlihat benar')
    await expect(save(users.admin, { provider: 'lain' })).rejects.toThrow('Pilih penyedia')
    await expect(save(users.admin, { key: null })).rejects.toThrow('Tempel API key')
  })
})
