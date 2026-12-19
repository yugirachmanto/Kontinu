import { ChevronRight } from 'lucide-react'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { PageTitle } from '@/components/page-title'
import { requireInventory } from '@/lib/supabase/inventory'
import { requireUser } from '@/lib/supabase/server'

/** Stok dan Opname (tahap I3b): stok per outlet. Halaman ini memilih outletnya; satu outlet langsung dibuka. */
export default async function StockOutletsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const { supabase } = await requireUser()
  await requireInventory(supabase, id)
  const outlets = await supabase.from('outlets').select('id, code, name').eq('business_id', id).eq('active', true).order('code')
  if (outlets.error) throw new Error('Data tidak bisa dimuat')
  if (outlets.data.length === 1) redirect(`/usaha/${id}/stok/${outlets.data[0]!.id}`)

  return (
    <div className="space-y-6">
      <PageTitle title="Stok dan Opname">
        Stok dihitung per outlet. Pilih outlet untuk melihat stok, mencatat stok masuk, atau menghitung stok.
      </PageTitle>
      {outlets.data.length === 0 ? (
        <p className="small text-ink-muted">Belum ada outlet aktif yang bisa Anda akses.</p>
      ) : (
        <ul className="divide-y divide-line rounded-lg border border-line bg-surface-200">
          {outlets.data.map(outlet => (
            <li key={outlet.id}>
              <Link
                href={`/usaha/${id}/stok/${outlet.id}`}
                className="flex items-center gap-3 px-4 py-3 hover:bg-surface-100 focus-visible:bg-surface-100"
              >
                <span className="min-w-0 flex-1 font-semibold">
                  {outlet.name} <span className="small font-normal text-ink-muted">{outlet.code}</span>
                </span>
                <ChevronRight className="size-4 shrink-0 text-ink-muted" aria-hidden="true" />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
