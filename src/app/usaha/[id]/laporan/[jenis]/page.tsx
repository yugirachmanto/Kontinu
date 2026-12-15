import { FileSpreadsheet, Info } from 'lucide-react'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { PageTitle } from '@/components/page-title'
import { PeriodPicker } from '@/components/period-picker'
import { formatRupiah } from '@/lib/menu'
import { isReportSlug, reportKinds, reportTables, type Cell, type Table } from '@/lib/reports'
import { formatBusinessDate } from '@/lib/shifts'
import { requireAnyPermission } from '@/lib/supabase/access'
import { requireUser } from '@/lib/supabase/server'
import { loadReport, type ReportSearch } from '../load'

function show(value: Cell, money: boolean, numeric: boolean) {
  if (value === null || value === '') return ''
  if (typeof value !== 'number') return value
  if (money) return formatRupiah(value)
  return numeric ? value.toLocaleString('id-ID') : String(value)
}

function ReportTable({ table }: { table: Table }) {
  return (
    <section className="space-y-2">
      {table.title && <h2 className="heading">{table.title}</h2>}
      <div className="overflow-x-auto rounded-lg border border-line bg-surface-200">
        <table className="data-table text-sm">
          <thead>
            <tr>
              {table.header.map((h, i) => (
                <th key={h} scope="col" className={`whitespace-nowrap ${table.numeric[i] ? 'text-right' : ''}`}>
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {table.rows.map((row, r) => (
              <tr key={r}>
                {row.map((value, c) =>
                  c === 0 ? (
                    <th key={c} scope="row" className="py-2 text-left font-medium whitespace-nowrap normal-case tracking-normal text-ink">
                      {show(value, false, false)}
                      {table.flags?.[r] && <span className="tag ml-2">{table.flags[r]}</span>}
                    </th>
                  ) : (
                    <td key={c} className={table.numeric[c] ? 'text-right font-mono tabular-nums whitespace-nowrap' : 'whitespace-nowrap'}>
                      {show(value, table.money[c] ?? false, table.numeric[c] ?? false)}
                    </td>
                  ),
                )}
              </tr>
            ))}
          </tbody>
          {table.total && (
            <tfoot>
              <tr className="border-t-2 border-line font-semibold">
                {table.total.map((value, c) => (
                  <td key={c} className={table.numeric[c] ? 'text-right font-mono tabular-nums whitespace-nowrap' : ''}>
                    {show(value, table.money[c] ?? false, table.numeric[c] ?? false)}
                  </td>
                ))}
              </tr>
            </tfoot>
          )}
        </table>
      </div>
    </section>
  )
}

export default async function ReportPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string; jenis: string }>
  searchParams: Promise<ReportSearch>
}) {
  const { id, jenis } = await params
  if (!isReportSlug(jenis)) notFound()
  const search = await searchParams
  const { supabase } = await requireUser()
  await requireAnyPermission(supabase, id, ['view_revenue'])
  const report = await loadReport(supabase, id, jenis, search)
  if (!report) notFound()

  const base = `/usaha/${id}/laporan`
  const kind = reportKinds[jenis]
  const tables = reportTables(jenis, report.data)
  const empty = tables.every(t => t.rows.length === 0)
  const query = new URLSearchParams(
    Object.entries({ periode: search.periode, dari: search.dari, sampai: search.sampai }).filter((e): e is [string, string] => Boolean(e[1])),
  ).toString()
  const rangeLabel =
    report.from === report.to ? formatBusinessDate(report.from) : `${formatBusinessDate(report.from)} – ${formatBusinessDate(report.to)}`

  return (
    <div className="space-y-6">
      <div>
        <PageTitle title="Laporan">Untuk dicek, dicocokkan, dan diunduh. Angkanya sama dengan Ringkasan.</PageTitle>
      </div>

      <nav aria-label="Jenis Laporan" className="flex gap-1 overflow-x-auto border-b border-line">
        {Object.entries(reportKinds).map(([slug, k]) => (
          <Link
            key={slug}
            href={`${base}/${slug}${query ? `?${query}` : ''}`}
            aria-current={slug === jenis ? 'page' : undefined}
            className={`-mb-px border-b-2 px-3 py-2 text-sm font-semibold whitespace-nowrap ${
              slug === jenis ? 'border-brand text-ink' : 'border-transparent text-ink-muted hover:text-ink'
            }`}
          >
            {k.title}
          </Link>
        ))}
      </nav>

      <div className="flex flex-wrap items-end justify-between gap-3">
        <PeriodPicker base={`${base}/${jenis}`} fallback="bulan-ini" period={report.period} from={report.from} to={report.to} today={report.today} />
        {!empty && (
          <a href={`${base}/${jenis}/unduh${query ? `?${query}` : ''}`} className="btn" download>
            <FileSpreadsheet className="size-4" />
            Unduh Excel
          </a>
        )}
      </div>

      <div>
        <h2 className="heading">{kind.title}</h2>
        <p className="small text-ink-muted">
          {rangeLabel} · {report.outletLabel}
        </p>
        <p className="small mt-1 text-ink-muted">{kind.note}</p>
      </div>

      {report.data.unsettled.receipts > 0 && (
        <p className="small flex items-start gap-2 rounded-lg border border-line bg-surface-200 px-3 py-2">
          <Info className="mt-0.5 size-4 shrink-0 text-ink-muted" aria-hidden="true" />
          <span>
            {report.data.unsettled.receipts.toLocaleString('id-ID')} struk dari {report.data.unsettled.days.toLocaleString('id-ID')} hari bisnis belum
            Settlement. Angkanya masih bisa berubah sampai hari bisnis ditutup.
          </span>
        </p>
      )}

      {empty ? (
        <p className="small rounded-lg border border-dashed border-line px-4 py-10 text-center text-ink-muted">
          {'empty' in kind ? kind.empty : 'Belum ada penjualan pada periode ini.'} Pilih periode lain di atas.
        </p>
      ) : (
        tables.map((table, i) => <ReportTable key={table.title ?? i} table={table} />)
      )}
    </div>
  )
}
