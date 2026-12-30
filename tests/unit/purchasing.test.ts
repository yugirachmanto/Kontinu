import { describe, expect, it } from 'vitest'
import { normalizeWhatsapp, orderMessage, whatsappLink } from '../../src/lib/purchasing'

describe('WhatsApp', () => {
  it('menormalkan nomor Indonesia dan menolak yang tidak dikenali', () => {
    expect(normalizeWhatsapp('0812-3456-7890')).toBe('6281234567890')
    expect(normalizeWhatsapp('+62 812 3456 7890')).toBe('6281234567890')
    expect(normalizeWhatsapp('81234567890')).toBe('6281234567890')
    expect(normalizeWhatsapp('  ')).toBeNull()
    expect(normalizeWhatsapp('abc')).toBeUndefined()
    expect(normalizeWhatsapp('123')).toBeUndefined()
  })

  it('menggabungkan baris item yang sama dan tidak memuat harga', () => {
    const text = orderMessage({
      number: 'PO-U1-2612-0001',
      business: 'Usaha',
      outlet: 'Pusat',
      vendor: 'PT Kopi',
      needDate: '2026-12-31',
      note: null,
      lines: [
        { name: 'Biji Kopi', uom: 'KG', qty: 1 },
        { name: 'Biji Kopi', uom: 'KG', qty: 1.5 },
      ],
    })
    expect(text).toContain('1. Biji Kopi - 2,5 KG')
    expect(text).toContain('31 Des 2026')
    expect(text).not.toContain('Rp')
    expect(whatsappLink('628', 'a & b')).toBe('https://wa.me/628?text=a%20%26%20b')
  })
})
