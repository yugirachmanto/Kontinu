import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createDatabase, id } from './harness'

// Tahap K1: stall per outlet, stall bawaan per kategori, pengecualian per menu, dan stall di tiket dapur.

let db: Awaited<ReturnType<typeof createDatabase>>['db']
let as: Awaited<ReturnType<typeof createDatabase>>['as']

const users = { admin: id(1), owner: id(2), cashier: id(3), otherOwner: id(4) }
let business: string
let outlet: string
let otherOutlet: string
let token: string
let makanan: string
let minuman: string
let nasi: string
let kopi: string
let teh: string

const rows = async (user: string | null, sql: string) => (await as(user, sql)).rows
const one = async (user: string | null, sql: string) => (await rows(user, sql))[0]!
const q = (value: unknown) => `'${JSON.stringify(value).replace(/'/g, "''")}'::jsonb`

type Line = { name: string; station_id?: string; station_name?: string }

let tableNo = 0
async function send(items: unknown[]) {
  // Satu meja baru per kiriman, supaya setiap tes membuka meja sendiri.
  const area = (await one(users.owner, `select id from table_areas where outlet_id = '${outlet}' limit 1`)).id
  const meja = (await one(users.owner, `insert into dining_tables (business_id, outlet_id, area_id, name) values ('${business}', '${outlet}', '${area}', 'S${++tableNo}') returning id`)).id
  const body = {
    id: randomUUID(),
    sent_at: new Date().toISOString(),
    cashier_id: users.cashier,
    table_order: { id: randomUUID(), table_id: meja, opened_at: new Date().toISOString() },
    items,
  }
  return (await one(users.cashier, `select send_to_kitchen('${token}', ${q(body)}) as r`)).r as { items: Line[] }
}

const stationId = async (name: string, at = outlet) => (await one(users.owner, `select id from stations where outlet_id = '${at}' and name = '${name}'`)).id as string

beforeAll(async () => {
  ;({ db, as } = await createDatabase())
  await db.exec(`
    insert into auth.users (id, email, email_confirmed_at) values
      ('${users.admin}', 'admin@uji.test', now()),
      ('${users.owner}', 'pemilik@uji.test', now()),
      ('${users.cashier}', 'kasir@uji.test', now()),
      ('${users.otherOwner}', 'lain@uji.test', now());
    insert into app.platform_admins values ('${users.admin}');
  `)
  business = (await one(users.admin, `select create_business('Usaha Uji', 'Pusat', 'U1', 'Asia/Jakarta', 'pemilik@uji.test') as id`)).id as string
  await as(users.owner, `select accept_invitation('${(await one(users.owner, 'select id from my_invitations()')).id}')`)
  await one(users.admin, `select create_business('Usaha Lain', 'Pusat', 'U2', 'Asia/Jakarta', 'lain@uji.test') as id`)
  await as(users.otherOwner, `select accept_invitation('${(await one(users.otherOwner, 'select id from my_invitations()')).id}')`)
  outlet = (await db.query<{ id: string }>(`select id from outlets where business_id = '${business}'`)).rows[0]!.id
  otherOutlet = (await db.query<{ id: string }>(`select id from outlets where business_id <> '${business}'`)).rows[0]!.id
  await as(users.owner, `select invite_member('${business}', 'kasir@uji.test', 'cashier', array['${outlet}']::uuid[])`)
  await as(users.cashier, `select accept_invitation('${(await one(users.cashier, 'select id from my_invitations()')).id}')`)

  makanan = (await one(users.owner, `insert into menu_categories (business_id, name) values ('${business}', 'Makanan') returning id`)).id as string
  minuman = (await one(users.owner, `insert into menu_categories (business_id, name) values ('${business}', 'Minuman') returning id`)).id as string
  nasi = (await one(users.owner, `insert into menu_items (business_id, category_id, name, price) values ('${business}', '${makanan}', 'Nasi Goreng', 25000) returning id`)).id as string
  kopi = (await one(users.owner, `insert into menu_items (business_id, category_id, name, price) values ('${business}', '${minuman}', 'Kopi', 15000) returning id`)).id as string
  teh = (await one(users.owner, `insert into menu_items (business_id, category_id, name, price) values ('${business}', '${minuman}', 'Es Teh', 10000) returning id`)).id as string

  const device = (await one(users.owner, `select add_device('${outlet}', '') as id`)).id as string
  const code = (await db.query<{ code: string }>(`select code from device_pair_codes where device_id = '${device}'`)).rows[0]!.code
  token = ((await one(users.owner, `select claim_device('${code}') as r`)).r as { token: string }).token
  await one(users.cashier, `select open_shift('${token}', jsonb_build_object('id', gen_random_uuid(), 'opening_cash', 0)) as r`)
}, 60_000)

afterAll(() => db.close())

describe('stall', () => {
  it('outlet baru otomatis punya stall Dapur', async () => {
    expect(await rows(users.owner, `select name, position, active from stations where outlet_id = '${outlet}'`)).toEqual([
      { name: 'Dapur', position: 1, active: true },
    ])
  })

  it('tanpa pengaturan: semua item ke stall pertama, dicatat di tiket', async () => {
    const dapur = await stationId('Dapur')
    const r = await send([
      { menu_item_id: nasi, qty: 1 },
      { menu_item_id: kopi, qty: 1 },
    ])
    expect(r.items.map(l => [l.name, l.station_id, l.station_name])).toEqual([
      ['Nasi Goreng', dapur, 'Dapur'],
      ['Kopi', dapur, 'Dapur'],
    ])
  })

  it('stall per kategori dan pengecualian per menu', async () => {
    await as(users.owner, `insert into stations (business_id, outlet_id, name, position) values ('${business}', '${outlet}', 'Bar', 2)`)
    await as(users.owner, `insert into stations (business_id, outlet_id, name, position) values ('${business}', '${outlet}', 'Teh', 3)`)
    const [dapur, bar, tehStall] = [await stationId('Dapur'), await stationId('Bar'), await stationId('Teh')]
    await as(users.owner, `insert into outlet_category_stations (business_id, outlet_id, category_id, station_id) values ('${business}', '${outlet}', '${minuman}', '${bar}')`)
    await as(users.owner, `insert into outlet_menu_items (business_id, outlet_id, menu_item_id, station_id) values ('${business}', '${outlet}', '${teh}', '${tehStall}')`)
    const r = await send([
      { menu_item_id: nasi, qty: 1 },
      { menu_item_id: kopi, qty: 2 },
      { menu_item_id: teh, qty: 1 },
    ])
    expect(r.items.map(l => [l.name, l.station_id])).toEqual([
      ['Nasi Goreng', dapur],
      ['Kopi', bar],
      ['Es Teh', tehStall],
    ])
    // Tiket yang tersimpan tetap memakai stall lama walau pengaturan berubah.
    await as(users.owner, `update outlet_menu_items set station_id = null where outlet_id = '${outlet}' and menu_item_id = '${teh}'`)
    const saved = (await rows(users.owner, `select x->>'name' as name, x->>'station_name' as stall from kitchen_tickets k, jsonb_array_elements(k.items) x where x->>'menu_item_id' = '${teh}'`))
    expect(saved).toEqual([{ name: 'Es Teh', stall: 'Teh' }])
  })

  it('stall nonaktif dilewati; stall yang dipakai kategori aktif tidak bisa dinonaktifkan', async () => {
    const [bar, tehStall] = [await stationId('Bar'), await stationId('Teh')]
    await expect(as(users.owner, `update stations set active = false where id = '${bar}'`)).rejects.toThrow(/masih dipakai kategori aktif/)
    await as(users.owner, `insert into outlet_menu_items (business_id, outlet_id, menu_item_id, station_id) values ('${business}', '${outlet}', '${kopi}', '${tehStall}')`)
    await as(users.owner, `update stations set active = false where id = '${tehStall}'`)
    const r = await send([{ menu_item_id: kopi, qty: 1 }])
    // Pengecualian ke stall nonaktif: ikut stall kategori.
    expect(r.items[0]!.station_name).toBe('Bar')
  })

  it('outlet harus punya minimal satu stall aktif', async () => {
    await as(users.owner, `delete from outlet_category_stations where outlet_id = '${outlet}'`)
    await as(users.owner, `update stations set active = false where outlet_id = '${outlet}' and name = 'Bar'`)
    await expect(as(users.owner, `update stations set active = false where outlet_id = '${outlet}' and name = 'Dapur'`)).rejects.toThrow(
      /minimal satu stall aktif/,
    )
  })

  it('nama stall unik per outlet', async () => {
    await expect(as(users.owner, `insert into stations (business_id, outlet_id, name) values ('${business}', '${outlet}', ' dapur ')`)).rejects.toThrow(
      /duplicate key|unique/,
    )
  })

  it('hak akses: kasir membaca tetapi tidak mengubah; usaha lain tidak melihat atau menulis', async () => {
    expect((await rows(users.cashier, `select name from stations where outlet_id = '${outlet}' order by position`)).length).toBe(3)
    await expect(as(users.cashier, `insert into stations (business_id, outlet_id, name) values ('${business}', '${outlet}', 'Kasir')`)).rejects.toThrow(
      /row-level security/,
    )
    expect(await rows(users.cashier, `update stations set name = 'X' where outlet_id = '${outlet}' returning id`)).toEqual([])
    expect(await rows(users.otherOwner, `select id from stations where outlet_id = '${outlet}'`)).toEqual([])
    expect(await rows(users.otherOwner, `select category_id from outlet_category_stations`)).toEqual([])
    await expect(
      as(users.otherOwner, `insert into stations (business_id, outlet_id, name) values ('${business}', '${outlet}', 'Sisipan')`),
    ).rejects.toThrow(/row-level security/)
    // Stall outlet lain tidak bisa dipakai di outlet ini.
    const foreign = (await one(users.otherOwner, `select id from stations where outlet_id = '${otherOutlet}'`)).id
    await expect(
      as(users.owner, `insert into outlet_category_stations (business_id, outlet_id, category_id, station_id) values ('${business}', '${outlet}', '${makanan}', '${foreign}')`),
    ).rejects.toThrow(/foreign key/)
    await expect(as(users.owner, `delete from stations where outlet_id = '${outlet}'`)).rejects.toThrow(/permission denied/)
  })

  it('perubahan stall tercatat di audit', async () => {
    const n = (await db.query<{ n: number }>(`select count(*)::int as n from audit_log where table_name in ('stations', 'outlet_category_stations') and actor_id = '${users.owner}'`)).rows[0]!.n
    expect(n).toBeGreaterThan(0)
  })
})
