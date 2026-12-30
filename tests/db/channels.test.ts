import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createDatabase, id } from './harness'

let db: Awaited<ReturnType<typeof createDatabase>>['db']
let as: Awaited<ReturnType<typeof createDatabase>>['as']

const users = { admin: id(1), owner: id(2), manager: id(3), cashier: id(4), otherOwner: id(5) }
let business: string
let otherBusiness: string
let outlet: string
let outlet2: string
let item: string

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

const channel = async (logo: string, target = business) =>
  (await db.query<{ id: string }>(`select id from sales_channels where business_id = '${target}' and logo = '${logo}'`)).rows[0]!.id

const enable = async (user: string, outletId: string, channelId: string) =>
  as(user, `insert into outlet_sales_channels (business_id, outlet_id, channel_id) values ('${business}', '${outletId}', '${channelId}')`)

beforeAll(async () => {
  ;({ db, as } = await createDatabase())
  await db.exec(`
    insert into auth.users (id, email, email_confirmed_at) values
      ('${users.admin}', 'admin@uji.test', now()),
      ('${users.owner}', 'pemilik@uji.test', now()),
      ('${users.manager}', 'manager@uji.test', now()),
      ('${users.cashier}', 'kasir@uji.test', now()),
      ('${users.otherOwner}', 'lain@uji.test', now());
    insert into app.platform_admins values ('${users.admin}');
  `)
  business = await createBusiness('Usaha Uji', 'U1', 'pemilik@uji.test')
  otherBusiness = await createBusiness('Usaha Lain', 'L1', 'lain@uji.test')
  await accept(users.owner)
  await accept(users.otherOwner)
  outlet = (await db.query<{ id: string }>(`select id from outlets where business_id = '${business}'`)).rows[0]!.id
  outlet2 = (await db.query<{ id: string }>(`insert into outlets (business_id, code, name) values ('${business}', 'U2', 'Dua') returning id`)).rows[0]!.id as string
  await join(users.manager, 'manager@uji.test', 'manager', [outlet])
  await join(users.cashier, 'kasir@uji.test', 'cashier', [outlet])
  const category = (await one(users.owner, `insert into menu_categories (business_id, name) values ('${business}', 'Makanan') returning id`)).id
  item = (await one(users.owner, `insert into menu_items (business_id, category_id, name, price)
    values ('${business}', '${category}', 'Nasi goreng', 20000) returning id`)).id as string
}, 60_000)

afterAll(() => db.close())

describe('kanal bawaan', () => {
  it('usaha baru punya GoFood, GrabFood, ShopeeFood tanpa kenaikan, belum aktif di outlet mana pun', async () => {
    expect(await rows(users.owner, `select name, logo, markup_bps, rounding_step from sales_channels order by name`)).toEqual([
      { name: 'GoFood', logo: 'gofood', markup_bps: 0, rounding_step: 1 },
      { name: 'GrabFood', logo: 'grabfood', markup_bps: 0, rounding_step: 1 },
      { name: 'ShopeeFood', logo: 'shopeefood', markup_bps: 0, rounding_step: 1 },
    ])
    expect(await rows(users.owner, 'select 1 from outlet_sales_channels')).toEqual([])
  })

  it('klien tidak bisa memilih logo bawaan untuk kanal sendiri', async () => {
    await expect(as(users.owner, `insert into sales_channels (business_id, name, logo) values ('${business}', 'Palsu', 'gofood')`))
      .rejects.toThrow(/permission denied/)
  })
})

describe('izin ubah menu dan harga', () => {
  it('manager menambah kanal dan mengatur kenaikan; kasir tidak bisa', async () => {
    await as(users.manager, `insert into sales_channels (business_id, name, markup_bps, rounding_step)
      values ('${business}', 'Maxim Food', 2000, 500)`)
    await expect(as(users.cashier, `insert into sales_channels (business_id, name) values ('${business}', 'Kasir Food')`))
      .rejects.toThrow(/row-level security/)
    expect((await as(users.cashier, `update sales_channels set markup_bps = 1`)).affectedRows).toBe(0)
  })

  it('nama kanal tidak boleh kembar; pembulatan dan kenaikan dibatasi', async () => {
    await expect(as(users.owner, `insert into sales_channels (business_id, name) values ('${business}', ' gofood ')`)).rejects.toThrow(/duplicate key/)
    await expect(as(users.owner, `update sales_channels set rounding_step = 250 where name = 'GoFood'`)).rejects.toThrow(/check constraint/)
    await expect(as(users.owner, `update sales_channels set markup_bps = 10001 where name = 'GoFood'`)).rejects.toThrow(/check constraint/)
  })

  it('manager mengaktifkan kanal hanya di outletnya', async () => {
    const go = await channel('gofood')
    await enable(users.manager, outlet, go)
    await expect(enable(users.manager, outlet2, go)).rejects.toThrow(/row-level security/)
    await enable(users.owner, outlet2, go)
    expect(await rows(users.cashier, 'select outlet_id from outlet_sales_channels')).toEqual([{ outlet_id: outlet }])
  })

  it('kanal usaha lain tidak bisa diaktifkan di outlet usaha ini', async () => {
    await expect(enable(users.owner, outlet, await channel('grabfood', otherBusiness))).rejects.toThrow(/foreign key/)
  })
})

describe('harga khusus', () => {
  it('harga khusus positif per menu per kanal', async () => {
    const go = await channel('gofood')
    await as(users.manager, `insert into channel_item_prices (business_id, channel_id, menu_item_id, price)
      values ('${business}', '${go}', '${item}', 25000)`)
    await expect(as(users.manager, `update channel_item_prices set price = 0 where channel_id = '${go}'`)).rejects.toThrow(/check constraint/)
    await expect(as(users.cashier, `insert into channel_item_prices (business_id, channel_id, menu_item_id, price)
      values ('${business}', '${await channel('grabfood')}', '${item}', 1000)`)).rejects.toThrow(/row-level security/)
  })
})

describe('hapus kanal', () => {
  it('kanal yang masih aktif di outlet tidak bisa dihapus', async () => {
    await expect(as(users.owner, `delete from sales_channels where logo = 'gofood'`)).rejects.toThrow(/masih aktif di outlet/)
  })

  it('setelah dinonaktifkan di semua outlet, kanal terhapus beserta harga khususnya', async () => {
    const go = await channel('gofood')
    await as(users.owner, `delete from outlet_sales_channels where channel_id = '${go}'`)
    expect((await as(users.owner, `delete from sales_channels where id = '${go}'`)).affectedRows).toBe(1)
    expect(await rows(users.owner, `select 1 from channel_item_prices where channel_id = '${go}'`)).toEqual([])
  })

  it('perubahan tercatat di audit', async () => {
    const log = await rows(users.owner, `select distinct table_name from audit_log
      where table_name in ('sales_channels', 'outlet_sales_channels', 'channel_item_prices') order by table_name`)
    expect(log.map(r => r.table_name)).toEqual(['channel_item_prices', 'outlet_sales_channels', 'sales_channels'])
  })
})

describe('langganan', () => {
  it('berakhir: terbaca, perubahan ditolak', async () => {
    await db.exec(`update subscriptions set active_until = current_date - 2 where business_id = '${business}'`)
    await expect(as(users.owner, `insert into sales_channels (business_id, name) values ('${business}', 'Telat')`)).rejects.toThrow(/row-level security/)
    expect((await rows(users.cashier, 'select 1 from sales_channels')).length).toBe(3)
  })
})
