import Link from 'next/link'
import { ActionForm } from '@/components/action-form'
import { OutletPriceInput } from '@/components/outlet-price-input'
import { formatRupiah } from '@/lib/menu'
import { requireAnyPermission } from '@/lib/supabase/access'
import { requireUser } from '@/lib/supabase/server'
import { saveOutletMenu } from './actions'

interface Item {
  id: string
  category_id: string
  name: string
  price: number
}

/** Harga khusus dan status dijual per menu di satu outlet. Kosong = ikut harga dasar. */
export default async function OutletMenuPage({ params }: { params: Promise<{ id: string; outletId: string }> }) {
  const { id, outletId } = await params
  const { supabase } = await requireUser()
  await requireAnyPermission(supabase, id, ['manage_menu'], `/usaha/${id}/outlet/${outletId}`)
  const [categories, items, settings, canEdit] = await Promise.all([
    supabase.from('menu_categories').select('id, name').eq('business_id', id).eq('active', true).order('position').order('name'),
    supabase.from('menu_items').select('id, category_id, name, price').eq('business_id', id).eq('active', true).order('name'),
    supabase.from('outlet_menu_items').select('menu_item_id, price, available').eq('outlet_id', outletId),
    supabase.rpc('can_i', { target_business: id, target_permission: 'manage_menu' }),
  ])
  // Outlet sudah diperiksa di layout tab.
  if (categories.error || items.error || settings.error) throw new Error('Data tidak bisa dimuat')

  const editable = canEdit.data === true
  const allItems = items.data as Item[]
  const setting = new Map(settings.data.map(s => [s.menu_item_id as string, s as { price: number | null; available: boolean }]))
  const itemsIn = (categoryId: string) => allItems.filter(i => i.category_id === categoryId)
  const visible = categories.data.filter(c => itemsIn(c.id).length > 0)
  const special = allItems.filter(i => setting.get(i.id)?.price != null).length
  const notSold = allItems.filter(i => setting.get(i.id)?.available === false).length
  const below = allItems.filter(i => (setting.get(i.id)?.price ?? Infinity) < i.price).length

  if (allItems.length === 0) {
    return (
      <div className="card text-center">
        <p className="font-semibold">Belum Ada Menu Aktif</p>
        <p className="small mt-1 text-ink-muted">
          Menu dibuat sekali untuk semua outlet di{' '}
          <Link href={`/usaha/${id}/menu`} className="font-semibold text-brand-strong underline">
            Daftar Menu
          </Link>
          . Setelah itu, harga khusus dan ketersediaan outlet ini diatur di sini.
        </p>
      </div>
    )
  }

  const table = (
    <div className="space-y-6">
      {visible.map(category => (
        <section key={category.id} aria-labelledby={`kategori-${category.id}`} className="rounded-md border border-line bg-surface-200">
          <h2 id={`kategori-${category.id}`} className="heading border-b border-line px-4 py-3">
            {category.name}
          </h2>
          <table className="data-table">
            <thead>
              <tr>
                <th scope="col">Menu</th>
                <th scope="col" className="text-right">
                  Harga Dasar
                </th>
                <th scope="col" className="w-56">
                  Harga di Outlet Ini
                </th>
                <th scope="col" className="w-24">
                  Dijual
                </th>
              </tr>
            </thead>
            <tbody>
              {itemsIn(category.id).map(item => {
                const own = setting.get(item.id)
                const sold = own?.available ?? true
                return (
                  <tr key={item.id} className={sold ? '' : 'text-ink-muted'}>
                    <td className="font-semibold">{item.name}</td>
                    <td className="text-right font-mono">{formatRupiah(item.price)}</td>
                    <td>
                      {editable ? (
                        <>
                          <input type="hidden" name="item" value={item.id} />
                          <input type="hidden" name={`name:${item.id}`} value={item.name} />
                          <OutletPriceInput
                            name={`price:${item.id}`}
                            label={`Harga ${item.name} di outlet ini`}
                            base={item.price}
                            defaultValue={own?.price ?? null}
                          />
                        </>
                      ) : (
                        <span className="flex flex-wrap items-center gap-2">
                          <span className="font-mono">
                            {own?.price != null ? formatRupiah(own.price) : <span className="text-ink-muted">Ikut Dasar</span>}
                          </span>
                          {own?.price != null && own.price < item.price && (
                            <span className="tag tag-warn">Di Bawah Harga Dasar</span>
                          )}
                        </span>
                      )}
                    </td>
                    <td>
                      {editable ? (
                        <input
                          type="checkbox"
                          role="switch"
                          name={`sold:${item.id}`}
                          defaultChecked={sold}
                          aria-label={`${item.name} dijual di outlet ini`}
                          className="switch"
                        />
                      ) : (
                        <span className={sold ? 'tag tag-ok' : 'tag'}>{sold ? 'Ya' : 'Tidak'}</span>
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
      <p className="small text-ink-muted">
        {allItems.length} menu aktif · {special} dengan harga khusus · {notSold} tidak dijual di outlet ini
        {below > 0 && <> · <span className="font-semibold text-ink">{below} di bawah harga dasar</span></>}. Kosongkan
        harga untuk ikut harga dasar; perubahan harga dasar langsung berlaku.
      </p>

      {!editable && (
        <p className="small rounded-md border border-line bg-surface-200 px-4 py-3 text-ink-muted">
          Anda hanya bisa melihat. Izin ubah menu diberikan pemilik usaha.
        </p>
      )}

      {editable ? (
        <ActionForm action={saveOutletMenu} submit="Simpan Harga dan Ketersediaan">
          <input type="hidden" name="business" value={id} />
          <input type="hidden" name="outlet" value={outletId} />
          {table}
        </ActionForm>
      ) : (
        table
      )}
    </div>
  )
}
