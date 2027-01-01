import { beforeAll, afterAll, describe, expect, it } from 'vitest'
import { createDatabase, id } from './harness'

// Tahap K2: printer LAN per outlet, hanya Mode Lengkap.
let db: Awaited<ReturnType<typeof createDatabase>>['db']
let as: Awaited<ReturnType<typeof createDatabase>>['as']

const users = { owner: id(1), manager: id(2), cashier: id(3), other: id(4) }
const business = id(10)
const otherBusiness = id(11)
const full = id(20)
const simple = id(21)
const foreign = id(22)
let station: string
let foreignStation: string

const set = (user: string | null, outlet: string, receipt: string, stations: Record<string, string> = {}) =>
  as(user, `select set_outlet_printers('${outlet}', '${receipt}', '${JSON.stringify(stations)}'::jsonb)`)
const read = async () =>
  (
    await db.query<{ r: string | null; s: string | null }>(
      `select o.receipt_printer_ip as r, s.printer_ip as s from outlets o join stations s on s.outlet_id = o.id where o.id = '${full}'`,
    )
  ).rows[0]!

beforeAll(async () => {
  ;({ db, as } = await createDatabase())
  await db.exec(`
    insert into auth.users (id, email, email_confirmed_at) values
      ${Object.values(users).map((u, i) => `('${u}', 'p${i}@contoh.test', now())`).join(',')};
    insert into businesses (id, name) values ('${business}', 'A'), ('${otherBusiness}', 'B');
    insert into outlets (id, business_id, code, name) values
      ('${full}', '${business}', 'F1', 'Lengkap'), ('${foreign}', '${otherBusiness}', 'B1', 'Lain');
    insert into outlets (id, business_id, code, name, pos_mode) values ('${simple}', '${business}', 'S1', 'Sederhana', 'simple');
    insert into memberships (business_id, user_id, role) values
      ('${business}', '${users.owner}', 'owner'), ('${business}', '${users.manager}', 'manager'),
      ('${business}', '${users.cashier}', 'cashier'), ('${otherBusiness}', '${users.other}', 'owner');
    insert into membership_outlets (business_id, user_id, outlet_id) values
      ('${business}', '${users.manager}', '${full}'), ('${business}', '${users.cashier}', '${full}');
    insert into subscriptions (business_id, product) values ('${business}', 'pos'), ('${otherBusiness}', 'pos');
  `)
  const stationOf = async (outlet: string) => (await db.query<{ id: string }>(`select id from stations where outlet_id = '${outlet}'`)).rows[0]!.id
  station = await stationOf(full)
  foreignStation = await stationOf(foreign)
}, 60000)
afterAll(() => db.close())

describe('printer LAN outlet', () => {
  it('pemilik dan manager menyimpan, kasir membaca, "" mengosongkan', async () => {
    await set(users.owner, full, '192.168.1.50', { [station]: ' 10.0.0.7 ' })
    expect(await read()).toEqual({ r: '192.168.1.50', s: '10.0.0.7' })
    const seen = await as(users.cashier, `select receipt_printer_ip from outlets where id = '${full}'`)
    expect(seen.rows).toEqual([{ receipt_printer_ip: '192.168.1.50' }])
    await set(users.manager, full, '', { [station]: '172.16.0.9' })
    expect(await read()).toEqual({ r: null, s: '172.16.0.9' })
  })

  it('menolak kasir, pemilik lain, pengunjung, dan update langsung', async () => {
    await expect(set(users.cashier, full, '192.168.1.2')).rejects.toThrow(/tidak punya izin/)
    await expect(set(users.other, full, '192.168.1.2')).rejects.toThrow(/tidak punya izin/)
    await expect(set(null, full, '192.168.1.2')).rejects.toThrow(/permission denied/)
    await expect(as(users.owner, `update outlets set receipt_printer_ip = '192.168.1.2' where id = '${full}'`)).rejects.toThrow(/permission denied/)
    await expect(as(users.owner, `update stations set printer_ip = '192.168.1.2' where id = '${station}'`)).rejects.toThrow(/permission denied/)
  })

  it('menolak Mode Sederhana, alamat di luar jaringan lokal, dan stall outlet lain', async () => {
    await expect(set(users.owner, simple, '192.168.1.2')).rejects.toThrow(/Mode Lengkap/)
    for (const ip of ['8.8.8.8', '172.32.0.1', '192.168.1.256', 'printer.local']) {
      await expect(set(users.owner, full, ip)).rejects.toThrow(/check constraint/)
    }
    await expect(set(users.owner, full, '192.168.1.2', { [foreignStation]: '192.168.1.3' })).rejects.toThrow(/Stall tidak ditemukan/)
    expect((await read()).r).toBeNull()
  })

  it('lebar kertas per printer; tanpa menyebutnya tetap', async () => {
    const papers = async (outlet: string) =>
      (
        await db.query<{ r: number; s: number }>(
          `select o.receipt_paper_mm as r, s.paper_mm as s from outlets o join stations s on s.outlet_id = o.id where o.id = '${outlet}'`,
        )
      ).rows[0]!
    const save = (user: string, outlet: string, receipt: number, stations: Record<string, number> = {}) =>
      as(user, `select set_outlet_printers('${outlet}', '', '{}'::jsonb, ${receipt}, '${JSON.stringify(stations)}'::jsonb)`)
    expect(await papers(full)).toEqual({ r: 58, s: 58 })
    await save(users.owner, full, 80, { [station]: 80 })
    await set(users.owner, full, '192.168.1.50')
    expect(await papers(full)).toEqual({ r: 80, s: 80 })
    await expect(save(users.owner, simple, 80)).rejects.toThrow(/Mode Lengkap/)
    await expect(save(users.owner, full, 72)).rejects.toThrow(/check constraint/)
    await expect(save(users.owner, full, 58, { [foreignStation]: 80 })).rejects.toThrow(/Stall tidak ditemukan/)
    await expect(save(users.cashier, full, 58)).rejects.toThrow(/tidak punya izin/)
    await expect(as(users.owner, `update stations set paper_mm = 58 where id = '${station}'`)).rejects.toThrow(/permission denied/)
  })
})
