import { notFound } from 'next/navigation'
import { ActionForm } from '@/components/action-form'
import { Select } from '@/components/select'
import { coaAccess } from '../access'
import { postDraft, rejectDraft } from '../actions'

interface Draft {
  id: string
  unit_id: string
  version: number
  journal_date: string
  memo: string
  status: 'draft' | 'posted' | 'rejected' | 'superseded' | 'failed'
  error: string | null
  rounding: number
  cost_variance: number
  reason: string | null
  journal_draft_lines: { id: string; account_id: string; debit: number; credit: number; memo: string | null }[]
}

const statusLabel: Record<Draft['status'], string> = {
  draft: 'Menunggu Diperiksa',
  posted: 'Sudah Diposting',
  rejected: 'Ditolak',
  superseded: 'Diganti',
  failed: 'Gagal Dibuat',
}
const statusTag: Record<Draft['status'], string> = {
  draft: 'tag tag-warn',
  posted: 'tag tag-ok',
  rejected: 'tag',
  superseded: 'tag',
  failed: 'tag tag-warn',
}

const rupiah = new Intl.NumberFormat('id-ID')
const money = (value: number) => (Number(value) === 0 ? '–' : rupiah.format(Number(value)))
const day = new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })

export default async function JournalDraftsPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<{ status?: string }>
}) {
  const { id } = await params
  const { status } = await searchParams
  const { supabase, ledger } = await coaAccess(id)
  if (!ledger) notFound()
  const filter = status === 'semua' || status === 'posted' || status === 'rejected' ? status : 'draft'

  let query = supabase
    .from('journal_drafts')
    .select(
      'id, unit_id, version, journal_date, memo, status, error, rounding, cost_variance, reason, journal_draft_lines(id, account_id, debit, credit, memo)',
    )
    .eq('business_id', id)
    .order('journal_date', { ascending: false })
    .order('version', { ascending: false })
    .limit(60)
  if (filter === 'draft') query = query.in('status', ['draft', 'failed'])
  else if (filter !== 'semua') query = query.eq('status', filter)
  const [drafts, accounts] = await Promise.all([query, supabase.from('coa_accounts').select('id, code, name').eq('business_id', id)])
  if (drafts.error) {
    return (
      <p className="small rounded-md border border-line bg-surface-200 px-4 py-3 text-ink-muted">
        Draf Jurnal hanya untuk pemilik usaha, atau yang berizin Kelola Accounting, dengan Accounting aktif.
      </p>
    )
  }
  const names = new Map((accounts.data ?? []).map(a => [a.id as string, a as { code: string; name: string }]))
  const list = drafts.data as unknown as Draft[]

  return (
    <div className="space-y-4">
      <form method="get" className="flex flex-wrap items-end gap-3">
        <div className="w-56">
          <Select
            label="Tampilkan"
            name="status"
            defaultValue={filter}
            options={[
              { value: 'draft', label: 'Menunggu Diperiksa' },
              { value: 'posted', label: 'Sudah Diposting' },
              { value: 'rejected', label: 'Ditolak' },
              { value: 'semua', label: 'Semua' },
            ]}
          />
        </div>
        <button className="btn btn-primary" type="submit">
          Terapkan
        </button>
      </form>
      <p className="small text-ink-muted">
        Setiap Settlement membuat satu draf jurnal penjualan dan HPP untuk outletnya. Draf baru masuk Neraca Saldo setelah Anda memostingnya. Membuka
        ulang hari mengganti draf yang belum diposting dan membalik yang sudah diposting.
      </p>

      {list.length === 0 ? (
        <p className="small text-ink-muted">Tidak ada draf.</p>
      ) : (
        list.map(d => {
          const lines = [...d.journal_draft_lines].sort((a, b) => Number(b.debit > 0) - Number(a.debit > 0))
          const totalDebit = lines.reduce((n, l) => n + Number(l.debit), 0)
          return (
            <section key={d.id} className="card space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="font-semibold">{d.memo}</h2>
                  <p className="small text-ink-muted">Tanggal operasional {day.format(new Date(`${d.journal_date}T00:00:00Z`))}</p>
                </div>
                <span className={statusTag[d.status]}>{statusLabel[d.status]}</span>
              </div>

              {d.status === 'failed' ? (
                <p className="small text-error">
                  Draf tidak bisa dibuat: {d.error}. Perbaiki pengaturannya di Peran Akun, lalu buka ulang dan Settlement hari itu lagi.
                </p>
              ) : (
                <>
                  <div className="overflow-x-auto rounded-md border border-line">
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th scope="col">Akun</th>
                          <th scope="col">Keterangan</th>
                          <th scope="col" className="text-right">
                            Debit
                          </th>
                          <th scope="col" className="text-right">
                            Kredit
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {lines.map(l => {
                          const account = names.get(l.account_id)
                          return (
                            <tr key={l.id}>
                              <td>
                                <span className="font-mono text-ink-muted">{account?.code}</span> {account?.name}
                              </td>
                              <td className="text-ink-muted">{l.memo}</td>
                              <td className="text-right tabular-nums">{money(l.debit)}</td>
                              <td className="text-right tabular-nums">{money(l.credit)}</td>
                            </tr>
                          )
                        })}
                      </tbody>
                      <tfoot>
                        <tr>
                          <th scope="row" colSpan={2}>
                            Total
                          </th>
                          <td className="text-right font-semibold tabular-nums">{money(totalDebit)}</td>
                          <td className="text-right font-semibold tabular-nums">{money(totalDebit)}</td>
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                  {(Number(d.rounding) !== 0 || Number(d.cost_variance) !== 0) && (
                    <p className="small text-ink-muted">
                      Selisih yang ditutup otomatis:
                      {Number(d.rounding) !== 0 && ` pembulatan Rp ${rupiah.format(Math.abs(Number(d.rounding)))}`}
                      {Number(d.rounding) !== 0 && Number(d.cost_variance) !== 0 && ','}
                      {Number(d.cost_variance) !== 0 && ` nilai pemakaian bahan Rp ${rupiah.format(Math.abs(Number(d.cost_variance)))}`}. Selisih yang
                      besar berarti ada yang perlu diperiksa sebelum diposting.
                    </p>
                  )}
                </>
              )}

              {d.status === 'rejected' && d.reason && <p className="small text-ink-muted">Alasan penolakan: {d.reason}</p>}

              {d.status === 'draft' && (
                <div className="grid gap-4 sm:grid-cols-2">
                  <ActionForm action={rejectDraft} submit="Tolak Draf" variant="danger">
                    <input type="hidden" name="business" value={id} />
                    <input type="hidden" name="draft" value={d.id} />
                    <label className="block">
                      Alasan Penolakan
                      <input className="field" name="why" maxLength={280} required />
                    </label>
                  </ActionForm>
                  <ActionForm action={postDraft} submit="Posting Jurnal">
                    <input type="hidden" name="business" value={id} />
                    <input type="hidden" name="draft" value={d.id} />
                    <p className="small text-ink-muted">Setelah diposting, jurnal tidak bisa diubah. Koreksi dilakukan dengan jurnal baru.</p>
                  </ActionForm>
                </div>
              )}
            </section>
          )
        })
      )}
    </div>
  )
}
