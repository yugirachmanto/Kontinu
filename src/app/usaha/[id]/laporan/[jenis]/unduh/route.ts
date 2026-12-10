import { isReportSlug, reportKinds, reportTables, type Cell, type Table } from '@/lib/reports'
import { formatBusinessDate } from '@/lib/shifts'
import { createClient } from '@/lib/supabase/server'
import { buildXlsx, type Sheet } from '@/lib/xlsx'
import { loadReport } from '../../load'

/** Unduh laporan sebagai Excel. Izin dan akses outlet diperiksa database lewat sales_report. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string; jenis: string }> }) {
  const { id, jenis } = await params
  if (!isReportSlug(jenis)) return new Response('Laporan tidak dikenal', { status: 404 })
  const supabase = await createClient()
  const { data: auth } = await supabase.auth.getUser()
  if (!auth.user) return new Response('Masuk dulu', { status: 401 })
  const url = new URL(request.url)
  const search = Object.fromEntries(['periode', 'dari', 'sampai'].flatMap(k => (url.searchParams.get(k) ? [[k, url.searchParams.get(k)!]] : [])))

  let report
  try {
    report = await loadReport(supabase, id, jenis, search)
  } catch {
    return new Response('Laporan tidak bisa dimuat. Periksa izin Lihat Penjualan.', { status: 403 })
  }
  if (!report) return new Response('Usaha tidak ditemukan', { status: 404 })

  const kind = reportKinds[jenis]
  const range = report.from === report.to ? formatBusinessDate(report.from) : `${formatBusinessDate(report.from)} – ${formatBusinessDate(report.to)}`
  const title = [kind.title, `${report.businessName} · ${report.outletLabel}`, range]
  if (report.data.unsettled.receipts > 0) title.push(`${report.data.unsettled.receipts} struk belum Settlement; angkanya masih bisa berubah.`)

  // Beberapa tabel (menu, kategori, pilihan tambahan) disusun berurutan dalam satu lembar.
  const [first, ...rest] = reportTables(jenis, report.data)
  const withFlags = (t: Table) => {
    const flagged = t.flags?.some(Boolean)
    return {
      header: flagged ? [...t.header, 'Keterangan'] : t.header,
      rows: t.rows.map((row, r) => (flagged ? [...row, t.flags?.[r] ?? null] : row)),
    }
  }
  const head = first ? withFlags(first) : { header: [], rows: [] }
  const rows: Cell[][] = [...head.rows]
  const boldRows: number[] = []
  if (rest.length && first?.total) boldRows.push(rows.push(first.total) - 1)
  for (const t of rest) {
    rows.push([])
    boldRows.push(rows.push([t.title ?? '']) - 1)
    boldRows.push(rows.push(t.header) - 1)
    rows.push(...withFlags(t).rows)
    if (t.total) boldRows.push(rows.push(t.total) - 1)
  }
  const sheet: Sheet = {
    name: kind.title,
    title: first?.title ? [...title, '', first.title] : title,
    titleGap: !first?.title,
    header: head.header,
    rows,
    boldRows,
    total: rest.length ? undefined : first?.total,
  }

  const file = `${kind.title} ${report.from}${report.from === report.to ? '' : ` sd ${report.to}`}.xlsx`
  return new Response(buildXlsx(sheet), {
    headers: {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="${file.replace(/[^\w .-]/g, '')}"; filename*=UTF-8''${encodeURIComponent(file)}`,
      'Cache-Control': 'no-store',
    },
  })
}
