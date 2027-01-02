'use client'

import { Plus, Trash2 } from 'lucide-react'
import { useActionState, useMemo, useState } from 'react'
import { Select } from '@/components/select'
import { directCost, formatQty, formatUnitPrice, menuKinds, parseQty, withIndirect, type BomLine, type MenuKind } from '@/lib/bom'
import { idle } from '@/lib/form'
import { formatRupiah } from '@/lib/menu'
import { saveBomDraft } from './actions'

export interface EditorItem {
  id: string
  code: string
  name: string
  unit: string
  /** Harga per satuan stok hari ini; null bila belum ada harga. 0 untuk item yang langsung dibebankan. */
  price: number | null
  /** Dari rata-rata pembelian outlet, atau masih harga awal. */
  source: 'average' | 'initial' | null
  /** Harga awal hari ini, sebagai pembanding. */
  initial: number | null
  /** Kategorinya langsung dibebankan saat dibeli: di BoM bernilai 0, takarannya untuk dokumentasi. */
  expensed: boolean
}

export interface EditorMenu {
  id: string
  name: string
  /** Biaya bahan langsung hari ini; null bila belum bisa dihitung. */
  cost: number | null
}

export interface EditorLine {
  action: 'add' | 'swap'
  item_id: string | null
  component_menu_id: string | null
  qty: number | null
  from_item_id: string | null
  ratio: number | null
}

interface Row {
  key: number
  action: 'add' | 'swap'
  /** Baris tambah: "item:<id>" atau "menu:<id>". Baris ganti: item pengganti, kosong berarti dihilangkan. */
  ref: string
  qty: string
  from: string
  ratio: string
}

interface Props {
  business: string
  path: string
  targetParam: 'menu' | 'pilihan'
  target: string
  modifier: boolean
  kind: MenuKind | null
  note: string
  lines: EditorLine[]
  items: EditorItem[]
  menus: EditorMenu[]
  bps: number
  /** Outlet yang angkanya ditampilkan, misalnya "Semua Outlet"; null bila tidak boleh melihat harga. */
  scope: string | null
  canEdit: boolean
}

let next = 0
const toRow = (line: EditorLine): Row => ({
  key: ++next,
  action: line.action,
  ref: line.action === 'swap' ? (line.item_id ?? '') : line.component_menu_id ? `menu:${line.component_menu_id}` : `item:${line.item_id}`,
  qty: line.qty === null ? '' : formatQty(line.qty),
  from: line.from_item_id ?? '',
  ratio: line.ratio === null ? '1' : formatQty(line.ratio),
})

/** Editor BoM satu menu atau satu pilihan tambahan: jenis, baris bahan, dan pratinjau biaya. */
export function BomEditor(props: Props) {
  const { items, menus, modifier, canEdit } = props
  const [kind, setKind] = useState<MenuKind | ''>(props.kind ?? '')
  const [rows, setRows] = useState<Row[]>(() => props.lines.map(toRow))
  const [state, action, pending] = useActionState(saveBomDraft, idle)
  const itemOf = useMemo(() => new Map(items.map(i => [i.id, i])), [items])
  const menuOf = useMemo(() => new Map(menus.map(m => [m.id, m])), [menus])

  const update = (key: number, patch: Partial<Row>) => setRows(list => list.map(r => (r.key === key ? { ...r, ...patch } : r)))
  const remove = (key: number) => setRows(list => list.filter(r => r.key !== key))
  const add = (lineAction: 'add' | 'swap') => setRows(list => [...list, { key: ++next, action: lineAction, ref: '', qty: '', from: '', ratio: '1' }])

  const lines: BomLine[] = rows.flatMap((r): BomLine[] => {
    if (r.action === 'swap') {
      const ratio = parseQty(r.ratio, { allowZero: true })
      return r.from && ratio !== null ? [{ action: 'swap', from_item_id: r.from, item_id: r.ref || null, ratio }] : []
    }
    const qty = parseQty(r.qty)
    if (!r.ref || qty === null) return []
    const [type, id] = r.ref.split(':') as ['item' | 'menu', string]
    return [type === 'menu' ? { action: 'add', component_menu_id: id, qty } : { action: 'add', item_id: id, qty }]
  })
  const cost = directCost(
    lines,
    id => itemOf.get(id)?.price,
    id => menuOf.get(id)?.cost,
  )
  const payload = JSON.stringify(
    modifier ? { modifier_id: props.target, note: props.note, lines } : { menu_item_id: props.target, kind: kind || null, note: props.note, lines },
  )

  const itemOptions = items.map(i => ({
    value: `item:${i.id}`,
    label: `${i.code} ${i.name}`,
    hint: i.expensed ? `${i.unit}, langsung dibebankan` : i.price === null ? `${i.unit}, belum ada harga` : i.unit,
  }))
  const menuOptions = menus.map(m => ({ value: `menu:${m.id}`, label: m.name, hint: m.cost === null ? 'Menu, biaya belum lengkap' : 'Menu' }))
  const addOptions = kind === 'bundle' ? [...menuOptions, ...itemOptions] : itemOptions
  const plainItems = items.map(i => ({ value: i.id, label: `${i.code} ${i.name}`, hint: i.unit }))
  const expensedRef = (ref: string) => ref.startsWith('item:') && itemOf.get(ref.slice(5))?.expensed === true
  const hasExpensed = rows.some(r => r.action === 'add' && expensedRef(r.ref))
  const priceNote = (ref: string) => {
    const item = ref.startsWith('item:') ? itemOf.get(ref.slice(5)) : undefined
    if (!props.scope || !item || item.expensed) return null
    if (item.price === null) return 'Belum ada harga.'
    const per = (n: number) => `${formatUnitPrice(n)}/${item.unit}`
    if (item.source !== 'average') return `${per(item.price)}, harga awal.`
    return `${per(item.price)}, rata-rata pembelian.${item.initial === null ? '' : ` Harga awal ${per(item.initial)}.`}`
  }
  const unitOf = (ref: string) => (ref.startsWith('item:') ? itemOf.get(ref.slice(5))?.unit : ref.startsWith('menu:') ? 'porsi' : '')

  return (
    <form action={action} className="space-y-8">
      <input type="hidden" name="business" value={props.business} />
      <input type="hidden" name="path" value={props.path} />
      <input type="hidden" name="target_param" value={props.targetParam} />
      <input type="hidden" name="target" value={props.target} />
      <input type="hidden" name="payload" value={payload} />

      {!modifier && (
        <fieldset className="space-y-3">
          <legend className="heading">Jenis Menu</legend>
          <div className="grid gap-2">
            {menuKinds.map(k => (
              <label
                key={k.value}
                className={`flex cursor-pointer flex-col gap-1 rounded-md border px-3 py-2 ${kind === k.value ? 'border-brand bg-surface-100' : 'border-line'}`}
              >
                <span className="flex items-center gap-2 font-semibold">
                  <input
                    type="radio"
                    name="kind_choice"
                    value={k.value}
                    checked={kind === k.value}
                    onChange={() => setKind(k.value)}
                    disabled={!canEdit}
                    className="check"
                  />
                  {k.label}
                </span>
                <span className="small text-ink-muted">{k.hint}</span>
              </label>
            ))}
          </div>
        </fieldset>
      )}

      <fieldset className="space-y-3">
        <legend className="heading">{modifier ? 'Perubahan Bahan' : 'Bahan per Porsi'}</legend>
        {rows.length === 0 && (
          <p className="small rounded-md border border-dashed border-line px-3 py-3 text-ink-muted">
            {modifier
              ? 'Belum ada baris. Tambah bahan, misalnya Extra Shot menambah 18 gram kopi, atau ganti bahan, misalnya Oat Milk mengganti Susu Segar.'
              : kind === 'ready'
                ? 'Tambah satu item stok yang dijual apa adanya, misalnya 1 botol air mineral.'
                : 'Tambah bahan dan takarannya dalam satuan stok, misalnya 18 gram kopi dan 150 ml susu.'}
          </p>
        )}
        <ul className="space-y-2">
          {rows.map(r =>
            r.action === 'swap' ? (
              <li key={r.key} className="grid gap-2 rounded-md border border-line p-3 sm:grid-cols-2 sm:items-end">
                <Select
                  label="Ganti Bahan"
                  name={`from-${r.key}`}
                  options={plainItems}
                  defaultValue={r.from}
                  placeholder="Pilih Bahan Menu"
                  onChange={v => update(r.key, { from: v })}
                />
                <Select
                  label="Dengan"
                  name={`to-${r.key}`}
                  options={[{ value: '', label: 'Dihilangkan', hint: 'Tanpa pengganti' }, ...plainItems]}
                  defaultValue={r.ref}
                  onChange={v => update(r.key, { ref: v })}
                />
                <label className="block">
                  Rasio
                  <input
                    className="field font-mono"
                    inputMode="decimal"
                    value={r.ratio}
                    onChange={e => update(r.key, { ratio: e.target.value })}
                    disabled={!canEdit || !r.ref}
                    aria-describedby={`ratio-${r.key}`}
                  />
                </label>
                <RemoveButton onClick={() => remove(r.key)} disabled={!canEdit} />
                <span id={`ratio-${r.key}`} className="hint sm:col-span-2">
                  {r.ref
                    ? 'Takaran pengganti = takaran bahan asli di menu x rasio. Rasio 1: jumlahnya sama.'
                    : 'Bahan ini dihapus dari menu, misalnya Tanpa Gula.'}
                </span>
              </li>
            ) : (
              <li
                key={r.key}
                className={`grid gap-2 rounded-md border p-3 sm:grid-cols-[1fr_8rem_auto] sm:items-end ${expensedRef(r.ref) ? 'border-dashed border-amber bg-surface-100' : 'border-line'}`}
              >
                <Select
                  label={kind === 'bundle' ? 'Menu atau Item' : 'Item'}
                  name={`ref-${r.key}`}
                  options={addOptions}
                  defaultValue={r.ref}
                  placeholder="Pilih Item"
                  onChange={v => update(r.key, { ref: v })}
                />
                <label className="block">
                  Takaran{unitOf(r.ref) ? ` (${unitOf(r.ref)})` : ''}
                  <input
                    className="field font-mono"
                    inputMode="decimal"
                    value={r.qty}
                    onChange={e => update(r.key, { qty: e.target.value })}
                    disabled={!canEdit}
                    placeholder="18"
                  />
                </label>
                <RemoveButton onClick={() => remove(r.key)} disabled={!canEdit} />
                {priceNote(r.ref) && <p className="small text-ink-muted sm:col-span-3">{priceNote(r.ref)}</p>}
                {expensedRef(r.ref) && (
                  <p className="small flex flex-wrap items-center gap-2 text-ink-muted sm:col-span-3">
                    <span className="tag tag-warn">Langsung Dibebankan</span>
                    Biaya Rp0. Takaran untuk dokumentasi resep.
                  </p>
                )}
              </li>
            ),
          )}
        </ul>
        {canEdit && (
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn" onClick={() => add('add')} disabled={!modifier && kind === 'ready' && rows.length >= 1}>
              <Plus className="size-4" />
              {modifier ? 'Tambah Bahan' : kind === 'bundle' ? 'Tambah Menu atau Item' : 'Tambah Bahan'}
            </button>
            {modifier && (
              <button type="button" className="btn" onClick={() => add('swap')}>
                <Plus className="size-4" />
                Ganti Bahan
              </button>
            )}
          </div>
        )}
      </fieldset>

      {!modifier && props.scope && (
        <section className="space-y-3">
          <div>
            <h3 className="heading">Perkiraan Biaya</h3>
            <p className="small text-ink-muted">
              Per hari ini, {props.scope}, belum termasuk pilihan tambahan. Bahan yang belum pernah dibeli memakai harga awal.
              {hasExpensed && ' Bahan yang langsung dibebankan dihitung Rp0.'}
            </p>
          </div>
          {cost === null ? (
            <p className="small rounded-md border border-dashed border-line px-3 py-3 text-ink-muted">
              Belum bisa dihitung: ada bahan tanpa harga atau menu komponen tanpa BoM.
            </p>
          ) : (
            <dl className="grid grid-cols-[1fr_auto] gap-y-2 rounded-md border border-line px-3 py-2">
              <dt className="text-ink-muted">Bahan Langsung</dt>
              <dd className="text-right font-mono">{formatRupiah(Math.round(cost))}</dd>
              <dt className="text-ink-muted">HPP dengan Biaya Tidak Langsung</dt>
              <dd className="text-right font-mono font-semibold">{formatRupiah(withIndirect(cost, props.bps))}</dd>
            </dl>
          )}
        </section>
      )}

      {state.message && (
        <p role="status" className={state.ok ? 'small text-brand-strong' : 'small text-error'}>
          {state.message}
        </p>
      )}
      {canEdit && (
        <div className="flex justify-end">
          <button className="btn btn-primary" disabled={pending}>
            {pending ? 'Memproses…' : 'Simpan Draf'}
          </button>
        </div>
      )}
    </form>
  )
}

function RemoveButton({ onClick, disabled }: { onClick: () => void; disabled: boolean }) {
  return (
    <button
      type="button"
      className="btn btn-ghost btn-icon tip tip-left justify-self-end text-error"
      aria-label="Hapus Baris"
      data-tip="Hapus Baris"
      onClick={onClick}
      disabled={disabled}
    >
      <Trash2 className="size-4" />
    </button>
  )
}
