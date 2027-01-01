'use client'

import { Paperclip } from 'lucide-react'
import { useState } from 'react'
import { shrink } from '@/lib/image'
import { PURCHASE_BUCKET } from '@/lib/receiving'
import { browserClient } from '@/lib/supabase/browser'

/** Unggah bukti transfer (foto atau PDF) ke berkas pembelian outlet itu. */
export function ProofField({
  business,
  outlet,
  onUploaded,
  folder = 'pay',
  label = 'Unggah Bukti Transfer',
}: {
  business: string
  outlet: string
  onUploaded: (path: string) => void
  folder?: 'pay' | 'petty' | 'direct'
  label?: string
}) {
  const [name, setName] = useState<string | null>(null)
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function attach(chosen: File | undefined) {
    if (!chosen) return
    setUploading(true)
    setError(null)
    try {
      const pdf = chosen.type === 'application/pdf'
      const body = pdf ? chosen : await shrink(chosen)
      const path = `${business}/${outlet}/${folder}/${crypto.randomUUID()}.${pdf ? 'pdf' : 'jpg'}`
      const { error: failed } = await browserClient()
        .storage.from(PURCHASE_BUCKET)
        .upload(path, body, { contentType: pdf ? 'application/pdf' : 'image/jpeg' })
      if (failed) throw failed
      setName(chosen.name)
      onUploaded(path)
    } catch {
      setError('Berkas belum terunggah. Gunakan foto atau PDF di bawah 5 MB, lalu coba lagi.')
    } finally {
      setUploading(false)
    }
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-3">
        <label className={`btn ${uploading ? 'pointer-events-none opacity-60' : 'cursor-pointer'}`}>
          <Paperclip className="size-4" />
          {uploading ? 'Mengunggah…' : name ? 'Ganti Berkas' : label}
          <input
            type="file"
            accept="image/*,application/pdf"
            className="sr-only"
            disabled={uploading}
            onChange={e => {
              void attach(e.target.files?.[0])
              e.target.value = ''
            }}
          />
        </label>
        {name && <span className="small text-ink-muted">{name}</span>}
      </div>
      {error && (
        <p role="alert" className="small text-error">
          {error}
        </p>
      )}
    </div>
  )
}
