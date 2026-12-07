'use client'

import type { RealtimeChannel } from '@supabase/supabase-js'
import { useEffect, useRef, useState } from 'react'
import { rawbtUrl, renderPlainText, type PrintDocument, type RawbtLinkFormat } from '@/lib/printing/escpos'
import { sampleKitchenTicket, sampleReceipt } from '@/lib/printing/samples'
import { browserClient } from '@/lib/supabase/browser'

const FORMAT_KEY = 'kontinu.uji-cetak.format'

type Role = 'none' | 'receiver' | 'sender'
interface Ticket {
  run: number
  seq: number
  total: number
}

const clock = () =>
  new Intl.DateTimeFormat('id-ID', { hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(new Date())

/** Pilihan berupa tombol berderet; dipakai untuk format tautan, jeda, dan selang kirim. */
function Choice<T extends string | number>({
  label,
  value,
  options,
  onChange,
}: {
  label: string
  value: T
  options: { value: T; label: string }[]
  onChange: (value: T) => void
}) {
  return (
    <fieldset>
      <legend className="small mb-1 text-ink-muted">{label}</legend>
      <div className="flex flex-wrap gap-2">
        {options.map(o => (
          <button
            key={String(o.value)}
            type="button"
            aria-pressed={value === o.value}
            onClick={() => onChange(o.value)}
            className={`btn ${value === o.value ? 'border-brand bg-surface-300 text-brand-strong' : ''}`}
          >
            {o.label}
          </button>
        ))}
      </div>
    </fieldset>
  )
}

export function PrintTest({ userId }: { userId: string }) {
  const [format, setFormat] = useState<RawbtLinkFormat>('rawbt')
  const [log, setLog] = useState<string[]>([])
  const [delay, setDelay] = useState(15)
  const [countdown, setCountdown] = useState<number | null>(null)
  const [role, setRole] = useState<Role>('none')
  const [connected, setConnected] = useState(false)
  const [interval, setIntervalSeconds] = useState(5)
  const [sending, setSending] = useState<{ sent: number; total: number } | null>(null)
  const channel = useRef<RealtimeChannel | null>(null)
  const seen = useRef(new Map<number, Set<number>>())
  // Penerima Realtime memakai bentuk tautan terbaru tanpa perlu menyambung ulang.
  const formatRef = useRef(format)
  formatRef.current = format

  useEffect(() => {
    const saved = localStorage.getItem(FORMAT_KEY)
    if (saved === 'intent' || saved === 'rawbt') setFormat(saved)
  }, [])

  const note = (text: string) => setLog(lines => [`${clock()}  ${text}`, ...lines].slice(0, 200))

  const print = (docs: PrintDocument[], what: string) => {
    note(`Dikirim ke RawBT: ${what}`)
    window.location.href = rawbtUrl(docs, formatRef.current)
  }

  const chooseFormat = (value: RawbtLinkFormat) => {
    setFormat(value)
    localStorage.setItem(FORMAT_KEY, value)
  }

  // Uji 2: cetak setelah jeda, tanpa sentuhan, seperti pesanan yang masuk dari HP pelayan.
  useEffect(() => {
    if (countdown === null) return
    if (countdown === 0) {
      setCountdown(null)
      print([sampleKitchenTicket(`TUNDA ${delay} DTK`)], `tiket tanpa ketukan setelah ${delay} detik`)
      return
    }
    const timer = setTimeout(() => setCountdown(countdown - 1), 1000)
    return () => clearTimeout(timer)
    // print dan delay sengaja tidak ikut: hitungan mundur cukup dipicu oleh angkanya.
  }, [countdown])

  // Uji 3: penerima dan pengirim di kanal Realtime yang sama, hanya untuk akun ini.
  useEffect(() => {
    if (role === 'none') return
    const supabase = browserClient()
    const ch = supabase.channel(`uji-cetak:${userId}`, { config: { broadcast: { self: false, ack: true } } })
    let wakeLock: { release: () => Promise<void> } | null = null

    if (role === 'receiver') {
      ch.on('broadcast', { event: 'tiket' }, ({ payload }: { payload: Ticket }) => {
        const t = payload
        const run = seen.current.get(t.run) ?? new Set<number>()
        seen.current.set(t.run, run)
        if (run.has(t.seq)) {
          note(`Diterima ganda #${t.seq}/${t.total}, tidak dicetak ulang`)
          return
        }
        run.add(t.seq)
        print([sampleKitchenTicket(`#${t.seq}/${t.total}`)], `tiket dari perangkat lain #${t.seq}/${t.total}`)
      })
      // Layar tetap menyala selama menunggu, seperti perangkat kasir sungguhan.
      const nav = navigator as Navigator & { wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> } }
      nav.wakeLock
        ?.request('screen')
        .then(lock => (wakeLock = lock))
        .catch(() => note('Layar tidak bisa dijaga tetap menyala; atur dari pengaturan Android'))
    }

    ch.subscribe((status: string) => {
      setConnected(status === 'SUBSCRIBED')
      if (status === 'SUBSCRIBED') note(role === 'receiver' ? 'Penerima siap menunggu tiket' : 'Pengirim tersambung')
      if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') note(`Kanal Realtime: ${status}`)
    })
    channel.current = ch

    return () => {
      channel.current = null
      setConnected(false)
      void wakeLock?.release()
      void supabase.removeChannel(ch)
    }
  }, [role, userId])

  async function send(total: number) {
    const ch = channel.current
    if (!ch) return
    const run = Date.now()
    setSending({ sent: 0, total })
    for (let seq = 1; seq <= total; seq++) {
      const result = await ch.send({ type: 'broadcast', event: 'tiket', payload: { run, seq, total } satisfies Ticket })
      note(`Kirim #${seq}/${total}: ${result === 'ok' ? 'diterima server' : result}`)
      setSending({ sent: seq, total })
      if (seq < total) await new Promise(resolve => setTimeout(resolve, interval * 1000))
    }
    setSending(null)
  }

  const copyLog = () => {
    void navigator.clipboard?.writeText([...log].reverse().join('\n')).then(() => note('Catatan disalin'))
  }

  return (
    <div className="space-y-4">
      <section className="card space-y-3">
        <h2 className="heading">Pengaturan</h2>
        <Choice
          label="Bentuk Tautan ke RawBT"
          value={format}
          onChange={chooseFormat}
          options={[
            { value: 'rawbt', label: 'rawbt:' },
            { value: 'intent', label: 'intent:' },
          ]}
        />
        <p className="small text-ink-muted">
          Coba rawbt: dulu (dipakai Agranusa dan ByteSuite). Bila tidak ada yang tercetak, ulangi dengan intent:.
        </p>
      </section>

      <section className="card space-y-3">
        <h2 className="heading">1. Cetak dengan Ketukan</h2>
        <p className="small text-ink-muted">Harus berhasil. Periksa lebar baris, huruf tebal, angka besar, QR, dan potongan kertas.</p>
        <div className="grid gap-2">
          <button type="button" className="btn btn-primary btn-lg" onClick={() => print([sampleReceipt()], 'struk uji')}>
            Cetak Struk Uji
          </button>
          <button type="button" className="btn btn-lg" onClick={() => print([sampleKitchenTicket('UJI')], 'tiket dapur uji')}>
            Cetak Tiket Dapur Uji
          </button>
          <button
            type="button"
            className="btn btn-lg"
            onClick={() => print([sampleReceipt(), sampleKitchenTicket('UJI')], 'struk dan tiket sekaligus')}
          >
            Cetak Struk dan Tiket Sekaligus
          </button>
        </div>
      </section>

      <section className="card space-y-3">
        <h2 className="heading">2. Cetak Tanpa Ketukan</h2>
        <p className="small text-ink-muted">
          Tekan Mulai, lalu jangan sentuh layar. Tiket dikirim setelah jeda, seperti pesanan dari HP pelayan.
        </p>
        <Choice
          label="Jeda"
          value={delay}
          onChange={setDelay}
          options={[
            { value: 5, label: '5 Detik' },
            { value: 15, label: '15 Detik' },
            { value: 60, label: '60 Detik' },
          ]}
        />
        <button
          type="button"
          className="btn btn-primary btn-lg btn-block"
          disabled={countdown !== null}
          onClick={() => setCountdown(delay)}
        >
          {countdown === null ? 'Mulai' : `Mengirim dalam ${countdown} detik…`}
        </button>
      </section>

      <section className="card space-y-3">
        <h2 className="heading">3. Tiket dari Perangkat Lain</h2>
        <p className="small text-ink-muted">
          Jadikan H10 penerima, lalu buka halaman ini di laptop atau HP lain dengan akun yang sama sebagai pengirim. Tiket
          bernomor; periksa di kertas apakah ada yang hilang atau ganda.
        </p>
        <Choice
          label="Perangkat Ini"
          value={role}
          onChange={setRole}
          options={[
            { value: 'none', label: 'Tidak Ikut' },
            { value: 'receiver', label: 'Penerima (H10)' },
            { value: 'sender', label: 'Pengirim' },
          ]}
        />
        {role !== 'none' && (
          <p className={connected ? 'tag tag-ok' : 'tag tag-warn'}>{connected ? 'Tersambung' : 'Menyambung…'}</p>
        )}
        {role === 'sender' && (
          <>
            <Choice
              label="Selang Antar Tiket"
              value={interval}
              onChange={setIntervalSeconds}
              options={[
                { value: 3, label: '3 Detik' },
                { value: 5, label: '5 Detik' },
                { value: 10, label: '10 Detik' },
              ]}
            />
            <div className="grid grid-cols-2 gap-2">
              <button type="button" className="btn btn-lg" disabled={!connected || !!sending} onClick={() => send(1)}>
                Kirim 1 Tiket
              </button>
              <button type="button" className="btn btn-primary btn-lg" disabled={!connected || !!sending} onClick={() => send(20)}>
                Kirim 20 Tiket
              </button>
            </div>
            {sending && (
              <p className="small">
                Terkirim {sending.sent} dari {sending.total}
              </p>
            )}
          </>
        )}
      </section>

      <section className="card space-y-2">
        <div className="flex items-center gap-2">
          <h2 className="heading flex-1">Catatan</h2>
          <button type="button" className="btn" disabled={!log.length} onClick={copyLog}>
            Salin
          </button>
        </div>
        {log.length ? (
          <ol className="small max-h-64 space-y-1 overflow-y-auto font-mono">
            {log.map((line, i) => (
              <li key={log.length - i}>{line}</li>
            ))}
          </ol>
        ) : (
          <p className="small text-ink-muted">Belum ada.</p>
        )}
      </section>

      <details className="card">
        <summary className="cursor-pointer font-semibold">Pratinjau Struk Uji</summary>
        <pre className="mt-3 overflow-x-auto text-xs">{renderPlainText(sampleReceipt())}</pre>
      </details>
    </div>
  )
}
