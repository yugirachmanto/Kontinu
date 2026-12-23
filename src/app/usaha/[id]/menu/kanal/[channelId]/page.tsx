import { ChevronLeft } from 'lucide-react'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ActionForm } from '@/components/action-form'
import { ChannelLogo } from '@/components/channel-logo'
import { OutletPriceInput } from '@/components/outlet-price-input'
import { channelPrice } from '@/lib/channels'
import { formatRate } from '@/lib/charges'
import { StartDateField } from '@/components/start-date-field'
import { todayIn } from '@/lib/dashboard'
import { formatAmount, formatRupiah } from '@/lib/menu'
import { basePriceOn, outletPriceOn, specialPriceOn } from '@/lib/prices'
import { requireAnyPermission } from '@/lib/supabase/access'
import { requireUser } from '@/lib/supabase/server'
import { loadPriceChanges, priceTimezone } from '../../jadwal'
import { saveChannelPrices } from '../actions'

interface Item {
  id: string
  category_id: string
  name: string
  price: number
}

/** Harga khusus per menu untuk satu kanal, dengan pratinjau harga hasil persen di satu outlet. */
export default async function ChannelPricesPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string; channelId: string }>
  searchParams: Promise<{ outlet?: string }>
}) {
  const { id, channelId } = await params
  const search = await searchParams
  const { supabase } = await requireUser()
  await requireAnyPermission(supabase, id, ['manage_menu'])
  const [channel, categories, items, outlets, specials, canEdit, schedule] = await Promise.all([
    supabase.from('sales_channels').select('id, name, logo, markup_bps, rounding_step').eq('business_id', id).eq('id', channelId).maybeSingle(),
    supabase.from('menu_categories').select('id, name').eq('business_id', id).eq('active', true).order('position').order('name'),
    supabase.from('menu_items').select('id, category_id, name, price').eq('business_id', id).eq('active', true).order('name'),
    supabase.from('outlets').select('id, code, name').eq('business_id', id).eq('active', true).order('code'),
    supabase.from('channel_item_prices').select('menu_item_id, price').eq('channel_id', channelId),
    supabase.rpc('can_i', { target_business: id, target_permission: 'manage_menu' }),
    // Tahap H1: jadwal harga. Layar ini menampilkan harga yang berlaku hari ini.
    loadPriceChanges(supabase, id),
  ])
  if (!channel.data) notFound()
  if (categories.error || items.error || outlets.error || specials.error || !schedule.data) throw new Error('Data tidak bisa dimuat')

  const c = channel.data
  const editable = canEdit.data === true
  const base = `/usaha/${id}/menu/kanal/${channelId}`
  const today = todayIn(priceTimezone)
  const changes = schedule.data
  const initial = new Map(specials.data.map(r => [r.menu_item_id as string, r.price as number]))
  const allItems = (items.data as Item[]).map(i => ({ ...i, price: basePriceOn(changes, i.id, today, i.price) }))
  const outlet = outlets.data.find(o => o.id === search.outlet) ?? outlets.data[0]
  const outletPrices = outlet
    ? await supabase.from('outlet_menu_items').select('menu_item_id, price').eq('outlet_id', outlet.id)
    : { data: [] as { menu_item_id: string; price: number | null }[] }
  const outletInitial = new Map((outletPrices.data ?? []).map(r => [r.menu_item_id as string, r.price as number | null]))
  const outletPrice = new Map(
    outlet ? allItems.map(i => [i.id, outletPriceOn(changes, i.id, outlet.id, today, outletInitial.get(i.id) ?? null)] as const) : [],
  )
  const special = new Map(
    allItems.flatMap(i => {
      const price = specialPriceOn(changes, i.id, channelId, today, initial.get(i.id) ?? null)
      return price === null ? [] : [[i.id, price] as const]
    }),
  )
  const itemsIn = (categoryId: string) => allItems.filter(i => i.category_id === categoryId)
  const computed = (item: Item) => channelPrice(item.price, outletPrice.get(item.id) ?? null, c)

  const table = (
    <div className="space-y-6">
      {categories.data
        .filter(category => itemsIn(category.id).length > 0)
        .map(category => (
          <section key={category.id} aria-labelledby={`kategori-${category.id}`} className="rounded-md border border-line bg-surface-200">
            <h2 id={`kategori-${category.id}`} className="heading border-b border-line px-4 py-3">
              {category.name}
            </h2>
            <table className="data-table">
              <thead>
                <tr>
                  <th scope="col">Menu</th>
                  <th scope="col" className="text-right">
                    Harga {outlet?.code ?? 'Dasar'}
                  </th>
                  <th scope="col" className="text-right">
                    Hitungan Kanal
                  </th>
                  <th scope="col" className="w-56">
                    Harga Khusus
                  </th>
                </tr>
              </thead>
              <tbody>
                {itemsIn(category.id).map(item => {
                  const own = outletPrice.get(item.id) ?? null
                  const fixed = special.get(item.id) ?? null
                  return (
                    <tr key={item.id}>
                      <td className="font-semibold">{item.name}</td>
                      <td className="text-right font-mono">{formatRupiah(own ?? item.price)}</td>
                      <td className={`text-right font-mono ${fixed !== null ? 'text-ink-muted line-through' : ''}`}>
                        {formatRupiah(computed(item))}
                      </td>
                      <td>
                        {editable ? (
                          <>
                            <input type="hidden" name="item" value={item.id} />
                            <input type="hidden" name={`name:${item.id}`} value={item.name} />
                            <OutletPriceInput
                              name={`price:${item.id}`}
                              label={`Harga khusus ${item.name} di ${c.name}`}
                              base={item.price}
                              defaultValue={fixed}
                              placeholder={`${formatAmount(computed(item))} (ikut hitungan)`}
                            />
                          </>
                        ) : (
                          <span className="font-mono">
                            {fixed !== null ? formatRupiah(fixed) : <span className="text-ink-muted">Ikut Hitungan</span>}
                          </span>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </section>
        ))}
    </div>
  )

  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <Link href={`/usaha/${id}/menu/kanal`} className="small inline-flex items-center gap-1 text-ink-muted hover:text-ink">
          <ChevronLeft className="size-4" />
          Semua Kanal
        </Link>
        <div className="flex flex-wrap items-center gap-3">
          <ChannelLogo logo={c.logo} name={c.name} size={36} />
          <h1 className="title">Harga Khusus {c.name}</h1>
        </div>
        <p className="small text-ink-muted">
          {c.markup_bps ? `Naik ${formatRate(c.markup_bps)}%` : 'Tanpa kenaikan'}
          {c.rounding_step > 1 ? `, dibulatkan ke atas Rp${formatAmount(c.rounding_step)}` : ''} dari harga outlet. Isi harga khusus untuk menu
          yang harganya di aplikasi berbeda; harga khusus sama di semua outlet dan tidak dibulatkan.
        </p>
      </div>

      {outlets.data.length > 1 && (
        <nav aria-label="Pratinjau outlet" className="flex flex-wrap items-center gap-2">
          <span className="small text-ink-muted">Hitungan untuk outlet:</span>
          {outlets.data.map(o => (
            <Link
              key={o.id}
              href={`${base}?outlet=${o.id}`}
              scroll={false}
              aria-current={o.id === outlet?.id ? 'true' : undefined}
              className={`tag font-mono ${o.id === outlet?.id ? 'tag-ok' : 'hover:border-ink-muted'}`}
            >
              {o.code}
            </Link>
          ))}
        </nav>
      )}

      {!editable && (
        <p className="small rounded-md border border-line bg-surface-200 px-4 py-3 text-ink-muted">
          Anda hanya bisa melihat. Izin ubah menu dan harga diberikan pemilik usaha.
        </p>
      )}

      {allItems.length === 0 ? (
        <div className="card text-center">
          <p className="font-semibold">Belum Ada Menu Aktif</p>
          <p className="small mt-1 text-ink-muted">Tambahkan menu di Daftar Menu dulu.</p>
        </div>
      ) : editable ? (
        <ActionForm action={saveChannelPrices} submit="Simpan Harga Khusus">
          <input type="hidden" name="business" value={id} />
          <input type="hidden" name="channel" value={channelId} />
          <div className="max-w-xs">
            <StartDateField today={today} hint="Dipakai untuk harga khusus yang diubah di bawah. Harga yang tampil berlaku hari ini." />
          </div>
          {table}
        </ActionForm>
      ) : (
        table
      )}
    </div>
  )
}
