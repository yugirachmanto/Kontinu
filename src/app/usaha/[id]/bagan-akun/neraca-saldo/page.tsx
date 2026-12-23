import { Download } from 'lucide-react'
import { notFound } from 'next/navigation'
import { Select } from '@/components/select'
import { formatBalance } from '@/lib/ledger'
import { coaAccess } from '../access'
import { loadTrialBalance, type TrialBalanceSearch } from './load'

export default async function TrialBalancePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<TrialBalanceSearch>
}) {
  const { id } = await params
  const search = await searchParams
  const { supabase, ledger } = await coaAccess(id)
  if (!ledger) notFound()
  const loaded = await loadTrialBalance(supabase, id, search)
  if (!loaded) {
    return (
      <p className="small rounded-md border border-line bg-surface-200 px-4 py-3 text-ink-muted">
        Neraca Saldo hanya untuk pemilik usaha, atau yang berizin Kelola Accounting, dengan Accounting aktif.
      </p>
    )
  }

  const { report, allUnits, mode, unit, from, to, before } = loaded
  const several = report.units.length > 1
  const download = new URLSearchParams()
  if (unit !== 'semua') download.set('outlet', unit)
  download.set('tampilan', mode)
  if (from) download.set('dari', from)
  if (to) download.set('sampai', to)
  if (before) download.set('alokasi', 'sebelum')
  const sum = (values: number[]) => values.reduce((n, v) => n + v, 0)
  const cell = 'whitespace-nowrap text-right tabular-nums'

  return (
    <div className="space-y-4">
      <form method="get" className="flex flex-wrap items-end gap-3">
        <div className="w-48">
          <Select
            label="Outlet"
            name="outlet"
            defaultValue={unit}
            options={[
              ...(allUnits.length > 1 ? [{ value: 'semua', label: 'Semua Outlet' }] : []),
              ...allUnits.map(u => ({ value: u.id, label: u.kind === 'hq' ? 'Pusat' : `${u.code} ${u.name}`, short: u.code })),
            ]}
          />
        </div>
        <div className="w-40">
          <Select
            label="Tampilan"
            name="tampilan"
            defaultValue={mode}
            options={[
              { value: 'ringkas', label: 'Ringkas', hint: 'Sampai level 2' },
              { value: 'rinci', label: 'Rinci', hint: 'Sampai level terdalam' },
            ]}
          />
        </div>
        <div className="w-52">
          <Select
            label="Pembagian Biaya"
            name="alokasi"
            defaultValue={before ? 'sebelum' : 'sesudah'}
            options={[
              { value: 'sesudah', label: 'Sesudah Pembagian', hint: 'Semua jurnal' },
              { value: 'sebelum', label: 'Sebelum Pembagian', hint: 'Tanpa jurnal alokasi Pusat' },
            ]}
          />
        </div>
        <label className="block">
          Dari
          <input className="field" type="date" name="dari" defaultValue={from} />
        </label>
        <label className="block">
          Sampai
          <input className="field" type="date" name="sampai" defaultValue={to} />
        </label>
        <button className="btn btn-primary" type="submit">
          Terapkan
        </button>
        <a className="btn btn-ghost" href={`/usaha/${id}/bagan-akun/neraca-saldo/unduh?${download}`}>
          <Download size={16} aria-hidden="true" /> Unduh Excel
        </a>
      </form>

      {report.lines.length === 0 ? (
        <p className="small text-ink-muted">Belum ada jurnal di rentang ini.</p>
      ) : (
        <>
          <p className="small text-ink-muted">
            Angka dalam kurung adalah saldo kredit. Hutang dan Piutang antar outlet saling menghapus di kolom Total.
          </p>
          <div className="overflow-x-auto rounded-md border border-line bg-surface-200">
            <table className="data-table">
              <thead>
                <tr>
                  <th scope="col" className="sticky left-0 z-10 bg-surface-200">
                    Akun
                  </th>
                  {several ? (
                    <>
                      {report.units.map(u => (
                        <th key={u.id} scope="col" className="text-right">
                          {u.kind === 'hq' ? 'Pusat' : u.code}
                        </th>
                      ))}
                      <th scope="col" className="sticky right-0 z-10 bg-surface-200 text-right">
                        Total
                      </th>
                    </>
                  ) : (
                    <>
                      <th scope="col" className="text-right">
                        Debit
                      </th>
                      <th scope="col" className="text-right">
                        Kredit
                      </th>
                    </>
                  )}
                </tr>
              </thead>
              <tbody>
                {report.lines.map(l => {
                  const net = l.values[0] ?? 0
                  return (
                    <tr key={l.account.id}>
                      <td className="sticky left-0 bg-surface-200" style={{ paddingLeft: `${(l.account.level - 1) * 16 + 12}px` }}>
                        <span className="font-mono text-ink-muted">{l.account.code}</span>{' '}
                        <span className={l.account.is_header ? 'font-semibold' : ''}>{l.account.name}</span>
                      </td>
                      {several ? (
                        <>
                          {l.values.map((v, i) => (
                            <td key={report.units[i]!.id} className={cell}>
                              {formatBalance(v)}
                            </td>
                          ))}
                          <td className={`${cell} sticky right-0 bg-surface-200 font-semibold`}>{formatBalance(l.total)}</td>
                        </>
                      ) : (
                        <>
                          <td className={cell}>{net > 0 ? formatBalance(net) : '–'}</td>
                          <td className={cell}>{net < 0 ? formatBalance(-net) : '–'}</td>
                        </>
                      )}
                    </tr>
                  )
                })}
              </tbody>
              <tfoot>
                <tr className="font-semibold">
                  <td className="sticky left-0 bg-surface-200">{several ? 'Total Debit' : 'Total'}</td>
                  {several ? (
                    <>
                      {report.totalDebit.map((v, i) => (
                        <td key={report.units[i]!.id} className={cell}>
                          {formatBalance(v)}
                        </td>
                      ))}
                      <td className={`${cell} sticky right-0 bg-surface-200`}>{formatBalance(sum(report.totalDebit))}</td>
                    </>
                  ) : (
                    <>
                      <td className={cell}>{formatBalance(report.totalDebit[0] ?? 0)}</td>
                      <td className={cell}>{formatBalance(report.totalCredit[0] ?? 0)}</td>
                    </>
                  )}
                </tr>
                {several && (
                  <tr className="font-semibold">
                    <td className="sticky left-0 bg-surface-200">Total Kredit</td>
                    {report.totalCredit.map((v, i) => (
                      <td key={report.units[i]!.id} className={cell}>
                        {formatBalance(v)}
                      </td>
                    ))}
                    <td className={`${cell} sticky right-0 bg-surface-200`}>{formatBalance(sum(report.totalCredit))}</td>
                  </tr>
                )}
              </tfoot>
            </table>
          </div>
        </>
      )}
    </div>
  )
}
