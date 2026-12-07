import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createDatabase, id } from './harness'

let db: Awaited<ReturnType<typeof createDatabase>>['db']
let as: Awaited<ReturnType<typeof createDatabase>>['as']

const users = {
  admin: id(1), owner: id(2), cashier: id(3), outsider: id(4), unconfirmed: id(5), otherOwner: id(6),
}
let business: string
let outlet: string
let otherBusiness: string
let otherOutlet: string

const rows = async (user: string | null, sql: string) => (await as(user, sql)).rows

async function createBusiness(name: string, code: string, ownerEmail: string) {
  const [row] = await rows(users.admin, `select create_business('${name}', 'Pusat', '${code}', 'Asia/Jakarta', '${ownerEmail}') as id`)
  return row!.id as string
}

async function accept(user: string) {
  const [invitation] = await rows(user, 'select id from my_invitations()')
  await as(user, `select accept_invitation('${invitation!.id}')`)
}

const invite = (user: string, email: string, role: string, outlets: string[], target = business) =>
  as(user, `select invite_member('${target}', '${email}', '${role}', array[${outlets.map(o => `'${o}'`).join(',')}]::uuid[]) as id`)

beforeAll(async () => {
  ;({ db, as } = await createDatabase())
  await db.exec(`
    insert into auth.users (id, email, email_confirmed_at) values
      ('${users.admin}', 'admin@uji.test', now()),
      ('${users.owner}', 'Owner@uji.test', now()),
      ('${users.cashier}', 'kasir@uji.test', now()),
      ('${users.outsider}', 'luar@uji.test', now()),
      ('${users.unconfirmed}', 'belum@uji.test', null),
      ('${users.otherOwner}', 'lain@uji.test', now());
    insert into app.platform_admins values ('${users.admin}');
  `)
  business = await createBusiness('Usaha Uji', 'u1', ' OWNER@uji.test ')
  otherBusiness = await createBusiness('Usaha Lain', 'L1', 'lain@uji.test')
  await accept(users.owner)
  await accept(users.otherOwner)
  outlet = (await db.query<{ id: string }>(`select id from outlets where business_id = '${business}'`)).rows[0]!.id
  otherOutlet = (await db.query<{ id: string }>(`select id from outlets where business_id = '${otherBusiness}'`)).rows[0]!.id
}, 60_000)

afterAll(() => db.close())

describe('pembuatan usaha', () => {
  it('membuat profil otomatis untuk akun baru', async () => {
    expect((await db.query('select count(*)::int as n from profiles')).rows).toEqual([{ n: 6 }])
  })

  it('pemilik mendapat outlet dan langganan POS setelah menerima undangan', async () => {
    expect(await rows(users.owner, 'select name from businesses')).toEqual([{ name: 'Usaha Uji' }])
    expect(await rows(users.owner, 'select code from outlets')).toEqual([{ code: 'U1' }])
    expect(await rows(users.owner, 'select product from subscriptions')).toEqual([{ product: 'pos' }])
  })

  it('hanya super admin yang bisa membuat usaha', async () => {
    for (const user of [users.owner, users.outsider]) {
      await expect(createBusinessAs(user)).rejects.toThrow(/super admin/)
    }
    await expect(createBusinessAs(null)).rejects.toThrow(/permission denied/)
  })

  const createBusinessAs = (user: string | null) =>
    as(user, `select create_business('x', 'x', 'XX', 'Asia/Jakarta', 'x@uji.test')`)

  it('pengguna tidak bisa membaca atau menambah super admin', async () => {
    await expect(as(users.owner, 'select * from app.platform_admins')).rejects.toThrow(/permission denied/)
    await expect(as(users.owner, `insert into app.platform_admins values ('${users.owner}')`)).rejects.toThrow(/permission denied/)
  })

  it('fungsi internal tidak bisa dipanggil pengguna', async () => {
    await expect(
      as(users.outsider, `select app.open_invitation('${business}', 'luar@uji.test', 'owner', '{}')`),
    ).rejects.toThrow(/permission denied/)
  })
})

describe('undangan', () => {
  it('hanya pemilik usaha itu yang bisa mengundang', async () => {
    for (const user of [users.outsider, users.otherOwner]) {
      await expect(invite(user, 'luar@uji.test', 'owner', [])).rejects.toThrow(/Hanya pemilik/)
    }
  })

  it('menolak outlet milik usaha lain dan peran tanpa outlet', async () => {
    await expect(invite(users.owner, 'kasir@uji.test', 'cashier', [otherOutlet])).rejects.toThrow(/Outlet tidak ditemukan/)
    await expect(invite(users.owner, 'kasir@uji.test', 'cashier', [])).rejects.toThrow(/minimal satu outlet/)
  })

  it('orang lain tidak bisa melihat atau menerima undangan yang bukan untuknya', async () => {
    const [created] = (await invite(users.owner, 'kasir@uji.test', 'cashier', [outlet])).rows
    expect(await rows(users.outsider, 'select * from my_invitations()')).toEqual([])
    expect(await rows(users.outsider, 'select * from invitations')).toEqual([])
    await expect(as(users.outsider, `select accept_invitation('${created!.id}')`)).rejects.toThrow(/tidak berlaku/)

    await accept(users.cashier)
    expect(await rows(users.cashier, 'select code from outlets')).toEqual([{ code: 'U1' }])
    await expect(as(users.cashier, `select accept_invitation('${created!.id}')`)).rejects.toThrow(/tidak berlaku/)
  })

  it('anggota aktif tidak bisa diundang ulang', async () => {
    await expect(invite(users.owner, 'kasir@uji.test', 'owner', [])).rejects.toThrow(/sudah menjadi anggota/)
  })

  it('kasir tidak bisa mengundang', async () => {
    await expect(invite(users.cashier, 'luar@uji.test', 'cashier', [outlet])).rejects.toThrow(/Hanya pemilik/)
  })

  it('email yang belum dikonfirmasi tidak bisa menerima', async () => {
    const [created] = (await invite(users.owner, 'belum@uji.test', 'waiter', [outlet])).rows
    expect(await rows(users.unconfirmed, 'select * from my_invitations()')).toEqual([])
    await expect(as(users.unconfirmed, `select accept_invitation('${created!.id}')`)).rejects.toThrow(/tidak berlaku/)
  })

  it.each([
    ['kedaluwarsa', `expires_at = now() - interval '1 minute'`],
    ['dicabut', 'revoked_at = now()'],
  ])('undangan %s tidak berlaku', async (_, change) => {
    const [created] = (await invite(users.owner, 'luar@uji.test', 'waiter', [outlet])).rows
    await db.exec(`update invitations set ${change} where id = '${created!.id}'`)
    await expect(as(users.outsider, `select accept_invitation('${created!.id}')`)).rejects.toThrow(/tidak berlaku/)
  })

  it('pemilik usaha lain tidak bisa mencabut undangan', async () => {
    const [created] = (await invite(users.owner, 'luar@uji.test', 'waiter', [outlet])).rows
    await expect(as(users.otherOwner, `select revoke_invitation('${created!.id}')`)).rejects.toThrow(/tidak ditemukan/)
    await as(users.owner, `select revoke_invitation('${created!.id}')`)
  })
})

describe('anggota', () => {
  const setActive = (user: string, member: string, active: boolean) =>
    as(user, `select set_member_active('${business}', '${member}', ${active})`)

  it('pemilik terakhir tidak bisa dinonaktifkan', async () => {
    await expect(setActive(users.owner, users.owner, false)).rejects.toThrow(/minimal satu pemilik/)
  })

  it('hanya pemilik yang bisa menonaktifkan anggota, dan aksesnya hilang', async () => {
    await expect(setActive(users.cashier, users.owner, false)).rejects.toThrow(/Hanya pemilik/)
    await expect(setActive(users.otherOwner, users.cashier, false)).rejects.toThrow(/Hanya pemilik/)
    await setActive(users.owner, users.cashier, false)
    expect(await rows(users.cashier, 'select * from businesses')).toEqual([])
  })
})

describe('langganan', () => {
  const addTable = (name: string) =>
    as(users.owner, `insert into dining_tables (business_id, outlet_id, area_id, name)
      select '${business}', '${outlet}', id, '${name}' from table_areas where outlet_id = '${outlet}' and name = 'Indoor'`)
  const addItem = (name: string) =>
    as(users.owner, `insert into menu_items (business_id, category_id, name, price)
      select '${business}', id, '${name}', 5000 from menu_categories where business_id = '${business}'`)

  it('berakhir: data tetap terbaca, perubahan ditolak', async () => {
    await addTable('1')
    await as(users.owner, `insert into menu_categories (business_id, name) values ('${business}', 'Minuman')`)
    await addItem('Teh')
    await db.exec(`update subscriptions set active_until = current_date - 2 where business_id = '${business}'`)

    await expect(addTable('2')).rejects.toThrow(/row-level security/)
    await expect(addItem('Kopi')).rejects.toThrow(/row-level security/)
    expect((await as(users.owner, `update dining_tables set name = 'x'`)).affectedRows).toBe(0)
    expect(await rows(users.owner, 'select name from dining_tables')).toEqual([{ name: '1' }])
    expect(await rows(users.owner, 'select name from menu_items')).toEqual([{ name: 'Teh' }])
  })
})
