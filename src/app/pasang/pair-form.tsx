'use client'

import Link from 'next/link'
import { useEffect, useState, useTransition, type FormEvent } from 'react'
import { deviceNumber, pairedDeviceKey, type PairedDevice } from '@/lib/devices'
import { claimDevice } from './actions'

function readStored(): PairedDevice | null {
  try {
    const raw = localStorage.getItem(pairedDeviceKey)
    return raw ? (JSON.parse(raw) as PairedDevice) : null
  } catch {
    return null
  }
}

export function PairForm() {
  // undefined = belum dibaca dari tablet (render di server tidak tahu isinya); null = belum terpasang.
  const [stored, setStored] = useState<PairedDevice | null | undefined>(undefined)
  const [replacing, setReplacing] = useState(false)
  const [code, setCode] = useState('')
  const [message, setMessage] = useState('')
  const [pending, startTransition] = useTransition()

  useEffect(() => setStored(readStored()), [])

  function submit(event: FormEvent) {
    event.preventDefault()
    setMessage('')
    startTransition(async () => {
      const result = await claimDevice(code)
      if (!result.ok) {
        setMessage(result.message)
        return
      }
      localStorage.setItem(pairedDeviceKey, JSON.stringify(result.device))
      setStored(result.device)
      setReplacing(false)
      setCode('')
    })
  }

  if (stored === undefined) return null

  if (stored && !replacing) {
    return (
      <div className="card space-y-3">
        <p className="tag tag-ok">Terpasang</p>
        <p>
          Tablet ini terpasang sebagai{' '}
          <span className="font-semibold">
            {deviceNumber(stored.number)} {stored.name}
          </span>{' '}
          di {stored.outlet_name} ({stored.outlet_code}){stored.is_primary ? ', sebagai kasir utama' : ''}.
        </p>
        <p className="small text-ink-muted">
          Nama dan kasir utama bisa diubah di back office. Bila perangkat ini dicabut di back office, pasang ulang dengan kode baru.
        </p>
        <Link href="/kasir" className="btn btn-primary btn-block btn-lg">
          Buka Kasir
        </Link>
        <button type="button" className="btn btn-block" onClick={() => setReplacing(true)}>
          Pasang dengan Kode Lain
        </button>
      </div>
    )
  }

  return (
    <form onSubmit={submit} className="card space-y-4">
      <label className="block">
        Kode Pasang
        <input
          className="field text-center font-mono text-2xl tracking-widest uppercase"
          value={code}
          onChange={event => setCode(event.target.value)}
          maxLength={7}
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          autoFocus
          required
          placeholder="ABC-DEF"
        />
        <span className="hint">Kode didapat dari back office: Outlet, tab Perangkat, Tambah Perangkat. Berlaku 15 menit.</span>
      </label>
      {stored && (
        <p className="small text-ink-muted">
          Tablet ini sekarang terpasang sebagai {deviceNumber(stored.number)} {stored.name}. Kode baru akan menggantikannya.
        </p>
      )}
      {message && (
        <p role="status" className="small text-error">
          {message}
        </p>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        {stored && (
          <button type="button" className="btn" onClick={() => setReplacing(false)}>
            Batal
          </button>
        )}
        <button className="btn btn-primary btn-block btn-lg" disabled={pending}>
          {pending ? 'Memproses…' : 'Pasang'}
        </button>
      </div>
    </form>
  )
}
