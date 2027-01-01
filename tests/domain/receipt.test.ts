import { describe, expect, it } from 'vitest'
import { calculateTotals } from '../../src/domain/bill'
import { renderPlainText } from '../../src/lib/printing/escpos'
import { kitchenDocument, receiptDocument, type OrderKitchen, type Receipt } from '../../src/lib/receipt'

const settings = { taxBps: 1000, serviceBps: 500, taxIncluded: false, serviceIncluded: false, serviceTaxable: true, roundingStep: 1, roundingMode: 'down' as const }

function base(over: Partial<Receipt> = {}): Receipt {
  const totals = calculateTotals([{ id: 'a', qty: 2, unitPrice: 25000 }], settings)
  return {
    business: 'Warung Uji',
    outlet: 'Cabang Satu',
    billNumber: 'ZA1-K1-261209-0007',
    at: '2026-12-09T06:45:00Z',
    timeZone: 'Asia/Jakarta',
    cashier: 'Sari',
    label: 'Bawa Pulang',
    queueNumber: 12,
    lines: [{ name: 'Nasi Goreng', qty: 2, unitPrice: 25000, modifiers: ['Pedas'], note: 'tanpa bawang', discount: 0, compliment: false }],
    totals,
    orderDiscount: 0,
    serviceIncluded: false,
    taxIncluded: false,
    cashRounding: 0,
    payments: [{ name: 'Tunai', amount: 100000 }],
    change: 100000 - totals.total,
    pending: false,
    ...over,
  }
}

/** Angka di kanan baris rincian (tidak menjorok) berlabel, tanpa tanda. */
function amount(text: string, label: string): number {
  const line = text.split('\n').find(l => l.startsWith(label))
  if (!line) throw new Error(`tidak ada baris ${label}`)
  return Math.abs(Number(line.trim().split(/\s+/).pop()!.replace(/^Rp/, '').replace(/\./g, '')))
}

describe('struk pelanggan', () => {
  it('memuat kepala, item, service dan pajak di atas harga, total, dan kembalian', () => {
    const r = base()
    const text = renderPlainText(receiptDocument(r))
    for (const s of ['Warung Uji', 'Cabang Satu', 'ZA1-K1-261209-0007', '09-12-2026 13:45', 'Kasir: Sari', 'Bawa Pulang', 'ANTREAN 12', 'Nasi Goreng', '+ Pedas', '* tanpa bawang', '2 x 25.000', 'Terima kasih']) {
      expect(text).toContain(s)
    }
    expect(amount(text, 'Subtotal')).toBe(50000)
    expect(amount(text, 'Service')).toBe(2500)
    expect(amount(text, 'Pajak')).toBe(5250)
    expect(amount(text, 'TOTAL')).toBe(57750)
    expect(amount(text, 'Kembali')).toBe(42250)
    expect(text).not.toContain('termasuk')
    expect(text).not.toContain('tanpa internet')
    for (const line of text.split('\n')) expect(line.length).toBeLessThanOrEqual(32)
  })

  it('pajak dan service yang sudah termasuk di harga dicatat di bawah, tidak ditambahkan', () => {
    const incl = { ...settings, taxIncluded: true, serviceIncluded: true }
    const totals = calculateTotals([{ id: 'a', qty: 1, unitPrice: 50000 }], incl)
    const text = renderPlainText(receiptDocument(base({ totals, serviceIncluded: true, taxIncluded: true, payments: [{ name: 'QRIS', amount: 50000 }], change: 0 })))
    expect(amount(text, 'TOTAL')).toBe(50000)
    expect(text).not.toMatch(/^Pajak/m)
    expect(text).not.toMatch(/^Service/m)
    expect(amount(text, 'Harga termasuk service')).toBe(totals.service)
    expect(amount(text, 'Harga termasuk pajak')).toBe(totals.tax)
    expect(text).not.toContain('Kembali')
  })

  it('compliment, diskon baris, diskon pesanan, dan pembulatan tunai tetap menjumlah ke total', () => {
    const lines = [
      { id: 'a', qty: 2, unitPrice: 25000, discount: 5000 },
      { id: 'b', qty: 1, unitPrice: 18000 },
    ]
    const totals = calculateTotals(lines, settings, 6300)
    const r = base({
      lines: [
        { name: 'Nasi Goreng', qty: 2, unitPrice: 25000, modifiers: [], note: null, discount: 5000, discountLabel: '10%', compliment: false },
        { name: 'Es Teh', qty: 1, unitPrice: 18000, modifiers: [], note: null, discount: 0, compliment: false },
        { name: 'Kerupuk', qty: 1, unitPrice: 3000, modifiers: [], note: null, discount: 0, compliment: true },
      ],
      totals,
      orderDiscount: 6300,
      orderDiscountLabel: '10%',
      cashRounding: -(totals.total % 100),
      payments: [{ name: 'Tunai', amount: 100000 }],
    })
    const text = renderPlainText(receiptDocument(r))
    expect(text).toContain('Compliment')
    expect(text).toContain('Diskon 10%')
    const sum = amount(text, 'Subtotal') - amount(text, 'Diskon 10%') + amount(text, 'Service') + amount(text, 'Pajak')
    expect(sum).toBe(totals.total)
    expect(amount(text, 'TOTAL')).toBe(totals.total)
    expect(amount(text, 'Dibayar')).toBe(totals.total + r.cashRounding)
  })

  it('cetak ulang diberi tanda SALINAN; struk asli tidak', () => {
    expect(JSON.stringify(receiptDocument(base()).ops)).not.toContain('SALINAN')
    expect(JSON.stringify(receiptDocument(base({ copy: true })).ops)).toContain('SALINAN')
  })

  it('struk tanpa internet diberi tanda; pesanan meja tanpa antrean', () => {
    const text = renderPlainText(receiptDocument(base({ pending: true, label: 'Meja A1', queueNumber: null })))
    expect(text).toContain('Dicatat tanpa internet')
    expect(text).toContain('Meja A1')
    expect(text).not.toContain('ANTREAN')
  })
})

describe('tiket dapur pesanan langsung', () => {
  const ticket = (over: Partial<OrderKitchen> = {}) =>
    renderPlainText(
      kitchenDocument({
        customer: null,
        queueNumber: null,
        label: 'Makan di Tempat',
        channelRef: null,
        billNumber: 'ZA1-K1-261209-0007',
        at: '2026-12-09T06:45:00Z',
        timeZone: 'Asia/Jakarta',
        lines: [{ name: 'Nasi Goreng', qty: 2, modifiers: ['Pedas'], note: 'tanpa bawang' }],
        ...over,
      }),
    )

  it('nama pelanggan besar, lalu antrean, jenis pesanan, nomor struk, jam; item tanpa harga', () => {
    const text = ticket({ customer: 'Budi', queueNumber: 12 })
    expect(text).toContain('Budi')
    expect(text).toContain('Antrean 12')
    expect(text).toContain('Makan di Tempat')
    expect(text).toContain('Struk ZA1-K1-261209-0007')
    expect(text).toContain('Jam 13:45')
    expect(text).toContain('2x Nasi Goreng')
    expect(text).toContain('- Pedas')
    expect(text).toContain('* tanpa bawang')
    expect(text).not.toContain('25.000')
    expect(text.match(/Makan di Tempat/gi)).toHaveLength(1)
  })

  it('tanpa nama: nomor antrean besar; tanpa keduanya: nomor struk pendek', () => {
    expect(ticket({ queueNumber: 12 })).toContain('ANTREAN 12')
    expect(ticket()).toContain('#0007')
  })

  it('pesanan online membawa nomor pesanan kanal', () => {
    expect(ticket({ label: 'GoFood', channelRef: 'F-123' })).toContain('GoFood #F-123')
  })
})

describe('struk dengan penanda', () => {
  it('nama pelanggan atau nomor meja tercetak', () => {
    expect(renderPlainText(receiptDocument(base({ customer: 'Meja 5' })))).toContain('Untuk: Meja 5')
  })
})

describe('kepala dan kaki struk outlet', () => {
  it('alamat, telepon, NPWP di kepala; teks penutup menggantikan Terima kasih', () => {
    const text = renderPlainText(
      receiptDocument(base({ header: { logo: null, address: 'Jl. Melati 5\nBandung', phone: '0812 3456', taxId: '01.234.567.8-901.000', footer: 'Sampai jumpa lagi' } })),
    )
    const head = text.split('-'.repeat(32))[0]!
    expect(head).toContain('Jl. Melati 5')
    expect(head).toContain('Bandung')
    expect(head).toContain('Telp 0812 3456')
    expect(head).toContain('NPWP 01.234.567.8-901.000')
    expect(text).toContain('Sampai jumpa lagi')
    expect(text).not.toContain('Terima kasih')
  })

  it('logo dicetak paling atas; isian kosong tidak dicetak', () => {
    const doc = receiptDocument(base({ header: { logo: { width: 8, height: 1, data: '/w==' }, address: '', phone: '', taxId: '', footer: '' } }))
    expect(doc.ops[0]).toMatchObject({ t: 'image' })
    const text = renderPlainText(doc)
    expect(text).not.toContain('Telp')
    expect(text).not.toContain('NPWP')
    expect(text).toContain('Terima kasih')
  })
})
