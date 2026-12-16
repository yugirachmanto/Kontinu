import { describe, expect, it } from 'vitest'
import { cashTable, outletTable, reportKinds, reportTables, staffTables, taxTable, type ReportData } from '../../src/lib/reports'
import { averagePerPax } from '../../src/lib/settlement'

const base: ReportData = { from: '2026-12-01', to: '2026-12-15', outlets: 1, unsettled: { days: 0, receipts: 0 } }
const totals = { receipts: 0, gross: 0, discount: 0, net: 0, service: 0, tax: 0, total: 0, item_sales: 0, void_value: 0, compliment: 0, voids: 0, refund: 0 }

describe('laporan tambahan', () => {
  it('setiap jenis punya nama database yang berbeda', () => {
    const db = Object.values(reportKinds).map(k => k.db)
    expect(new Set(db).size).toBe(db.length)
  })

  it('diskon & void: total per kolom; tabel PIN hanya bila ada', () => {
    const person = { discounts: 1, discount_amount: 5000, compliments: 0, compliment_amount: 0, voids: 2, void_amount: 20000, refund: 15000 }
    const tables = staffTables({ ...base, people: [{ name: 'A', ...person }, { name: 'B', ...person }], approvers: [] })
    expect(tables).toHaveLength(1)
    expect(tables[0]!.total).toEqual(['Total', 2, 10000, 0, 0, 4, 40000, 30000])
    expect(staffTables({ ...base, people: [], approvers: [{ name: 'M', discounts: 1, compliments: 0, voids: 1 }] })).toHaveLength(2)
  })

  it('selisih kas: shift terbuka ditandai, total hanya selisih, kolom outlet bila banyak outlet', () => {
    const shift = { date: '2026-12-15', outlet: 'U1', device: 'Kasir 1', number: 1, opened_by: 'A', opening_cash: 100000, offline: false }
    const data = {
      ...base,
      shifts: [
        { ...shift, closed_by: 'A', expected_cash: 129500, counted_cash: 129000, difference: -500 },
        { ...shift, number: 2, closed_by: null, expected_cash: null, counted_cash: null, difference: null },
      ],
    }
    const t = cashTable(data)
    expect(t.flags).toEqual([null, 'Belum Ditutup'])
    expect(t.total?.at(-1)).toBe(-500)
    expect(cashTable({ ...data, outlets: 2 }).header[1]).toBe('Outlet')
  })

  it('pajak per bulan: nama bulan dan total', () => {
    const t = taxTable({ ...base, months: [{ month: '2026-11', outlet: 'U1', receipts: 3, net: 30000, service: 1500, dpp: 31500, tax: 3150, total: 34650 }] })
    expect(t.rows[0]![0]).toBe('November 2026')
    expect(t.header).toEqual(['Bulan', 'Struk', 'Revenue Sebelum MDR', 'Service', 'DPP Pajak', 'Pajak', 'Revenue Gross'])
    expect(t.total).toEqual(['Total', 3, 30000, 1500, 31500, 3150, 34650])
    // Data lama tanpa DPP: kolom terisi 0, bukan error.
    expect(taxTable({ ...base, months: [{ month: '2026-11', outlet: 'U1', receipts: 1, net: 1, service: 0, tax: 0, total: 1 }] }).rows[0]![4]).toBe(0)
  })

  it('perbandingan outlet: kontribusi dan rata-rata', () => {
    const t = outletTable({
      ...base,
      outlets: 2,
      by_outlet: [
        { ...totals, code: 'U1', name: 'Pusat', receipts: 3, net: 30000 },
        { ...totals, code: 'U2', name: 'Cabang', receipts: 1, net: 10000 },
      ],
    })
    expect(t.rows.map(r => [r[0], r.at(-2), r.at(-1)])).toEqual([
      ['U1 Pusat', 10000, 75],
      ['U2 Cabang', 10000, 25],
    ])
    expect(t.total?.at(-1)).toBe(100)
  })
})

describe('laporan Sales Collect', () => {
  const row = (date: string, outlet: string, status: 'belum' | 'sementara' | 'final', sc: number, tx: number, pax: number) => ({
    date,
    outlet,
    status,
    gross_sales: sc + 500,
    discounts: 0,
    voids: 0,
    mdr_estimate: 500,
    sales_collect: sc,
    tax: 1000,
    service: 0,
    revenue: sc - 1000,
    transactions: tx,
    pax,
    pax_transactions: tx,
  })

  it('satu baris per tanggal; status Sementara dan Belum Settlement ditandai; rata-rata dari Sales Collect', () => {
    const t = reportTables('sales-collect', {
      from: '2026-12-01',
      to: '2026-12-02',
      outlets: 1,
      unsettled: { days: 0, receipts: 0 },
      collect: [row('2026-12-01', 'U1', 'sementara', 100000, 4, 8), row('2026-12-02', 'U1', 'belum', 50000, 1, 0)],
    })[0]!
    expect(t.header).not.toContain('Outlet')
    expect(t.header.slice(-2)).toEqual(['Rata-rata per Transaksi', 'Rata-rata per Pax'])
    expect(t.flags).toEqual(['Sementara', 'Belum Settlement'])
    expect(t.rows[0]!.slice(-2)).toEqual([25000, 12500])
    // Tanpa pax: ditulis "—", bukan Rp0 dan bukan pembagian dengan nol.
    expect(t.rows[1]!.slice(-1)).toEqual(['—'])
    expect(t.total!.slice(-4)).toEqual([5, 8, 30000, 18750])
  })

  it('rata-rata per pax hanya dari Sales Collect transaksi yang pax-nya tercatat', () => {
    const t = reportTables('sales-collect', {
      from: '2026-12-01',
      to: '2026-12-02',
      outlets: 1,
      unsettled: { days: 0, receipts: 0 },
      collect: [
        // 3 transaksi, hanya 2 ber-pax (5 tamu, Sales Collect 60.000).
        { ...row('2026-12-01', 'U1', 'sementara', 100000, 3, 5), pax_transactions: 2, pax_sales_collect: 60000 },
        { ...row('2026-12-02', 'U1', 'sementara', 40000, 1, 2), pax_sales_collect: 40000 },
      ],
    })[0]!
    expect(t.rows[0]!.slice(-1)).toEqual([12000])
    expect(t.rows[1]!.slice(-1)).toEqual([20000])
    expect(t.total!.slice(-1)).toEqual([14286])
  })

  it('data lama tanpa pax_sales_collect: rata-rata per pax kosong bila ada transaksi tanpa pax', () => {
    expect(averagePerPax({ sales_collect: 100000, transactions: 3, pax: 5, pax_transactions: 2 })).toBeNull()
    expect(averagePerPax({ sales_collect: 100000, transactions: 2, pax: 5, pax_transactions: 2 })).toBe(20000)
    expect(averagePerPax({ sales_collect: 100000, transactions: 2, pax: 0, pax_transactions: 0, pax_sales_collect: 0 })).toBeNull()
  })

  it('kolom Outlet muncul bila lebih dari satu outlet', () => {
    const t = reportTables('sales-collect', {
      from: '2026-12-01',
      to: '2026-12-01',
      outlets: 2,
      unsettled: { days: 0, receipts: 0 },
      collect: [row('2026-12-01', 'U1', 'final', 10000, 1, 1), row('2026-12-01', 'U2', 'sementara', 20000, 2, 2)],
    })[0]!
    expect(t.header[1]).toBe('Outlet')
    expect(t.flags).toEqual([null, 'Sementara'])
  })
})
