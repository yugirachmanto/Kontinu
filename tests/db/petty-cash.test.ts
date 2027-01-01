import { beforeAll, describe, expect, it } from 'vitest'
import { configurableRoles, defaultPermission, permissions } from '../../src/lib/permissions'
import { createDatabase, id } from './harness'

// Tahap P2c-2: petty cash (butir 48, 53-58, 68-69).

let db: Awaited<ReturnType<typeof createDatabase>>['db']
let as: Awaited<ReturnType<typeof createDatabase>>['as']

const users = { admin: id(1), owner: id(2), manager: id(3), cashier: id(4), otherOwner: id(5), finance: id(6) }
let business: string
let outlet: string
let bca: string
const category = {} as Record<string, string>

const rows = async (user: string | null, sql: string) => (await as(user, sql)).rows
const one = async (user: string | null, sql: string) => (await rows(user, sql))[0]!
const q = (value: unknown) => `'${JSON.stringify(value).replace(/'/g, "''")}'::jsonb`
const fails = async (fn: () => Promise<unknown>) => {
  try {
    await fn()
  } catch (error) {
    return (error as Error).message
  }
  return 'berhasil'
}

let files = 0
const upload = async (user: string, folder = 'petty') => {
  const path = `${business}/${outlet}/${folder}/berkas-uji-${++files}.jpg`
  await as(user, `insert into storage.objects (bucket_id, name) values ('purchase-docs', '${path}')`)
  return path
}
const today = async () => (await db.query<{ d: string }>(`select app.business_date_now('${outlet}')::text as d`)).rows[0]!.d
const state = async () => {
  const r = (await db.query<{ cash: string; ap: string }>(`select app.petty_cash('${outlet}') as cash, app.petty_ap('${outlet}') as ap`)).rows[0]!
  return { cash: Number(r.cash), ap: Number(r.ap) }
}
/** Saldo debit dikurangi kredit untuk satu peran akun. */
const account = async (role: string) =>
  Number((await db.query<{ v: string }>(`select coalesce(sum(l.debit - l.credit), 0) as v from journal_lines l
    join coa_roles r on r.account_id = l.account_id and r.business_id = l.business_id where l.business_id = '${business}' and r.role = '${role}'`)).rows[0]!.v)
const expense = async (amount: number, options: { user?: string; category?: string; note?: string; photo?: boolean } = {}) => {
  const user = options.user ?? users.manager
  const header = {
    category_id: category[options.category ?? 'Parkir'],
    amount,
    note: options.note ?? 'uji',
    photo_path: options.photo === false ? null : await upload(user),
  }
  return (await one(user, `select record_petty_expense('${outlet}', ${q(header)}) as id`)).id as string
}
const status = async (entry: string) => (await db.query<{ status: string }>(`select status from petty_entries where id = '${entry}'`)).rows[0]!.status
const request = async (user = users.manager) => (await one(user, `select request_petty_topup('${outlet}', null) as id`)).id as string
const decide = async (topup: string, action: string, user = users.owner, extra: object = {}) => {
  const header = action === 'approve' ? { account_id: bca, proof_path: await upload(user), transferred_on: await today(), ...extra } : extra
  await as(user, `select decide_petty_topup('${topup}', '${action}', ${q(header)})`)
}
const amountOf = async (topup: string) => Number((await db.query<{ amount: string }>(`select amount from petty_topups where id = '${topup}'`)).rows[0]!.amount)
const view = async (user = users.owner) => (await one(user, `select petty_cash_view('${outlet}', null, null) as v`)).v as Record<string, any>

beforeAll(async () => {
  ;({ db, as } = await createDatabase())
  await db.exec(`
    insert into auth.users (id, email, email_confirmed_at) values
      ('${users.admin}', 'admin@uji.test', now()),
      ('${users.owner}', 'pemilik@uji.test', now()),
      ('${users.manager}', 'manager@uji.test', now()),
      ('${users.cashier}', 'kasir@uji.test', now()),
      ('${users.finance}', 'finance@uji.test', now()),
      ('${users.otherOwner}', 'lain@uji.test', now());
    insert into app.platform_admins values ('${users.admin}');
  `)
  business = (await one(users.admin, `select create_business('Usaha Uji', 'Pusat', 'U1', 'Asia/Jakarta', 'pemilik@uji.test') as id`)).id as string
  await as(users.owner, `select accept_invitation('${(await one(users.owner, 'select id from my_invitations()')).id}')`)
  await as(users.admin, `select create_business('Usaha Lain', 'Pusat', 'U2', 'Asia/Jakarta', 'lain@uji.test')`)
  await as(users.otherOwner, `select accept_invitation('${(await one(users.otherOwner, 'select id from my_invitations()')).id}')`)
  await as(users.admin, `select admin_set_product('${business}', 'purchasing_inventory', true, null)`)
  await as(users.admin, `select admin_set_product('${business}', 'accounting', true, null)`)
  outlet = (await db.query<{ id: string }>(`select id from outlets where business_id = '${business}'`)).rows[0]!.id
  for (const [email, user, role] of [
    ['manager@uji.test', users.manager, 'manager'],
    ['kasir@uji.test', users.cashier, 'cashier'],
    ['finance@uji.test', users.finance, 'manager'],
  ] as const) {
    await as(users.owner, `select invite_member('${business}', '${email}', '${role}', array['${outlet}']::uuid[])`)
    await as(user, `select accept_invitation('${(await one(user, 'select id from my_invitations()')).id}')`)
  }
  await as(users.owner, `select set_member_permission('${business}', '${users.finance}', 'approve_petty_cash', true)`)
  await as(users.owner, `select set_business_profile('${business}', '{"cash_accounts": [{"kind": "bank", "name": "BCA Uji"}]}'::jsonb)`)
  bca = (await db.query<{ id: string }>(`select id from coa_accounts where business_id = '${business}' and name = 'BCA Uji'`)).rows[0]!.id
}, 120000)

describe('pengaturan dan saldo awal', () => {
  it('sebelum modal diisi, pengeluaran ditolak', async () => {
    await as(users.owner, `select save_petty_settings('${outlet}', 2000000, null, 50000)`)
    await db.exec(`delete from petty_funds where outlet_id = '${outlet}'`)
    for (const c of (await rows(users.owner, 'select id, name from petty_categories')) as { id: string; name: string }[]) category[c.name] = c.id
    expect(Object.keys(category)).toContain('Lain-lain')
    expect(await fails(() => expense(10000))).toMatch(/Modal Petty Cash/)
    expect(await fails(() => as(users.manager, `select save_petty_settings('${outlet}', 2000000, null, 50000)`))).toMatch(/Hanya pemilik/)
    await as(users.owner, `select save_petty_settings('${outlet}', 2000000, null, 50000)`)
  })

  it('saldo awal sekali saja, dijurnal ke Opening Balance Equity', async () => {
    expect(await fails(() => as(users.manager, `select set_petty_opening('${outlet}', 300000)`))).toMatch(/Hanya pemilik/)
    await as(users.owner, `select set_petty_opening('${outlet}', 300000)`)
    expect(await state()).toEqual({ cash: 300000, ap: 0 })
    expect(await account('petty_cash')).toBe(300000)
    expect(await account('opening_balance_equity')).toBe(-300000)
    expect(await fails(() => as(users.owner, `select set_petty_opening('${outlet}', 1)`))).toMatch(/Saldo awal/)
  })
})

describe('pengeluaran', () => {
  it('foto dan keterangan diwajibkan sesuai aturan', async () => {
    expect(await fails(() => expense(60000, { photo: false }))).toMatch(/wajib foto nota/)
    expect(await fails(() => expense(10000, { photo: false, note: '' }))).toMatch(/keterangan wajib/)
    expect(await fails(() => expense(10000, { category: 'Lain-lain', note: '' }))).toMatch(/Lain-lain/)
    expect(await fails(() => expense(10000, { user: users.cashier, photo: false }))).toMatch(/izin/)
  })

  it('melebihi saldo: Petty Cash sampai nol, sisanya AP - PC (butir 54)', async () => {
    await expense(450000)
    expect(await state()).toEqual({ cash: 0, ap: 150000 })
    expect(await account('petty_cash')).toBe(0)
    expect(await account('ap_reimbursement')).toBe(-150000)
  })

  it('melewati Batas AP - PC menjadi Menunggu Persetujuan; ditolak hanya ditandai', async () => {
    await as(users.owner, `select save_petty_settings('${outlet}', 2000000, 200000, 50000)`)
    const over = await expense(100000)
    expect(await status(over)).toBe('pending')
    expect(await fails(() => as(users.manager, `select decide_petty_expense('${over}', true, null)`))).toMatch(/izin/)
    expect(await fails(() => as(users.finance, `select decide_petty_expense('${over}', false, '')`))).toMatch(/alasan/)
    await as(users.finance, `select decide_petty_expense('${over}', false, 'tidak sesuai')`)
    expect(await status(over)).toBe('rejected')
    expect(await state()).toEqual({ cash: 0, ap: 250000 })
  })
})

describe('isi ulang', () => {
  let topup: string

  it('nominal = AP - PC + kekurangan modal, dan hanya satu pengajuan terbuka', async () => {
    topup = await request()
    expect(await amountOf(topup)).toBe(2250000)
    expect(await fails(() => request())).toMatch(/menunggu/)
    expect(await fails(() => decide(topup, 'approve', users.manager))).toMatch(/izin/)
  })

  it('AP - PC sesudah pengajuan ikut pengajuan berikutnya (butir 56)', async () => {
    await expense(100000)
    expect(await state()).toEqual({ cash: 0, ap: 350000 })
    await decide(topup, 'approve')
    expect(await state()).toEqual({ cash: 2000000, ap: 100000 })
    expect(await account('petty_cash')).toBe(2000000)
    expect(await account('ap_reimbursement')).toBe(-100000)
  })

  it('pengaju tidak boleh menyetujui sendiri tanpa izin terpisah (butir 68)', async () => {
    const next = await request(users.finance)
    expect(await fails(() => decide(next, 'approve', users.finance))).toMatch(/sendiri/)
    await as(users.owner, `select set_member_permission('${business}', '${users.finance}', 'approve_own_petty_cash', true)`)
    await decide(next, 'approve', users.finance)
    expect(await state()).toEqual({ cash: 2000000, ap: 0 })
    expect((await view()).topups[0]).toMatchObject({ self: true, status: 'approved' })
  })

  it('transfer salah catat bisa dibatalkan selama uangnya masih ada', async () => {
    await expense(30000)
    const next = await request()
    await decide(next, 'approve')
    await decide(next, 'void', users.owner, { reason: 'salah catat' })
    expect(await state()).toEqual({ cash: 1970000, ap: 0 })
    expect(await account('petty_cash')).toBe(1970000)
  })
})

describe('koreksi dan hitung fisik', () => {
  it('batal pengeluaran: AP - PC dikurangi dulu, sisanya kembali ke Petty Cash', async () => {
    const entry = await expense(40000)
    await as(users.manager, `select cancel_petty_expense('${entry}', 'salah nominal')`)
    expect(await state()).toEqual({ cash: 1970000, ap: 0 })
    expect(await status(entry)).toBe('cancelled')
    expect(await account('petty_cash')).toBe(1970000)
  })

  it('selisih hitung fisik ke Selisih Kas; foto wajib bila ada saldo digital', async () => {
    expect(await fails(() => as(users.manager, `select record_petty_count('${outlet}', 100000, 500000, null, null)`))).toMatch(/Foto saldo/)
    expect((await view()).counted_this_month).toBe(false)
    const photo = await upload(users.manager)
    const diff = (await one(users.manager, `select record_petty_count('${outlet}', 1460000, 500000, '${photo}', null) as d`)).d
    expect(Number(diff)).toBe(-10000)
    expect(await state()).toEqual({ cash: 1960000, ap: 0 })
    expect(await account('cash_over_short')).toBe(10000)
    const seen = await view()
    expect(seen.counted_this_month).toBe(true)
    expect(seen.entries[0]).toMatchObject({ kind: 'count', cash: 1960000, ap: 0 })
  })
})

describe('sumber pembayaran vendor (butir 48)', () => {
  it('Petty Cash dipakai membayar invoice, dan batal mengembalikannya', async () => {
    const uom = (await one(users.owner, `select id from uoms where business_id = '${business}' and name = 'KG'`)).id as string
    const gram = (await one(users.owner, `select id from uoms where business_id = '${business}' and name = 'GRAM'`)).id as string
    const kering = (await one(users.owner, `select id from item_categories where business_id = '${business}' and name = 'Bahan Kering'`)).id as string
    const item = (await one(users.owner, `insert into items (business_id, code, name, category_id, stock_uom_id) values ('${business}', 'KOP-01', 'Kopi', '${kering}', '${gram}') returning id`)).id as string
    await as(users.owner, `insert into item_purchase_uoms (business_id, item_id, uom_id, factor, valid_from) values ('${business}', '${item}', '${uom}', 1000, '2026-01-01')`)
    const vendor = (await one(users.owner, `insert into vendors (business_id, name) values ('${business}', 'PT Kopi') returning id`)).id as string
    const receipt = (
      await one(users.owner, `select save_goods_receipt('${outlet}', null, null, '${vendor}', 'beli langsung', null, ${q([{ item_id: item, uom_id: uom, qty: 1, total_price: 2100000 }])}) as id`)
    ).id as string
    const nota = `${business}/${outlet}/gr/${receipt}/foto-uji-nota.jpg`
    await as(users.owner, `insert into storage.objects (bucket_id, name) values ('purchase-docs', '${nota}')`)
    await as(users.owner, `select add_receipt_photo('${receipt}', 'nota', '${nota}', null)`)
    await as(users.owner, `select submit_goods_receipt('${receipt}')`)
    const line = (await db.query<{ id: string }>(`select id from goods_receipt_lines where receipt_id = '${receipt}'`)).rows[0]!.id
    const file = await upload(users.owner, 'inv')
    const invoice = (
      await one(users.owner, `select verify_invoice('${outlet}', '${vendor}', ${q({ number: 'INV-1', invoice_date: await today(), file_path: file })}, ${q([{ receipt_line_id: line, qty: 1, price: 2100000 }])}, true) as r`)
    ).r as { id: string }

    const before = await state()
    const header = { paid_on: await today(), proof_path: null, excess_reason: null }
    const payment = (
      await one(users.owner, `select pay_vendor('${outlet}', '${vendor}', ${q(header)}, ${q([{ petty: true, amount: 2100000 }])}, ${q([{ invoice_id: invoice.id, amount: 2100000 }])}, false) as id`)
    ).id as string
    expect(await state()).toEqual({ cash: 0, ap: 2100000 - before.cash })
    expect(await account('petty_cash')).toBe(0)
    expect(await account('ap_trade')).toBe(0)

    await as(users.owner, `select cancel_vendor_payment('${payment}', 'salah catat')`)
    expect(await state()).toEqual(before)
    expect(await account('petty_cash')).toBe(before.cash)
    expect(await account('ap_reimbursement')).toBe(0)
    expect(await account('ap_trade')).toBe(-2100000)
  })
})

describe('biaya tambahan pembelian (butir 44, 59-60, 70)', () => {
  let n = 0
  /** GR 1 KG senilai Rp100.000 untuk item baru: Rp100 per gram. */
  const received = async () => {
    n += 1
    const uom = (await one(users.owner, `select id from uoms where business_id = '${business}' and name = 'KG'`)).id as string
    const gram = (await one(users.owner, `select id from uoms where business_id = '${business}' and name = 'GRAM'`)).id as string
    const kering = (await one(users.owner, `select id from item_categories where business_id = '${business}' and name = 'Bahan Kering'`)).id as string
    const item = (await one(users.owner, `insert into items (business_id, code, name, category_id, stock_uom_id) values ('${business}', 'BT-${n}', 'Barang ${n}', '${kering}', '${gram}') returning id`)).id as string
    await as(users.owner, `insert into item_purchase_uoms (business_id, item_id, uom_id, factor, valid_from) values ('${business}', '${item}', '${uom}', 1000, '2026-01-01')`)
    const vendor = (await one(users.owner, `insert into vendors (business_id, name) values ('${business}', 'Vendor BT ${n}') returning id`)).id as string
    const receipt = (
      await one(users.owner, `select save_goods_receipt('${outlet}', null, null, '${vendor}', 'beli langsung', null, ${q([{ item_id: item, uom_id: uom, qty: 1, total_price: 100000 }])}) as id`)
    ).id as string
    const nota = `${business}/${outlet}/gr/${receipt}/foto-uji-nota.jpg`
    await as(users.owner, `insert into storage.objects (bucket_id, name) values ('purchase-docs', '${nota}')`)
    await as(users.owner, `select add_receipt_photo('${receipt}', 'nota', '${nota}', null)`)
    await as(users.owner, `select submit_goods_receipt('${receipt}')`)
    return { item, receipt }
  }
  const extra = async (receipt: string, amount: number, user = users.manager) => {
    const header = { receipt_id: receipt, amount, note: 'parkir', photo_path: await upload(user) }
    return (await one(user, `select record_petty_expense('${outlet}', ${q(header)}) as id`)).id as string
  }
  const scalar = async (sql: string) => Number((await db.query<{ v: string }>(`select (${sql}) as v`)).rows[0]!.v)
  const average = (item: string) => scalar(`select app.item_cost('${outlet}', '${item}', app.today() + 1)`)
  const stockValue = (item: string) =>
    scalar(`select coalesce(sum(debit - credit), 0) from journal_lines where account_id = app.item_purchase_account('${item}')`)

  it('stok utuh: seluruhnya menaikkan Moving Average; stok terpakai ke Selisih Harga Beli', async () => {
    const { item, receipt } = await received()
    const start = await stockValue(item)
    await extra(receipt, 20000)
    expect(await average(item)).toBeCloseTo(120, 4)
    expect((await stockValue(item)) - start).toBe(20000)
    expect(await account('ppv')).toBe(0)

    await db.exec(`insert into stock_movements (business_id, outlet_id, item_id, kind, qty, occurred_on, created_by)
      values ('${business}', '${outlet}', '${item}', 'usage', -500, app.today(), '${users.owner}')`)
    const before = await state()
    const late = await extra(receipt, 10000)
    expect(await average(item)).toBeCloseTo(130, 4)
    expect((await stockValue(item)) - start).toBe(25000)
    expect(await account('ppv')).toBe(5000)
    const seen = await view()
    expect(seen.entries[0]).toMatchObject({ kind: 'expense', category: null, amount: 10000 })
    expect(seen.entries[0].receipt).toMatch(/^GR-/)
    expect(seen.receipts.map((r: { id: string }) => r.id)).toContain(receipt)

    await as(users.manager, `select cancel_petty_expense('${late}', 'salah catat')`)
    expect(await average(item)).toBeCloseTo(120, 4)
    expect((await stockValue(item)) - start).toBe(20000)
    expect(await account('ppv')).toBe(0)
    expect(await state()).toEqual(before)
  })

  it('batal GR: stok keluar senilai barang dan biaya; biayanya jadi Beban Ongkir', async () => {
    const { item, receipt } = await received()
    // Akunnya dipakai bersama: ukur selisih terhadap saldo sebelum GR ini.
    const start = (await stockValue(item)) - 100000
    const paid = await extra(receipt, 8000)
    const before = await state()
    await as(users.owner, `select cancel_goods_receipt('${receipt}', 'salah barang')`)
    expect(await stockValue(item)).toBe(start)
    expect(await scalar(`select app.stock_balance('${outlet}', '${item}')`)).toBe(0)
    expect(await account('freight_expense')).toBe(8000)
    // Pembayarannya tetap.
    expect(await state()).toEqual(before)
    expect(await fails(() => as(users.manager, `select cancel_petty_expense('${paid}', 'x')`))).toMatch(/tidak dibatalkan/)
    expect(await fails(() => extra(receipt, 1000))).toMatch(/tidak tersedia/)
  })

  it('kasir dan usaha lain tidak bisa', async () => {
    const { receipt } = await received()
    expect(await fails(() => extra(receipt, 1000, users.cashier))).toMatch(/izin|security/)
    expect(await rows(users.otherOwner, 'select * from goods_receipt_extra_costs')).toHaveLength(0)
    expect(await fails(() => rows(null, 'select * from goods_receipt_extra_costs'))).toMatch(/permission denied/)
  })
})

describe('isolasi', () => {
  it('usaha lain, kasir, dan anon tidak melihat atau menulis', async () => {
    for (const user of [users.otherOwner, users.cashier]) {
      expect(await rows(user, 'select * from petty_entries')).toHaveLength(0)
      expect(await fails(() => view(user))).toMatch(/izin/)
    }
    expect(await fails(() => rows(null, 'select * from petty_entries'))).toMatch(/permission denied/)
    expect(await fails(() => as(users.manager, `update petty_entries set cash_delta = 0`))).toMatch(/permission denied/)
    expect(await fails(() => as(null, `select petty_cash_view('${outlet}', null, null)`))).toMatch(/permission denied/)
  })

  it('izin bawaan', () => {
    for (const p of ['petty_cash', 'approve_petty_cash', 'approve_own_petty_cash'] as const) expect(permissions).toContain(p)
    for (const role of configurableRoles) {
      expect(defaultPermission.petty_cash[role]).toBe(role === 'manager')
      expect(defaultPermission.approve_petty_cash[role]).toBe(false)
      expect(defaultPermission.approve_own_petty_cash[role]).toBe(false)
    }
  })
})
