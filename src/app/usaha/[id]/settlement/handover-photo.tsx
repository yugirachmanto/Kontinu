'use client'

import { Camera } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { HANDOVER_BUCKET } from '@/lib/settlement'
import { browserClient } from '@/lib/supabase/browser'

const LONGEST_SIDE = 1600

/** Perkecil foto di perangkat: sisi terpanjang sekitar 1600 px, JPEG. */
async function shrink(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file)
  const scale = Math.min(1, LONGEST_SIDE / Math.max(bitmap.width, bitmap.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(bitmap.width * scale)
  canvas.height = Math.round(bitmap.height * scale)
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  bitmap.close()
  return new Promise((resolve, reject) => canvas.toBlob(b => (b ? resolve(b) : reject(new Error('jpeg'))), 'image/jpeg', 0.8))
}

/** Unggah atau ganti foto serah terima uang untuk versi Settlement berikutnya. */
export function HandoverPhoto({ path, url, required }: { path: string; url: string | null; required: boolean }) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function upload(file: File | undefined) {
    if (!file) return
    setBusy(true)
    setError('')
    try {
      const blob = await shrink(file)
      const { error: failed } = await browserClient().storage.from(HANDOVER_BUCKET).upload(path, blob, { upsert: true, contentType: 'image/jpeg' })
      if (failed) throw failed
      router.refresh()
    } catch {
      setError('Foto belum terunggah. Periksa koneksi internet lalu coba lagi.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-3">
      {url ? (
        // Foto privat lewat tautan sementara; tidak perlu dioptimalkan Next.
        // eslint-disable-next-line @next/next/no-img-element
        <img src={url} alt="Foto serah terima uang" className="max-h-64 rounded-md border border-line object-contain" />
      ) : (
        <p className="small text-ink-muted">
          {required ? 'Wajib: Settlement belum bisa dikunci sebelum foto terunggah.' : 'Belum ada foto. Boleh dilewati.'}
        </p>
      )}
      <label className={`btn ${url ? '' : 'btn-primary'} ${busy ? 'pointer-events-none opacity-60' : 'cursor-pointer'}`}>
        <Camera className="size-4" />
        {busy ? 'Mengunggah…' : url ? 'Ganti Foto' : 'Ambil Foto'}
        <input
          type="file"
          accept="image/*"
          capture="environment"
          className="sr-only"
          disabled={busy}
          onChange={e => {
            void upload(e.target.files?.[0])
            e.target.value = ''
          }}
        />
      </label>
      {error && (
        <p role="alert" className="small text-error">
          {error}
        </p>
      )}
    </div>
  )
}
