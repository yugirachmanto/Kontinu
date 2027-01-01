'use client'

import { ImageUp, Printer, Trash2 } from 'lucide-react'
import { printJobs } from '@/app/kasir/print'
import { useEffect, useMemo, useRef, useState } from 'react'
import { paperDots, renderPlainText, withPaper, type PaperMm, type RasterImage } from '@/lib/printing/escpos'
import { logoSize, rasterBytes, rasterDot, toRaster } from '@/lib/printing/logo'
import { receiptDocument, type ReceiptHeader } from '@/lib/receipt'

const sizes = [
  { label: 'Kecil', width: 160 },
  { label: 'Sedang', width: 256 },
  { label: 'Besar', width: 384 },
] as const

/** Struk contoh untuk pratinjau. */
function sampleReceipt(business: string, outlet: string, header: ReceiptHeader) {
  return receiptDocument({
    business,
    outlet,
    header,
    billNumber: 'ZA1-K1-261209-0007',
    at: '2026-12-09T05:30:00Z',
    timeZone: 'Asia/Jakarta',
    cashier: 'Kasir',
    label: 'Makan di Tempat',
    queueNumber: 12,
    lines: [
      { name: 'Nasi Goreng', qty: 1, unitPrice: 25000, modifiers: ['Pedas'], note: null, discount: 0, compliment: false },
      { name: 'Es Teh', qty: 2, unitPrice: 8000, modifiers: [], note: null, discount: 0, compliment: false },
    ],
    totals: { gross: 41000, discount: 0, net: 41000, service: 0, tax: 0, rounding: 0, total: 41000 },
    orderDiscount: 0,
    serviceIncluded: false,
    taxIncluded: false,
    cashRounding: 0,
    payments: [{ name: 'Tunai', amount: 50000 }],
    change: 9000,
    pending: false,
  })
}

/** Logo hitam-putih seperti hasil printer: satu titik printer = satu piksel. */
function LogoCanvas({ image, className, dots = 384 }: { image: RasterImage; className?: string; dots?: number }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const canvas = ref.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return
    canvas.width = image.width
    canvas.height = image.height
    const bytes = rasterBytes(image)
    const out = ctx.createImageData(image.width, image.height)
    for (let y = 0; y < image.height; y++) {
      for (let x = 0; x < image.width; x++) {
        const v = rasterDot(image, bytes, x, y) ? 17 : 255
        const i = (y * image.width + x) * 4
        out.data[i] = v
        out.data[i + 1] = v
        out.data[i + 2] = v
        out.data[i + 3] = 255
      }
    }
    ctx.putImageData(out, 0, 0)
  }, [image])
  return <canvas ref={ref} className={className} style={{ imageRendering: 'pixelated', width: `${(image.width / dots) * 100}%` }} />
}

export function ReceiptFields({ business, outlet, initial, paper = 58 }: { business: string; outlet: string; initial: ReceiptHeader; paper?: PaperMm }) {
  const [address, setAddress] = useState(initial.address)
  const [phone, setPhone] = useState(initial.phone)
  const [taxId, setTaxId] = useState(initial.taxId)
  const [footer, setFooter] = useState(initial.footer)
  const [logo, setLogo] = useState<RasterImage | null>(initial.logo)
  const [source, setSource] = useState<ImageBitmap | null>(null)
  const [width, setWidth] = useState(256)
  const [threshold, setThreshold] = useState(128)
  const [photo, setPhoto] = useState(false)
  const [invert, setInvert] = useState(false)
  const [error, setError] = useState('')
  const file = useRef<HTMLInputElement>(null)

  // Gambar asli diubah ulang setiap kali ukuran, ambang, atau mode foto diganti.
  useEffect(() => {
    if (!source) return
    const size = logoSize(source.width, source.height, width)
    const canvas = document.createElement('canvas')
    canvas.width = size.width
    canvas.height = size.height
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.drawImage(source, 0, 0, size.width, size.height)
    // Tanpa latar putih: bagian transparan tetap transparan, supaya Balik Warna tidak menghitamkannya.
    setLogo(toRaster(ctx.getImageData(0, 0, size.width, size.height), threshold, photo, invert))
  }, [source, width, threshold, photo, invert])

  async function pick(f: File | undefined) {
    setError('')
    if (!f) return
    if (!f.type.startsWith('image/')) return setError('Pilih berkas gambar (PNG, JPG, atau SVG).')
    if (f.size > 5_000_000) return setError('Gambar paling besar 5 MB.')
    try {
      setSource(await createImageBitmap(f))
    } catch {
      setError('Gambar tidak bisa dibaca. Coba simpan ulang sebagai PNG.')
    }
  }

  const header: ReceiptHeader = { logo, address, phone, taxId, footer }
  const preview = useMemo(() => renderPlainText(withPaper(sampleReceipt(business, outlet, header), paper)), [paper, business, outlet, address, phone, taxId, footer, logo]) // eslint-disable-line react-hooks/exhaustive-deps
  const [, afterLogo] = logo ? preview.split(/^ *\[Logo\]\n/m) : [null, preview]

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_auto] lg:items-start">
      <div className="space-y-4">
        <input type="hidden" name="logo" value={logo?.data ?? ''} />
        <input type="hidden" name="logo_width" value={logo?.width ?? ''} />
        <input type="hidden" name="logo_height" value={logo?.height ?? ''} />

        <fieldset className="space-y-3">
          <legend className="mb-1">Logo</legend>
          {logo ? (
            <div className="rounded-md border border-line bg-white p-3">
              <LogoCanvas image={logo} dots={paperDots(paper)} className="mx-auto block max-w-full" />
            </div>
          ) : (
            <p className="small text-ink-muted">Belum ada logo. Struk dicetak tanpa logo.</p>
          )}
          <input ref={file} type="file" accept="image/*" className="sr-only" onChange={e => void pick(e.target.files?.[0])} />
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn" onClick={() => file.current?.click()}>
              <ImageUp className="size-4" />
              {logo ? 'Ganti Logo' : 'Pilih Logo'}
            </button>
            {logo && (
              <button
                type="button"
                className="btn btn-danger"
                onClick={() => {
                  setLogo(null)
                  setSource(null)
                  if (file.current) file.current.value = ''
                }}
              >
                <Trash2 className="size-4" />
                Hapus Logo
              </button>
            )}
          </div>
          {error && <p role="alert" className="small text-error">{error}</p>}
          {source && (
            <div className="space-y-3 rounded-md border border-line p-3">
              <div>
                <span className="block">Ukuran</span>
                <div className="mt-1 flex gap-2" role="group" aria-label="Ukuran logo">
                  {sizes.map(s => (
                    <button key={s.width} type="button" aria-pressed={width === s.width} className={`btn flex-1 ${width === s.width ? 'btn-primary' : ''}`} onClick={() => setWidth(s.width)}>
                      {s.label}
                    </button>
                  ))}
                </div>
              </div>
              <label className="block">
                Ketebalan
                <input type="range" min={40} max={220} step={4} value={threshold} onChange={e => setThreshold(Number(e.target.value))} className="mt-2 block w-full accent-brand" />
                <span className="hint">Geser ke kanan bila logo terlalu tipis, ke kiri bila terlalu gelap.</span>
              </label>
              <label className="flex min-h-12 cursor-pointer items-center justify-between gap-4">
                <span>
                  Mode Foto
                  <span className="small block text-ink-muted">Untuk logo dengan gradasi atau foto. Logo warna rata lebih tajam tanpa ini.</span>
                </span>
                <input type="checkbox" role="switch" className="switch" checked={photo} onChange={e => setPhoto(e.target.checked)} />
              </label>
              <label className="flex min-h-12 cursor-pointer items-center justify-between gap-4">
                <span>
                  Balik Warna
                  <span className="small block text-ink-muted">Untuk logo terang di atas latar gelap, supaya tidak tercetak sebagai kotak hitam.</span>
                </span>
                <input type="checkbox" role="switch" className="switch" checked={invert} onChange={e => setInvert(e.target.checked)} />
              </label>
            </div>
          )}
          <span className="hint">Printer hanya mencetak hitam-putih. Pratinjau di samping menunjukkan hasil cetaknya.</span>
        </fieldset>

        <label className="block">
          Alamat
          <textarea name="address" className="field h-auto py-2" rows={3} maxLength={160} value={address} onChange={e => setAddress(e.target.value)} placeholder="Jl. Melati No. 5, Bandung" />
          <span className="hint">Baris baru tetap jadi baris baru di struk.</span>
        </label>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block">
            Telepon
            <input name="phone" className="field" maxLength={30} value={phone} onChange={e => setPhone(e.target.value)} inputMode="tel" placeholder="0812 3456 7890" />
          </label>
          <label className="block">
            NPWP
            <input name="tax_id" className="field" maxLength={30} value={taxId} onChange={e => setTaxId(e.target.value)} placeholder="01.234.567.8-901.000" />
          </label>
        </div>
        <label className="block">
          Teks Penutup
          <textarea name="footer" className="field h-auto py-2" rows={2} maxLength={160} value={footer} onChange={e => setFooter(e.target.value)} placeholder="Terima kasih" />
          <span className="hint">Dicetak di bagian bawah struk. Kosong berarti &ldquo;Terima kasih&rdquo;.</span>
        </label>
      </div>

      <figure className={`w-full ${paper === 80 ? 'lg:w-[24rem]' : 'lg:w-[19rem]'}`}>
        <figcaption className="small mb-2 text-ink-muted">Pratinjau Struk {paper} mm</figcaption>
        <div className="rounded-md border border-line bg-white px-3 py-4 text-[#111b21] shadow-sm">
          {logo && <LogoCanvas image={logo} dots={paperDots(paper)} className="mx-auto mb-1 block" />}
          <pre className="overflow-hidden font-[ui-monospace,Consolas,monospace] text-[11px] leading-[15px]">{afterLogo}</pre>
        </div>
        <button type="button" className="btn btn-block mt-3" onClick={() => void printJobs([{ doc: withPaper(sampleReceipt(business, outlet, header), paper) }])}>
          <Printer className="size-4" />
          Cetak Contoh
        </button>
        <p className="hint">Dari tablet dengan RawBT atau aplikasi Kasir Windows. Belum perlu disimpan.</p>
      </figure>
    </div>
  )
}
