'use client'

import { Printer } from 'lucide-react'
import { useEffect, useState } from 'react'
import { escPosBase64, newDocument, withPaper, type PaperMm } from '@/lib/printing/escpos'
import { hasLanBridge, isWindowsApp, sendDirect } from '@/lib/printing/lan'

/** Cetak percobaan ke tiap printer yang tersimpan. Hanya bisa dari aplikasi Android. */
export function TestPrint({ printers }: { printers: { name: string; ip: string; paper: PaperMm }[] }) {
  const [inApp, setInApp] = useState<boolean>()
  const [status, setStatus] = useState('')
  useEffect(() => setInApp(hasLanBridge() || isWindowsApp()), [])

  if (inApp === undefined || printers.length === 0) return null
  if (!inApp) return <p className="hint">Tes cetak tersedia bila halaman ini dibuka di aplikasi Kontinu Kasir.</p>

  async function test(name: string, ip: string, paper: PaperMm) {
    setStatus(`Mengirim ke ${name}...`)
    const doc = newDocument()
    doc.ops.push(
      { t: 'text', text: 'TES CETAK', align: 'center', large: true },
      { t: 'text', text: name, align: 'center' },
      { t: 'text', text: ip, align: 'center' },
      // Garis selebar kertas: bila terlipat ke baris berikutnya, pilihan lebarnya salah.
      { t: 'rule' },
      { t: 'pair', left: 'Kertas', right: `${paper} mm` },
      { t: 'feed', lines: 2 },
    )
    try {
      await sendDirect({ ip, role: 'tes' }, escPosBase64(withPaper(doc, paper)))
      setStatus(`Terkirim ke ${name}. Periksa kertasnya.`)
    } catch (error) {
      setStatus(`${name}: ${(error as Error).message}`)
    }
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        {printers.map(p => (
          <button key={p.name} type="button" className="btn" onClick={() => void test(p.name, p.ip, p.paper)}>
            <Printer className="size-4" />
            Tes {p.name}
          </button>
        ))}
      </div>
      <p role="status" className="small text-ink-muted">
        {status}
      </p>
    </div>
  )
}
