import { ChevronLeft } from 'lucide-react'
import Link from 'next/link'
import { ActionForm } from '@/components/action-form'
import { PageTitle } from '@/components/page-title'
import { todayIn } from '@/lib/dashboard'
import { formatRupiah } from '@/lib/menu'
import { requireAnyPermission } from '@/lib/supabase/access'
import { requireUser } from '@/lib/supabase/server'
import { formatDate, priceTimezone } from '../jadwal'
import { cancelPriceChange } from './actions'

interface Row {
  id: string
  menu_item_id: string
  level: 'base' | 'outlet' | 'channel'
  outlet_id: string | null
  channel_id: string | null
  price: number | null
  valid_from: string
  created_at: string
}

const history = 100

/** Semua perubahan harga jual: yang akan berlaku bisa dibatalkan, yang sudah berlaku jadi riwayat. */
export default async function PriceSchedulePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const { supabase } = await requireUser()
  await requireAnyPermission(supabase, id, ['manage_menu'])
  const [changes, items, outlets, channels, canEdit] = await Promise.all([
    supabase
      .from('menu_price_changes')
      .select('id, menu_item_id, level, outlet_id, channel_id, price, valid_from, created_at')
      .eq('business_id', id)
      .order('valid_from', { ascending: false })
      .order('created_at', { ascending: false }),
    supabase.from('menu_items').select('id, name').eq('business_id', id),
    supabase.from('outlets').select('id, code, name').eq('business_id', id),
    supabase.from('sales_channels').select('id, name').eq('business_id', id),
    supabase.rpc('can_i', { target_business: id, target_permission: 'manage_menu' }),
  ])
  if (changes.error || items.error || outlets.error || channels.error) throw new Error('Data tidak bisa dimuat')

  const today = todayIn(priceTimezone)
  const editable = canEdit.data === true
  const rows = changes.data as Row[]
  const itemName = new Map(items.data.map(i => [i.id as string, i.name as string]))
  const outletCode = new Map(outlets.data.map(o => [o.id as string, o.code as string]))
  const channelName = new Map(channels.data.map(c => [c.id as string, c.name as string]))
  const coming = rows.filter(r => r.valid_from > today).sort((a, b) => a.valid_from.localeCompare(b.valid_from))
  const past = rows.filter(r => r.valid_from <= today)

  const scope = (r: Row) =>
    r.level === 'base'
      ? 'Harga Dasar'
      : r.level === 'outlet'
        ? `Outlet ${outletCode.get(r.outlet_id!) ?? ''}`
        : `Kanal ${channelName.get(r.channel_id!) ?? ''}`
  const shown = (r: Row) =>
    r.price !== null ? formatRupiah(r.price) : <span className="text-ink-muted">{r.level === 'outlet' ? 'Ikut Harga Dasar' : 'Ikut Hitungan'}</span>

  const table = (list: Row[], cancellable: boolean) => (
    <table className="data-table">
      <thead>
        <tr>
          <th scope="col">Menu</th>
          <th scope="col">Berlaku Untuk</th>
          <th scope="col" className="text-right">
            Harga
          </th>
          <th scope="col">Mulai Berlaku</th>
          {cancellable && editable && (
            <th scope="col" className="w-px">
              <span className="sr-only">Aksi</span>
            </th>
          )}
        </tr>
      </thead>
      <tbody>
        {list.map(r => (
          <tr key={r.id}>
            <td className="font-semibold">{itemName.get(r.menu_item_id) ?? 'Menu'}</td>
            <td>{scope(r)}</td>
            <td className="text-right font-mono">{shown(r)}</td>
            <td className="font-mono">{formatDate(r.valid_from)}</td>
            {cancellable && editable && (
              <td className="text-right">
                <ActionForm action={cancelPriceChange} submit="Batalkan" variant="danger">
                  <input type="hidden" name="business" value={id} />
                  <input type="hidden" name="change" value={r.id} />
                </ActionForm>
              </td>
            )}
          </tr>
        ))}
      </tbody>
    </table>
  )

  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <Link href={`/usaha/${id}/menu`} className="small inline-flex items-center gap-1 text-ink-muted hover:text-ink">
          <ChevronLeft className="size-4" />
          Daftar Menu
        </Link>
        <PageTitle title="Jadwal Harga">
          Perubahan harga jual dengan tanggal mulai berlaku. Harga dipakai menurut tanggal hari bisnis penjualan; penjualan yang sudah tercatat tidak
          berubah. Ubah harga di Daftar Menu, tab Menu outlet, atau Harga Khusus kanal.
        </PageTitle>
      </div>

      <section aria-labelledby="akan-berlaku" className="rounded-md border border-line bg-surface-200">
        <h2 id="akan-berlaku" className="heading border-b border-line px-4 py-3">
          Akan Berlaku
        </h2>
        {coming.length === 0 ? <p className="small px-4 py-4 text-ink-muted">Belum ada perubahan harga yang dijadwalkan.</p> : table(coming, true)}
      </section>

      <section aria-labelledby="riwayat" className="rounded-md border border-line bg-surface-200">
        <h2 id="riwayat" className="heading border-b border-line px-4 py-3">
          Sudah Berlaku
        </h2>
        {past.length === 0 ? (
          <p className="small px-4 py-4 text-ink-muted">
            Belum ada. Harga awal tiap menu ada di kolom harga yang lama sampai jadwal pertama berlaku.
          </p>
        ) : (
          <>
            {table(past.slice(0, history), false)}
            {past.length > history && (
              <p className="small px-4 py-3 text-ink-muted">
                {history} perubahan terbaru dari {past.length}.
              </p>
            )}
          </>
        )}
      </section>
    </div>
  )
}
