import { describe, expect, it } from 'vitest'
import { draftFrom, lineWarnings, readRequest, replyText } from '../../src/lib/invoice-read'

const line = { text: 'Beras', qty: 10, unit: 'KG', unit_price: 15000, line_total: 150000, match: 1, sure: true }
const answer = (over: object) => JSON.stringify({ document_type: 'nota', invoice_date: '2027-01-02', lines: [line], ...over })

describe('baca invoice', () => {
  it('mengirim foto sebagai gambar dan PDF sebagai berkas, tanpa disimpan', () => {
    const lines = [{ name: 'Beras', uom: 'KG', remaining: 10, price: 15000 }]
    const photo = readRequest('m', { base64: 'QQ==', pdf: false }, lines)
    expect(photo.store).toBe(false)
    expect(photo.input[0]!.content[1]).toMatchObject({ type: 'input_image', image_url: 'data:image/jpeg;base64,QQ==' })
    expect(readRequest('m', { base64: 'QQ==', pdf: true }, lines).input[0]!.content[1]).toMatchObject({ type: 'input_file' })
  })

  it('menyaring jawaban: baris GR tidak dikenal, dipakai dua kali, angka dan tanggal ngawur', () => {
    const draft = draftFrom(answer({ invoice_date: '02/01/2027', tax: -5, lines: [line, line, { ...line, match: 9, qty: '3' }] }), 1)!
    expect(draft.lines.map(l => l.match)).toEqual([0, null, null])
    expect(draft.lines[2]!.qty).toBeNull()
    expect(draft).toMatchObject({ date: null, tax: null, number: null })
    expect(draftFrom('bukan json', 1)).toBeNull()
  })

  it('baris yang dicoret tidak ditagih dan tidak mengambil barang GR', () => {
    const draft = draftFrom(answer({ lines: [{ ...line, cancelled: true }, line], unsure_fields: ['total', 'ngawur'] }), 1)!
    expect(draft.lines.map(l => [l.match, l.cancelled])).toEqual([[null, true], [0, false]])
    expect(draft.unsure).toEqual(['total'])
  })

  it('memberi alasan periksa bila ragu, tak terbaca, atau hitungan baris tidak cocok', () => {
    const [read] = draftFrom(answer({}), 1)!.lines
    expect(lineWarnings(read!)).toEqual({ qty: undefined, price: undefined })
    expect(lineWarnings({ ...read!, sure: false }).price).toContain('Kurang yakin')
    expect(lineWarnings({ ...read!, qty: null }).qty).toContain('Tidak terbaca')
    expect(lineWarnings({ ...read!, qty: 2 }).qty).toContain('tidak sama')
  })

  it('hanya menerima jawaban yang selesai', () => {
    const output = [{ type: 'reasoning' }, { type: 'message', content: [{ type: 'output_text', text: '{}' }] }]
    expect(replyText({ status: 'completed', output })).toBe('{}')
    expect(replyText({ status: 'incomplete', output })).toBeNull()
    expect(replyText({ status: 'completed', output: [{ type: 'message', content: [{ type: 'refusal' }] }] })).toBeNull()
  })
})
