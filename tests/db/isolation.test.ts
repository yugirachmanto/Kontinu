import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const root = join(import.meta.dirname, '..', '..')
const db = new PGlite()

const id = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`
const A = { business: id(1), outlet: id(11), outlet2: id(12), item: id(21) }
const B = { business: id(2), outlet: id(13), item: id(22) }
const users = { ownerA: id(101), managerA: id(102), cashierA: id(103), waiterA: id(104), ownerB: id(201), stranger: id(301) }

/** Jalankan SQL sebagai pengguna masuk, persis seperti lewat API. */
async function as(user: string | null, sql: string) {
  await db.exec(`set role ${user ? 'authenticated' : 'anon'}; set request.jwt.claim.sub = '${user ?? ''}';`)
  try {
    return await db.query<Record<string, unknown>>(sql)
  } finally {
    await db.exec(`reset role; reset request.jwt.claim.sub;`)
  }
}

beforeAll(async () => {
  await db.exec(readFileSync(join(root, 'tests/db/supabase-shim.sql'), 'utf8'))
  const migrations = join(root, 'supabase/migrations')
  for (const file of readdirSync(migrations).sort()) {
    await db.exec(readFileSync(join(migrations, file), 'utf8'))
  }
  await db.exec(`
    insert into auth.users (id) values ${Object.values(users).map(u => `('${u}')`).join(',')};
    insert into profiles (user_id, full_name) select id, 'x' from auth.users;
    insert into businesses (id, name) values ('${A.business}', 'Usaha A'), ('${B.business}', 'Usaha B');
    insert into outlets (id, business_id, code, name) values
      ('${A.outlet}', '${A.business}', 'A1', 'A satu'),
      ('${A.outlet2}', '${A.business}', 'A2', 'A dua'),
      ('${B.outlet}', '${B.business}', 'B1', 'B satu');
    insert into memberships (business_id, user_id, role) values
      ('${A.business}', '${users.ownerA}', 'owner'),
      ('${A.business}', '${users.managerA}', 'manager'),
      ('${A.business}', '${users.cashierA}', 'cashier'),
      ('${A.business}', '${users.waiterA}', 'waiter'),
      ('${B.business}', '${users.ownerB}', 'owner');
    insert into membership_outlets (business_id, user_id, outlet_id) values
      ('${A.business}', '${users.managerA}', '${A.outlet}'),
      ('${A.business}', '${users.cashierA}', '${A.outlet}'),
      ('${A.business}', '${users.waiterA}', '${A.outlet}');
    insert into subscriptions (business_id, product) values ('${A.business}', 'pos'), ('${B.business}', 'pos');
    insert into menu_items (id, business_id, name) values
      ('${A.item}', '${A.business}', 'Es teh'), ('${B.item}', '${B.business}', 'Kopi');
    insert into outlet_menu_items (business_id, outlet_id, menu_item_id, price) values
      ('${A.business}', '${A.outlet}', '${A.item}', 10000),
      ('${A.business}', '${A.outlet2}', '${A.item}', 11000),
      ('${B.business}', '${B.outlet}', '${B.item}', 20000);
  `)
}, 60_000)

afterAll(() => db.close())

const tenantTables = [
  'businesses', 'outlets', 'memberships', 'membership_outlets', 'subscriptions',
  'menu_categories', 'menu_items', 'outlet_menu_items', 'dining_tables', 'audit_log',
]

describe('pemisahan antar usaha', () => {
  it('semua tabel public mengaktifkan RLS', async () => {
    const result = await db.query(
      `select relname from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' and not relrowsecurity`,
    )
    expect(result.rows).toEqual([])
  })

  it.each(tenantTables)('%s: tidak ada baris usaha A yang terlihat oleh usaha B atau orang luar', async table => {
    const column = table === 'businesses' ? 'id' : 'business_id'
    for (const user of [users.ownerB, users.stranger]) {
      const result = await as(user, `select 1 from ${table} where ${column} = '${A.business}'`)
      expect(result.rows).toHaveLength(0)
    }
  })

  it('profil orang di usaha lain tidak terlihat', async () => {
    const result = await as(users.ownerB, 'select user_id from profiles')
    expect(result.rows).toEqual([{ user_id: users.ownerB }])
  })

  it('anon tidak bisa menjalankan fungsi apa pun, termasuk yang dibuat belakangan', async () => {
    await db.exec(`create function public.uji_baru() returns int language sql as 'select 1'`)
    const result = await db.query(
      `select p.proname from pg_proc p
       where p.pronamespace in ('public'::regnamespace, 'app'::regnamespace)
         and has_function_privilege('anon', p.oid, 'execute')`,
    )
    await db.exec('drop function public.uji_baru()')
    expect(result.rows).toEqual([])
  })

  it.each(tenantTables)('%s: anon ditolak', async table => {
    await expect(as(null, `select 1 from ${table}`)).rejects.toThrow(/permission denied/)
  })

  it('pemilik B tidak bisa mengubah atau menambah data usaha A', async () => {
    const updated = await as(users.ownerB, `update outlet_menu_items set price = 1 where business_id = '${A.business}'`)
    expect(updated.affectedRows).toBe(0)
    await expect(
      as(users.ownerB, `insert into menu_items (business_id, name) values ('${A.business}', 'sisipan')`),
    ).rejects.toThrow(/row-level security/)
  })

  it('data satu usaha tidak bisa menunjuk milik usaha lain', async () => {
    await expect(
      as(users.ownerB, `insert into outlet_menu_items (business_id, outlet_id, menu_item_id, price)
        values ('${B.business}', '${B.outlet}', '${A.item}', 5000)`),
    ).rejects.toThrow(/foreign key/)
  })
})

describe('pengguna tidak bisa mengubah hak atau langganannya sendiri', () => {
  it.each([
    ['menaikkan peran', `update memberships set role = 'owner' where user_id = '${users.cashierA}'`],
    ['bergabung ke usaha lain', `insert into memberships values ('${B.business}', '${users.cashierA}', 'owner', true)`],
    ['menambah outlet', `insert into membership_outlets values ('${A.business}', '${users.cashierA}', '${A.outlet2}')`],
    ['menambah langganan', `insert into subscriptions (business_id, product) values ('${A.business}', 'accounting')`],
    ['membuat usaha', `insert into businesses (name) values ('baru')`],
    ['menghapus audit', `delete from audit_log`],
    ['menulis audit palsu', `insert into audit_log (business_id, action, table_name) values ('${A.business}', 'x', 'y')`],
  ])('%s ditolak', async (_, sql) => {
    for (const user of [users.cashierA, users.ownerA]) {
      await expect(as(user, sql)).rejects.toThrow(/permission denied/)
    }
  })
})

describe('peran dan outlet', () => {
  it('kasir hanya melihat outletnya; pemilik melihat semua', async () => {
    expect((await as(users.cashierA, 'select code from outlets')).rows).toEqual([{ code: 'A1' }])
    expect((await as(users.ownerA, 'select code from outlets order by code')).rows).toEqual([{ code: 'A1' }, { code: 'A2' }])
  })

  it('kasir dan pelayan tidak bisa mengubah harga', async () => {
    for (const user of [users.cashierA, users.waiterA]) {
      const result = await as(user, `update outlet_menu_items set price = 1 where outlet_id = '${A.outlet}'`)
      expect(result.affectedRows).toBe(0)
    }
  })

  it('manager mengubah harga di outletnya saja, dan tercatat di audit', async () => {
    const own = await as(users.managerA, `update outlet_menu_items set price = 12000 where outlet_id = '${A.outlet}'`)
    const other = await as(users.managerA, `update outlet_menu_items set price = 12000 where outlet_id = '${A.outlet2}'`)
    expect([own.affectedRows, other.affectedRows]).toEqual([1, 0])
    const log = await as(users.ownerA, `select actor_id from audit_log where table_name = 'outlet_menu_items' and action = 'UPDATE'`)
    expect(log.rows).toEqual([{ actor_id: users.managerA }])
  })

  it('harga nol ditolak', async () => {
    await expect(
      as(users.ownerA, `update outlet_menu_items set price = 0 where outlet_id = '${A.outlet}'`),
    ).rejects.toThrow(/check constraint/)
  })

  it('keanggotaan nonaktif kehilangan akses', async () => {
    await db.exec(`update memberships set active = false where user_id = '${users.waiterA}'`)
    expect((await as(users.waiterA, 'select 1 from menu_items')).rows).toHaveLength(0)
    expect((await as(users.waiterA, 'select 1 from outlets')).rows).toHaveLength(0)
  })

  it('audit tidak bisa diubah bahkan oleh service_role atau pemilik tabel', async () => {
    await expect(db.exec('delete from audit_log')).rejects.toThrow(/tidak bisa diubah/)
  })
})
