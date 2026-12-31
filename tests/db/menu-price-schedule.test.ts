import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createDatabase, id } from './harness'

let db: Awaited<ReturnType<typeof createDatabase>>['db']
let as: Awaited<ReturnType<typeof createDatabase>>['as']

const users = { admin: id(1), owner: id(2), manager: id(3), cashier: id(4), otherOwner: id(5) }
let business: string
let otherBusiness: string
let outlet: string
let outlet2: string
let token: string
let teh: string
let kopi: string
let gofood: string
let cash: string
let seq = 0

const rows = async (user: string | null, sql: string) => (await as(user, sql)).rows
const one = async (user: string | null, sql: string) => (await rows(user, sql))[0]!
const sys = async (sql: string) => (await db.query<Record<string, unknown>>(sql)).rows
const q = (value: unknown) => `'${JSON.stringify(value).replace(/'/g, "''")}'::jsonb`
/** Tanggal Jakarta (zona yang dipakai app.today()) digeser offset hari, sebagai literal. */
const day = (offset: number) => {
  const base = new Date(`${new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Jakarta' })}T00:00:00Z`)
  base.setUTCDate(base.getUTCDate() + offset)
  return `date '${base.toISOString().slice(0, 10)}'`
}

const setPrice = (user: string, item: string, level: string, price: number | null, offset: number, scope: { outlet?: string; channel?: string } = {}) =>
  as(
    user,
    `select set_menu_price('${business}', '${item}', '${level}', ${scope.outlet ? `'${scope.outlet}'` : 'null'}, ${scope.channel ? `'${scope.channel}'` : 'null'}, ${price ?? 'null'}, ${day(offset)}) as id`,
  )

async function sell(item: string, expected: number, extra: Record<string, unknown> = {}) {
  const body = {
    id: randomUUID(),
    order_type: 'dine_in',
    ordered_at: new Date().toISOString(),
    receipt_seq: ++seq,
    items: [{ menu_item_id: item, qty: 1 }],
    payments: [{ method_id: cash, tendered: expected }],
    expected_total: expected,
    ...extra,
  }
  const r = (await one(users.cashier, `select record_sale('${token}', ${q(body)}) as r`)).r as { order_id: string }
  return (await sys(`select unit_price, (select price_mismatch from orders where id = '${r.order_id}') as mismatch from order_items where order_id = '${r.order_id}'`))[0]!
}

beforeAll(async () => {
  ;({ db, as } = await createDatabase())
  await db.exec(`
    insert into auth.users (id, email, email_confirmed_at) values
      ('${users.admin}', 'admin@uji.test', now()), ('${users.owner}', 'pemilik@uji.test', now()),
      ('${users.manager}', 'manager@uji.test', now()), ('${users.cashier}', 'kasir@uji.test', now()),
      ('${users.otherOwner}', 'lain@uji.test', now());
    insert into app.platform_admins values ('${users.admin}');
  `)
  business = (await one(users.admin, `select create_business('Usaha Uji', 'Pusat', 'U1', 'Asia/Jakarta', 'pemilik@uji.test') as id`)).id as string
  otherBusiness = (await one(users.admin, `select create_business('Usaha Lain', 'Pusat', 'L1', 'Asia/Jakarta', 'lain@uji.test') as id`)).id as string
  for (const user of [users.owner, users.otherOwner]) {
    const invitation = await one(user, 'select id from my_invitations()')
    await as(user, `select accept_invitation('${invitation.id}')`)
  }
  outlet = (await sys(`select id from outlets where business_id = '${business}'`))[0]!.id as string
  // Hari bisnis = tanggal kalender, supaya harga "hari ini" berlaku juga saat tes dijalankan dini hari.
  await db.exec(`update outlets set day_cutoff_minutes = 0 where id = '${outlet}'`)
  outlet2 = (await db.query<{ id: string }>(`insert into outlets (business_id, code, name) values ('${business}', 'U2', 'Dua') returning id`)).rows[0]!.id as string
  for (const [user, email, role, outlets] of [
    [users.manager, 'manager@uji.test', 'manager', [outlet]],
    [users.cashier, 'kasir@uji.test', 'cashier', [outlet]],
  ] as const) {
    await as(users.owner, `select invite_member('${business}', '${email}', '${role}', array[${outlets.map(o => `'${o}'`).join(',')}]::uuid[])`)
    const invitation = await one(user, 'select id from my_invitations()')
    await as(user, `select accept_invitation('${invitation.id}')`)
  }
  const minuman = (await one(users.owner, `insert into menu_categories (business_id, name) values ('${business}', 'Minuman') returning id`)).id
  teh = (await one(users.owner, `insert into menu_items (business_id, category_id, name, price) values ('${business}', '${minuman}', 'Es Teh', 8000) returning id`)).id as string
  kopi = (await one(users.owner, `insert into menu_items (business_id, category_id, name, price) values ('${business}', '${minuman}', 'Kopi', 15000) returning id`)).id as string
  gofood = (await one(users.owner, `select id from sales_channels where business_id = '${business}' and logo = 'gofood'`)).id as string
  await as(users.owner, `insert into outlet_sales_channels (business_id, outlet_id, channel_id) values ('${business}', '${outlet}', '${gofood}')`)
  await as(users.owner, `update order_type_settings set enabled = true where outlet_id = '${outlet}' and order_type = 'online'`)
  cash = (await one(users.owner, `select id from payment_methods where business_id = '${business}' and kind = 'cash'`)).id as string
  const device = (await one(users.owner, `select add_device('${outlet}', '') as id`)).id as string
  const code = (await sys(`select code from device_pair_codes where device_id = '${device}'`))[0]!.code
  token = ((await one(users.owner, `select claim_device('${code}') as r`)).r as { token: string }).token
  await as(users.cashier, `select open_shift('${token}', jsonb_build_object('id', gen_random_uuid(), 'opening_cash', 100000))`)
}, 60_000)

afterAll(() => db.close())

describe('harga di sebuah tanggal', () => {
  it('tanpa jadwal: memakai harga awal di kolom lama', async () => {
    expect(await sys(`select app.base_price_on('${teh}', ${day(0)}) as p`)).toEqual([{ p: 8000 }])
    expect(await sys(`select app.outlet_price_on('${teh}', '${outlet}', ${day(0)}) as p`)).toEqual([{ p: null }])
    expect(await sys(`select app.special_price_on('${teh}', '${gofood}', ${day(0)}) as p`)).toEqual([{ p: null }])
  })

  it('baris jadwal terbaru yang tanggalnya sudah lewat yang berlaku; sebelum itu harga awal', async () => {
    await sys(`insert into menu_price_changes (business_id, menu_item_id, level, price, valid_from) values
      ('${business}', '${kopi}', 'base', 16000, ${day(-10)}),
      ('${business}', '${kopi}', 'base', 17000, ${day(-3)}),
      ('${business}', '${kopi}', 'base', 20000, ${day(5)})`)
    const at = async (offset: number) => (await sys(`select app.base_price_on('${kopi}', ${day(offset)}) as p`))[0]!.p
    expect(await at(-20)).toBe(15000)
    expect(await at(-10)).toBe(16000)
    expect(await at(-4)).toBe(16000)
    expect(await at(-3)).toBe(17000)
    expect(await at(4)).toBe(17000)
    expect(await at(5)).toBe(20000)
    expect(await at(300)).toBe(20000)
  })

  it('harga outlet kosong sesudah jadwal berarti ikut harga dasar; sebelum jadwal ikut kolom lama', async () => {
    await sys(`insert into outlet_menu_items (business_id, outlet_id, menu_item_id, price) values ('${business}', '${outlet2}', '${kopi}', 18000)`)
    await sys(`insert into menu_price_changes (business_id, menu_item_id, level, outlet_id, price, valid_from) values
      ('${business}', '${kopi}', 'outlet', '${outlet2}', null, ${day(2)})`)
    const at = async (offset: number) => (await sys(`select app.outlet_price_on('${kopi}', '${outlet2}', ${day(offset)}) as p`))[0]!.p
    expect(await at(1)).toBe(18000)
    expect(await at(2)).toBeNull()
  })

  it('harga khusus kanal berjadwal; tanpa kanal tidak ada harga khusus', async () => {
    await sys(`insert into channel_item_prices (business_id, channel_id, menu_item_id, price) values ('${business}', '${gofood}', '${kopi}', 21000)`)
    await sys(`insert into menu_price_changes (business_id, menu_item_id, level, channel_id, price, valid_from) values
      ('${business}', '${kopi}', 'channel', '${gofood}', 24000, ${day(1)})`)
    const at = async (offset: number) => (await sys(`select app.special_price_on('${kopi}', '${gofood}', ${day(offset)}) as p`))[0]!.p
    expect(await at(0)).toBe(21000)
    expect(await at(1)).toBe(24000)
    expect(await sys(`select app.special_price_on('${kopi}', null, ${day(1)}) as p`)).toEqual([{ p: null }])
  })
})

describe('mengatur jadwal', () => {
  it('pemilik menjadwalkan harga dasar; belum berlaku sebelum tanggalnya, berlaku sesudahnya', async () => {
    await setPrice(users.owner, teh, 'base', 9000, 3)
    expect(await sys(`select app.base_price_on('${teh}', ${day(2)}) as p`)).toEqual([{ p: 8000 }])
    expect(await sys(`select app.base_price_on('${teh}', ${day(3)}) as p`)).toEqual([{ p: 9000 }])
  })

  it('menyimpan lagi di tanggal yang sama mengganti perubahan sebelumnya', async () => {
    await setPrice(users.owner, teh, 'base', 9500, 3)
    expect(await sys(`select price from menu_price_changes where menu_item_id = '${teh}' and valid_from = ${day(3)}`)).toEqual([{ price: 9500 }])
  })

  it('tanggal mundur, terlalu jauh, atau harga tidak sah ditolak', async () => {
    await expect(setPrice(users.owner, teh, 'base', 9000, -1)).rejects.toThrow(/sebelum hari ini/)
    await expect(setPrice(users.owner, teh, 'base', 9000, 400)).rejects.toThrow(/satu tahun/)
    await expect(setPrice(users.owner, teh, 'base', 0, 1)).rejects.toThrow(/lebih dari nol/)
    await expect(setPrice(users.owner, teh, 'base', null, 1)).rejects.toThrow(/Isi harga dasar/)
  })

  it('harga outlet dan kanal boleh kosong; lapis dan cakupannya diperiksa', async () => {
    await setPrice(users.owner, teh, 'outlet', null, 4, { outlet })
    await setPrice(users.owner, teh, 'channel', null, 4, { channel: gofood })
    await expect(setPrice(users.owner, teh, 'outlet', 9000, 4)).rejects.toThrow(/Pilih outlet/)
    await expect(setPrice(users.owner, teh, 'channel', 9000, 4)).rejects.toThrow(/Pilih kanal/)
    await expect(setPrice(users.owner, teh, 'base', 9000, 4, { outlet })).rejects.toThrow(/tidak memakai outlet/)
    await expect(setPrice(users.owner, teh, 'mingguan', 9000, 4)).rejects.toThrow(/Lapis harga/)
  })

  it('menu, outlet, atau kanal usaha lain ditolak', async () => {
    const otherCategory = (await sys(`insert into menu_categories (business_id, name) values ('${otherBusiness}', 'X') returning id`))[0]!.id
    const otherItem = (await sys(`insert into menu_items (business_id, category_id, name, price) values ('${otherBusiness}', '${otherCategory}', 'Lain', 5000) returning id`))[0]!.id as string
    await expect(setPrice(users.owner, otherItem, 'base', 6000, 1)).rejects.toThrow(/Menu tidak ditemukan/)
    await expect(
      as(users.owner, `select set_menu_price('${business}', '${teh}', 'outlet', '${(await sys(`select id from outlets where business_id = '${otherBusiness}'`))[0]!.id}', null, 7000, ${day(1)})`),
    ).rejects.toThrow(/Pilih outlet/)
  })

  it('perubahan tercatat di audit atas nama pelakunya', async () => {
    const log = await rows(users.owner, `select actor_id from audit_log where table_name = 'menu_price_changes' and action = 'INSERT' and actor_id is not null limit 1`)
    expect(log).toEqual([{ actor_id: users.owner }])
  })
})

describe('izin', () => {
  it('manager mengatur harga outlet miliknya saja; kasir tidak bisa apa pun', async () => {
    await setPrice(users.manager, teh, 'outlet', 8800, 6, { outlet })
    await expect(setPrice(users.manager, teh, 'outlet', 8800, 6, { outlet: outlet2 })).rejects.toThrow(/akses ke outlet/)
    await expect(setPrice(users.cashier, teh, 'base', 8800, 6)).rejects.toThrow(/izin ubah menu/)
  })

  it('pemilik usaha lain tidak bisa mengatur atau membatalkan', async () => {
    await expect(
      as(users.otherOwner, `select set_menu_price('${business}', '${teh}', 'base', null, null, 7000, ${day(1)})`),
    ).rejects.toThrow(/izin ubah menu/)
    const change = (await sys(`select id from menu_price_changes where menu_item_id = '${teh}' and level = 'base' limit 1`))[0]!.id
    await expect(as(users.otherOwner, `select cancel_menu_price('${change}')`)).rejects.toThrow(/izin ubah menu/)
  })

  it('anggota membaca jadwal usahanya; pemilik lain tidak melihat apa pun', async () => {
    expect((await rows(users.cashier, 'select 1 from menu_price_changes')).length).toBeGreaterThan(0)
    expect(await rows(users.otherOwner, `select 1 from menu_price_changes where business_id = '${business}'`)).toEqual([])
  })

  it('tidak ada tulis langsung ke tabel jadwal', async () => {
    await expect(
      as(users.owner, `insert into menu_price_changes (business_id, menu_item_id, level, price, valid_from) values ('${business}', '${teh}', 'base', 1000, current_date)`),
    ).rejects.toThrow(/permission denied/)
    await expect(as(users.owner, `delete from menu_price_changes`)).rejects.toThrow(/permission denied/)
  })

  it('langganan POS berakhir: perubahan ditolak', async () => {
    await db.exec(`update subscriptions set active_until = current_date - 2 where business_id = '${business}' and product = 'pos'`)
    await expect(setPrice(users.owner, teh, 'base', 9100, 7)).rejects.toThrow(/langganan POS/)
    await db.exec(`update subscriptions set active_until = null where business_id = '${business}' and product = 'pos'`)
  })
})

describe('membatalkan', () => {
  it('yang belum berlaku bisa dibatalkan; yang berlaku hari ini atau sudah lewat tidak', async () => {
    const future = (await sys(`select id from menu_price_changes where menu_item_id = '${teh}' and level = 'base' and valid_from = ${day(3)}`))[0]!.id
    await as(users.owner, `select cancel_menu_price('${future}')`)
    expect(await sys(`select app.base_price_on('${teh}', ${day(10)}) as p`)).toEqual([{ p: 8000 }])
    const past = (await sys(`select id from menu_price_changes where menu_item_id = '${kopi}' and level = 'base' and valid_from = ${day(-3)}`))[0]!.id
    await expect(as(users.owner, `select cancel_menu_price('${past}')`)).rejects.toThrow(/sudah berlaku/)
    await setPrice(users.owner, teh, 'base', 8200, 0)
    const today = (await sys(`select id from menu_price_changes where menu_item_id = '${teh}' and level = 'base' and valid_from = ${day(0)}`))[0]!.id
    await expect(as(users.owner, `select cancel_menu_price('${today}')`)).rejects.toThrow(/sudah berlaku/)
  })
})

describe('penjualan memakai harga di hari bisnis', () => {
  it('harga yang berlaku hari ini dipakai; jadwal yang belum berlaku tidak', async () => {
    // Es Teh: harga dasar hari ini 8.200 (diatur di atas).
    expect(await sell(teh, 8200)).toMatchObject({ unit_price: 8200, mismatch: false })
    await setPrice(users.owner, teh, 'base', 8300, 2)
    expect(await sell(teh, 8200)).toMatchObject({ unit_price: 8200, mismatch: false })
  })

  it('harga outlet berjadwal mengalahkan harga dasar; kosong berarti kembali ke harga dasar', async () => {
    await setPrice(users.owner, teh, 'outlet', 7000, 0, { outlet })
    expect(await sell(teh, 7000)).toMatchObject({ unit_price: 7000 })
    await setPrice(users.owner, teh, 'outlet', null, 0, { outlet })
    expect(await sell(teh, 8200)).toMatchObject({ unit_price: 8200 })
  })

  it('pesanan online memakai harga khusus kanal pada tanggalnya, atau harga outlet ditambah markup', async () => {
    await setPrice(users.owner, teh, 'channel', 9900, 0, { channel: gofood })
    expect(await sell(teh, 9900, { order_type: 'online', channel_id: gofood, channel_order_ref: 'GF-1', queue_number: 1, payments: [] })).toMatchObject({ unit_price: 9900 })
    await setPrice(users.owner, teh, 'channel', null, 0, { channel: gofood })
    expect(await sell(teh, 8200, { order_type: 'online', channel_id: gofood, channel_order_ref: 'GF-2', queue_number: 2, payments: [] })).toMatchObject({ unit_price: 8200 })
  })

  it('penjualan susulan dengan harga tablet yang berbeda dari harga tanggalnya ditandai, bukan ditolak', async () => {
    const body = {
      id: randomUUID(),
      order_type: 'dine_in',
      ordered_at: new Date().toISOString(),
      receipt_seq: ++seq,
      offline: true,
      items: [{ menu_item_id: teh, qty: 1, unit_price: 7777 }],
      payments: [{ method_id: cash, tendered: 7777 }],
      expected_total: 7777,
    }
    const r = (await one(users.cashier, `select record_sale('${token}', ${q(body)}) as r`)).r as { order_id: string }
    expect(await sys(`select unit_price from order_items where order_id = '${r.order_id}'`)).toEqual([{ unit_price: 7777 }])
    expect(await sys(`select price_mismatch from orders where id = '${r.order_id}'`)).toEqual([{ price_mismatch: true }])
  })

  it('struk lama tidak berubah ketika harga diganti', async () => {
    const before = await sys(`select sum(unit_price)::int as total from order_items`)
    await setPrice(users.owner, teh, 'base', 12000, 0)
    expect(await sys(`select sum(unit_price)::int as total from order_items`)).toEqual(before)
  })
})

describe('hapus kanal', () => {
  it('jadwal harga kanal ikut terhapus bersama kanalnya', async () => {
    const extra = (await one(users.owner, `insert into sales_channels (business_id, name) values ('${business}', 'Kanal Baru') returning id`)).id as string
    await setPrice(users.owner, teh, 'channel', 9000, 3, { channel: extra })
    expect(await sys(`select 1 from menu_price_changes where channel_id = '${extra}'`)).toHaveLength(1)
    expect((await as(users.owner, `delete from sales_channels where id = '${extra}'`)).affectedRows).toBe(1)
    expect(await sys(`select 1 from menu_price_changes where channel_id = '${extra}'`)).toEqual([])
  })
})
