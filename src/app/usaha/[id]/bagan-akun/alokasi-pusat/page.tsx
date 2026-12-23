import { notFound } from 'next/navigation'
import { ActionForm } from '@/components/action-form'
import { Select } from '@/components/select'
import { todayIn } from '@/lib/dashboard'
import { coaAccess } from '../access'
import { generateAllocation, postAllocation, rejectAllocation, removeAllocationRule, saveAllocationRule } from '../actions'

interface Rule {
  id: string
  account_id: string
  mode: 'percent' | 'share'
  percent: number | null
}
interface Run {
  id: string
  month: string
  status: 'draft' | 'posted' | 'rejected' | 'superseded'
  total: number
  reason: string | null
  allocation_run_lines: {
    id: string
    account_id: string
    unit_id: string
    mode: 'percent' | 'share'
    percent: number | null
    revenue: number
    amount: number
  }[]
}

const statusLabel: Record<Run['status'], string> = {
  draft: 'Menunggu Diperiksa',
  posted: 'Sudah Diposting',
  rejected: 'Ditolak',
  superseded: 'Diganti',
}
const statusTag: Record<Run['status'], string> = { draft: 'tag tag-warn', posted: 'tag tag-ok', rejected: 'tag', superseded: 'tag' }

const rupiah = new Intl.NumberFormat('id-ID')
const monthName = new Intl.DateTimeFormat('id-ID', { month: 'long', year: 'numeric', timeZone: 'UTC' })

/** Dua belas bulan terakhir yang sudah lewat, terbaru dulu. */
function pastMonths(today: string): string[] {
  const [year, month] = today.split('-').map(Number) as [number, number]
  return Array.from({ length: 12 }, (_, i) => {
    const d = new Date(Date.UTC(year, month - 2 - i, 1))
    return d.toISOString().slice(0, 10)
  })
}

export default async function AllocationPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const { supabase, ledger } = await coaAccess(id)
  if (!ledger) notFound()
  const [rules, runs, accounts, units, outlets] = await Promise.all([
    supabase.from('allocation_rules').select('id, account_id, mode, percent').eq('business_id', id).order('created_at'),
    supabase
      .from('allocation_runs')
      .select('id, month, status, total, reason, allocation_run_lines(id, account_id, unit_id, mode, percent, revenue, amount)')
      .eq('business_id', id)
      .order('month', { ascending: false })
      .order('created_at', { ascending: false })
      .limit(24),
    supabase.from('coa_accounts').select('id, code, name, account_type, is_header, active').eq('business_id', id).order('code'),
    supabase.from('ledger_units').select('id, outlet_id').eq('business_id', id),
    supabase.from('outlets').select('id, code, name').eq('business_id', id),
  ])
  if (rules.error || runs.error) {
    return (
      <p className="small rounded-md border border-line bg-surface-200 px-4 py-3 text-ink-muted">
        Alokasi Pusat hanya untuk pemilik usaha, atau yang berizin Kelola Accounting, dengan Accounting aktif.
      </p>
    )
  }
  const account = new Map((accounts.data ?? []).map(a => [a.id as string, a as { code: string; name: string }]))
  const outletName = new Map((outlets.data ?? []).map(o => [o.id as string, `${o.code} ${o.name}`]))
  const unitName = new Map((units.data ?? []).map(u => [u.id as string, outletName.get(u.outlet_id as string) ?? 'Pusat']))
  const expense = (accounts.data ?? []).filter(
    a => !a.is_header && a.active && ['expense', 'cogs', 'other_expense'].includes(a.account_type as string),
  )
  const ruleList = rules.data as Rule[]
  const runList = (runs.data as unknown as Run[]).filter(r => r.status !== 'superseded')
  const months = pastMonths(todayIn('Asia/Jakarta'))

  return (
    <div className="space-y-6">
      <p className="small text-ink-muted">
        Biaya yang dibayar Pusat bisa dibebankan ke outlet. Tandai akunnya di sini; tiap bulan buat draf, periksa, lalu posting. Revenue outlet
        diambil dari buku, jadi Draf Jurnal penjualan bulan itu harus sudah diposting. Neraca Saldo punya pilihan Sebelum Pembagian dan Sesudah
        Pembagian.
      </p>

      <section className="card space-y-3">
        <h2 className="heading">Aturan Pembagian</h2>
        {ruleList.length === 0 ? (
          <p className="small text-ink-muted">Belum ada aturan.</p>
        ) : (
          <div className="overflow-x-auto rounded-md border border-line">
            <table className="data-table">
              <thead>
                <tr>
                  <th scope="col">Akun Beban</th>
                  <th scope="col">Cara</th>
                  <th scope="col">
                    <span className="sr-only">Tindakan</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {ruleList.map(r => {
                  const a = account.get(r.account_id)
                  return (
                    <tr key={r.id}>
                      <td>
                        <span className="font-mono text-ink-muted">{a?.code}</span> {a?.name}
                      </td>
                      <td>
                        {r.mode === 'percent'
                          ? `${Number(r.percent)} persen dari Revenue tiap outlet`
                          : 'Saldo Pusat bulan itu dibagi menurut porsi Revenue'}
                      </td>
                      <td className="text-right">
                        <ActionForm action={removeAllocationRule} submit="Hapus Aturan" variant="danger">
                          <input type="hidden" name="business" value={id} />
                          <input type="hidden" name="account" value={r.account_id} />
                        </ActionForm>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
        <ActionForm action={saveAllocationRule} submit="Simpan Aturan">
          <input type="hidden" name="business" value={id} />
          <div className="grid gap-3 sm:grid-cols-3">
            <Select
              label="Akun Beban"
              name="account"
              placeholder="Pilih Akun"
              options={expense.map(a => ({ value: a.id as string, label: `${a.code} · ${a.name}` }))}
            />
            <Select
              label="Cara Membagi"
              name="mode"
              defaultValue="percent"
              options={[
                { value: 'percent', label: 'Persen dari Revenue', hint: 'Tiap outlet dibebani persen dari Revenue-nya' },
                { value: 'share', label: 'Bagi Saldo Pusat', hint: 'Saldo beban Pusat dibagi menurut porsi Revenue' },
              ]}
            />
            <label className="block">
              Persen
              <input className="field" name="percent" inputMode="decimal" />
              <span className="hint">Hanya untuk Persen dari Revenue, misalnya 2 atau 1,5.</span>
            </label>
          </div>
        </ActionForm>
        <p className="small text-ink-muted">Menyimpan akun yang sudah punya aturan mengganti aturan lamanya.</p>
      </section>

      <section className="card space-y-3">
        <h2 className="heading">Buat Draf Bulanan</h2>
        <ActionForm action={generateAllocation} submit="Buat Draf">
          <input type="hidden" name="business" value={id} />
          <div className="w-56">
            <Select
              label="Bulan"
              name="month"
              defaultValue={months[0]}
              options={months.map(m => ({ value: m, label: monthName.format(new Date(`${m}T00:00:00Z`)) }))}
            />
          </div>
        </ActionForm>
        <p className="small text-ink-muted">Membuat draf lagi untuk bulan yang sama mengganti draf yang belum diposting.</p>
      </section>

      {runList.length === 0 ? (
        <p className="small text-ink-muted">Belum ada draf pembagian.</p>
      ) : (
        runList.map(run => {
          const lines = [...run.allocation_run_lines].sort((a, b) =>
            (account.get(a.account_id)?.code ?? '').localeCompare(account.get(b.account_id)?.code ?? ''),
          )
          return (
            <section key={run.id} className="card space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="font-semibold">Pembagian Biaya {monthName.format(new Date(`${run.month}T00:00:00Z`))}</h2>
                  <p className="small text-ink-muted">Total Rp {rupiah.format(Number(run.total))}</p>
                </div>
                <span className={statusTag[run.status]}>{statusLabel[run.status]}</span>
              </div>
              <div className="overflow-x-auto rounded-md border border-line">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th scope="col">Akun Beban</th>
                      <th scope="col">Outlet</th>
                      <th scope="col" className="text-right">
                        Revenue
                      </th>
                      <th scope="col" className="text-right">
                        Dibebankan
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {lines.map(l => {
                      const a = account.get(l.account_id)
                      return (
                        <tr key={l.id}>
                          <td>
                            <span className="font-mono text-ink-muted">{a?.code}</span> {a?.name}
                          </td>
                          <td>{unitName.get(l.unit_id)}</td>
                          <td className="text-right tabular-nums">{rupiah.format(Number(l.revenue))}</td>
                          <td className="text-right tabular-nums">{rupiah.format(Number(l.amount))}</td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
              {run.status === 'rejected' && run.reason && <p className="small text-ink-muted">Alasan penolakan: {run.reason}</p>}
              {run.status === 'draft' && (
                <div className="grid gap-4 sm:grid-cols-2">
                  <ActionForm action={rejectAllocation} submit="Tolak Draf" variant="danger">
                    <input type="hidden" name="business" value={id} />
                    <input type="hidden" name="run" value={run.id} />
                    <label className="block">
                      Alasan Penolakan
                      <input className="field" name="why" maxLength={280} required />
                    </label>
                  </ActionForm>
                  <ActionForm action={postAllocation} submit="Posting Jurnal">
                    <input type="hidden" name="business" value={id} />
                    <input type="hidden" name="run" value={run.id} />
                    <p className="small text-ink-muted">
                      Dibuat satu jurnal bertanggal akhir bulan: beban pindah dari Pusat ke outlet. Setelah diposting tidak bisa diubah; koreksinya
                      lewat Adjusting Journal.
                    </p>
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
