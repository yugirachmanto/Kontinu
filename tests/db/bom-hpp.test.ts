import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createDatabase, id } from './harness'

// Tahap I2: harga awal, BoM berversi (Produksi, Siap Jual, Paket, pilihan tambahan yang menambah
// atau mengganti bahan), dan HPP saat Settlement.

let db: Awaited<ReturnType<typeof createDatabase>>['db']
let as: Awaited<ReturnType<typeof createDatabase>>['as']

const users = { admin: id(1), owner: id(2), cashier: id(3), otherOwner: id(4), manager: id(5) }
let business: string
let outlet: string
let token: string
let shiftId: string
let cash: string
let seq = 0
const item: Record<string, string> = {}
const menu: Record<string, string> = {}
const mod: Record<string, string> = {}

const rows = async (user: string | null, sql: string) => (await as(user, sql)).rows
const one = async (user: string | null, sql: string) => (await rows(user, sql))[0]!
const q = (value: unknown) => `'${JSON.stringify(value).replace(/'/g, "''")}'::jsonb`
const today = async () => (await db.query<{ d: string }>(`select app.business_today('${business}')::text as d`)).rows[0]!.d
const shift = async (days: number) => (await db.query<{ d: string }>(`select (app.business_today('${business}') + ${days})::text as d`)).rows[0]!.d

const uom = async (name: string) => (await one(users.owner, `select id from uoms where business_id = '${business}' and name = '${name}'`)).id as string
const draft = async (user: string, payload: Record<string, unknown>) =>
  (await one(user, `select save_bom_draft('${business}', ${q(payload)}) as id`)).id as string
const approve = async (user: string, bom: string, from?: string) => as(user, `select approve_bom('${bom}', '${from ?? (await today())}')`)
const fails = async (fn: () => Promise<unknown>) => {
  try {
    await fn()
  } catch (error) {
    return (error as Error).message
  }
  return 'berhasil'
}

beforeAll(async () => {
  ;({ db, as } = await createDatabase())
  await db.exec(`
    insert into auth.users (id, email, email_confirmed_at) values
      ('${users.admin}', 'admin@uji.test', now()),
      ('${users.owner}', 'pemilik@uji.test', now()),
      ('${users.cashier}', 'kasir@uji.test', now()),
      ('${users.otherOwner}', 'lain@uji.test', now()),
      ('${users.manager}', 'manager@uji.test', now());
    insert into app.platform_admins values ('${users.admin}');
  `)
  business = (await one(users.admin, `select create_business('Usaha Uji', 'Pusat', 'U1', 'Asia/Jakarta', 'pemilik@uji.test') as id`)).id as string
  await as(users.owner, `select accept_invitation('${(await one(users.owner, 'select id from my_invitations()')).id}')`)
  const other = (await one(users.admin, `select create_business('Usaha Lain', 'Pusat', 'U2', 'Asia/Jakarta', 'lain@uji.test') as id`)).id as string
  await as(users.otherOwner, `select accept_invitation('${(await one(users.otherOwner, 'select id from my_invitations()')).id}')`)
  await as(users.admin, `select admin_set_product('${other}', 'purchasing_inventory', true, null)`)
  outlet = (await db.query<{ id: string }>(`select id from outlets where business_id = '${business}'`)).rows[0]!.id
  for (const [email, role] of [
    ['kasir@uji.test', 'cashier'],
    ['manager@uji.test', 'manager'],
  ] as const) {
    await as(users.owner, `select invite_member('${business}', '${email}', '${role}', array['${outlet}']::uuid[])`)
  }
  await as(users.cashier, `select accept_invitation('${(await one(users.cashier, 'select id from my_invitations()')).id}')`)
  await as(users.manager, `select accept_invitation('${(await one(users.manager, 'select id from my_invitations()')).id}')`)

  // Menu dan pilihan tambahan (POS).
  const cat = (await one(users.owner, `insert into menu_categories (business_id, name) values ('${business}', 'Menu') returning id`)).id
  for (const [key, name, price] of [
    ['latte', 'Latte', 25000],
    ['air', 'Air Mineral', 5000],
    ['paket', 'Paket Hemat', 28000],
    ['teh', 'Es Teh', 10000],
    ['matcha', 'Matcha', 30000],
  ] as const) {
    menu[key] = (await one(users.owner, `insert into menu_items (business_id, category_id, name, price) values ('${business}', '${cat}', '${name}', ${price}) returning id`))
      .id as string
  }
  const group = (await one(users.owner, `insert into modifier_groups (business_id, name, min_select, max_select) values ('${business}', 'Kopi', 0, 3) returning id`)).id
  for (const [key, name] of [
    ['oat', 'Oat Milk'],
    ['shot', 'Extra Shot'],
    ['noSugar', 'Tanpa Gula'],
  ] as const) {
    mod[key] = (await one(users.owner, `insert into modifiers (business_id, group_id, name) values ('${business}', '${group}', '${name}') returning id`)).id as string
  }
  await as(users.owner, `insert into item_modifier_groups (business_id, menu_item_id, group_id) values ('${business}', '${menu.latte}', '${group}')`)
  cash = (await one(users.owner, `select id from payment_methods where business_id = '${business}' and kind = 'cash'`)).id as string

  const device = (await one(users.owner, `select add_device('${outlet}', '') as id`)).id as string
  const code = (await db.query<{ code: string }>(`select code from device_pair_codes where device_id = '${device}'`)).rows[0]!.code
  token = ((await one(users.owner, `select claim_device('${code}') as r`)).r as { token: string }).token
  shiftId = randomUUID()
  await one(users.cashier, `select open_shift('${token}', jsonb_build_object('id', '${shiftId}', 'opening_cash', 100000)) as r`)
}, 60_000)

afterAll(() => db.close())

describe('tanpa Inventory', () => {
  it('BoM, harga awal, dan biaya tidak langsung ditolak', async () => {
    expect(await fails(async () => draft(users.owner, { menu_item_id: menu.latte, kind: 'produced', lines: [] }))).toMatch(/Inventory tidak aktif/)
    expect(await fails(async () => as(users.owner, `select set_indirect_cost('${business}', 500)`))).toMatch(/Inventory harus aktif/)
    expect(await fails(async () => as(users.owner, `select bom_overview('${business}')`))).toMatch(/tidak punya izin/)
  })
})

describe('dengan Inventory', () => {
  beforeAll(async () => {
    await as(users.admin, `select admin_set_product('${business}', 'purchasing_inventory', true, null)`)
    const kering = (await one(users.owner, `select id from item_categories where business_id = '${business}' and name = 'Bahan Kering'`)).id
    for (const [key, code, name, unit] of [
      ['kopi', 'KOP-01', 'Kopi Biji', 'GRAM'],
      ['susu', 'SUS-01', 'Susu Segar', 'ML'],
      ['oat', 'OAT-01', 'Oat Milk', 'ML'],
      ['gula', 'GUL-01', 'Gula', 'GRAM'],
      ['air', 'AIR-01', 'Air Mineral 600', 'PCS'],
      ['matcha', 'MAT-01', 'Bubuk Matcha', 'GRAM'],
    ] as const) {
      item[key] = (
        await one(
          users.owner,
          `insert into items (business_id, code, name, category_id, stock_uom_id) values ('${business}', '${code}', '${name}', '${kering}', '${await uom(unit)}') returning id`,
        )
      ).id as string
    }
    await as(users.owner, `insert into item_purchase_uoms (business_id, item_id, uom_id, factor, valid_from) values ('${business}', '${item.kopi}', '${await uom('KG')}', 1000, '${await today()}')`)
  })

  describe('harga awal', () => {
    it('diketik per satuan beli, disimpan juga per satuan stok', async () => {
      await as(users.owner, `select set_item_price('${item.kopi}', '${await uom('KG')}', 250000, '${await today()}')`)
      const p = await one(users.owner, `select unit_price::float as unit, uom_price::float as typed from item_prices where item_id = '${item.kopi}'`)
      expect(p).toEqual({ unit: 250, typed: 250000 })
      for (const [key, unit, price] of [
        ['susu', 'ML', 18],
        ['oat', 'ML', 40],
        ['gula', 'GRAM', 15],
        ['air', 'PCS', 3000],
      ] as const) {
        await as(users.manager, `select set_item_price('${item[key]}', '${await uom(unit)}', ${price}, '${await today()}')`)
      }
    })

    it('tanggal mundur, satuan asing, dan harga nol ditolak', async () => {
      expect(await fails(async () => as(users.owner, `select set_item_price('${item.gula}', '${await uom('GRAM')}', 16, '${await shift(-1)}')`))).toMatch(/tidak bisa mundur/)
      expect(await fails(async () => as(users.owner, `select set_item_price('${item.gula}', '${await uom('ML')}', 16, '${await today()}')`))).toMatch(/bukan satuan stok/)
      expect(await fails(async () => as(users.owner, `select set_item_price('${item.gula}', '${await uom('GRAM')}', 0, '${await today()}')`))).toMatch(/lebih dari nol/)
    })

    it('harga nanti tidak mengubah harga hari ini; tanggal yang sama ditimpa', async () => {
      await as(users.owner, `select set_item_price('${item.gula}', '${await uom('GRAM')}', 20, '${await shift(7)}')`)
      await as(users.owner, `select set_item_price('${item.gula}', '${await uom('GRAM')}', 21, '${await shift(7)}')`)
      const p = await db.query<{ a: number; b: number; n: number }>(
        `select app.item_unit_price('${item.gula}', app.business_today('${business}'))::float as a, app.item_unit_price('${item.gula}', app.business_today('${business}') + 7)::float as b,
          (select count(*)::int from item_prices where item_id = '${item.gula}') as n`,
      )
      expect(p.rows[0]).toEqual({ a: 15, b: 21, n: 2 })
    })

    it('kasir dan usaha lain tidak melihat harga', async () => {
      expect(await rows(users.cashier, `select id from item_prices`)).toEqual([])
      expect(await rows(users.otherOwner, `select id from item_prices`)).toEqual([])
      expect(await fails(async () => as(users.cashier, `select set_item_price('${item.gula}', '${await uom('GRAM')}', 16, '${await today()}')`))).toMatch(/Kelola Item Master/)
      expect(await fails(async () => as(users.otherOwner, `select set_item_price('${item.gula}', '${await uom('GRAM')}', 16, '${await today()}')`))).toMatch(/Kelola Item Master/)
    })
  })

  describe('BoM', () => {
    let latte1: string

    it('draf Produksi, ubah draf, lalu disetujui manager', async () => {
      latte1 = await draft(users.owner, { menu_item_id: menu.latte, kind: 'produced', lines: [{ item_id: item.kopi, qty: 18 }] })
      const again = await draft(users.owner, {
        menu_item_id: menu.latte,
        kind: 'produced',
        note: 'Resep standar',
        lines: [
          { item_id: item.kopi, qty: 18 },
          { item_id: item.susu, qty: 150 },
          { item_id: item.gula, qty: 10 },
        ],
      })
      expect(again).toBe(latte1)
      expect((await one(users.owner, `select count(*)::int as n from bom_lines where bom_id = '${latte1}'`)).n).toBe(3)
      await approve(users.manager, latte1)
      expect(await one(users.owner, `select version, status from boms where id = '${latte1}'`)).toEqual({ version: 1, status: 'approved' })
    })

    it('versi yang disetujui tidak bisa diubah atau dihapus', async () => {
      expect(await fails(async () => as(users.owner, `select discard_bom_draft('${latte1}')`))).toMatch(/tidak bisa dihapus/)
      expect(await fails(async () => approve(users.owner, latte1))).toMatch(/sudah disetujui/)
      expect(await fails(async () => as(users.owner, `update boms set valid_from = app.today() - 3 where id = '${latte1}'`))).toMatch(/permission denied/)
      expect(await fails(async () => as(users.owner, `delete from bom_lines where bom_id = '${latte1}'`))).toMatch(/permission denied/)
    })

    it('kasir tidak bisa membuat atau melihat BoM; usaha lain juga tidak', async () => {
      expect(await fails(async () => draft(users.cashier, { menu_item_id: menu.air, kind: 'ready', lines: [] }))).toMatch(/Kelola Item Master/)
      expect(await rows(users.cashier, `select id from boms`)).toEqual([])
      expect(await rows(users.otherOwner, `select id from boms`)).toEqual([])
      expect(await fails(async () => as(users.otherOwner, `select save_bom_draft('${business}', ${q({ menu_item_id: menu.air, kind: 'ready', lines: [] })})`))).toMatch(
        /Kelola Item Master/,
      )
    })

    it('aturan jenis menu dan persetujuan', async () => {
      const air = await draft(users.owner, {
        menu_item_id: menu.air,
        kind: 'ready',
        lines: [
          { item_id: item.air, qty: 1 },
          { item_id: item.gula, qty: 1 },
        ],
      })
      expect(await fails(async () => approve(users.owner, air))).toMatch(/tepat satu item/)
      expect(await fails(async () => approve(users.cashier, air))).toMatch(/pemilik atau manager/)
      await draft(users.owner, { menu_item_id: menu.air, kind: 'ready', lines: [{ item_id: item.air, qty: 1 }] })
      expect(await fails(async () => approve(users.owner, air, await shift(-1)))).toMatch(/hari ini atau nanti/)
      await approve(users.owner, air)

      expect(await fails(async () => draft(users.owner, { menu_item_id: menu.teh, kind: 'produced', lines: [{ component_menu_id: menu.air, qty: 1 }] }))).toMatch(
        /hanya untuk jenis Paket/,
      )
      expect(await fails(async () => draft(users.owner, { menu_item_id: menu.latte, kind: 'produced', lines: [{ action: 'swap', from_item_id: item.susu, ratio: 1 }] }))).toMatch(
        /hanya untuk pilihan tambahan/,
      )
      expect(
        await fails(async () =>
          draft(users.owner, {
            menu_item_id: menu.teh,
            kind: 'produced',
            lines: [
              { item_id: item.gula, qty: 5 },
              { item_id: item.gula, qty: 5 },
            ],
          }),
        ),
      ).toMatch(/dua kali/)
      expect(await fails(async () => draft(users.owner, { menu_item_id: menu.teh, kind: null, lines: [] }))).toMatch(/Pilih jenis menu/)
      // Draf kosong tidak bisa disetujui; draf bisa dihapus.
      const empty = await draft(users.owner, { menu_item_id: menu.teh, kind: 'produced', lines: [] })
      expect(await fails(async () => approve(users.owner, empty))).toMatch(/masih kosong/)
      await as(users.owner, `select discard_bom_draft('${empty}')`)
      expect(await rows(users.owner, `select id from boms where menu_item_id = '${menu.teh}'`)).toEqual([])
    })

    it('Paket berisi menu komponen; Paket di dalam Paket ditolak', async () => {
      const paket = await draft(users.owner, {
        menu_item_id: menu.paket,
        kind: 'bundle',
        lines: [
          { component_menu_id: menu.latte, qty: 1 },
          { component_menu_id: menu.air, qty: 1 },
        ],
      })
      await approve(users.owner, paket)
      const inner = await draft(users.owner, { menu_item_id: menu.matcha, kind: 'bundle', lines: [{ component_menu_id: menu.paket, qty: 1 }] })
      expect(await fails(async () => approve(users.owner, inner))).toMatch(/Paket lain/)
      await as(users.owner, `select discard_bom_draft('${inner}')`)
      // Menu yang menjadi komponen tidak bisa berjenis Paket.
      const air2 = await draft(users.owner, { menu_item_id: menu.air, kind: 'bundle', lines: [{ component_menu_id: menu.latte, qty: 1 }] })
      expect(await fails(async () => approve(users.owner, air2))).toMatch(/komponen Paket lain/)
      await as(users.owner, `select discard_bom_draft('${air2}')`)
    })

    it('pilihan tambahan: tambah bahan, ganti bahan, dan hilangkan bahan', async () => {
      await approve(users.owner, await draft(users.owner, { modifier_id: mod.oat, lines: [{ action: 'swap', from_item_id: item.susu, item_id: item.oat, ratio: 1 }] }))
      await approve(users.owner, await draft(users.owner, { modifier_id: mod.shot, lines: [{ item_id: item.kopi, qty: 18 }] }))
      await approve(users.owner, await draft(users.owner, { modifier_id: mod.noSugar, lines: [{ action: 'swap', from_item_id: item.gula, ratio: 1 }] }))
      expect(await fails(async () => draft(users.owner, { modifier_id: mod.oat, lines: [{ component_menu_id: menu.air, qty: 1 }] }))).toMatch(/hanya untuk jenis Paket/)
    })

    it('Matcha memakai bahan tanpa harga', async () => {
      await approve(users.owner, await draft(users.owner, { menu_item_id: menu.matcha, kind: 'produced', lines: [{ item_id: item.matcha, qty: 5 }] }))
    })

    it('versi baru mulai nanti: versi lama tetap berlaku hari ini', async () => {
      const v2 = await draft(users.owner, {
        menu_item_id: menu.latte,
        kind: 'produced',
        lines: [
          { item_id: item.kopi, qty: 20 },
          { item_id: item.susu, qty: 150 },
          { item_id: item.gula, qty: 10 },
        ],
      })
      await approve(users.owner, v2, await shift(3))
      const overview = (await one(users.owner, `select bom_overview('${business}') as r`)).r as {
        indirect_cost_bps: number
        menus: { id: string; kind: string | null; version: number | null; next_valid_from: string | null; cost: { direct: number | null; reason: string | null } }[]
      }
      const latte = overview.menus.find(m => m.id === menu.latte)!
      expect(latte).toMatchObject({ kind: 'produced', version: 1, next_valid_from: await shift(3) })
      // 18 g x 250 + 150 ml x 18 + 10 g x 15 = 7.350.
      expect(Number(latte.cost.direct)).toBe(7350)
      expect(overview.menus.find(m => m.id === menu.teh)).toMatchObject({ kind: null, version: null, cost: { direct: null, reason: 'no_bom' } })
      expect(overview.menus.find(m => m.id === menu.matcha)!.cost.reason).toBe('no_price')
      expect(overview.indirect_cost_bps).toBe(1000)
      expect(await fails(async () => as(users.cashier, `select bom_overview('${business}')`))).toMatch(/tidak punya izin/)
      // Kasir dengan izin Ubah Menu melihat status BoM, tanpa angka biaya.
      await as(users.owner, `select set_member_permission('${business}', '${users.cashier}', 'manage_menu', true)`)
      const seen = (await one(users.cashier, `select bom_overview('${business}') as r`)).r as { menus: { id: string; version: number | null; cost: unknown }[] }
      expect(seen.menus.find(m => m.id === menu.latte)).toMatchObject({ version: 1, cost: null })
      await as(users.owner, `select set_member_permission('${business}', '${users.cashier}', 'manage_menu', false)`)
    })
  })

  describe('biaya tidak langsung', () => {
    it('hanya pemilik; 0 sampai 100 persen', async () => {
      expect(await fails(async () => as(users.manager, `select set_indirect_cost('${business}', 500)`))).toMatch(/Hanya pemilik/)
      expect(await fails(async () => as(users.owner, `select set_indirect_cost('${business}', 10001)`))).toMatch(/0 sampai 100/)
      await as(users.owner, `select set_indirect_cost('${business}', 1000)`)
    })
  })

  describe('HPP saat Settlement', () => {
    let latteOat: string
    let paket: string
    let teh: string
    let matcha: string
    let dayId: string

    async function sell(line: Record<string, unknown>, total: number) {
      const body = {
        id: randomUUID(),
        order_type: 'dine_in',
        ordered_at: new Date().toISOString(),
        receipt_seq: ++seq,
        cashier_id: users.cashier,
        items: [line],
        payments: [{ method_id: cash, tendered: total }],
        expected_total: total,
      }
      await one(users.cashier, `select record_sale('${token}', ${q(body)}) as r`)
      return body.id
    }
    const line = async (order: string) =>
      (await db.query<{ unit_cost: number | null; unit_direct_cost: number | null }>(`select unit_cost, unit_direct_cost from order_items where order_id = '${order}'`))
        .rows[0]!

    beforeAll(async () => {
      latteOat = await sell({ menu_item_id: menu.latte, qty: 2, modifiers: [mod.oat, mod.shot] }, 50000)
      paket = await sell({ menu_item_id: menu.paket, qty: 1 }, 28000)
      teh = await sell({ menu_item_id: menu.teh, qty: 1 }, 10000)
      matcha = await sell({ menu_item_id: menu.matcha, qty: 1 }, 30000)
      dayId = (await db.query<{ id: string }>(`select id from business_days where outlet_id = '${outlet}'`)).rows[0]!.id
    })

    it('sebelum Settlement: belum ada HPP; cek HPP menyebut menu tanpa BoM dan bahan tanpa harga', async () => {
      expect(await line(latteOat)).toEqual({ unit_cost: null, unit_direct_cost: null })
      const gaps = (await one(users.manager, `select day_cost_gaps('${dayId}') as r`)).r as {
        lines: number
        lines_without_cost: number
        items: { name: string; reason: string }[]
      }
      expect(gaps.lines).toBe(4)
      expect(gaps.lines_without_cost).toBe(2)
      expect(gaps.items.map(i => [i.name, i.reason]).sort()).toEqual([
        ['Es Teh', 'no_bom'],
        ['Matcha', 'no_price'],
      ])
    })

    it('Settlement mengisi HPP: takaran x harga awal, ditambah biaya tidak langsung 10 persen', async () => {
      await one(users.cashier, `select close_shift('${token}', jsonb_build_object('id', '${shiftId}', 'counted_cash', 218000)) as r`)
      await as(users.manager, `select settle_day('${dayId}', null, true)`)
      // Oat menggantikan susu, Extra Shot menambah kopi: 36 g x 250 + 150 ml x 40 + 10 g x 15 = 15.150.
      expect(await line(latteOat)).toEqual({ unit_direct_cost: 15150, unit_cost: 16665 })
      // Paket: Latte 7.350 + Air Mineral 3.000 = 10.350.
      expect(await line(paket)).toEqual({ unit_direct_cost: 10350, unit_cost: 11385 })
      expect(await line(teh)).toEqual({ unit_direct_cost: null, unit_cost: null })
      expect(await line(matcha)).toEqual({ unit_direct_cost: null, unit_cost: null })
    })

    it('Settlement ulang setelah dibuka ulang menghitung ulang dengan biaya tidak langsung yang baru', async () => {
      await as(users.owner, `select set_indirect_cost('${business}', 0)`)
      await as(users.owner, `select reopen_day('${dayId}', 'uji hitung ulang')`)
      await as(users.manager, `select settle_day('${dayId}', null, true)`)
      expect(await line(paket)).toEqual({ unit_direct_cost: 10350, unit_cost: 10350 })
    })

    it('fungsi perhitungan tidak terbuka untuk pengguna', async () => {
      for (const sql of [
        `select app.cost_day('${dayId}')`,
        `select app.line_direct_cost('${menu.latte}', '{}', app.today())`,
        `select app.settle_day_photo('${dayId}', null, true)`,
      ]) {
        expect(await fails(async () => as(users.owner, sql))).toMatch(/permission denied/)
      }
    })
  })
})
