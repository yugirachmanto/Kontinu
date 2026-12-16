import { describe, expect, it } from 'vitest'
import type { Entry } from '../../src/lib/outbox'
import { renderPlainText } from '../../src/lib/printing/escpos'
import { kitchenDocuments } from '../../src/lib/receipt'
import { resolveStation, stationGroups, stationLabel } from '../../src/lib/stations'
import { kitchenItems, kitchenTickets, markStationPrinted, stationPrinted, type KitchenMeta, type SentLine } from '../../src/lib/table-order'

const dapur = { id: 'dapur', name: 'Dapur' }
const bar = { id: 'bar', name: 'Bar' }

const line = (name: string, station?: { id: string; name: string }): SentLine => ({
  menu_item_id: name,
  name,
  qty: 1,
  unit_price: 10000,
  modifiers: [],
  note: null,
  ...(station ? { station_id: station.id, station_name: station.name } : {}),
})

function entry(lines: SentLine[], extra: Partial<KitchenMeta> = {}, result?: Record<string, unknown>): Entry {
  const meta: KitchenMeta = { table_order_id: 't', table_name: 'A1', lines, sent_at: '2026-12-17T05:00:00Z', printed: false, ...extra }
  return { kind: 'kitchen', shift_id: 's', payload: {}, meta, created_at: meta.sent_at, status: result ? 'sent' : 'pending', attempts: 0, result }
}

describe('stall', () => {
  it('pengecualian menu, lalu stall kategori, lalu stall pertama; stall nonaktif dilewati', () => {
    const categories = new Map([['minuman', 'bar']])
    expect(resolveStation([dapur, bar], categories, { category_id: 'makanan' })).toBe(dapur)
    expect(resolveStation([dapur, bar], categories, { category_id: 'minuman' })).toBe(bar)
    expect(resolveStation([dapur, bar], categories, { category_id: 'minuman', station_id: 'dapur' })).toBe(dapur)
    // Bar nonaktif (tidak ada di daftar stall aktif): ikut stall pertama.
    expect(resolveStation([dapur], categories, { category_id: 'minuman', station_id: 'bar' })).toBe(dapur)
    expect(resolveStation([], categories, { category_id: 'minuman' })).toBeUndefined()
  })

  it('satu kiriman dikelompokkan per stall, urut kemunculan pertama', () => {
    const groups = stationGroups([line('Nasi', dapur), line('Kopi', bar), line('Mie', dapur)])
    expect(groups.map(g => [g.name, g.lines.map(l => l.name)])).toEqual([
      ['Dapur', ['Nasi', 'Mie']],
      ['Bar', ['Kopi']],
    ])
    // Tiket lama tanpa stall: satu kelompok.
    expect(stationGroups([line('Nasi'), line('Kopi')]).map(g => [g.key, g.name])).toEqual([['', null]])
    expect(stationLabel(null)).toBe('Dapur')
  })

  it('kiriman meja: satu tiket per stall, berisi item stall itu saja, nama stall di kepala, tanpa harga', () => {
    const e = entry([line('Nasi', dapur), line('Kopi', bar)], { pax: 4, sent_by_name: 'Rina', waiter_order_id: 'w' })
    const tickets = kitchenTickets(e, 'Asia/Jakarta')
    expect(tickets.map(t => t.name)).toEqual(['Dapur', 'Bar'])
    const barText = renderPlainText(tickets[1]!.doc)
    expect(barText).toContain('BAR')
    expect(barText).toContain('MEJA A1')
    expect(barText).toContain('4 tamu')
    expect(barText).toContain('Pelayan: Rina')
    expect(barText).toContain('1x Kopi')
    expect(barText).not.toContain('Nasi')
    expect(barText).not.toContain('10.000')
    expect(kitchenTickets(e, 'Asia/Jakarta', 'bar').map(t => t.name)).toEqual(['Bar'])
  })

  it('setelah terkirim, stall dari jawaban server yang dipakai (cetak ulang)', () => {
    const e = entry([line('Kopi', dapur)], {}, { number: 2, items: [line('Kopi', bar)] })
    expect(kitchenTickets(e, 'Asia/Jakarta').map(t => t.name)).toEqual(['Bar'])
    expect(renderPlainText(kitchenTickets(e, 'Asia/Jakarta')[0]!.doc)).toContain('Kiriman 2')
  })

  it('status tercetak per stall', () => {
    const meta = (entry([line('Nasi', dapur), line('Kopi', bar)]).meta as KitchenMeta)
    const half = markStationPrinted(meta, ['dapur', 'bar'], 'dapur')
    expect([half.printed, stationPrinted(half, 'dapur'), stationPrinted(half, 'bar')]).toEqual([false, true, false])
    const all = markStationPrinted(half, ['dapur', 'bar'], 'bar')
    expect(all.printed).toBe(true)
    expect(stationPrinted(all, 'bar')).toBe(true)
    // Tiket lama yang sudah ditandai tercetak tetap tercetak di semua stall.
    expect(stationPrinted({ printed: true }, '')).toBe(true)
  })

  it('isi kiriman dari tablet membawa stall menu', () => {
    const items = new Map([['kopi', { id: 'kopi', category_id: 'minuman', name: 'Kopi', price: 15000, groups: [], station: bar }]])
    const { payload, lines } = kitchenItems([{ key: 'k', itemId: 'kopi', modifierIds: [], qty: 1, note: '' }], items)
    expect(lines[0]).toMatchObject({ station_id: 'bar', station_name: 'Bar' })
    // Server menentukan stall sendiri; payload tidak berubah.
    expect(payload[0]).not.toHaveProperty('station_id')
  })

  it('bayar di depan: satu tiket per stall dengan nomor antrean dan kasir', () => {
    const docs = kitchenDocuments({
      customer: null,
      queueNumber: 7,
      label: 'Bawa Pulang',
      channelRef: null,
      billNumber: 'ZA1-K1-261217-0007',
      at: '2026-12-17T05:00:00Z',
      timeZone: 'Asia/Jakarta',
      cashier: 'Budi',
      lines: [
        { name: 'Nasi', qty: 1, modifiers: [], note: null, station_id: 'dapur', station_name: 'Dapur' },
        { name: 'Kopi', qty: 2, modifiers: [], note: 'tanpa gula', station_id: 'bar', station_name: 'Bar' },
      ],
    })
    expect(docs.map(d => d.name)).toEqual(['Dapur', 'Bar'])
    const text = renderPlainText(docs[1]!.doc)
    expect(text).toContain('BAR')
    expect(text).toContain('ANTREAN 7')
    expect(text).toContain('Kasir: Budi')
    expect(text).toContain('2x Kopi')
    expect(text).not.toContain('Nasi')
  })
})
