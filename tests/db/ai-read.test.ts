import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createDatabase, id } from './harness'

// Baca invoice dengan AI: izin, batas harian, dan pencatatan pemakaian.
let db: Awaited<ReturnType<typeof createDatabase>>['db']
let as: Awaited<ReturnType<typeof createDatabase>>['as']

const users = { admin: id(1), owner: id(2), cashier: id(3), other: id(4) }
let business: string
let outlet: string
let path: string

const sys = async (sql: string) => (await db.query<Record<string, unknown>>(sql)).rows
const one = async (user: string | null, sql: string) => (await as(user, sql)).rows[0]!
const service = async (sql: string) => {
  await db.exec('set role service_role')
  try {
    return (await db.query<Record<string, unknown>>(sql)).rows
  } finally {
    await db.exec('reset role')
  }
}
const start = (user: string | null, file = path) => one(user, `select start_invoice_read('${outlet}', '${file}') as id`).then(r => r.id as string)

beforeAll(async () => {
  ;({ db, as } = await createDatabase())
  await db.exec(`
    insert into auth.users (id, email, email_confirmed_at) values
      ('${users.admin}', 'admin@uji.test', now()), ('${users.owner}', 'pemilik@uji.test', now()),
      ('${users.cashier}', 'kasir@uji.test', now()), ('${users.other}', 'lain@uji.test', now());
    insert into app.platform_admins values ('${users.admin}');
  `)
  business = (await one(users.admin, `select create_business('Usaha Uji', 'Pusat', 'U1', 'Asia/Jakarta', 'pemilik@uji.test') as id`)).id as string
  await as(users.owner, `select accept_invitation('${(await one(users.owner, 'select id from my_invitations()')).id}')`)
  await as(users.admin, `select admin_set_product('${business}', 'purchasing_inventory', true, null)`)
  outlet = (await sys(`select id from outlets where business_id = '${business}'`))[0]!.id as string
  await as(users.owner, `select invite_member('${business}', 'kasir@uji.test', 'cashier', array['${outlet}']::uuid[])`)
  await as(users.cashier, `select accept_invitation('${(await one(users.cashier, 'select id from my_invitations()')).id}')`)
  path = `${business}/${outlet}/inv/uji-invoice-0001.jpg`
  await as(users.owner, `insert into storage.objects (bucket_id, name) values ('purchase-docs', '${path}')`)
}, 60_000)
afterAll(async () => db.close())

describe('baca invoice', () => {
  it('tersedia hanya bila model utama OpenAI sudah ada', async () => {
    const available = () => one(users.owner, 'select ai_read_available() as a').then(r => r.a)
    expect(await available()).toBe(false)
    const key = (await one(users.admin, `select admin_save_ai_key(null, 'openai', 'OpenAI', 'gpt-uji', 1, 5, 'sk-uji-000000000000000000WXYZ') as id`)).id
    await as(users.admin, `select admin_set_ai_role('${key}', 'primary')`)
    expect(await available()).toBe(true)
  })

  it('menolak tanpa izin dan berkas yang tidak ada', async () => {
    await expect(start(users.cashier)).rejects.toThrow('tidak punya izin')
    await expect(start(users.other)).rejects.toThrow('tidak punya izin')
    await expect(start(null)).rejects.toThrow('permission denied')
    await expect(start(users.owner, `${business}/${outlet}/inv/tidak-ada-0001.jpg`)).rejects.toThrow('Unggah foto')
  })

  it('key dan penutup catatan hanya untuk server', async () => {
    for (const user of [users.owner, users.admin]) {
      await expect(as(user, 'select * from ai_keys_for_read()')).rejects.toThrow('permission denied')
      await expect(as(user, `select finish_invoice_read('${id(9)}', '${id(9)}', 1, 1, true, null)`)).rejects.toThrow('permission denied')
      await expect(as(user, 'select * from ai_usage')).rejects.toThrow('permission denied')
    }
  })

  it('mencatat token dan biaya sekali saja', async () => {
    const usage = await start(users.owner)
    const [key] = await service('select * from ai_keys_for_read()')
    expect(key).toMatchObject({ provider: 'openai', model: 'gpt-uji', secret: 'sk-uji-000000000000000000WXYZ' })
    await service(`select finish_invoice_read('${usage}', '${key!.key_id}', 3000, 1000, true, null)`)
    await service(`select finish_invoice_read('${usage}', '${key!.key_id}', 9, 9, false, 'ulang')`)
    const [row] = await sys(`select * from ai_usage where id = '${usage}'`)
    expect(row).toMatchObject({ status: 'ok', model: 'gpt-uji', tokens_in: 3000, tokens_out: 1000 })
    expect(Number(row!.cost_usd)).toBe(0.008)
  })

  it('membatasi 50 kali sehari per usaha', async () => {
    await db.exec(`insert into ai_usage (business_id, outlet_id, user_id, file_path)
      select '${business}', '${outlet}', '${users.owner}', 'x' from generate_series(1, 49)`)
    await expect(start(users.owner)).rejects.toThrow('Batas baca otomatis')
  })
})
