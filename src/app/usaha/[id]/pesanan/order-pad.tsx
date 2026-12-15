'use client'

import { ArrowLeft, Minus, Plus, RefreshCw, Send, Trash2 } from 'lucide-react'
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
import type { DiningTable, LocalTableOrder, TableArea } from '@/lib/table-order'
import { waiterRequest, waiterStage, waiterStageName, waiterSubtotal, type WaiterDraft, type WaiterOrder } from '@/lib/waiter-order'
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
      const [s, list] = await Promise.all([
        supabase.rpc('waiter_status', { target_outlet: outletId }).abortSignal(AbortSignal.timeout(8_000)),
        supabase
          .from('waiter_orders')
          .select('id, table_id, table_name, pax, items, created_at, status, decided_at, reject_reason, printed_at')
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

  const seats = useMemo(() => new Map<string, Seating>((seating.board?.seatings ?? []).map(x => [x.table_id, x])), [seating.board])
  const draft = activeId ? (drafts?.find(d => d.id === activeId) ?? null) : null
  const canSend = Boolean(status?.cashier_online) && !offline

  function updateDraft(change: (d: WaiterDraft) => WaiterDraft) {
    if (!activeId) return
    const id = activeId
    saveDrafts(list => list.map(d => (d.id === id ? { ...change(d), updated_at: new Date().toISOString() } : d)))
  }

  function pickTable(table: DiningTable, state: TableState) {
    setMessage('')
    setNotice('')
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
      const { error } = await browserClient()
        .rpc('submit_waiter_order', { request: waiterRequest(draft, outletId) })
        .abortSignal(AbortSignal.timeout(10_000))
      if (error) {
        setMessage(cashierError(error))
        void refresh()
        return
      }
      const id = draft.id
      saveDrafts(list => list.filter(d => d.id !== id))
      setActiveId(null)
      setNotice(`Pesanan Meja ${draft.table_name} terkirim ke kasir.`)
      setTab('mine')
      void refresh()
    } catch {
      setMessage('Tidak tersambung. Draf tersimpan di HP ini; kirim lagi saat kasir tersambung, atau bawa pesanan ke kasir.')
      setOffline(true)
    } finally {
      setSending(null)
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
        Pesanan Saya{drafts.length + mine.length > 0 ? ` · ${drafts.length + mine.length}` : ''}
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
          <p className="small text-ink-muted">Pesanan 12 jam terakhir dari HP ini dan akun Anda.</p>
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
        {drafts.length === 0 && mine.length === 0 && <p className="card small text-ink-muted">Belum ada pesanan. Pilih meja di Pesanan Baru.</p>}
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
          {mine.map(o => {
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
          <p className="small text-ink-muted">Ketuk meja untuk mulai memesan.</p>
          <TableBoard
            areas={areas}
            tables={tables}
            open={none}
            totals={noTotals}
            now={now}
            seats={seats}
            localIds={noIds}
            atCashier={false}
            onPick={pickTable}
          />
        </>
      )}
    </div>
  )
}
