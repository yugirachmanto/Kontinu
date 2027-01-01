import { entryFlow, entryKindLabel, entryStatusLabel, expenseTitle, type PettyView } from '@/lib/petty'
import { createClient } from '@/lib/supabase/server'
import { buildXlsx, type Cell, type Sheet } from '@/lib/xlsx'

const day = /^\d{4}-\d{2}-\d{2}$/

/** Unduh Riwayat Petty Cash sebagai Excel. Izin diperiksa database lewat petty_cash_view. */
export async function GET(request: Request) {
  const supabase = await createClient()
  const { data: auth } = await supabase.auth.getUser()
  if (!auth.user) return new Response('Masuk dulu', { status: 401 })
  const url = new URL(request.url)
  const outlet = url.searchParams.get('outlet') ?? ''
  const from = url.searchParams.get('dari') ?? ''
  const to = url.searchParams.get('sampai') ?? ''
  const [found, named] = await Promise.all([
    supabase.rpc('petty_cash_view', { target_outlet: outlet, from_date: day.test(from) ? from : null, to_date: day.test(to) ? to : null }),
    supabase.from('outlets').select('name').eq('id', outlet).maybeSingle(),
  ])
  if (found.error || !named.data) return new Response('Anda tidak punya izin untuk Petty Cash outlet ini.', { status: 403 })

  const view = found.data as PettyView
  const number = (value: number): Cell => (Math.abs(value) < 0.005 ? null : value)
  const rows: Cell[][] = [...view.entries].reverse().map(e => {
    const flow = entryFlow(e)
    return [
      e.date,
      e.number,
      entryKindLabel[e.kind],
      [expenseTitle(e), e.note, e.reason && `Alasan: ${e.reason}`].filter(Boolean).join(' · '),
      number(flow.out),
      number(flow.in),
      e.cash,
      e.ap,
      entryStatusLabel[e.status] ?? '',
      e.by ?? '',
    ]
  })
  const sheet: Sheet = {
    name: 'Petty Cash',
    title: ['Riwayat Petty Cash', named.data.name, `${day.test(from) ? from : `${view.today.slice(0, 8)}01`} sampai ${day.test(to) ? to : view.today}`],
    header: ['Tanggal', 'Nomor', 'Jenis', 'Keterangan', 'Keluar', 'Masuk', 'Saldo Petty Cash', 'Saldo AP - PC', 'Status', 'Pencatat'],
    rows,
  }
  const file = `Petty Cash ${named.data.name}.xlsx`
  return new Response(buildXlsx(sheet), {
    headers: {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="${file.replace(/[^\w .-]/g, '')}"; filename*=UTF-8''${encodeURIComponent(file)}`,
      'Cache-Control': 'no-store',
    },
  })
}
