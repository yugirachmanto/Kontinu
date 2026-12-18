'use client'

import { Plus, Trash2 } from 'lucide-react'
import { useActionState, useMemo, useState } from 'react'
import { Select } from '@/components/select'
import { directCost, formatQty, menuKinds, parseQty, withIndirect, type BomLine, type MenuKind } from '@/lib/bom'
import { idle } from '@/lib/form'
import { formatRupiah } from '@/lib/menu'
import { saveBomDraft } from './actions'

export interface EditorItem {
  id: string
  code: string
  name: string
  unit: string
  /** Harga per satuan stok hari ini; null bila belum ada harga awal. */
  price: number | null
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
    hint: i.price === null ? `${i.unit}, belum ada harga` : i.unit,
  }))
  const menuOptions = menus.map(m => ({ value: `menu:${m.id}`, label: m.name, hint: m.cost === null ? 'Menu, biaya belum lengkap' : 'Menu' }))
  const addOptions = kind === 'bundle' ? [...menuOptions, ...itemOptions] : itemOptions
  const plainItems = items.map(i => ({ value: i.id, label: `${i.code} ${i.name}`, hint: i.unit }))
  const unitOf = (ref: string) => (ref.startsWith('item:') ? itemOf.get(ref.slice(5))?.unit : ref.startsWith('menu:') ? 'porsi' : '')

  return (
    <form action={action} className="space-y-5">
      <input type="hidden" name="business" value={props.business} />
      <input type="hidden" name="path" value={props.path} />
      <input type="hidden" name="target_param" value={props.targetParam} />
      <input type="hidden" name="target" value={props.target} />
      <input type="hidden" name="payload" value={payload} />

      {!modifier && (
        <fieldset className="space-y-2">
          <legend className="mb-1">Jenis Menu</legend>
          <div className="grid gap-2 sm:grid-cols-3">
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

      <fieldset className="space-y-2">
        <legend className="mb-1">{modifier ? 'Perubahan Bahan' : 'Bahan per Porsi'}</legend>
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
              <li key={r.key} className="grid gap-2 rounded-md border border-line p-3 sm:grid-cols-[1fr_1fr_6rem_auto] sm:items-end">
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
                <span id={`ratio-${r.key}`} className="hint sm:col-span-4">
                  {r.ref
                    ? 'Takaran pengganti = takaran bahan asli di menu x rasio. Rasio 1: jumlahnya sama.'
                    : 'Bahan ini dihapus dari menu, misalnya Tanpa Gula.'}
                </span>
              </li>
            ) : (
              <li key={r.key} className="grid gap-2 rounded-md border border-line p-3 sm:grid-cols-[1fr_8rem_auto] sm:items-end">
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

      {!modifier && (
        <div className="rounded-md border border-line bg-surface-200 px-4 py-3">
          <p className="small text-ink-muted">Perkiraan biaya hari ini, belum termasuk pilihan tambahan</p>
          {cost === null ? (
            <p className="font-semibold">Belum lengkap: ada bahan tanpa harga awal atau menu komponen tanpa BoM.</p>
          ) : (
            <p className="flex flex-wrap gap-x-6">
              <span>
                Bahan Langsung <span className="font-mono font-semibold">{formatRupiah(Math.round(cost))}</span>
              </span>
              <span>
                HPP <span className="font-mono font-semibold">{formatRupiah(withIndirect(cost, props.bps))}</span>
              </span>
            </p>
          )}
        </div>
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
      className="btn btn-ghost btn-icon tip tip-left text-error"
      aria-label="Hapus Baris"
      data-tip="Hapus Baris"
      onClick={onClick}
      disabled={disabled}
    >
      <Trash2 className="size-4" />
    </button>
  )
}
