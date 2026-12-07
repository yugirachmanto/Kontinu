'use client'

import Link from 'next/link'
import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { cashierError, differenceKind, differenceName } from '@/lib/cashier'
import { deviceNumber, formatTime, pairedDeviceKey, type PairedDevice } from '@/lib/devices'
import { formatAmount, formatRupiah, parsePrice } from '@/lib/menu'
import { formatBusinessDate } from '@/lib/shifts'
import { browserClient } from '@/lib/supabase/browser'
import { ShiftHistory } from './history'
import { SaleScreen } from './sale'

interface OpenShift {
  id: string
  number: number
  device_id: string
  business_day_id: string
  opened_at: string
  opening_cash: number
  business_date: string
  device_number: number
}

interface ClosedShift {
  number: number
  opening_cash: number
  expected_cash: number
  counted_cash: number
  difference: number
}

type State =
  | { kind: 'loading' }
  | { kind: 'unpaired' }
  | { kind: 'revoked' }
  | { kind: 'failed'; message: string }
  | { kind: 'ready'; shift: OpenShift | null; defaultCash: number; timezone: string }

function readDevice(): PairedDevice | null {
  try {
    const raw = localStorage.getItem(pairedDeviceKey)
    return raw ? (JSON.parse(raw) as PairedDevice) : null
  } catch {
    return null
  }
}

/** Kolom rupiah besar untuk layar sentuh. */
function MoneyField({ label, value, onChange, hint }: { label: string; value: string; onChange: (v: string) => void; hint: string }) {
  return (
    <label className="block">
      {label}
      <div className="relative mt-1">
        <span className="pointer-events-none absolute inset-y-0 left-4 flex items-center text-xl text-ink-muted">Rp</span>
        <input
          className="field mt-0 h-14 pl-14 font-mono text-2xl"
          inputMode="numeric"
          value={value}
          onChange={event => onChange(event.target.value)}
          onBlur={() => {
            const parsed = parsePrice(value)
            if (typeof parsed === 'number') onChange(formatAmount(parsed))
          }}
          autoComplete="off"
          autoFocus
          required
        />
      </div>
      <span className="hint">{hint}</span>
    </label>
  )
}

export function Cashier({ email }: { email: string }) {
  const [device, setDevice] = useState<PairedDevice | null | undefined>(undefined)
  const [state, setState] = useState<State>({ kind: 'loading' })
  const [cash, setCash] = useState('')
  const [closing, setClosing] = useState(false)
  const [history, setHistory] = useState(false)
  const [closed, setClosed] = useState<ClosedShift | null>(null)
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)

  const load = useCallback(async (d: PairedDevice) => {
    const supabase = browserClient()
    const [me, shift, settings, outlet] = await Promise.all([
      supabase.from('devices').select('revoked_at').eq('id', d.device_id).maybeSingle(),
      supabase
        .from('shifts')
        .select('id, number, device_id, business_day_id, opened_at, opening_cash, business_days(business_date), devices(number)')
        .eq('outlet_id', d.outlet_id)
        .is('closed_at', null)
        .maybeSingle(),
      supabase.from('charge_settings').select('opening_cash').eq('outlet_id', d.outlet_id).maybeSingle(),
      supabase.from('outlets').select('timezone').eq('id', d.outlet_id).maybeSingle(),
    ])
    if (me.error || shift.error || settings.error || outlet.error) {
      setState({ kind: 'failed', message: cashierError(me.error ?? shift.error ?? settings.error ?? outlet.error) })
      return
    }
    // Tidak terlihat berarti dicabut, dihapus, atau akun ini tidak punya akses ke outletnya.
    if (!me.data || me.data.revoked_at || !outlet.data) {
      setState({ kind: 'revoked' })
      return
    }
    const row = shift.data as
      | (Omit<OpenShift, 'business_date' | 'device_number'> & {
          business_days: { business_date: string } | null
          devices: { number: number } | null
        })
      | null
    const defaultCash = (settings.data?.opening_cash as number | undefined) ?? 0
    setState({
      kind: 'ready',
      timezone: outlet.data.timezone as string,
      defaultCash,
      shift: row
        ? {
            id: row.id,
            number: row.number,
            device_id: row.device_id,
            business_day_id: row.business_day_id,
            opened_at: row.opened_at,
            opening_cash: row.opening_cash,
            business_date: row.business_days?.business_date ?? '',
            device_number: row.devices?.number ?? 0,
          }
        : null,
    })
    setCash(formatAmount(defaultCash))
  }, [])

  useEffect(() => {
    const d = readDevice()
    setDevice(d)
    if (d) void load(d)
    else setState({ kind: 'unpaired' })
  }, [load])

  async function openShift(event: FormEvent) {
    event.preventDefault()
    if (!device) return
    const amount = parsePrice(cash)
    if (typeof amount !== 'number') {
      setMessage('Isi modal awal dalam rupiah, misalnya 200.000.')
      return
    }
    setBusy(true)
    setMessage('')
    const { error } = await browserClient().rpc('open_shift', { device_token: device.token, opening_cash: amount })
    setBusy(false)
    if (error) {
      setMessage(cashierError(error))
      return
    }
    await load(device)
  }

  async function closeShift(event: FormEvent) {
    event.preventDefault()
    if (!device) return
    const amount = parsePrice(cash)
    if (typeof amount !== 'number') {
      setMessage('Isi hasil hitung kas dalam rupiah. Isi 0 bila laci kosong.')
      return
    }
    setBusy(true)
    setMessage('')
    const { data, error } = await browserClient().rpc('close_shift', { device_token: device.token, counted_cash: amount })
    setBusy(false)
    if (error) {
      setMessage(cashierError(error))
      return
    }
    setClosed(data as ClosedShift)
    setClosing(false)
    await load(device)
  }

  function startClosing() {
    setCash('')
    setMessage('')
    setClosing(true)
  }

  function cancelClosing() {
    setClosing(false)
    setMessage('')
  }

  const header = device && (
    <header className="mb-4 flex items-start justify-between gap-3">
      <div>
        <h1 className="text-2xl font-bold">{device.outlet_name}</h1>
        <p className="small text-ink-muted">
          {deviceNumber(device.number)} {device.name} · {email}
        </p>
      </div>
      <span className="tag font-mono">{device.outlet_code}</span>
    </header>
  )

  const error = message && (
    <p role="alert" className="small text-error">
      {message}
    </p>
  )

  if (device === undefined || state.kind === 'loading') {
    return (
      <main className="page">
        <p className="small text-ink-muted">Memuat…</p>
      </main>
    )
  }

  if (state.kind === 'unpaired' || state.kind === 'revoked' || !device) {
    return (
      <main className="page space-y-4">
        <h1 className="text-2xl font-bold">Kasir</h1>
        <div className="card space-y-3">
          <p>
            {state.kind === 'revoked'
              ? 'Perangkat ini sudah dicabut di back office, atau akun Anda tidak punya akses ke outletnya.'
              : 'Perangkat ini belum dipasang ke outlet.'}
          </p>
          <p className="small text-ink-muted">Minta kode pasang di back office: Outlet, tab Perangkat, Tambah Perangkat.</p>
          <Link href="/pasang" className="btn btn-primary btn-block btn-lg">
            Pasang Perangkat
          </Link>
        </div>
      </main>
    )
  }

  if (state.kind === 'failed') {
    return (
      <main className="page space-y-4">
        {header}
        <div className="card space-y-3">
          <p className="text-error">{state.message}</p>
          <button type="button" className="btn btn-block btn-lg" onClick={() => void load(device)}>
            Coba Lagi
          </button>
        </div>
      </main>
    )
  }

  const { shift, timezone } = state

  if (closed) {
    const kind = differenceKind(closed.difference)
    return (
      <main className="page space-y-4">
        {header}
        <section className="card space-y-4">
          <h2 className="heading">Shift {closed.number} Ditutup</h2>
          <dl className="divide-y divide-line">
            {(
              [
                ['Modal Awal', formatRupiah(closed.opening_cash)],
                ['Kas Seharusnya', formatRupiah(closed.expected_cash)],
                ['Kas Dihitung', formatRupiah(closed.counted_cash)],
              ] as const
            ).map(([label, value]) => (
              <div key={label} className="flex justify-between gap-4 py-2">
                <dt className="text-ink-muted">{label}</dt>
                <dd className="font-mono">{value}</dd>
              </div>
            ))}
            <div className="flex justify-between gap-4 py-2 font-semibold">
              <dt>Selisih</dt>
              <dd className={`font-mono ${kind === 'exact' ? '' : 'text-error'}`}>
                {differenceName[kind]}
                {kind !== 'exact' && ` ${formatRupiah(Math.abs(closed.difference))}`}
              </dd>
            </div>
          </dl>
          <button type="button" className="btn btn-primary btn-block btn-lg" onClick={() => setClosed(null)}>
            Selesai
          </button>
        </section>
      </main>
    )
  }

  if (!shift) {
    return (
      <main className="page space-y-4">
        {header}
        <form onSubmit={openShift} className="card space-y-4">
          <h2 className="heading">Buka Shift</h2>
          <MoneyField
            label="Modal Awal"
            value={cash}
            onChange={setCash}
            hint="Uang di laci sebelum mulai berjualan. Ubah bila berbeda dari bawaan outlet."
          />
          {error}
          <button className="btn btn-primary btn-block btn-lg" disabled={busy}>
            {busy ? 'Membuka…' : 'Buka Shift'}
          </button>
        </form>
      </main>
    )
  }

  if (shift.device_id !== device.device_id) {
    return (
      <main className="page space-y-4">
        {header}
        <div className="card space-y-3">
          <p>
            Shift {shift.number} sedang terbuka di perangkat {deviceNumber(shift.device_number)} sejak{' '}
            {formatTime(shift.opened_at, timezone)}.
          </p>
          <p className="small text-ink-muted">Satu outlet hanya punya satu shift terbuka. Tutup dari perangkat itu dulu.</p>
          <button type="button" className="btn btn-block btn-lg" onClick={() => void load(device)}>
            Muat Ulang
          </button>
        </div>
      </main>
    )
  }

  if (closing) {
    return (
      <main className="page space-y-4">
        {header}
        <form onSubmit={closeShift} className="card space-y-4">
          <h2 className="heading">Tutup Shift {shift.number}</h2>
          <MoneyField
            label="Kas Dihitung"
            value={cash}
            onChange={setCash}
            hint="Hitung semua uang tunai di laci, termasuk modal awal. Kas seharusnya ditampilkan setelah disimpan."
          />
          {error}
          <div className="flex gap-2">
            <button type="button" className="btn btn-lg flex-1" onClick={cancelClosing} disabled={busy}>
              Batal
            </button>
            <button className="btn btn-primary btn-lg flex-1" disabled={busy}>
              {busy ? 'Menutup…' : 'Tutup Shift'}
            </button>
          </div>
        </form>
      </main>
    )
  }

  return (
    <>
    {history && (
      <ShiftHistory device={device} shiftId={shift.id} shiftNumber={shift.number} timezone={timezone} onBack={() => setHistory(false)} />
    )}
    <SaleScreen
      device={device}
      businessDayId={shift.business_day_id}
      header={
        <>
          {header}
          <div className="-mt-2 flex items-center justify-between gap-3 rounded-md border border-line bg-surface-200 px-3 py-2">
            <p className="small">
              <span className="font-semibold">Shift {shift.number}</span>
              <span className="text-ink-muted">
                {' '}
                · {shift.business_date ? formatBusinessDate(shift.business_date) : '—'} · sejak {formatTime(shift.opened_at, timezone)}
              </span>
            </p>
            <div className="flex shrink-0 gap-2">
              <button type="button" className="btn" onClick={() => setHistory(true)}>
                Riwayat
              </button>
              <button type="button" className="btn btn-danger" onClick={startClosing}>
                Tutup Shift
              </button>
            </div>
          </div>
        </>
      }
    />
    </>
  )
}
