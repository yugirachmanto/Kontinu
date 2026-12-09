import { ChevronRight } from 'lucide-react'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import type { ReactNode } from 'react'
import { roleName, type Role } from '@/lib/roles'
import { requireUser } from '@/lib/supabase/server'

const productName: Record<string, string> = {
  pos: 'Kontinu POS',
  purchasing_inventory: 'Pembelian & Stok',
  accounting: 'Akuntansi',
  hris: 'HRIS',
  crm: 'CRM',
}

const dateFormat = new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })

function Stat({ label, value, detail, href }: { label: string; value: ReactNode; detail?: string; href?: string }) {
  const body = (
    <>
      <p className="caps">{label}</p>
      <p className="mt-2 font-mono text-[28px] leading-9 font-medium">{value}</p>
      {detail && <p className="small mt-1 text-ink-muted">{detail}</p>}
    </>
  )
  return href ? (
    <Link href={href} className="stat">
      {body}
    </Link>
  ) : (
    <div className="stat">{body}</div>
  )
}

export default async function OverviewPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const { supabase, user } = await requireUser()
  const [business, outlets, tables, members, subscriptions] = await Promise.all([
    supabase.from('businesses').select('name').eq('id', id).maybeSingle(),
    supabase.from('outlets').select('id, code, name, active').eq('business_id', id).order('active', { ascending: false }).order('code'),
    supabase.from('dining_tables').select('outlet_id').eq('business_id', id).eq('active', true),
    supabase.from('memberships').select('user_id, role, active').eq('business_id', id),
    supabase.from('subscriptions').select('product, active_until').eq('business_id', id),
  ])
  if (!business.data) notFound()
  if (outlets.error || members.error) throw new Error('Data tidak bisa dimuat')

  const me = members.data.find(m => m.user_id === user.id)
  // Daftar anggota hanya terlihat oleh pemilik dan manager (aturan database).
  const seesMembers = me?.role === 'owner' || me?.role === 'manager'
  const activeOutlets = outlets.data.filter(o => o.active)
  const tableCount = (outletId: string) => tables.data?.filter(t => t.outlet_id === outletId).length ?? 0
  const today = new Date().toISOString().slice(0, 10)

  return (
    <div className="space-y-8">
      <div>
        <h1 className="title">{business.data.name}</h1>
        {me && <p className="small mt-1 text-ink-muted">Anda masuk sebagai {roleName[me.role as Role]}.</p>}
        {me?.role === 'waiter' && me.active && (
          <Link href={`/usaha/${id}/meja`} className="btn btn-primary btn-lg mt-4">
            Buka Meja
          </Link>
        )}
      </div>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Stat
          label="Outlet Aktif"
          value={activeOutlets.length}
          detail={`dari ${outlets.data.length} outlet`}
          href={`/usaha/${id}/outlet`}
        />
        <Stat label="Meja Aktif" value={tables.data?.length ?? 0} detail="di semua outlet" />
        {seesMembers && (
          <Stat
            label="Anggota Aktif"
            value={members.data.filter(m => m.active).length}
            detail={`dari ${members.data.length} anggota`}
            href={`/usaha/${id}/anggota`}
          />
        )}
        <Stat
          label="Langganan"
          value={subscriptions.data?.filter(s => !s.active_until || s.active_until >= today).length ?? 0}
          detail="produk aktif"
        />
      </div>

      <div className="grid gap-6 lg:grid-cols-[1fr_360px] lg:items-start">
        <section className="space-y-3">
          <h2 className="heading">Outlet</h2>
          <ul className="divide-y divide-line rounded-lg border border-line bg-surface-200">
            {outlets.data.map(outlet => (
              <li key={outlet.id}>
                <Link
                  href={`/usaha/${id}/outlet/${outlet.id}`}
                  className={`flex h-14 items-center gap-3 px-4 hover:bg-surface-100 ${outlet.active ? '' : 'text-ink-muted'}`}
                >
                  <span className="w-16 font-mono">{outlet.code}</span>
                  <span className="flex-1 truncate font-semibold">{outlet.name}</span>
                  <span className="small text-ink-muted">{tableCount(outlet.id)} meja</span>
                  <span className={outlet.active ? 'tag tag-ok' : 'tag'}>{outlet.active ? 'Aktif' : 'Nonaktif'}</span>
                  <ChevronRight className="size-4 text-ink-muted" aria-hidden="true" />
                </Link>
              </li>
            ))}
          </ul>
        </section>

        <section className="space-y-3">
          <h2 className="heading">Langganan</h2>
          <ul className="divide-y divide-line rounded-lg border border-line bg-surface-200">
            {(subscriptions.data ?? []).map(sub => {
              const active = !sub.active_until || sub.active_until >= today
              return (
                <li key={sub.product} className="flex items-center gap-3 px-4 py-3">
                  <div className="flex-1">
                    <p className="font-semibold">{productName[sub.product] ?? sub.product}</p>
                    <p className="small text-ink-muted">
                      {sub.active_until ? `Berlaku sampai ${dateFormat.format(new Date(sub.active_until))}` : 'Tanpa Batas Waktu'}
                    </p>
                  </div>
                  <span className={active ? 'tag tag-ok' : 'tag text-error'}>{active ? 'Aktif' : 'Berakhir'}</span>
                </li>
              )
            })}
            {!subscriptions.data?.length && <li className="small px-4 py-3 text-ink-muted">Belum ada langganan.</li>}
          </ul>
        </section>
      </div>
    </div>
  )
}
