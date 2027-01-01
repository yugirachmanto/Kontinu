'use client'

import { History, LayoutDashboard, LogOut } from 'lucide-react'
import Link from 'next/link'
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { differenceKind, differenceName, shouldRefresh } from '@/lib/cashier'
import type { IdentityMode } from '@/lib/customer'
import { deviceNumber, formatTime, pairedDeviceKey, type PairedDevice } from '@/lib/devices'
import { formatAmount, formatRupiah, parsePrice } from '@/lib/menu'
import { getValue, setValue } from '@/lib/offline-db'
import { serverOrSaved } from '@/lib/saved-first'
import {
  businessDateAt,
  currentShift,
  failedEntries,
  localExpectedCash,
  pendingEntries,
  shiftBusinessDate,
  type Entry,
  type ShiftMeta,
} from '@/lib/outbox'
import { toReceiptHeader, type ReceiptHeader, type ReceiptSettingsRow } from '@/lib/receipt'
import { formatBusinessDate } from '@/lib/shifts'
import { browserClient } from '@/lib/supabase/browser'
import { newId } from '@/lib/id'
import { localRecapNumbers, shiftRecapText } from '@/lib/shift-recap'
import { RecapActions } from '@/components/shift-recap'
import { useSplashReady } from '@/components/splash-gate'
import { ShiftHistory } from './history'
import { refreshApprovers } from './approval'
import { OutboxSheet, StatusChip } from './outbox-view'
import { SaleScreen, cachedMethods } from './sale'
import { asPosMode, type PosMode } from '@/lib/pos-mode'
import { asPaper, type PaperMm } from '@/lib/printing/escpos'
import { unpaidTables, type LocalTableOrder } from '@/lib/table-order'
import { sendCommand, useOutbox } from './use-outbox'

/** Salinan data outlet di tablet, supaya kasir tetap bisa dibuka tanpa internet. */
interface CashierInfo {
  timezone: string
  cutoff: number
  defaultCash: number
  isPrimary: boolean
  /** Hari bisnis yang terbuka di server saat terakhir tersambung. */
  openDayDate: string | null
  /** Hari bisnis terakhir yang sudah di-Settlement (tanpa hari terbuka). Salinan lama: tidak ada. */
  settledDay?: { date: string; closedAt: string } | null
  /** Shift terbuka di perangkat lain outlet ini (dari server). */
  otherShift: { id: string; number: number; device_number: number; opened_at: string; revoked: boolean } | null
  /** Izin kasir ini sendiri; tanpa izin, diskon dan compliment perlu PIN penyetuju. Salinan lama: tidak ada. */
  /** office: tombol Back Office, hanya untuk yang boleh mengatur perangkat (pemilik, manager). */
  /** resume: boleh membuka ulang hari dari kasir (izin Settlement atau Buka Ulang Hari). */
  can?: { discount: boolean; compliment: boolean; void?: boolean; office?: boolean; resume?: boolean }
  /** Untuk kepala struk. Salinan lama: tidak ada. */
  businessName?: string
  cashierName?: string
  /** Logo, alamat, telepon, NPWP, teks penutup outlet. Salinan lama: tidak ada. */
  receiptHeader?: ReceiptHeader
  /** Tunai aktif di outlet ini. Salinan lama: tidak ada, dianggap aktif. */
  cashEnabled?: boolean
  /** Aturan identitas pelanggan usaha. Salinan lama: tidak ada, dianggap tidak ditanya. */
  identityMode?: IdentityMode
  /** Mode POS outlet (tahap M1). Salinan lama: tidak ada, dianggap Mode Lengkap. */
  posMode?: PosMode
  /** Printer LAN struk (Tahap K2), hanya Mode Lengkap di aplikasi Android. */
  receiptPrinter?: string
  /** Lebar kertas printer struk. Salinan lama: tidak ada, dianggap 58 mm. */
  receiptPaper?: PaperMm
}

interface ClosedSummary {
  number: number | null
  opening_cash: number
  expected_cash: number
  counted_cash: number
  difference: number
  /** Belum terkirim: kas seharusnya hitungan tablet. */
  local: boolean
  /** Rekap chat shift ini; kosong untuk shift perangkat lain yang ditutup dari sini. */
  recap?: string
}

type State =
  | { kind: 'loading' }
  | { kind: 'unpaired' }
  | { kind: 'revoked' }
  | { kind: 'failed'; message: string }
  | { kind: 'ready'; info: CashierInfo; online: boolean }

const infoKey = (device: PairedDevice) => `info:${device.device_id}`

function readDevice(): PairedDevice | null {
  try {
    const raw = localStorage.getItem(pairedDeviceKey)
    return raw ? (JSON.parse(raw) as PairedDevice) : null
  } catch {
    return null
  }
}

function withTimeout<T>(promise: PromiseLike<T>, ms = 8_000): Promise<T> {
  return Promise.race([Promise.resolve(promise), new Promise<T>((_, reject) => setTimeout(() => reject(new Error('timeout')), ms))])
}

/** Ambil keadaan outlet dan perangkat dari server; gagal bila tidak tersambung. */
async function fetchInfo(device: PairedDevice, userId: string, retry: boolean) {
  const supabase = browserClient()
  const [me, outlet, settings, day, lastDay, shifts, canDiscount, canCompliment, canVoid, canOffice, canClose, canReopen, business, identity, profile, receipt, printer] = await withTimeout(
    Promise.all([
      supabase.from('devices').select('revoked_at, is_primary').eq('id', device.device_id).maybeSingle().retry(retry),
      supabase.from('outlets').select('timezone, day_cutoff_minutes, pos_mode').eq('id', device.outlet_id).maybeSingle().retry(retry),
      supabase.from('charge_settings').select('opening_cash, cash_enabled').eq('outlet_id', device.outlet_id).maybeSingle().retry(retry),
      supabase.from('business_days').select('business_date').eq('outlet_id', device.outlet_id).is('closed_at', null).maybeSingle().retry(retry),
      supabase
        .from('business_days')
        .select('business_date, closed_at')
        .eq('outlet_id', device.outlet_id)
        .order('business_date', { ascending: false })
        .limit(1)
        .maybeSingle().retry(retry),
      supabase
        .from('shifts')
        .select('id, number, device_id, opened_at, opening_cash, conflict, business_days(business_date), devices(number, revoked_at)')
        .eq('outlet_id', device.outlet_id)
        .is('closed_at', null).retry(retry),
      supabase.rpc('can_i', { target_business: device.business_id, target_permission: 'give_discount' }).retry(retry),
      supabase.rpc('can_i', { target_business: device.business_id, target_permission: 'give_compliment' }).retry(retry),
      supabase.rpc('can_i', { target_business: device.business_id, target_permission: 'void_sale' }).retry(retry),
      supabase.rpc('can_i', { target_business: device.business_id, target_permission: 'manage_devices' }).retry(retry),
      supabase.rpc('can_i', { target_business: device.business_id, target_permission: 'close_day' }).retry(retry),
      supabase.rpc('can_i', { target_business: device.business_id, target_permission: 'reopen_day' }).retry(retry),
      supabase.from('businesses').select('name').eq('id', device.business_id).maybeSingle().retry(retry),
      // Terpisah dari nama usaha: bila gagal dibaca, isian identitas disembunyikan saja.
      supabase.from('businesses').select('customer_identity_mode').eq('id', device.business_id).maybeSingle().retry(retry),
      supabase.from('profiles').select('full_name').eq('user_id', userId).maybeSingle().retry(retry),
      supabase
        .from('receipt_settings')
        .select('address, phone, tax_id, footer, logo, logo_width, logo_height')
        .eq('outlet_id', device.outlet_id)
        .maybeSingle().retry(retry),
      // Terpisah: bila gagal dibaca, cetak tetap lewat RawBT.
      supabase.from('outlets').select('receipt_printer_ip, receipt_paper_mm').eq('id', device.outlet_id).maybeSingle().retry(retry),
    ]),
  )
  const failed = [me, outlet, settings, day, shifts].find(r => r.error)
  if (failed?.error) throw failed.error
  return {
    me: me.data,
    outlet: outlet.data,
    settings: settings.data,
    day: day.data,
    // Gagal dibaca: tidak ada tawaran buka ulang hari; buka shift tetap dicoba seperti biasa.
    lastDay: lastDay.error ? null : lastDay.data,
    shifts: shifts.data ?? [],
    // Hanya untuk tampilan; server memeriksa ulang izin saat penjualan dicatat.
    can: {
      discount: canDiscount.data === true,
      compliment: canCompliment.data === true,
      void: canVoid.data === true,
      office: canOffice.data === true,
      resume: canClose.data === true || canReopen.data === true,
    },
    businessName: (business.data?.name as string | undefined) ?? '',
    identityMode: identity.error ? null : ((identity.data?.customer_identity_mode as IdentityMode | undefined) ?? 'off'),
    fullName: (profile.data?.full_name as string | undefined) ?? '',
    // Gagal dibaca (misalnya migrasi belum ada): struk tetap tercetak tanpa kepala outlet.
    receiptHeader: receipt.data ? toReceiptHeader(receipt.data as ReceiptSettingsRow) : undefined,
    receiptPrinter: printer.error ? null : ((printer.data?.receipt_printer_ip as string | null | undefined) ?? ''),
    receiptPaper: printer.error ? null : asPaper(printer.data?.receipt_paper_mm),
  }
}

type ServerShift = {
  id: string
  number: number
  device_id: string
  opened_at: string
  opening_cash: number
  conflict: boolean
  business_days: { business_date: string } | null
  devices: { number: number; revoked_at: string | null } | null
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

export function Cashier({ email, userId }: { email: string; userId: string }) {
  const [device, setDevice] = useState<PairedDevice | null | undefined>(undefined)
  const [state, setState] = useState<State>({ kind: 'loading' })
  const outbox = useOutbox(device ?? null)
  const [cash, setCash] = useState('')
  const [closing, setClosing] = useState(false)
  // Meja yang belum dibayar saat Tutup Shift dibuka; hanya peringatan.
  const [unpaid, setUnpaid] = useState<string[]>([])
  const [closed, setClosed] = useState<ClosedSummary | null>(null)
  const [history, setHistory] = useState(false)
  const [queueOpen, setQueueOpen] = useState(false)
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [resumeReason, setResumeReason] = useState('')

  const load = useCallback(
    async (d: PairedDevice) => {
      const cached = await getValue<CashierInfo>(infoKey(d)).catch(() => undefined)
      let server: Awaited<ReturnType<typeof fetchInfo>>
      try {
        const result = await serverOrSaved(cached, retry => fetchInfo(d, userId, retry))
        if ('saved' in result) {
          // Tidak tersambung: pakai salinan terakhir.
          setState({ kind: 'ready', info: result.saved, online: false })
          outbox.setReachable(false)
          return
        }
        server = result.fresh
      } catch {
        setState({ kind: 'failed', message: 'Tidak tersambung ke server, dan kasir ini belum pernah dibuka di tablet ini. Sambungkan internet sekali dulu.' })
        return
      }
      // Tidak terlihat berarti dicabut, dihapus, atau akun ini tidak punya akses ke outletnya.
      if (!server.me || server.me.revoked_at || !server.outlet) {
        setState({ kind: 'revoked' })
        return
      }
      const shifts = server.shifts as unknown as ServerShift[]
      const other = shifts.find(s => s.device_id !== d.device_id && !s.conflict)
      const info: CashierInfo = {
        timezone: server.outlet.timezone as string,
        cutoff: server.outlet.day_cutoff_minutes as number,
        defaultCash: (server.settings?.opening_cash as number | undefined) ?? 0,
        isPrimary: server.me.is_primary as boolean,
        openDayDate: (server.day?.business_date as string | undefined) ?? null,
        settledDay:
          !server.day && server.lastDay?.closed_at
            ? { date: server.lastDay.business_date as string, closedAt: server.lastDay.closed_at as string }
            : null,
        otherShift: other
          ? { id: other.id, number: other.number, device_number: other.devices?.number ?? 0, opened_at: other.opened_at, revoked: !!other.devices?.revoked_at }
          : null,
        can: server.can,
        businessName: server.businessName,
        cashierName: server.fullName.trim() || email.split('@')[0],
        receiptHeader: server.receiptHeader ?? cached?.receiptHeader,
        cashEnabled: (server.settings?.cash_enabled as boolean | undefined) ?? true,
        identityMode: server.identityMode ?? cached?.identityMode ?? 'off',
        posMode: asPosMode(server.outlet.pos_mode),
        receiptPrinter: server.receiptPrinter ?? cached?.receiptPrinter,
        receiptPaper: server.receiptPaper ?? cached?.receiptPaper,
      }
      await setValue(infoKey(d), info).catch(() => undefined)
      // Salinan penyetuju dan PIN-nya untuk persetujuan tanpa internet.
      await refreshApprovers(d)

      // Cocokkan antrean dengan server, hanya bila tidak ada yang menunggu terkirim.
      const list = await outbox.reload().catch(() => [])
      if (pendingEntries(list).length === 0) {
        const mine = shifts.find(s => s.device_id === d.device_id)
        const local = currentShift(list)
        if (local && (!mine || mine.id !== local.id)) {
          // Shift di tablet sudah ditutup di server (misalnya dari perangkat lain setelah dicabut).
          await outbox.enqueue({ kind: 'close_shift', shift_id: local.id, payload: {}, status: 'sent', result: { closed_elsewhere: true } })
        }
        if (mine && (!local || mine.id !== local.id)) {
          // Shift terbuka di server tapi tidak ada di tablet (misalnya dibuka sebelum versi offline).
          const meta: ShiftMeta = {
            business_date: mine.business_days?.business_date ?? '',
            opening_cash: mine.opening_cash,
            opened_at: mine.opened_at,
          }
          await outbox.enqueue({
            kind: 'open_shift',
            shift_id: mine.id,
            payload: {},
            meta,
            status: 'sent',
            result: { shift_id: mine.id, number: mine.number, business_date: meta.business_date, opened_at: mine.opened_at, conflict: mine.conflict },
          })
        }
      }
      setState({ kind: 'ready', info, online: true })
      outbox.setReachable(true)
    },
    // outbox berubah setiap render; fungsi di dalamnya stabil.
    [],
  )

  useEffect(() => {
    const d = readDevice()
    setDevice(d)
    if (d) void load(d)
    else setState({ kind: 'unpaired' })
  }, [load])

  // Saat aplikasi kembali ke layar depan, ambil ulang data dari server diam-diam (tanpa layar
  // memuat), misalnya agar peringatan hari bisnis hilang setelah Settlement di back office.
  const refresh = useRef({ at: Date.now(), busy: false })
  useEffect(() => {
    if (!device) return
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return
      const r = refresh.current
      if (!shouldRefresh(r.at, Date.now(), r.busy)) return
      r.busy = true
      void load(device).finally(() => {
        r.busy = false
        r.at = Date.now()
      })
    }
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('focus', onVisible)
    return () => {
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('focus', onVisible)
    }
  }, [device, load])

  // Simpan halaman kasir di tablet agar bisa dibuka tanpa internet.
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return
    void navigator.serviceWorker
      .register('/sw.js', { scope: '/kasir' })
      .then(() => navigator.serviceWorker.ready)
      .then(registration => {
        const urls = performance
          .getEntriesByType('resource')
          .map(e => e.name)
          .filter(u => u.startsWith(location.origin) && !u.includes('webpack-hmr'))
        registration.active?.postMessage({ type: 'cache', urls: [location.pathname, ...urls] })
      })
      .catch(() => undefined)
  }, [])

  const entries = useMemo(() => outbox.entries ?? [], [outbox.entries])
  const shift = currentShift(entries)
  const pending = pendingEntries(entries).length
  const failed = failedEntries(entries).length

  // Hanya saat modal bawaan berubah, agar isian kasir tidak tertimpa pengambilan ulang data.
  const defaultCash = state.kind === 'ready' ? state.info.defaultCash : null
  useEffect(() => {
    if (defaultCash !== null && !shift) setCash(formatAmount(defaultCash))
  }, [defaultCash, shift])

  async function openShift(event: FormEvent) {
    event.preventDefault()
    if (!device || state.kind !== 'ready') return
    // Tunai nonaktif: tidak ada laci kas, modal awal nol.
    const amount = state.info.cashEnabled === false ? 0 : parsePrice(cash)
    if (typeof amount !== 'number') {
      setMessage('Isi modal awal dalam rupiah, misalnya 200.000.')
      return
    }
    const { info } = state
    const now = new Date()
    const shiftId = newId()
    const meta: ShiftMeta = {
      business_date: shiftBusinessDate(info.openDayDate, now, info.timezone, info.cutoff),
      opening_cash: amount,
      opened_at: now.toISOString(),
    }
    const payload = { id: shiftId, opening_cash: amount, opened_at: meta.opened_at, business_date: meta.business_date, opened_by: userId }
    setBusy(true)
    setMessage('')
    try {
      if (pending === 0) {
        const result = await sendCommand(device, 'open_shift', payload)
        if (result.ok) {
          outbox.setReachable(true)
          await outbox.enqueue({ kind: 'open_shift', shift_id: shiftId, payload, meta, status: 'sent', result: result.data })
          return
        }
        if (result.kind === 'rejected') {
          setMessage(result.message)
          void load(device)
          return
        }
        outbox.setReachable(false)
      }
      // Tidak tersambung, atau antrean masih menunggu.
      if (!info.isPrimary) {
        setMessage('Tidak tersambung ke server. Buka shift tanpa internet hanya bisa dari Perangkat Utama outlet ini.')
        return
      }
      await outbox.enqueue({ kind: 'open_shift', shift_id: shiftId, payload: { ...payload, offline: true }, meta })
    } finally {
      setBusy(false)
    }
  }

  /** Buka ulang hari bisnis tanggal ini yang sudah di-Settlement, supaya shift baru bisa dibuka. */
  async function resumeDay() {
    if (!device || state.kind !== 'ready') return
    const reason = resumeReason.trim()
    if (!reason) {
      setMessage('Isi alasan membuka ulang hari, misalnya "Settlement terlalu cepat, toko masih buka".')
      return
    }
    setBusy(true)
    setMessage('')
    try {
      const { error } = await browserClient().rpc('resume_day', { device_token: device.token, reason })
      if (error) {
        setMessage(error.message)
        return
      }
      setResumeReason('')
      await load(device)
    } catch {
      setMessage('Tidak tersambung ke server. Buka ulang hari hanya bisa saat tersambung.')
    } finally {
      setBusy(false)
    }
  }

  async function closeShift(event: FormEvent) {
    event.preventDefault()
    if (!device || state.kind !== 'ready') return
    const amount = countCash ? parsePrice(cash) : 0
    if (typeof amount !== 'number') {
      setMessage('Isi hasil hitung kas dalam rupiah. Isi 0 bila laci kosong.')
      return
    }
    // Shift dari perangkat lain yang sudah dicabut: hanya bisa ditutup saat tersambung.
    const other = !shift && state.info.otherShift?.revoked ? state.info.otherShift : null
    if (!shift && !other) return
    const payload = { id: shift?.id ?? other!.id, counted_cash: amount, closed_at: new Date().toISOString(), closed_by: userId }
    if (other) {
      setBusy(true)
      setMessage('')
      const result = await sendCommand(device, 'close_shift', payload)
      setBusy(false)
      if (!result.ok) {
        setMessage(result.kind === 'rejected' ? result.message : 'Tidak tersambung. Shift dari perangkat yang dicabut hanya bisa ditutup saat tersambung.')
        return
      }
      const r = result.data as Record<string, number>
      setClosed({ number: r.number ?? other.number, opening_cash: r.opening_cash!, expected_cash: r.expected_cash!, counted_cash: amount, difference: r.difference!, local: false })
      setClosing(false)
      void load(device)
      return
    }
    if (!shift) return
    setBusy(true)
    setMessage('')
    try {
      if (pending === 0) {
        const result = await sendCommand(device, 'close_shift', payload)
        if (result.ok) {
          outbox.setReachable(true)
          await outbox.enqueue({ kind: 'close_shift', shift_id: shift.id, payload, status: 'sent', result: result.data })
          outbox.reportNow()
          const r = result.data as Record<string, number>
          const summary = { number: r.number ?? shift.number, opening_cash: r.opening_cash!, expected_cash: r.expected_cash!, counted_cash: amount, difference: r.difference!, local: false }
          setClosed({ ...summary, recap: await recapFor(summary, payload.closed_at) })
          setClosing(false)
          return
        }
        if (result.kind === 'rejected') {
          setMessage(result.message)
          return
        }
        outbox.setReachable(false)
      }
      // Hitung kas tetap buta: kas seharusnya hitungan tablet baru ditampilkan setelah disimpan.
      const expected = localExpectedCash(entries, shift)
      await outbox.enqueue({ kind: 'close_shift', shift_id: shift.id, payload })
      const summary = { number: shift.number, opening_cash: shift.opening_cash, expected_cash: expected, counted_cash: amount, difference: amount - expected, local: true }
      setClosed({ ...summary, recap: await recapFor(summary, payload.closed_at) })
      setClosing(false)
    } finally {
      setBusy(false)
    }
  }

  /** Rekap chat dari antrean tablet; kas dari hasil tutup shift (server bila tersambung). */
  async function recapFor(summary: ClosedSummary, closedAt: string): Promise<string | undefined> {
    if (!device || !shift || state.kind !== 'ready') return undefined
    try {
      const methods = (await cachedMethods(device)).map(m => ({ id: m.method_id, name: m.name, kind: m.kind }))
      const numbers = localRecapNumbers(entries, shift.id, methods)
      return shiftRecapText({
        ...numbers,
        outlet: device.outlet_name,
        shiftNumber: summary.number,
        businessDate: shift.business_date,
        openedAt: shift.opened_at,
        closedAt,
        timeZone: state.info.timezone,
        cashier: state.info.cashierName ?? email.split('@')[0] ?? '',
        cash: countCash ? { opening: summary.opening_cash, expected: summary.expected_cash, counted: summary.counted_cash } : null,
        unsynced: summary.local || numbers.unsynced,
      })
    } catch {
      return undefined
    }
  }

  function startClosing() {
    setCash('')
    setMessage('')
    setClosing(true)
    setUnpaid([])
    if (!device) return
    void getValue<LocalTableOrder[]>(`tables:${device.device_id}`)
      .then(orders => setUnpaid(unpaidTables(orders ?? [], outbox.entries ?? [])))
      .catch(() => undefined)
  }

  const online = outbox.reachable && state.kind === 'ready' && state.online
  // Splash POS: sesi, perangkat, dan antrean sudah termuat. Bila layar jual yang tampil, layar jual
  // sendiri yang menandai siap setelah menunya termuat.
  const toSale = !!device && state.kind === 'ready' && !outbox.storageFailed && !closed && !closing && !!shift
  useSplashReady(device !== undefined && state.kind !== 'loading' && outbox.entries !== null && !toSale)
  // Hitung kas hanya bila laci dipakai: Tunai aktif, atau shift ini tetap punya uang tunai
  // (modal awal atau penjualan tunai sebelum Tunai dinonaktifkan, termasuk dari antrean offline).
  const cashOn = state.kind !== 'ready' || state.info.cashEnabled !== false
  const countCash = cashOn || (shift ? shift.opening_cash > 0 || localExpectedCash(entries, shift) > 0 : true)

  const header = device && (
    // HP sempit (H10 ±360 px): nama dan email boleh terpotong, kode outlet disembunyikan, supaya kepala tidak melebar.
    <header className="mb-4 flex items-start justify-between gap-2 sm:gap-3">
      <div className="min-w-0">
        <h1 className="truncate text-xl font-bold sm:text-2xl" title={device.outlet_name}>
          {device.outlet_name}
        </h1>
        <p className="small truncate text-ink-muted" title={`${deviceNumber(device.number)} ${device.name} · ${email}`}>
          {deviceNumber(device.number)} {device.name} · {email}
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <StatusChip online={outbox.reachable} pending={pending} failed={failed} sending={outbox.sending} onClick={() => setQueueOpen(true)} />
        <span className="tag font-mono max-sm:hidden">{device.outlet_code}</span>
        {state.kind === 'ready' && state.info.can?.office && (
          <Link href={`/usaha/${device.business_id}`} className="btn btn-ghost tip tip-left" data-tip="Back Office" aria-label="Back Office">
            <LayoutDashboard className="size-4" />
          </Link>
        )}
      </div>
    </header>
  )

  const queueSheet = queueOpen && device && (
    <OutboxSheet entries={entries} sending={outbox.sending} onSend={() => void outbox.flush()} onRetry={e => void outbox.retry(e)} onClose={() => setQueueOpen(false)} timezone={state.kind === 'ready' ? state.info.timezone : 'Asia/Jakarta'} />
  )

  const error = message && (
    <p role="alert" className="small text-error">
      {message}
    </p>
  )

  if (device === undefined || state.kind === 'loading' || outbox.entries === null) {
    return (
      <main className="page">
        <p className="small text-ink-muted">Memuat…</p>
      </main>
    )
  }

  if (state.kind === 'unpaired' || state.kind === 'revoked' || !device) {
    const stuck = pending + failed
    return (
      <main className="page space-y-4">
        <h1 className="text-2xl font-bold">Kasir</h1>
        <div className="card space-y-3">
          <p>
            {state.kind === 'revoked'
              ? 'Perangkat ini sudah dicabut di back office, atau akun Anda tidak punya akses ke outletnya.'
              : 'Perangkat ini belum dipasang ke outlet.'}
          </p>
          {stuck > 0 && (
            <p className="small text-error">
              Masih ada {stuck} catatan kasir di tablet ini yang belum terkirim. Catatan itu tidak dihapus; hubungi pemilik usaha sebelum memasang ulang.
            </p>
          )}
          <p className="small text-ink-muted">Minta kode pasang di back office: Outlet, tab Perangkat, Tambah Perangkat.</p>
          <AddDeviceLinks />
          <Link href="/pasang" className="btn btn-primary btn-block btn-lg">
            Pasang Perangkat
          </Link>
          <Link href="/" className="btn btn-block btn-lg">
            Buka Back Office
          </Link>
        </div>
      </main>
    )
  }

  if (outbox.storageFailed) {
    return (
      <main className="page space-y-4">
        {header}
        <div className="card space-y-3">
          <p className="text-error">
            Penyimpanan di tablet tidak bisa dibuka, jadi kasir tidak bisa menyimpan penjualan dengan aman. Jangan pakai mode penyamaran (incognito),
            pastikan browser mengizinkan penyimpanan situs, lalu muat ulang.
          </p>
          <button type="button" className="btn btn-block btn-lg" onClick={() => location.reload()}>
            Muat Ulang
          </button>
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
        {queueSheet}
      </main>
    )
  }

  const { info } = state

  if (closed) {
    const kind = differenceKind(closed.difference)
    return (
      <main className="page space-y-4">
        {header}
        <section className="card space-y-4">
          <h2 className="heading">{closed.number ? `Shift ${closed.number} Ditutup` : 'Shift Ditutup'}</h2>
          {closed.local && (
            <p className="small rounded-md border border-line bg-surface-200 px-3 py-2 text-ink-muted">
              Belum terkirim. Kas seharusnya ini hitungan tablet; server menghitung ulang saat tersambung, dan hasilnya tampil di back office.
            </p>
          )}
          {closed.opening_cash === 0 && closed.expected_cash === 0 && closed.counted_cash === 0 && !cashOn ? (
            <p className="text-ink-muted">Tunai tidak aktif di outlet ini, jadi tidak ada kas yang dihitung.</p>
          ) : (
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
          )}
          {closed.recap && (
            <div className="space-y-2 border-t border-line pt-4">
              <h3 className="font-semibold">Rekap untuk Dikirim</h3>
              <RecapActions text={closed.recap} />
            </div>
          )}
          <button type="button" className="btn btn-primary btn-block btn-lg" onClick={() => setClosed(null)}>
            Selesai
          </button>
        </section>
        {queueSheet}
      </main>
    )
  }

  if (closing) {
    return (
      <main className="page space-y-4">
        {header}
        <form onSubmit={closeShift} className="card space-y-4">
          <h2 className="heading">{shift?.number ? `Tutup Shift ${shift.number}` : info.otherShift && !shift ? `Tutup Shift ${info.otherShift.number}` : 'Tutup Shift'}</h2>
          {unpaid.length > 0 && (
            <p role="alert" className="small rounded-md border border-line bg-surface-200 px-3 py-2">
              <span className="font-semibold">Meja {unpaid.join(', ')} belum bayar.</span> Shift tetap bisa ditutup; tagihannya bisa dibayar di
              shift berikutnya, dan Settlement baru bisa dilakukan sesudah semuanya dibayar.
            </p>
          )}
          {countCash ? (
            <MoneyField
              label="Kas Dihitung"
              value={cash}
              onChange={setCash}
              hint="Hitung semua uang tunai di laci, termasuk modal awal. Kas seharusnya ditampilkan setelah disimpan."
            />
          ) : (
            <p className="small text-ink-muted">Tunai tidak aktif di outlet ini, jadi tidak ada kas yang perlu dihitung.</p>
          )}
          {error}
          <div className="flex gap-2">
            <button type="button" className="btn btn-lg flex-1" onClick={() => setClosing(false)} disabled={busy}>
              Batal
            </button>
            <button className="btn btn-primary btn-lg flex-1" disabled={busy}>
              {busy ? 'Menutup…' : 'Tutup Shift'}
            </button>
          </div>
        </form>
        {queueSheet}
      </main>
    )
  }

  if (!shift) {
    if (online && info.otherShift) {
      return (
        <main className="page space-y-4">
          {header}
          <div className="card space-y-3">
            <p>
              Shift {info.otherShift.number} sedang terbuka di perangkat {deviceNumber(info.otherShift.device_number)} sejak{' '}
              {formatTime(info.otherShift.opened_at, info.timezone)}.
            </p>
            <p className="small text-ink-muted">
              {info.otherShift.revoked
                ? 'Perangkat itu sudah dicabut, jadi shift ini boleh ditutup dari perangkat ini.'
                : 'Satu outlet hanya punya satu shift terbuka. Tutup dari perangkat itu dulu.'}
            </p>
            {info.otherShift.revoked && (
              <button type="button" className="btn btn-danger btn-block btn-lg" onClick={startClosing}>
                Tutup Shift Ini
              </button>
            )}
            <button type="button" className="btn btn-block btn-lg" onClick={() => void load(device)}>
              Muat Ulang
            </button>
          </div>
          {queueSheet}
        </main>
      )
    }
    // Hari bisnis yang terbuka bertanggal lebih lama dari hari ini: belum di-Settlement.
    const todayDate = businessDateAt(new Date(), info.timezone, info.cutoff)
    const staleDay = info.openDayDate && info.openDayDate < todayDate ? info.openDayDate : null
    // Hari bisnis tanggal ini sudah di-Settlement (misalnya Settlement lewat tengah malam): shift baru
    // ditolak server sampai jam ganti hari, kecuali harinya dibuka ulang.
    const settledToday = online && info.settledDay?.date === todayDate ? info.settledDay : null
    return (
      <main className="page space-y-4">
        {header}
        <form onSubmit={openShift} className="card space-y-4">
          <h2 className="heading">Buka Shift</h2>
          {staleDay && (
            <div role="alert" className="space-y-1 rounded-md border border-amber/40 bg-amber/10 px-3 py-2">
              <p className="font-semibold">Hari bisnis {formatBusinessDate(staleDay)} belum di-Settlement</p>
              <p className="small">
                Shift dan penjualan berikutnya akan masuk ke tanggal itu, bukan hari ini. Minta pemilik atau manager menjalankan Settlement di
                back office dulu agar penjualan tercatat di hari ini.
              </p>
            </div>
          )}
          {settledToday && (
            <div role="alert" className="space-y-3 rounded-md border border-amber/40 bg-amber/10 px-3 py-3">
              <div className="space-y-1">
                <p className="font-semibold">
                  Hari bisnis {formatBusinessDate(settledToday.date)} sudah di-Settlement pukul {formatTime(settledToday.closedAt, info.timezone)}
                </p>
                <p className="small">
                  Shift baru di tanggal ini bisa dibuka setelah harinya dibuka ulang. Penjualan berikutnya masuk ke hari yang sama, lalu
                  Settlement perlu dijalankan lagi saat tutup.
                </p>
              </div>
              {info.can?.resume ? (
                <div className="space-y-2">
                  <label className="block">
                    Alasan Buka Ulang
                    <input
                      className="field"
                      value={resumeReason}
                      onChange={event => setResumeReason(event.target.value)}
                      onKeyDown={event => {
                        // Enter di sini membuka ulang hari, bukan mengirim form Buka Shift.
                        if (event.key === 'Enter') {
                          event.preventDefault()
                          void resumeDay()
                        }
                      }}
                      maxLength={280}
                      placeholder="Misalnya: Settlement terlalu cepat, toko masih buka"
                    />
                  </label>
                  <button type="button" className="btn btn-block btn-lg" onClick={() => void resumeDay()} disabled={busy}>
                    {busy ? 'Membuka Ulang…' : 'Buka Ulang Hari'}
                  </button>
                </div>
              ) : (
                <p className="small">Minta pemilik, manager, atau kasir yang punya izin Settlement masuk di perangkat ini untuk membuka ulang hari.</p>
              )}
            </div>
          )}
          {!online && (
            <p className="small rounded-md border border-line bg-surface-200 px-3 py-2 text-ink-muted">
              {info.isPrimary
                ? 'Tidak tersambung. Shift dibuka di tablet dan dikirim saat internet kembali.'
                : 'Tidak tersambung. Buka shift tanpa internet hanya bisa dari Perangkat Utama outlet ini.'}
            </p>
          )}
          {cashOn ? (
            <MoneyField
              label="Modal Awal"
              value={cash}
              onChange={setCash}
              hint="Uang di laci sebelum mulai berjualan. Ubah bila berbeda dari bawaan outlet."
            />
          ) : (
            <p className="small text-ink-muted">Tunai tidak aktif di outlet ini, jadi shift dibuka tanpa modal kas.</p>
          )}
          {error}
          <button className="btn btn-primary btn-block btn-lg" disabled={busy || !!settledToday}>
            {busy ? 'Membuka…' : 'Buka Shift'}
          </button>
        </form>
        {queueSheet}
      </main>
    )
  }

  return (
    <>
      {history && (
        <ShiftHistory
          device={device}
          shift={shift}
          outbox={outbox}
          online={online}
          timezone={info.timezone}
          userId={userId}
          canVoid={info.can?.void === true}
          cashEnabled={info.cashEnabled !== false}
          receiptHeader={info.receiptHeader}
          receiptPrinter={asPosMode(info.posMode) === 'full' ? info.receiptPrinter : undefined}
          receiptPaper={info.receiptPaper}
          onBack={() => setHistory(false)}
        />
      )}
      <SaleScreen
        device={device}
        shift={shift}
        userId={userId}
        can={info.can ?? { discount: false, compliment: false }}
        identityMode={info.identityMode ?? 'off'}
        posMode={asPosMode(info.posMode)}
        receiptPrinter={info.receiptPrinter}
        receiptPaper={info.receiptPaper}
        outbox={outbox}
        timezone={info.timezone}
        receiptHead={{
          business: info.businessName ?? '',
          outlet: device.outlet_name,
          cashier: info.cashierName ?? email.split('@')[0] ?? '',
          header: info.receiptHeader,
        }}
        header={
          <>
            {header}
            <div className="-mt-2 flex items-center justify-between gap-3 rounded-md border border-line bg-surface-200 px-3 py-2">
              <p className="small">
                <span className="font-semibold">{shift.number ? `Shift ${shift.number}` : 'Shift Baru'}</span>
                <span className="text-ink-muted">
                  {' '}
                  · {formatBusinessDate(shift.business_date)} · sejak {formatTime(shift.opened_at, info.timezone)}
                </span>
                {!shift.synced && <span className="tag ml-2">Belum Terkirim</span>}
                {shift.conflict && <span className="tag ml-2 text-error">Bentrok</span>}
              </p>
              <div className="flex shrink-0 gap-2">
                <button type="button" className="btn btn-icon tip tip-left" data-tip="Riwayat" aria-label="Riwayat" onClick={() => setHistory(true)}>
                  <History className="size-5" />
                </button>
                <button type="button" className="btn btn-danger btn-icon tip tip-left" data-tip="Tutup Shift" aria-label="Tutup Shift" onClick={startClosing}>
                  <LogOut className="size-5" />
                </button>
              </div>
            </div>
          </>
        }
      />
      {queueSheet}
    </>
  )
}

export type { Entry }

/**
 * Untuk pemilik dan manager yang membuka POS di perangkat yang belum dipasang: tautan langsung ke
 * Tambah Perangkat per outlet yang boleh mereka atur. Kosong bila tidak punya izin atau tidak tersambung.
 */
function AddDeviceLinks() {
  const [outlets, setOutlets] = useState<{ id: string; code: string; name: string; business_id: string }[]>([])
  useEffect(() => {
    let live = true
    void (async () => {
      try {
        const supabase = browserClient()
        const { data } = await supabase.from('outlets').select('id, code, name, business_id').eq('active', true).order('code')
        const list = (data ?? []) as { id: string; code: string; name: string; business_id: string }[]
        const businesses = [...new Set(list.map(o => o.business_id))]
        const allowed = await Promise.all(
          businesses.map(async b => (await supabase.rpc('can_i', { target_business: b, target_permission: 'manage_devices' })).data === true),
        )
        const can = new Set(businesses.filter((_, i) => allowed[i]))
        if (live) setOutlets(list.filter(o => can.has(o.business_id)))
      } catch {
        // Tidak tersambung: cukup petunjuk teks di atas.
      }
    })()
    return () => {
      live = false
    }
  }, [])
  if (outlets.length === 0) return null
  return (
    <div className="space-y-2 rounded-md border border-line bg-surface-200 p-3">
      <p className="small font-semibold">Pasang perangkat ini ke outlet:</p>
      <ul className="space-y-1">
        {outlets.map(o => (
          <li key={o.id}>
            <Link href={`/usaha/${o.business_id}/outlet/${o.id}/perangkat?panel=tambah`} className="small font-semibold text-brand underline">
              Tambah Perangkat di {o.code} {o.name}
            </Link>
          </li>
        ))}
      </ul>
      <p className="small text-ink-muted">Tautan membuka back office untuk membuat kode pasang. Masukkan kodenya di perangkat ini lewat Pasang Perangkat.</p>
    </div>
  )
}
