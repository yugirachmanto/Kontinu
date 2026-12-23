import { createClient } from '@/lib/supabase/server'
import { buildXlsx, type Cell, type Sheet } from '@/lib/xlsx'
import { loadTrialBalance } from '../load'

/** Unduh Neraca Saldo sebagai Excel; susunan kolom sama dengan layar. Izin diperiksa database lewat trial_balance. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const supabase = await createClient()
  const { data: auth } = await supabase.auth.getUser()
  if (!auth.user) return new Response('Masuk dulu', { status: 401 })
  const url = new URL(request.url)
  const loaded = await loadTrialBalance(supabase, id, {
    outlet: url.searchParams.get('outlet') ?? undefined,
    tampilan: url.searchParams.get('tampilan') ?? undefined,
    dari: url.searchParams.get('dari') ?? undefined,
    sampai: url.searchParams.get('sampai') ?? undefined,
    alokasi: url.searchParams.get('alokasi') ?? undefined,
  })
  if (!loaded) return new Response('Neraca Saldo hanya untuk pemilik usaha, atau yang berizin Kelola Accounting, dengan Accounting aktif.', { status: 403 })

  const { report } = loaded
  const several = report.units.length > 1
  const number = (value: number): Cell => (Math.abs(value) < 0.005 ? null : Math.round(value))
  const header = several ? ['Kode', 'Akun', ...report.units.map(u => u.name), 'Total'] : ['Kode', 'Akun', 'Debit', 'Kredit']
  const rows: Cell[][] = report.lines.map(l => {
    const name = `${'  '.repeat(Math.max(l.account.level - 1, 0))}${l.account.name}`
    if (several) return [l.account.code, name, ...l.values.map(number), number(l.total)]
    const net = l.values[0] ?? 0
    return [l.account.code, name, net > 0 ? number(net) : null, net < 0 ? number(-net) : null]
  })
  const sum = (values: number[]) => values.reduce((n, v) => n + v, 0)
  const totals: Cell[][] = several
    ? [
        ['', 'Total Debit', ...report.totalDebit.map(number), number(sum(report.totalDebit))],
        ['', 'Total Kredit', ...report.totalCredit.map(number), number(sum(report.totalCredit))],
      ]
    : [['', 'Total', number(report.totalDebit[0] ?? 0), number(report.totalCredit[0] ?? 0)]]
  const range = loaded.from || loaded.to ? `${loaded.from || 'awal'} sampai ${loaded.to || 'sekarang'}` : 'Semua tanggal'
  const sheet: Sheet = {
    name: 'Neraca Saldo',
    title: [
      'Neraca Saldo',
      `${loaded.businessName} · ${several ? 'Semua outlet' : (report.units[0]?.name ?? '')}`,
      range,
      'Debit positif; dalam tampilan semua outlet, saldo kredit bernilai negatif.',
    ],
    header,
    rows: [...rows, ...totals.slice(0, -1)],
    total: totals.at(-1),
  }
  const file = `Neraca Saldo ${loaded.businessName}.xlsx`
  return new Response(buildXlsx(sheet), {
    headers: {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="${file.replace(/[^\w .-]/g, '')}"; filename*=UTF-8''${encodeURIComponent(file)}`,
      'Cache-Control': 'no-store',
    },
  })
}
