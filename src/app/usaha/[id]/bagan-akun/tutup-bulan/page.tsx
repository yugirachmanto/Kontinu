import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ActionForm } from '@/components/action-form'
import { coaAccess } from '../access'
import { closePeriod } from '../actions'

interface Month {
  month: string
  locked: boolean
  how: 'auto' | 'manual' | null
  version: number
  pending_drafts: number
}

const monthName = new Intl.DateTimeFormat('id-ID', { month: 'long', year: 'numeric', timeZone: 'UTC' })
const dayName = new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })

export default async function ClosePeriodPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const { supabase, ledger } = await coaAccess(id)
  if (!ledger) notFound()
  const status = await supabase.rpc('period_status', { target_business: id })
  if (status.error) {
    return (
      <p className="small rounded-md border border-line bg-surface-200 px-4 py-3 text-ink-muted">
        Tutup Bulan hanya untuk pemilik usaha, atau yang berizin Kelola Accounting, dengan Accounting aktif.
      </p>
    )
  }
  const { open_from: openFrom, months } = status.data as { open_from: string; months: Month[] }

  return (
    <div className="space-y-4">
      <p className="small text-ink-muted">
        Bulan menjadi Final otomatis tanggal 4 bulan berikutnya, atau lebih awal bila Anda menutupnya di sini. Bulan Final tidak menerima jurnal
        biasa; koreksinya lewat Adjusting Journal, dan setiap koreksi menaikkan versi bulan itu. Saat ini bulan sebelum{' '}
        {dayName.format(new Date(`${openFrom}T00:00:00Z`))} sudah Final.
      </p>
      <div>
        <Link href={`/usaha/${id}/bagan-akun/tutup-bulan/koreksi`} className="btn">
          Buat Adjusting Journal
        </Link>
      </div>

      {months.length === 0 ? (
        <p className="small text-ink-muted">Belum ada bulan yang lewat.</p>
      ) : (
        <div className="overflow-x-auto rounded-md border border-line">
          <table className="data-table">
            <thead>
              <tr>
                <th scope="col">Bulan</th>
                <th scope="col">Status</th>
                <th scope="col" className="text-right">
                  Versi
                </th>
                <th scope="col">
                  <span className="sr-only">Tindakan</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {months.map(m => (
                <tr key={m.month}>
                  <td>{monthName.format(new Date(`${m.month}T00:00:00Z`))}</td>
                  <td>
                    {m.locked ? (
                      <span className="tag tag-ok">{m.how === 'manual' ? 'Final (Ditutup Manual)' : 'Final'}</span>
                    ) : (
                      <span className="tag tag-warn">Terbuka</span>
                    )}
                    {m.pending_drafts > 0 && <span className="small ml-2 text-ink-muted">{m.pending_drafts} draf belum diputuskan</span>}
                  </td>
                  <td className="text-right tabular-nums">{m.locked ? m.version : '–'}</td>
                  <td className="text-right">
                    {!m.locked && m.pending_drafts === 0 && (
                      <ActionForm action={closePeriod} submit="Tutup Bulan" primary={false}>
                        <input type="hidden" name="business" value={id} />
                        <input type="hidden" name="month" value={m.month} />
                      </ActionForm>
                    )}
                    {!m.locked && m.pending_drafts > 0 && (
                      <Link href={`/usaha/${id}/bagan-akun/draf-jurnal`} className="small font-semibold text-brand">
                        Periksa Draf Jurnal
                      </Link>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
