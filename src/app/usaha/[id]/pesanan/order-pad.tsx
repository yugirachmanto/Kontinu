'use client'

import { ArrowLeft, ArrowRightLeft, Minus, Plus, ReceiptText, RefreshCw, Send, Trash2, Users } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { cashierError } from '@/lib/cashier'
import { clampPax } from '@/lib/customer'
import { formatTime } from '@/lib/devices'
import { newId } from '@/lib/id'
import { formatRupiah } from '@/lib/menu'
import { getValue, setValue } from '@/lib/offline-db'
import { addLine, linePrice, lineModifiers, modifierProblem, replaceLine, type ModifierGroup, type SellItem } from '@/lib/sale'
import type { Seating, TableState } from '@/lib/seating'
import { browserClient } from '@/lib/supabase/browser'
import { elapsed, type DiningTable, type LocalTableOrder, type TableArea } from '@/lib/table-order'
import { unsentLines, waiterRequest, waiterStage, waiterStageName, waiterSubtotal, type WaiterDraft, type WaiterOrder } from '@/lib/waiter-order'
import {
  actionStatusName,
  actionTitle,
  billTotals,
  boardSeats,
  paxByTable,
  type CashierTable,
  type TableAction,
  type TableActionKind,
  type WaiterBill,
} from '@/lib/waiter-table'
import { useSeating } from '../../../kasir/seating'
import { Sheet } from '../../../kasir/sheet'
import { TableBoard } from '../../../kasir/tables'

const POLL_MS = 10_000
const none = new Map<string, LocalTableOrder>()
const noTotals = new Map<string, number>()
const noIds = new Set<string>()

interface CashierStatus {
  cashier_online: boolean
  shift_open: boolean
  /** Meja yang terbuka di tablet kasir tersambung (server lama: tidak ada). */
  tables?: CashierTable[]
}

function Stepper({ value, onChange, label, min = 1 }: { value: number; onChange: (n: number) => void; label: string; min?: number }) {
  return (
    <div className="flex items-center gap-2" role="group" aria-label={label}>
      <button type="button" className="btn btn-icon" onClick={() => onChange(Math.max(min, value - 1))} aria-label={`Kurangi ${label}`}>
        <Minus className="size-4" />
      </button>
      <span className="w-8 text-center font-mono text-lg">{value}</span>
      <button type="button" className="btn btn-icon" onClick={() => onChange(Math.min(999, value + 1))} aria-label={`Tambah ${label}`}>
        <Plus className="size-4" />
      </button>
    </div>
  )
}

/**
 * Layar pelayan: pilih meja, susun pesanan, Kirim ke kasir. Draf disimpan di HP ini dan tidak
 * pernah terkirim sendiri; Kirim hanya aktif bila kasir yang membuka shift sedang tersambung.
 */
export function OrderPad({
  outletId,
  userId,
  timezone,
  areas,
  tables,
  categories,
  items,
}: {
  outletId: string
  userId: string
  timezone: string
  areas: TableArea[]
  tables: DiningTable[]
  categories: { id: string; name: string }[]
  items: SellItem[]
}) {
  const key = `waiter-drafts:${outletId}:${userId}`
  const menu = useMemo(() => new Map(items.map(i => [i.id, i])), [items])
  const seating = useSeating(outletId, tables.length > 0, `seating-outlet:${outletId}`)
  const [tab, setTab] = useState<'new' | 'mine'>('new')
  const [drafts, setDrafts] = useState<WaiterDraft[] | null>(null)
  const [activeId, setActiveId] = useState<string | null>(null)
  const [category, setCategory] = useState(categories[0]?.id ?? '')
  const [picking, setPicking] = useState<{ item: SellItem; selected: string[]; qty: number; note: string; editKey?: string } | null>(null)
  const [pickError, setPickError] = useState('')
  const [status, setStatus] = useState<CashierStatus | null>(null)
  const [offline, setOffline] = useState(false)
  const [mine, setMine] = useState<WaiterOrder[]>([])
  const [sending, setSending] = useState<string | null>(null)
  const [message, setMessage] = useState('')
  const [notice, setNotice] = useState('')
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [now, setNow] = useState(() => new Date())
  // Aksi meja: panel meja, pilih meja tujuan untuk pindah atau gabung, dan tagihan sementara.
  const [myActions, setMyActions] = useState<TableAction[]>([])
  const [sheet, setSheet] = useState<{ table: DiningTable; state: TableState } | null>(null)
  const [sheetPax, setSheetPax] = useState(1)
  const [relocating, setRelocating] = useState<DiningTable | null>(null)
  const [relocConfirm, setRelocConfirm] = useState<{ from: DiningTable; to: DiningTable; kind: 'move' | 'merge' } | null>(null)
  const [billView, setBillView] = useState<{ table: DiningTable; bill: WaiterBill | null; error: string } | null>(null)
  const [actionBusy, setActionBusy] = useState(false)
  const [actionMessage, setActionMessage] = useState('')

  // Draf tersimpan di HP ini.
  useEffect(() => {
    let alive = true
    void getValue<WaiterDraft[]>(key)
      .catch(() => undefined)
      .then(list => {
        if (alive) setDrafts(list ?? [])
      })
    return () => {
      alive = false
    }
  }, [key])

  const saveDrafts = useCallback(
    (update: (list: WaiterDraft[]) => WaiterDraft[]) => {
      setDrafts(current => {
        const next = update(current ?? [])
        void setValue(key, next).catch(() => undefined)
        return next
      })
    },
    [key],
  )

  // Kasir tersambung, dan status pesanan yang sudah dikirim.
  const refresh = useCallback(async () => {
    const supabase = browserClient()
    try {
      const since = new Date(Date.now() - 12 * 3600_000).toISOString()
      const [s, list, acts] = await Promise.all([
        supabase.rpc('waiter_status', { target_outlet: outletId }).abortSignal(AbortSignal.timeout(8_000)),
        supabase
          .from('waiter_orders')
          .select('id, table_id, table_name, pax, items, created_at, status, decided_at, reject_reason, printed_at')
          .eq('outlet_id', outletId)
          .eq('created_by', userId)
          .gte('created_at', since)
          .order('created_at', { ascending: false })
          .abortSignal(AbortSignal.timeout(8_000)),
        supabase
          .from('waiter_table_actions')
          .select('id, kind, table_id, table_name, to_table_id, to_table_name, pax, created_at, status, decided_at, reject_reason')
          .eq('outlet_id', outletId)
          .eq('created_by', userId)
          .gte('created_at', since)
          .order('created_at', { ascending: false })
          .abortSignal(AbortSignal.timeout(8_000)),
      ])
      if (s.error) {
        setOffline(!/tidak punya izin/.test(s.error.message))
        setStatus(null)
        return
      }
      setOffline(false)
      setStatus(s.data as CashierStatus)
      if (!list.error) setMine(list.data as WaiterOrder[])
      if (!acts.error) setMyActions(acts.data as TableAction[])
    } catch {
      setOffline(true)
    }
  }, [outletId, userId])

  useEffect(() => {
    void refresh()
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void refresh()
      setNow(new Date())
    }, POLL_MS)
    const onVisible = () => {
      if (document.visibilityState === 'visible') void refresh()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [refresh])

  const cashierTables = useMemo(() => (status?.cashier_online ? (status.tables ?? []) : []), [status])
  const seats = useMemo(
    () => boardSeats(new Map<string, Seating>((seating.board?.seatings ?? []).map(x => [x.table_id, x])), cashierTables, tables),
    [seating.board, cashierTables, tables],
  )
  const pax = useMemo(() => paxByTable(cashierTables), [cashierTables])
  const paxNotes = useMemo(() => new Map([...pax].map(([id, n]) => [id, `${n} tamu`])), [pax])
  const draft = activeId ? (drafts?.find(d => d.id === activeId) ?? null) : null
  const canSend = Boolean(status?.cashier_online) && !offline
  const heldOf = (tableId: string) => cashierTables.find(c => c.table_id === tableId)

  function updateDraft(change: (d: WaiterDraft) => WaiterDraft) {
    if (!activeId) return
    const id = activeId
    saveDrafts(list => list.map(d => (d.id === id ? { ...change(d), updated_at: new Date().toISOString() } : d)))
  }

  /** Ketuk meja: pilih meja tujuan saat pindah atau gabung, selain itu buka panel meja. */
  function pickTable(table: DiningTable, state: TableState) {
    setMessage('')
    setNotice('')
    setActionMessage('')
    if (relocating) {
      if (table.id === relocating.id) return setNotice('Pilih meja lain.')
      const from = heldOf(relocating.id)
      const to = heldOf(table.id)
      const fromMain = from?.merged_into_table_id ?? relocating.id
      if (to && (to.merged_into_table_id ?? table.id) === fromMain)
        return setNotice(`Meja ${table.name} sudah satu tagihan dengan Meja ${relocating.name}.`)
      if (!to && state !== 'free' && state !== 'cleaning') return setNotice(`Meja ${table.name} masih terisi. Pilih meja lain.`)
      setRelocConfirm({ from: relocating, to: table, kind: to ? 'merge' : 'move' })
      return
    }
    setSheetPax(pax.get(table.id) ?? 1)
    setSheet({ table, state })
  }

  /** Buka draf pesanan meja ini, atau buat baru. */
  function startDraft(table: DiningTable, state: TableState) {
    setSheet(null)
    const existing = drafts?.find(d => d.table_id === table.id)
    if (existing) {
      setActiveId(existing.id)
      return
    }
    // Meja yang tagihannya sudah terbuka di kasir: pesanan tambahan, jumlah tamu tidak ditanya.
    const billed = Boolean(seats.get(table.id)?.open_table_order_id)
    const created: WaiterDraft = {
      id: newId(),
      table_id: table.id,
      table_name: table.name,
      pax: billed ? null : 1,
      lines: [],
      updated_at: new Date().toISOString(),
    }
    saveDrafts(list => [...list, created])
    setActiveId(created.id)
    if (state === 'cleaning') setNotice(`Meja ${table.name} belum ditandai siap. Tandai Meja Siap di menu Meja bila sudah dibersihkan.`)
  }

  function tapItem(item: SellItem) {
    if (item.groups.length === 0) {
      updateDraft(d => ({ ...d, lines: addLine(d.lines, { itemId: item.id, modifierIds: [], qty: 1, note: '' }) }))
      return
    }
    const preset = item.groups.flatMap(g => (g.min_select === 1 && g.modifiers.length === 1 ? [g.modifiers[0]!.id] : []))
    setPickError('')
    setPicking({ item, selected: preset, qty: 1, note: '' })
  }

  function toggleModifier(group: ModifierGroup, id: string) {
    if (!picking) return
    const inGroup = group.modifiers.map(m => m.id)
    let selected = picking.selected
    if (selected.includes(id)) selected = selected.filter(x => x !== id)
    else if (group.max_select === 1) selected = [...selected.filter(x => !inGroup.includes(x)), id]
    else if (selected.filter(x => inGroup.includes(x)).length < group.max_select) selected = [...selected, id]
    setPicking({ ...picking, selected })
  }

  function addPicked() {
    if (!picking) return
    const problem = modifierProblem(picking.item.groups, picking.selected)
    if (problem) return setPickError(problem)
    const line = { itemId: picking.item.id, modifierIds: picking.selected, qty: picking.qty, note: picking.note }
    const editKey = picking.editKey
    updateDraft(d => ({ ...d, lines: editKey ? replaceLine(d.lines, editKey, line) : addLine(d.lines, line) }))
    setPicking(null)
  }

  function setQty(lineKey: string, qty: number) {
    updateDraft(d => ({ ...d, lines: qty <= 0 ? d.lines.filter(l => l.key !== lineKey) : d.lines.map(l => (l.key === lineKey ? { ...l, qty } : l)) }))
  }

  function deleteDraft() {
    if (!draft) return
    const id = draft.id
    saveDrafts(list => list.filter(d => d.id !== id))
    setActiveId(null)
    setConfirmDelete(false)
  }

  async function send() {
    if (!draft || !draft.lines.length || !canSend) return
    const gone = draft.lines.find(l => !menu.has(l.itemId))
    if (gone) return setMessage('Ada menu yang sudah tidak dijual. Hapus dulu dari pesanan.')
    setSending(draft.id)
    setMessage('')
    try {
      const { data, error } = await browserClient()
        .rpc('submit_waiter_order', { request: waiterRequest(draft, outletId) })
        .abortSignal(AbortSignal.timeout(10_000))
      if (error) {
        setMessage(cashierError(error))
        void refresh()
        return
      }
      const id = draft.id
      const saved = data as WaiterOrder & { repeated?: boolean }
      let note = `Pesanan Meja ${draft.table_name} terkirim ke kasir.`
      // Kiriman ulang: server menyimpan isi yang pertama, jadi perubahan sesudahnya belum terkirim.
      if (saved.repeated) {
        const rejected = saved.status === 'rejected'
        const { extra, fewer } = rejected ? { extra: draft.lines, fewer: false } : unsentLines(draft.lines, saved.items)
        const less = fewer ? ' Item yang Anda kurangi sudah telanjur terkirim; beri tahu kasir.' : ''
        if (extra.length > 0) {
          const next = newId()
          saveDrafts(list => list.map(d => (d.id === id ? { ...d, id: next, lines: extra } : d)))
          setActiveId(next)
          setMessage(
            rejected
              ? 'Pesanan ini sebelumnya ditolak kasir. Periksa lalu ketuk Kirim ke Kasir lagi.'
              : `Pesanan sebelumnya sudah sampai di kasir. Item di bawah ini belum terkirim: periksa lalu ketuk Kirim ke Kasir lagi.${less}`,
          )
          void refresh()
          return
        }
        note += less
      }
      saveDrafts(list => list.filter(d => d.id !== id))
      setActiveId(null)
      setNotice(note)
      setTab('mine')
      void refresh()
    } catch {
      setMessage('Tidak tersambung. Draf tersimpan di HP ini; kirim lagi saat kasir tersambung, atau bawa pesanan ke kasir.')
      setOffline(true)
    } finally {
      setSending(null)
    }
  }

  /** Kirim permintaan aksi meja; tablet kasir menerapkannya sendiri dalam beberapa detik. */
  async function submitAction(kind: TableActionKind, table: DiningTable, extra: { to?: DiningTable; pax?: number }) {
    setActionBusy(true)
    setActionMessage('')
    try {
      const { data, error } = await browserClient()
        .rpc('submit_table_action', {
          request: { id: newId(), outlet_id: outletId, kind, table_id: table.id, to_table_id: extra.to?.id ?? null, pax: extra.pax ?? null },
        })
        .abortSignal(AbortSignal.timeout(10_000))
      if (error) {
        setActionMessage(cashierError(error))
        void refresh()
        return false
      }
      setNotice(`${actionTitle(data as TableAction)}: terkirim ke kasir. Lihat hasilnya di Pesanan Saya.`)
      setSheet(null)
      setRelocConfirm(null)
      setRelocating(null)
      void refresh()
      return true
    } catch {
      setActionMessage('Tidak tersambung. Coba lagi, atau minta kasir mengubah meja.')
      return false
    } finally {
      setActionBusy(false)
    }
  }

  async function openBill(table: DiningTable) {
    setSheet(null)
    setBillView({ table, bill: null, error: '' })
    try {
      const { data, error } = await browserClient()
        .rpc('waiter_bill', { target_outlet: outletId, target_table: table.id })
        .abortSignal(AbortSignal.timeout(10_000))
      setBillView({ table, bill: error ? null : (data as WaiterBill), error: error ? cashierError(error) : '' })
    } catch {
      setBillView({ table, bill: null, error: 'Tidak tersambung. Coba lagi.' })
    }
  }

  const banner = !canSend && (
    <p role="status" className="small rounded-md border border-amber bg-surface-200 px-3 py-2">
      <span className="font-semibold">Bawa pesanan ke kasir.</span>{' '}
      {offline ? 'HP ini tidak tersambung.' : status && !status.shift_open ? 'Belum ada shift kasir yang terbuka.' : 'Tablet kasir tidak tersambung.'}{' '}
      Draf tetap tersimpan di HP ini dan tidak terkirim sendiri.
    </p>
  )

  if (!drafts) return <p className="small text-ink-muted">Memuat…</p>

  // Menyusun pesanan satu meja.
  if (draft) {
    const count = draft.lines.reduce((sum, l) => sum + l.qty, 0)
    const subtotal = draft.lines.reduce((sum, l) => sum + linePrice(menu.get(l.itemId), l, null) * l.qty, 0)
    return (
      <div className="space-y-4">
        <div className="flex items-center gap-3 rounded-md border border-brand bg-surface-300 px-3 py-2">
          <button
            type="button"
            className="btn btn-icon tip tip-right"
            data-tip="Daftar Meja"
            aria-label="Kembali ke daftar meja"
            onClick={() => setActiveId(null)}
          >
            <ArrowLeft className="size-4" />
          </button>
          <p className="flex-1 text-lg font-semibold">Meja {draft.table_name}</p>
          <button
            type="button"
            className="btn btn-icon tip tip-left"
            data-tip="Hapus Draf"
            aria-label="Hapus draf"
            onClick={() => setConfirmDelete(true)}
          >
            <Trash2 className="size-4" />
          </button>
        </div>
        {banner}
        {notice && (
          <p role="status" className="small rounded-md border border-line bg-surface-200 px-3 py-2">
            {notice}
          </p>
        )}
        {draft.pax !== null ? (
          <div className="flex items-center justify-between gap-3">
            <p>Jumlah Tamu</p>
            <Stepper label="jumlah tamu" value={draft.pax} onChange={n => updateDraft(d => ({ ...d, pax: clampPax(n) }))} />
          </div>
        ) : (
          <p className="small text-ink-muted">Tagihan meja ini sudah terbuka di kasir; pesanan ini menjadi tambahan.</p>
        )}

        <div className="flex gap-2 overflow-x-auto pb-1" role="group" aria-label="Kategori">
          {categories.map(c => (
            <button
              key={c.id}
              type="button"
              className={`btn shrink-0 ${category === c.id ? 'btn-primary' : ''}`}
              onClick={() => setCategory(c.id)}
              aria-pressed={category === c.id}
            >
              {c.name}
            </button>
          ))}
        </div>
        {items.length === 0 ? (
          <p className="card small text-ink-muted">Belum ada menu yang bisa dipesan di outlet ini.</p>
        ) : (
          <div className="grid grid-cols-2 gap-2">
            {items
              .filter(i => i.category_id === category)
              .map(item => (
                <button
                  key={item.id}
                  type="button"
                  className="flex min-h-20 flex-col items-start justify-between rounded-md border border-line bg-surface-200 p-3 text-left hover:bg-surface-300"
                  onClick={() => tapItem(item)}
                >
                  <span className="font-semibold leading-tight">{item.name}</span>
                  <span className="small font-mono text-ink-muted">{formatRupiah(item.price)}</span>
                </button>
              ))}
          </div>
        )}

        <section className="card space-y-3">
          <h2 className="heading">Pesanan</h2>
          {draft.lines.length === 0 && <p className="small text-ink-muted">Ketuk menu untuk menambah.</p>}
          <ul className="space-y-3">
            {draft.lines.map(l => {
              const item = menu.get(l.itemId)
              const mods = lineModifiers(item, l)
              return (
                <li key={l.key} className="flex items-start gap-3">
                  <button
                    type="button"
                    className="min-w-0 flex-1 text-left"
                    disabled={!item}
                    onClick={() => {
                      if (!item) return
                      setPickError('')
                      setPicking({ item, selected: [...l.modifierIds], qty: l.qty, note: l.note, editKey: l.key })
                    }}
                  >
                    <span className={`font-semibold ${item ? '' : 'text-error'}`}>{item?.name ?? 'Menu tidak dijual lagi'}</span>
                    {mods.length > 0 && <span className="small block text-ink-muted">{mods.map(m => m.name).join(', ')}</span>}
                    {l.note && <span className="small block text-ink-muted">Catatan: {l.note}</span>}
                    <span className="small block font-mono text-ink-muted">{formatRupiah(linePrice(item, l, null) * l.qty)}</span>
                  </button>
                  <Stepper label={`jumlah ${item?.name ?? 'menu'}`} value={l.qty} min={0} onChange={n => setQty(l.key, n)} />
                </li>
              )
            })}
          </ul>
          {count > 0 && (
            <p className="flex justify-between border-t border-line pt-3">
              <span>
                {count} Item <span className="small text-ink-muted">(belum pajak dan service)</span>
              </span>
              <span className="font-mono font-semibold">{formatRupiah(subtotal)}</span>
            </p>
          )}
          {message && (
            <p role="alert" className="small text-error">
              {message}
            </p>
          )}
          <button
            type="button"
            className="btn btn-primary btn-block btn-lg"
            disabled={!count || !canSend || sending !== null}
            onClick={() => void send()}
          >
            <Send className="size-5" />
            {sending ? 'Mengirim…' : 'Kirim ke Kasir'}
          </button>
          {!canSend && count > 0 && <p className="small text-center text-ink-muted">Kirim aktif lagi saat tablet kasir tersambung.</p>}
        </section>

        {picking && (
          <Sheet
            title={picking.item.name}
            onClose={() => setPicking(null)}
            footer={
              <div className="space-y-2">
                {pickError && (
                  <p role="alert" className="small text-error">
                    {pickError}
                  </p>
                )}
                <div className="flex items-center justify-between gap-3">
                  <Stepper label="jumlah" value={picking.qty} onChange={qty => setPicking({ ...picking, qty })} />
                  <button type="button" className="btn btn-primary btn-lg flex-1" onClick={addPicked}>
                    {picking.editKey ? 'Simpan' : 'Tambah'}{' '}
                    {formatRupiah(linePrice(picking.item, { modifierIds: picking.selected }, null) * picking.qty)}
                  </button>
                </div>
              </div>
            }
          >
            {picking.item.groups.map(g => (
              <fieldset key={g.id}>
                <legend className="mb-2 font-semibold">
                  {g.name}
                  <span className="small ml-2 font-normal text-ink-muted">
                    {g.min_select > 0 ? 'Wajib' : 'Opsional'}
                    {g.max_select > 1 ? `, maks. ${g.max_select}` : ''}
                  </span>
                </legend>
                <div className="grid grid-cols-2 gap-2">
                  {g.modifiers.map(m => {
                    const on = picking.selected.includes(m.id)
                    return (
                      <button
                        key={m.id}
                        type="button"
                        aria-pressed={on}
                        className={`btn h-auto min-h-12 flex-col items-start py-2 ${on ? 'btn-primary' : ''}`}
                        onClick={() => toggleModifier(g, m.id)}
                      >
                        <span>{m.name}</span>
                        {m.extra_price > 0 && <span className="small font-mono">+{formatRupiah(m.extra_price)}</span>}
                      </button>
                    )
                  })}
                </div>
              </fieldset>
            ))}
            <label className="block">
              Catatan
              <input
                className="field"
                value={picking.note}
                onChange={e => setPicking({ ...picking, note: e.target.value })}
                maxLength={140}
                placeholder="Misalnya es sedikit"
              />
            </label>
          </Sheet>
        )}

        {confirmDelete && (
          <Sheet
            title="Hapus Draf"
            onClose={() => setConfirmDelete(false)}
            footer={
              <div className="grid gap-2">
                <button type="button" className="btn btn-danger-solid btn-block btn-lg" onClick={deleteDraft}>
                  Hapus Draf Meja {draft.table_name}
                </button>
                <button type="button" className="btn btn-block btn-lg" onClick={() => setConfirmDelete(false)}>
                  Batal
                </button>
              </div>
            }
          >
            <p>Draf ini belum dikirim ke kasir. Hapus dari HP ini?</p>
          </Sheet>
        )}
      </div>
    )
  }

  const tabs = (
    <div className="flex gap-2" role="tablist" aria-label="Pesanan">
      <button
        type="button"
        role="tab"
        aria-selected={tab === 'new'}
        className={`btn flex-1 ${tab === 'new' ? 'btn-primary' : ''}`}
        onClick={() => setTab('new')}
      >
        Pesanan Baru
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={tab === 'mine'}
        className={`btn flex-1 ${tab === 'mine' ? 'btn-primary' : ''}`}
        onClick={() => setTab('mine')}
      >
        Pesanan Saya{drafts.length + mine.length + myActions.length > 0 ? ` · ${drafts.length + mine.length + myActions.length}` : ''}
      </button>
    </div>
  )

  if (tab === 'mine') {
    return (
      <div className="space-y-4">
        {tabs}
        {notice && (
          <p role="status" className="small rounded-md border border-line bg-surface-200 px-3 py-2">
            {notice}
          </p>
        )}
        <div className="flex items-center justify-between gap-3">
          <p className="small text-ink-muted">Pesanan dan perubahan meja 12 jam terakhir dari HP ini dan akun Anda.</p>
          <button
            type="button"
            className="btn btn-icon tip tip-left"
            data-tip="Perbarui"
            aria-label="Perbarui status pesanan"
            onClick={() => void refresh()}
          >
            <RefreshCw className="size-4" />
          </button>
        </div>
        {drafts.length === 0 && mine.length === 0 && myActions.length === 0 && (
          <p className="card small text-ink-muted">Belum ada pesanan. Pilih meja di Pesanan Baru.</p>
        )}
        <ul className="space-y-2">
          {drafts.map(d => (
            <li key={d.id}>
              <button
                type="button"
                className="flex w-full items-center gap-3 rounded-md border border-dashed border-line bg-surface-200 px-3 py-2 text-left hover:bg-surface-300"
                onClick={() => setActiveId(d.id)}
              >
                <span className="min-w-0 flex-1">
                  <span className="font-semibold">Meja {d.table_name}</span>
                  <span className="small block text-ink-muted">
                    {d.lines.reduce((s, l) => s + l.qty, 0)} item · diubah {formatTime(d.updated_at, timezone, true)}
                  </span>
                </span>
                <span className="tag tag-warn">{waiterStageName[sending === d.id ? 'sending' : 'draft']}</span>
              </button>
            </li>
          ))}
          {[...mine.map(o => ({ at: o.created_at, order: o })), ...myActions.map(a => ({ at: a.created_at, action: a }))]
            .sort((x, y) => y.at.localeCompare(x.at))
            .map(entry => {
              if ('action' in entry) {
                const a = entry.action
                return (
                  <li key={a.id} className="space-y-1 rounded-md border border-line bg-surface-200 px-3 py-2">
                    <div className="flex items-center gap-3">
                      <p className="min-w-0 flex-1">
                        <span className="font-semibold">{actionTitle(a)}</span>
                        <span className="small text-ink-muted"> · {formatTime(a.created_at, timezone, true)}</span>
                      </p>
                      <span className={`tag ${a.status === 'rejected' ? 'text-error' : a.status === 'waiting' ? 'tag-warn' : 'tag-ok'}`}>
                        {actionStatusName[a.status]}
                      </span>
                    </div>
                    {a.status === 'rejected' && a.reject_reason && <p className="small text-error">Alasan: {a.reject_reason}</p>}
                  </li>
                )
              }
              const o = entry.order
              const stage = waiterStage(o)
              return (
                <li key={o.id} className="space-y-1 rounded-md border border-line bg-surface-200 px-3 py-2">
                  <div className="flex items-center gap-3">
                    <p className="min-w-0 flex-1">
                      <span className="font-semibold">Meja {o.table_name}</span>
                      <span className="small text-ink-muted"> · {formatTime(o.created_at, timezone, true)}</span>
                    </p>
                    <span className={`tag ${stage === 'rejected' ? 'text-error' : stage === 'waiting' ? 'tag-warn' : 'tag-ok'}`}>
                      {waiterStageName[stage]}
                    </span>
                  </div>
                  <p className="small text-ink-muted">
                    {o.items.map(i => `${i.qty} ${i.name}`).join(', ')} · {formatRupiah(waiterSubtotal(o.items))}
                  </p>
                  {stage === 'rejected' && o.reject_reason && <p className="small text-error">Alasan: {o.reject_reason}</p>}
                </li>
              )
            })}
        </ul>
      </div>
    )
  }

  return (
    <div className="space-y-4">
      {tabs}
      {banner}
      {notice && (
        <p role="status" className="small rounded-md border border-line bg-surface-200 px-3 py-2">
          {notice}
        </p>
      )}
      {tables.length === 0 ? (
        <p className="card small text-ink-muted">Belum ada meja di outlet ini. Tambahkan di Outlet, tab Meja.</p>
      ) : (
        <>
          {relocating ? (
            <div className="flex items-center gap-3 rounded-md border border-brand bg-surface-300 px-3 py-2">
              <p className="min-w-0 flex-1">
                <span className="font-semibold">Pilih meja tujuan Meja {relocating.name}.</span>{' '}
                <span className="small text-ink-muted">Meja kosong: pindah. Meja yang tagihannya terbuka di kasir: gabung.</span>
              </p>
              <button type="button" className="btn" onClick={() => setRelocating(null)}>
                Batal
              </button>
            </div>
          ) : (
            <p className="small text-ink-muted">Ketuk meja untuk memesan, mendudukkan tamu, atau melihat tagihan.</p>
          )}
          <TableBoard
            areas={areas}
            tables={tables}
            open={none}
            totals={noTotals}
            now={now}
            seats={seats}
            localIds={noIds}
            atCashier={false}
            notes={paxNotes}
            onPick={pickTable}
          />
        </>
      )}

      {sheet && (
        <TableActions
          table={sheet.table}
          state={sheet.state}
          held={heldOf(sheet.table.id)}
          mainName={tables.find(t => t.id === heldOf(sheet.table.id)?.merged_into_table_id)?.name ?? null}
          openedAt={seats.get(sheet.table.id)?.seated_at ?? null}
          now={now}
          pax={sheetPax}
          savedPax={pax.get(sheet.table.id) ?? null}
          draftCount={drafts.find(d => d.table_id === sheet.table.id)?.lines.reduce((n, l) => n + l.qty, 0) ?? null}
          canSend={canSend}
          busy={actionBusy}
          message={actionMessage}
          onPax={setSheetPax}
          onOrder={() => startDraft(sheet.table, sheet.state)}
          onSeat={() => void submitAction('seat', sheet.table, { pax: sheetPax })}
          onSavePax={() => void submitAction('pax', sheet.table, { pax: sheetPax })}
          onRelocate={() => {
            setRelocating(sheet.table)
            setSheet(null)
          }}
          onBill={() => void openBill(sheet.table)}
          onClose={() => setSheet(null)}
        />
      )}

      {relocConfirm && (
        <Sheet
          title={relocConfirm.kind === 'move' ? 'Pindah Meja' : 'Gabung Meja'}
          onClose={() => setRelocConfirm(null)}
          footer={
            <div className="space-y-2">
              {actionMessage && (
                <p role="alert" className="small text-error">
                  {actionMessage}
                </p>
              )}
              <button
                type="button"
                className="btn btn-primary btn-block btn-lg"
                disabled={!canSend || actionBusy}
                onClick={() => void submitAction(relocConfirm.kind, relocConfirm.from, { to: relocConfirm.to })}
              >
                {actionBusy
                  ? 'Mengirim…'
                  : relocConfirm.kind === 'move'
                    ? `Pindah ke Meja ${relocConfirm.to.name}`
                    : `Gabung ke Meja ${relocConfirm.to.name}`}
              </button>
              <button type="button" className="btn btn-block btn-lg" onClick={() => setRelocConfirm(null)}>
                Batal
              </button>
            </div>
          }
        >
          {relocConfirm.kind === 'move' ? (
            <p>
              Tamu dan tagihan Meja {relocConfirm.from.name} pindah ke Meja {relocConfirm.to.name}. Meja {relocConfirm.from.name} menjadi Perlu
              Dibersihkan bila tagihannya sudah tercatat di kasir.
            </p>
          ) : (
            <p>
              Tagihan Meja {relocConfirm.from.name} digabung ke tagihan Meja {relocConfirm.to.name} dan dibayar sekali. Jumlah tamu dijumlahkan.
            </p>
          )}
          <p className="small text-ink-muted">Tablet kasir menerapkannya dalam beberapa detik. Hasilnya tampil di Pesanan Saya.</p>
        </Sheet>
      )}

      {billView && (
        <BillSheet
          table={billView.table}
          bill={billView.bill}
          error={billView.error}
          onRefresh={() => void openBill(billView.table)}
          onClose={() => setBillView(null)}
        />
      )}
    </div>
  )
}

/** Panel satu meja di HP pelayan: pesanan, dudukkan tamu, jumlah tamu, pindah atau gabung, tagihan. */
function TableActions({
  table,
  state,
  held,
  mainName,
  openedAt,
  now,
  pax,
  savedPax,
  draftCount,
  canSend,
  busy,
  message,
  onPax,
  onOrder,
  onSeat,
  onSavePax,
  onRelocate,
  onBill,
  onClose,
}: {
  table: DiningTable
  state: TableState
  /** Meja ini terbuka di tablet kasir tersambung. */
  held: CashierTable | undefined
  /** Meja ini digabung ke tagihan meja lain: nama meja utamanya. */
  mainName: string | null
  openedAt: string | null
  now: Date
  pax: number
  savedPax: number | null
  draftCount: number | null
  canSend: boolean
  busy: boolean
  message: string
  onPax: (n: number) => void
  onOrder: () => void
  onSeat: () => void
  onSavePax: () => void
  onRelocate: () => void
  onBill: () => void
  onClose: () => void
}) {
  const merged = Boolean(held?.merged_into_table_id)
  const status =
    state === 'free'
      ? 'Kosong.'
      : state === 'cleaning'
        ? 'Perlu dibersihkan. Tandai Meja Siap di menu Meja setelah dibersihkan.'
        : state === 'occupied'
          ? 'Sudah bayar. Tandai Pelanggan Pulang di menu Meja saat tamu pergi.'
          : merged
            ? `Digabung ke tagihan Meja ${mainName ?? ''}. Ubah jumlah tamu, pindah, atau gabung dari Meja ${mainName ?? ''}.`
            : `Tagihan terbuka di kasir${openedAt ? `, ${elapsed(openedAt, now)}` : ''}.`
  return (
    <Sheet
      title={`Meja ${table.name}`}
      onClose={onClose}
      footer={
        <div className="space-y-2">
          {message && (
            <p role="alert" className="small text-error">
              {message}
            </p>
          )}
          <button type="button" className="btn btn-primary btn-block btn-lg" onClick={onOrder}>
            <Send className="size-5" />
            {draftCount !== null ? `Lanjutkan Draf (${draftCount} Item)` : 'Buat Pesanan'}
          </button>
          <button type="button" className="btn btn-block btn-lg" onClick={onClose}>
            Tutup
          </button>
        </div>
      }
    >
      <p>{status}</p>
      {state === 'free' && !held && (
        <section className="space-y-3 rounded-md border border-line bg-surface-200 p-3">
          <div className="flex items-center justify-between gap-3">
            <p>Jumlah Tamu</p>
            <Stepper label="jumlah tamu" value={pax} onChange={n => onPax(clampPax(n))} />
          </div>
          <button type="button" className="btn btn-block btn-lg" disabled={!canSend || busy} onClick={onSeat}>
            <Users className="size-5" />
            {busy ? 'Mengirim…' : 'Dudukkan Tamu'}
          </button>
          <p className="small text-ink-muted">Meja dibuka di kasir tanpa pesanan; pesanan bisa dikirim kemudian.</p>
        </section>
      )}
      {held && !merged && (
        <section className="space-y-3 rounded-md border border-line bg-surface-200 p-3">
          <div className="flex items-center justify-between gap-3">
            <p>Jumlah Tamu</p>
            <Stepper label="jumlah tamu" value={pax} onChange={n => onPax(clampPax(n))} />
          </div>
          {pax !== (savedPax ?? 1) && (
            <button type="button" className="btn btn-block btn-lg" disabled={!canSend || busy} onClick={onSavePax}>
              {busy ? 'Mengirim…' : `Simpan Jumlah Tamu (${pax})`}
            </button>
          )}
          <button type="button" className="btn btn-block btn-lg" disabled={!canSend || busy} onClick={onRelocate}>
            <ArrowRightLeft className="size-5" />
            Pindah atau Gabung Meja
          </button>
        </section>
      )}
      {(held || state === 'billed') && (
        <button type="button" className="btn btn-block btn-lg" onClick={onBill}>
          <ReceiptText className="size-5" />
          Tagihan Sementara
        </button>
      )}
      {!canSend && (state === 'free' || held) && (
        <p className="small text-ink-muted">Dudukkan tamu, ubah jumlah tamu, dan pindah atau gabung meja aktif saat tablet kasir tersambung.</p>
      )}
    </Sheet>
  )
}

/** Tagihan sementara: item yang sudah dikirim ke dapur, pajak, service, pembulatan; tanpa diskon. */
function BillSheet({
  table,
  bill,
  error,
  onRefresh,
  onClose,
}: {
  table: DiningTable
  bill: WaiterBill | null
  error: string
  onRefresh: () => void
  onClose: () => void
}) {
  const result = bill ? billTotals(bill) : null
  const names = bill?.tables && bill.tables.length > 1 ? bill.tables.join(' + ') : (bill?.table_name ?? table.name)
  return (
    <Sheet
      title={`Tagihan Sementara Meja ${names}`}
      onClose={onClose}
      footer={
        <div className="flex gap-2">
          <button type="button" className="btn btn-lg flex-1" onClick={onRefresh}>
            <RefreshCw className="size-4" />
            Perbarui
          </button>
          <button type="button" className="btn btn-primary btn-lg flex-1" onClick={onClose}>
            Tutup
          </button>
        </div>
      }
    >
      {error ? (
        <p role="alert" className="small text-error">
          {error}
        </p>
      ) : !bill ? (
        <p className="small text-ink-muted">Memuat…</p>
      ) : !result ? (
        <p className="small text-ink-muted">Belum ada pesanan meja ini yang dikirim ke dapur.</p>
      ) : (
        <>
          <ul className="space-y-2">
            {result.cart.map(l => (
              <li key={l.key} className="flex items-start justify-between gap-3">
                <span className="min-w-0">
                  <span className="font-semibold">
                    {l.qty} × {l.locked?.name}
                  </span>
                  {l.locked && l.locked.modifiers.length > 0 && (
                    <span className="small block text-ink-muted">{l.locked.modifiers.map(m => m.name).join(', ')}</span>
                  )}
                  {l.note && <span className="small block text-ink-muted">Catatan: {l.note}</span>}
                </span>
                <span className="font-mono">{formatRupiah(result.totals.lines[l.key]?.value ?? 0)}</span>
              </li>
            ))}
          </ul>
          <dl className="space-y-1 border-t border-line pt-3">
            <div className="flex justify-between">
              <dt>Subtotal</dt>
              <dd className="font-mono">{formatRupiah(result.totals.gross)}</dd>
            </div>
            {result.totals.service > 0 && (
              <div className="flex justify-between">
                <dt>Service{bill.charges?.service_included ? ' (Termasuk Harga)' : ''}</dt>
                <dd className="font-mono">{formatRupiah(result.totals.service)}</dd>
              </div>
            )}
            {result.totals.tax > 0 && (
              <div className="flex justify-between">
                <dt>Pajak{bill.charges?.tax_included ? ' (Termasuk Harga)' : ''}</dt>
                <dd className="font-mono">{formatRupiah(result.totals.tax)}</dd>
              </div>
            )}
            {result.totals.rounding !== 0 && (
              <div className="flex justify-between">
                <dt>Pembulatan</dt>
                <dd className="font-mono">{formatRupiah(result.totals.rounding)}</dd>
              </div>
            )}
            <div className="flex justify-between text-lg font-semibold">
              <dt>Total</dt>
              <dd className="font-mono">{formatRupiah(result.totals.total)}</dd>
            </div>
          </dl>
        </>
      )}
      <p className="small text-ink-muted">Hanya item yang sudah dikirim ke dapur. Diskon dan item yang belum dikirim belum termasuk.</p>
    </Sheet>
  )
}
