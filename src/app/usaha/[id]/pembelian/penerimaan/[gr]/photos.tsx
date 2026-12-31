'use client'

import { Camera, X } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { Select } from '@/components/select'
import { shrink } from '@/lib/image'
import { photoKindLabel, PURCHASE_BUCKET, type PhotoKind } from '@/lib/receiving'
import { browserClient } from '@/lib/supabase/browser'
import { addPhoto, removePhoto } from '../../receiving-actions'

export interface Photo {
  id: string
  kind: PhotoKind
  label: string
  url: string | null
}

/** Foto bukti GR. Di draf bisa ditambah dan dihapus. */
export function Photos({
  business,
  receipt,
  folder,
  photos,
  editable,
  rejected,
}: {
  business: string
  receipt: string
  /** business_id/outlet_id/gr/receipt_id */
  folder: string
  photos: Photo[]
  editable: boolean
  /** Item yang ditolak dan perlu foto. */
  rejected: { id: string; name: string }[]
}) {
  const router = useRouter()
  const [kind, setKind] = useState('nota')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function upload(file: File | undefined, target: string, item: string | null) {
    if (!file) return
    setBusy(true)
    setError('')
    try {
      const path = `${folder}/${crypto.randomUUID()}.jpg`
      const { error: failed } = await browserClient()
        .storage.from(PURCHASE_BUCKET)
        .upload(path, await shrink(file), { contentType: 'image/jpeg' })
      if (failed) throw failed
      const result = await addPhoto(business, receipt, target, path, item)
      if (!result.ok) setError(result.message)
      router.refresh()
    } catch {
      setError('Foto belum terunggah. Periksa koneksi internet lalu coba lagi.')
    } finally {
      setBusy(false)
    }
  }

  const button = (text: string, target: string, item: string | null) => (
    <label key={`${target}-${item}`} className={`btn ${busy ? 'pointer-events-none opacity-60' : 'cursor-pointer'}`}>
      <Camera className="size-4" />
      {busy ? 'Mengunggah…' : text}
      <input
        type="file"
        accept="image/*"
        capture="environment"
        className="sr-only"
        disabled={busy}
        onChange={e => {
          void upload(e.target.files?.[0], target, item)
          e.target.value = ''
        }}
      />
    </label>
  )

  return (
    <section className="space-y-3 rounded-md border border-line bg-surface-200 p-4">
      <h2 className="heading">Foto Bukti</h2>
      {editable && <p className="small text-ink-muted">Wajib minimal satu: nota, invoice, surat jalan, atau foto barang bila vendor tidak memberi dokumen.</p>}
      {photos.length === 0 ? (
        <p className="small text-ink-muted">Belum ada foto.</p>
      ) : (
        <ul className="flex flex-wrap gap-3">
          {photos.map(p => (
            <li key={p.id} className="space-y-1">
              {p.url && (
                <a href={p.url} target="_blank" rel="noreferrer">
                  {/* Foto privat lewat tautan sementara. */}
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={p.url} alt={p.label} className="h-28 w-28 rounded-md border border-line object-cover" />
                </a>
              )}
              <span className="small flex items-center gap-1">
                {p.label}
                {editable && (
                  <button
                    type="button"
                    className="btn btn-ghost tip"
                    data-tip="Hapus Foto"
                    aria-label={`Hapus Foto ${p.label}`}
                    onClick={async () => {
                      const result = await removePhoto(business, p.id)
                      if (!result.ok) setError(result.message)
                      router.refresh()
                    }}
                  >
                    <X className="size-4" />
                  </button>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
      {editable && (
        <div className="flex flex-wrap items-end gap-3">
          <div className="w-48">
            <Select
              label="Jenis Foto"
              name="photo-kind"
              defaultValue={kind}
              options={(['nota', 'invoice', 'surat_jalan', 'barang'] as const).map(k => ({ value: k, label: photoKindLabel[k] }))}
              onChange={setKind}
            />
          </div>
          {button('Ambil Foto', kind, null)}
          {rejected.map(r => button(`Foto Ditolak: ${r.name}`, 'ditolak', r.id))}
        </div>
      )}
      {error && (
        <p role="alert" className="small text-error">
          {error}
        </p>
      )}
    </section>
  )
}
