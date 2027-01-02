import { Pencil } from 'lucide-react'
import Link from 'next/link'
import { ActionForm } from '@/components/action-form'
import { Drawer } from '@/components/overlay'
import { CostCell } from '@/components/cost-cell'
import { PageTitle } from '@/components/page-title'
import { Tabs } from '@/components/tabs'
import { businessToday, formatPercent, formatQty, menuKindLabel, type BomOverview, type MenuKind } from '@/lib/bom'
import { formatRupiah } from '@/lib/menu'
import { formatBusinessDate } from '@/lib/shifts'
import { loadCosts, type Costs } from '@/lib/supabase/costs'
import { requireInventory } from '@/lib/supabase/inventory'
import { requireUser } from '@/lib/supabase/server'
import { approveBom, discardBomDraft, setIndirectCost } from './actions'
import { BomEditor, type EditorItem, type EditorLine } from './bom-editor'

interface BomRow {
  id: string
  kind: MenuKind | null
  version: number
  status: 'draft' | 'approved'
  valid_from: string | null
  note: string | null
  approved_at: string | null
}

type Client = Awaited<ReturnType<typeof requireUser>>['supabase']

/**
 * BoM (tahap I2): resep berversi per menu dan per pilihan tambahan. Draf disimpan bebas; pemilik atau
 * manager menyetujui dengan tanggal mulai berlaku hari ini atau nanti. HPP dihitung saat Settlement.
 */
export async function BomView({ business, mode, open }: { business: string; mode: 'menu' | 'pilihan'; open?: string }) {
  const { supabase, user } = await requireUser()
  const { canEdit } = await requireInventory(supabase, business)
  const [overview, me, categories, outlets, earliestResult] = await Promise.all([
    supabase.rpc('bom_overview', { target_business: business }),
    supabase.from('memberships').select('role, active').eq('business_id', business).eq('user_id', user.id).maybeSingle(),
    supabase.from('menu_categories').select('id, name, active').eq('business_id', business).order('position').order('name'),
    supabase.from('outlets').select('timezone, day_cutoff_minutes').eq('business_id', business).eq('active', true),
    supabase.rpc('cost_earliest', { target_business: business }),
  ])
  if (overview.error) {
    return (
      <div className="space-y-6">
        <PageTitle title="BoM">Resep bahan per menu untuk menghitung HPP.</PageTitle>
        <p className="small rounded-md border border-line bg-surface-200 px-4 py-3 text-ink-muted">
          Anda tidak punya izin melihat BoM. Izin Kelola Item Master diberikan pemilik usaha.
        </p>
      </div>
    )
  }
  const data = overview.data as BomOverview
  const role = me.data?.active ? me.data.role : null
  const isOwner = role === 'owner'
  const canApprove = canEdit && (role === 'owner' || role === 'manager')
  const showCost = data.menus.some(m => m.cost !== null)
  const base = `/usaha/${business}/bom`
  const path = mode === 'menu' ? base : `${base}/pilihan`
  // Hari bisnis, bukan tanggal kalender: lewat tengah malam sebelum jam ganti hari masih hari kemarin.
  const today = businessToday(outlets.data ?? [])
  // Tanggal mundur boleh sampai hari pertama data penjualan, di dalam periode yang belum dikunci.
  const earliest = (earliestResult.data as string | null) ?? today
  const catName = new Map((categories.data ?? []).map(c => [c.id as string, c.name as string]))
  const activeCategory = new Set((categories.data ?? []).filter(c => c.active).map(c => c.id as string))
  const missing = data.menus.filter(m => m.active && m.category_id && activeCategory.has(m.category_id) && m.version === null)

  const editingMenu = mode === 'menu' ? data.menus.find(m => m.id === open) : undefined
  const editingModifier = mode === 'pilihan' ? data.modifiers.find(m => m.id === open) : undefined
  const editing = editingMenu ?? editingModifier
  // HPP mengikuti pilihan outlet di header.
  const costs = showCost ? await loadCosts(supabase, business, editing !== undefined) : null
  const detail = editing ? await loadDetail(supabase, business, mode === 'menu' ? 'menu_item_id' : 'modifier_id', editing.id, today, costs) : null

  const status = (m: { version: number | null; valid_from: string | null; draft_id: string | null; next_valid_from?: string | null }) => (
    <span className="flex flex-wrap gap-1">
      {m.version === null ? <span className="tag tag-warn">Belum Ada BoM</span> : <span className="tag tag-ok">Versi {m.version}</span>}
      {m.next_valid_from && <span className="tag">Versi Baru {formatBusinessDate(m.next_valid_from)}</span>}
      {m.draft_id && <span className="tag">Ada Draf</span>}
    </span>
  )
  const editLink = (target: string, name: string) => (
    <Link
      href={`${path}?${mode}=${target}`}
      scroll={false}
      className="btn btn-ghost btn-icon tip tip-left"
      aria-label={`${canEdit ? 'Ubah' : 'Lihat'} BoM ${name}`}
      data-tip={canEdit ? 'Ubah BoM' : 'Lihat BoM'}
    >
      <Pencil className="size-4" />
    </Link>
  )

  return (
    <div className="space-y-6">
      <PageTitle title="BoM">
        Resep bahan per menu (Bill of Materials). HPP penjualan dihitung saat Settlement: takaran x harga rata-rata bahan di outlet itu (harga awal bila belum ada pembelian), ditambah biaya tidak langsung.
      </PageTitle>
      <Tabs
        label="Bagian BoM"
        tabs={[
          { href: base, label: 'Menu' },
          { href: `${base}/pilihan`, label: 'Pilihan Tambahan' },
        ]}
      />

      {costs && (
        <p className="small text-ink-muted">
          HPP per hari ini, {costs.label}. Pilih outlet di bagian atas.
        </p>
      )}

      {!canEdit && (
        <p className="small rounded-md border border-line bg-surface-200 px-4 py-3 text-ink-muted">
          Anda hanya bisa melihat. Izin Kelola Item Master diberikan pemilik usaha.
        </p>
      )}

      {mode === 'menu' && missing.length > 0 && (
        <div role="status" className="small rounded-md border border-line bg-surface-200 px-4 py-3">
          <p className="font-semibold">{missing.length} menu aktif belum punya BoM</p>
          <p className="mt-1 text-ink-muted">
            Penjualannya tetap jalan, tapi HPP-nya kosong di Settlement:{' '}
            {missing
              .slice(0, 5)
              .map(m => m.name)
              .join(', ')}
            {missing.length > 5 ? `, dan ${missing.length - 5} lainnya.` : '.'}
          </p>
        </div>
      )}

      {mode === 'menu' ? (
        <div className="overflow-x-auto rounded-md border border-line bg-surface-200">
          <table className="data-table">
            <thead>
              <tr>
                <th scope="col">Menu</th>
                <th scope="col" className="max-sm:hidden">Jenis</th>
                <th scope="col">Status</th>
                {showCost && (
                  <th scope="col" className="text-right max-sm:hidden">
                    HPP per Hari Ini
                  </th>
                )}
                <th scope="col" className="w-px">
                  <span className="sr-only">Aksi</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {data.menus.map(m => (
                <tr key={m.id} className={m.active ? '' : 'text-ink-muted'}>
                  <td>
                    <span className="font-semibold">{m.name}</span>
                    <span className="small block text-ink-muted">
                      {m.category_id ? catName.get(m.category_id) : ''}
                      {!m.active && ' · Nonaktif'}
                    </span>
                  </td>
                  <td className="max-sm:hidden">{m.kind ? menuKindLabel(m.kind) : '—'}</td>
                  <td>
                    {status(m)}
                    {costs?.menu.get(m.id)?.direct != null && (
                      <div className="small text-ink-muted sm:hidden">
                        <CostCell prefix="HPP" cost={costs.menu.get(m.id)!} bps={data.indirect_cost_bps} names={costs.names} />
                      </div>
                    )}
                  </td>
                  {showCost && (
                    <td className="text-right font-mono max-sm:hidden">
                      {costs?.menu.get(m.id)?.direct != null ? (
                        <CostCell cost={costs.menu.get(m.id)!} bps={data.indirect_cost_bps} names={costs.names} />
                      ) : costs?.menu.get(m.id)?.reason === 'no_price' ? (
                        <span className="tag tag-warn font-sans">Harga Belum Lengkap</span>
                      ) : (
                        '—'
                      )}
                    </td>
                  )}
                  <td className="text-right">{editLink(m.id, m.name)}</td>
                </tr>
              ))}
              {data.menus.length === 0 && (
                <tr>
                  <td colSpan={5} className="text-center text-ink-muted">
                    Belum ada menu. Buat menu dulu di Daftar Menu.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      ) : (
        <>
          <p className="small text-ink-muted">
            Pilihan tambahan bisa menambah bahan (Extra Shot: +18 gram kopi) atau mengganti bahan menu (Oat Milk mengganti Susu Segar). Tanpa BoM,
            pilihan ini tidak mengubah HPP.
          </p>
          <div className="overflow-x-auto rounded-md border border-line bg-surface-200">
            <table className="data-table">
              <thead>
                <tr>
                  <th scope="col">Pilihan</th>
                  <th scope="col">Grup</th>
                  <th scope="col">Status</th>
                  <th scope="col" className="w-px">
                    <span className="sr-only">Aksi</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {data.modifiers.map(m => (
                  <tr key={m.id} className={m.active ? '' : 'text-ink-muted'}>
                    <td className="font-semibold">{m.name}</td>
                    <td>{m.group_name}</td>
                    <td>{m.version === null && !m.draft_id ? <span className="small text-ink-muted">Tidak mengubah bahan</span> : status(m)}</td>
                    <td className="text-right">{editLink(m.id, m.name)}</td>
                  </tr>
                ))}
                {data.modifiers.length === 0 && (
                  <tr>
                    <td colSpan={4} className="text-center text-ink-muted">
                      Belum ada pilihan tambahan.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </>
      )}

      {mode === 'menu' && (
        <section className="card max-w-xl space-y-3">
          <div>
            <h3 className="heading">Biaya Tidak Langsung</h3>
            <p className="small text-ink-muted">
              Ditambahkan ke biaya bahan setiap menu, misalnya untuk gas, kemasan kecil, dan bahan yang tidak ditimbang. Sekarang{' '}
              {formatPercent(data.indirect_cost_bps)}. Berlaku untuk Settlement berikutnya.
            </p>
            <p className="small mt-2 text-ink-muted">
              Bila kemasan atau bahan lain sudah langsung dibebankan saat dibeli (diatur di Kategori Item), turunkan persen ini supaya biayanya tidak
              terhitung dua kali.
            </p>
          </div>
          {isOwner && canEdit && (
            <ActionForm action={setIndirectCost} submit="Simpan Persen" primary={false}>
              <input type="hidden" name="business" value={business} />
              <input type="hidden" name="path" value={path} />
              <label className="block w-40">
                Persen
                <span className="relative mt-1 block">
                  <input
                    className="field mt-0 pr-8 font-mono"
                    name="percent"
                    inputMode="decimal"
                    defaultValue={String(data.indirect_cost_bps / 100).replace('.', ',')}
                    required
                  />
                  <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-ink-muted">%</span>
                </span>
              </label>
            </ActionForm>
          )}
        </section>
      )}

      {editing && detail && (
        <Drawer title={`BoM ${editing.name}`} closeHref={path}>
          <div className="space-y-8">
            {detail.draft ? (
              <p className="small rounded-md border border-line bg-surface-200 px-3 py-2">
                Mengubah draf versi {detail.draft.version}. Versi yang berlaku tidak berubah sampai draf disetujui.
              </p>
            ) : (
              canEdit &&
              detail.current && (
                <p className="small text-ink-muted">
                  Menyimpan perubahan membuat draf versi baru. Versi {detail.current.version} tetap berlaku sampai draf disetujui.
                </p>
              )
            )}
            <BomEditor
              key={detail.draft?.id ?? detail.current?.id ?? 'baru'}
              business={business}
              path={path}
              targetParam={mode}
              target={editing.id}
              modifier={mode === 'pilihan'}
              kind={detail.draft?.kind ?? detail.current?.kind ?? editingMenu?.kind ?? null}
              note={detail.draft?.note ?? ''}
              lines={detail.editLines}
              items={detail.items}
              menus={data.menus
                .filter(m => m.id !== editing.id && m.kind !== 'bundle')
                .map(m => ({ id: m.id, name: m.name, cost: costs?.menu.get(m.id)?.direct ?? null }))}
              bps={data.indirect_cost_bps}
              scope={costs?.label ?? null}
              canEdit={canEdit}
            />

            {detail.draft && canEdit && (
              <section className="space-y-3 rounded-md border border-line p-3">
                <h3 className="heading">Setujui Draf</h3>
                {canApprove ? (
                  <ActionForm action={approveBom} submit={`Setujui Versi ${detail.draft.version}`}>
                    <input type="hidden" name="business" value={business} />
                    <input type="hidden" name="path" value={path} />
                    <input type="hidden" name="target_param" value={mode} />
                    <input type="hidden" name="target" value={editing.id} />
                    <input type="hidden" name="bom" value={detail.draft.id} />
                    <label className="block w-48">
                      Mulai Berlaku
                      <input className="field" type="date" name="from" defaultValue={today} min={earliest} required />
                    </label>
                    <span className="hint">
                      Simpan draf dulu bila ada perubahan. Setelah disetujui, versi ini tidak bisa diubah; buat versi baru. Tanggal mundur paling awal
                      {` ${formatBusinessDate(earliest)}`}; penjualan yang sudah di-Settlement tanpa HPP diisi lewat Hitung Ulang HPP.
                    </span>
                  </ActionForm>
                ) : (
                  <p className="small text-ink-muted">Draf ini menunggu persetujuan pemilik atau manager.</p>
                )}
                <ActionForm action={discardBomDraft} submit="Hapus Draf" variant="danger">
                  <input type="hidden" name="business" value={business} />
                  <input type="hidden" name="path" value={path} />
                  <input type="hidden" name="target_param" value={mode} />
                  <input type="hidden" name="target" value={editing.id} />
                  <input type="hidden" name="bom" value={detail.draft.id} />
                </ActionForm>
              </section>
            )}

            {detail.versions.length > 0 && (
              <section className="space-y-3">
                <h3 className="heading">Riwayat Versi</h3>
                <ul className="divide-y divide-line rounded-md border border-line">
                  {detail.versions.map(v => (
                    <li key={v.id} className={`px-3 py-2 ${v.id === detail.current?.id || v.status === 'draft' ? '' : 'text-ink-muted'}`}>
                      <p className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold">Versi {v.version}</span>
                        {v.status === 'draft' ? (
                          <span className="tag">Draf</span>
                        ) : v.id === detail.current?.id ? (
                          <span className="tag tag-ok">Berlaku</span>
                        ) : v.valid_from && v.valid_from > today ? (
                          <span className="tag">Mulai {formatBusinessDate(v.valid_from)}</span>
                        ) : null}
                      </p>
                      <p className="small text-ink-muted">
                        {v.kind && `${menuKindLabel(v.kind)} · `}
                        {v.valid_from ? `Berlaku sejak ${formatBusinessDate(v.valid_from)}` : 'Belum disetujui'}
                        {' · '}
                        {detail.summary(v.id)}
                      </p>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </div>
        </Drawer>
      )}
    </div>
  )
}

/** Versi, baris, dan item untuk editor satu menu atau pilihan tambahan. */
async function loadDetail(
  supabase: Client,
  business: string,
  column: 'menu_item_id' | 'modifier_id',
  target: string,
  today: string,
  costs: Costs | null,
) {
  const [boms, items, uoms, categories] = await Promise.all([
    supabase
      .from('boms')
      .select('id, kind, version, status, valid_from, note, approved_at')
      .eq(column, target)
      .order('version', { ascending: false }),
    supabase.from('items').select('id, code, name, stock_uom_id, category_id, active').eq('business_id', business).order('code'),
    supabase.from('uoms').select('id, name').eq('business_id', business),
    supabase.from('item_categories').select('id').eq('business_id', business).eq('cost_treatment', 'expense'),
  ])
  const versions = (boms.data ?? []) as BomRow[]
  const ids = versions.map(v => v.id)
  const lines = ids.length
    ? ((
        await supabase
          .from('bom_lines')
          .select('bom_id, position, action, item_id, component_menu_id, qty, from_item_id, ratio')
          .in('bom_id', ids)
          .order('position')
      ).data ?? [])
    : []
  const draft = versions.find(v => v.status === 'draft')
  // Versi yang berlaku hari ini: disetujui, mulai paling akhir yang sudah lewat.
  const current = versions
    .filter(v => v.status === 'approved' && v.valid_from && v.valid_from <= today)
    .sort((a, b) => (b.valid_from! < a.valid_from! ? -1 : b.valid_from! > a.valid_from! ? 1 : b.version - a.version))[0]
  const latestApproved = versions.find(v => v.status === 'approved')
  const source = draft ?? latestApproved
  const toLine = (l: Record<string, unknown>): EditorLine => ({
    action: l.action as 'add' | 'swap',
    item_id: (l.item_id as string) ?? null,
    component_menu_id: (l.component_menu_id as string) ?? null,
    qty: l.qty == null ? null : Number(l.qty),
    from_item_id: (l.from_item_id as string) ?? null,
    ratio: l.ratio == null ? null : Number(l.ratio),
  })
  const editLines = source ? lines.filter(l => l.bom_id === source.id).map(toLine) : []

  const uomName = new Map((uoms.data ?? []).map(u => [u.id as string, u.name as string]))
  const expensed = new Set((categories.data ?? []).map(c => c.id as string))
  const used = new Set(editLines.flatMap(l => [l.item_id, l.from_item_id]).filter(Boolean))
  const editorItems: EditorItem[] = (items.data ?? [])
    .filter(i => i.active || used.has(i.id as string))
    .map(i => ({
      id: i.id as string,
      code: i.code as string,
      name: i.name as string,
      unit: uomName.get(i.stock_uom_id as string) ?? '',
      // Langsung dibebankan: biaya di BoM 0, sama seperti di Settlement.
      price: expensed.has(i.category_id as string) ? 0 : (costs?.items?.[i.id as string]?.price ?? null),
      source: costs?.items?.[i.id as string]?.source ?? null,
      initial: costs?.items?.[i.id as string]?.initial ?? null,
      expensed: expensed.has(i.category_id as string),
    }))
  const itemName = new Map(editorItems.map(i => [i.id, i]))
  const summary = (bom: string) => {
    const mine = lines.filter(l => l.bom_id === bom)
    if (!mine.length) return 'kosong'
    return mine
      .slice(0, 4)
      .map(l => {
        const it = itemName.get(l.item_id as string)
        if (l.action === 'swap') {
          const from = itemName.get(l.from_item_id as string)?.name ?? 'bahan'
          return it ? `${from} → ${it.name}` : `tanpa ${from}`
        }
        return l.component_menu_id ? `${formatQty(Number(l.qty))} menu` : `${it?.name ?? 'item'} ${formatQty(Number(l.qty))} ${it?.unit ?? ''}`.trim()
      })
      .join(', ')
      .concat(mine.length > 4 ? `, dan ${mine.length - 4} lainnya` : '')
  }
  return { versions, draft, current, editLines, items: editorItems, summary }
}
