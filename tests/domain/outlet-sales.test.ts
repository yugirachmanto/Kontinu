import { describe, expect, it } from 'vitest'
import { outletSales, type DashboardTotals } from '../../src/lib/dashboard'
import { activeProducts } from '../../src/lib/products'
import { dailyTable } from '../../src/lib/reports'

// Pajak 10% di luar harga, tanpa service: Item Sales 100.000, diskon 10.000, void 5.000.
// gross struk = 95.000, total = (95.000 − 10.000) × 1,1 = 93.500, pajak 8.500, net 85.000.
const totals: DashboardTotals = {
  item_sales: 100000,
  void_value: 5000,
  receipts: 4,
  gross: 95000,
  discount: 10000,
  net: 85000,
  service: 0,
  tax: 8500,
  total: 93500,
  compliment: 0,
  voids: 1,
  refund: 0,
  mdr: 500,
  pax: 5,
  pax_transactions: 2,
  pax_sales_collect: 40000,
}

describe('angka Outlet Sales', () => {
  it('Gross Sales, Sales Collect, dan Revenue sesuai blueprint', () => {
    const o = outletSales(totals)
    // Gross Sales = Item Sales + pajak di luar harga (93.500 − 85.000 = 8.500).
    expect(o.grossSales).toBe(108500)
    expect(o.salesCollect).toBe(108500 - 10000 - 5000 - 500)
    expect(o.revenue).toBe(o.salesCollect - 8500)
    // Revenue baru = net lama dikurangi MDR.
    expect(o.revenue).toBe(totals.net - totals.mdr!)
    expect(o.perTransaction).toBe(Math.round(o.salesCollect / 4))
  })

  it('Rata-rata per Pax dan TPP hanya dari transaksi yang pax-nya tercatat', () => {
    const o = outletSales(totals)
    expect(o.perPax).toBe(8000)
    expect(o.tpp).toBe(0.4)
  })

  it('tanpa pax atau data lama: per Pax dan TPP kosong, MDR nol', () => {
    const { mdr: _m, pax: _p, pax_transactions: _t, pax_sales_collect: _s, ...old } = totals
    const o = outletSales(old)
    expect(o.mdr).toBe(0)
    expect(o.perPax).toBeNull()
    expect(o.tpp).toBeNull()
    expect(o.revenue).toBe(totals.net)
  })

  it('Laporan Harian: kolom Revenue = net − MDR, Revenue Net tidak ada lagi', () => {
    const t = dailyTable([{ ...totals, date: '2026-12-16', settled: true }])
    expect(t.header).toContain('Revenue')
    expect(t.header).not.toContain('Revenue Net')
    expect(t.rows[0]![t.header.indexOf('Revenue')]).toBe(84500)
    expect(t.rows[0]![t.header.indexOf('MDR Perkiraan')]).toBe(500)
  })
})

describe('produk aktif', () => {
  it('tanpa batas atau berlaku sampai hari ini; kode tak dikenal diabaikan', () => {
    const subs = [
      { product: 'pos', active_until: null },
      { product: 'purchasing_inventory', active_until: '2026-12-16' },
      { product: 'accounting', active_until: '2026-12-17' },
      { product: 'lain', active_until: null },
    ]
    expect([...activeProducts(subs, '2026-12-17')].sort()).toEqual(['accounting', 'pos'])
  })
})
