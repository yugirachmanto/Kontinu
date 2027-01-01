import { Download, Paperclip, Settings, TriangleAlert } from 'lucide-react'
import Link from 'next/link'
import { PageTitle } from '@/components/page-title'
import { cents } from '@/lib/payments'
import { entryFlow, entryKindLabel, expenseTitle, entryStatusLabel, topupStatusLabel } from '@/lib/petty'
import { formatDay, rupiah } from '@/lib/purchasing'
import { PURCHASE_BUCKET } from '@/lib/receiving'
import { OutletLinks } from '../outlet-links'
import { CancelExpense, DecideExpense, RequestTopup, TopupActions } from './buttons'
import { loadPetty } from './load'

/** Saldo, persetujuan, isi ulang, dan riwayat Petty Cash satu outlet (tahap P2c-2). */
export default async function PettyCashPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<{ outlet?: string; dari?: string; sampai?: string }>
}) {
  const { id } = await params
  const query = await searchParams
  const { supabase, outlets, outlet, data } = await loadPetty(id, query.outlet, query.dari, query.sampai)
  const base = `/usaha/${id}/pembelian/petty-cash`
  if (!outlet || !data) {
    return (
      <div className="space-y-6">
        <PageTitle title="Petty Cash">Pilih outlet.</PageTitle>
        <OutletLinks outlets={outlets} href={o => `${base}?outlet=${o}`} />
      </div>
    )
  }
  const paths = [...data.entries.map(e => e.photo_path), ...data.topups.map(t => t.proof_path), ...data.pending.map(p => p.photo_path)].filter(
    (p): p is string => Boolean(p),
  )
  const links = paths.length ? (await supabase.storage.from(PURCHASE_BUCKET).createSignedUrls([...new Set(paths)], 600)).data : []
  const url = new Map((links ?? []).map(l => [l.path, l.signedUrl]))
  const attachment = (path: string | null, label: string) =>
    path && url.get(path) ? (
      <a href={url.get(path)!} target="_blank" rel="noreferrer" className="btn btn-ghost tip" data-tip={label} aria-label={label}>
        <Paperclip className="size-4" />
      </a>
    ) : null
  const at = `?outlet=${outlet.id}`
  const open = data.topups.find(t => t.status === 'requested')
  const range = new URLSearchParams({ outlet: outlet.id, ...(query.dari ? { dari: query.dari } : {}), ...(query.sampai ? { sampai: query.sampai } : {}) })

  return (
    <div className="space-y-6">
      <PageTitle title="Petty Cash">{outlet.name}. Uang tunai dan rekening digital petty cash outlet ini.</PageTitle>

      {!data.fund ? (
        <p className="small text-ink-muted">
          Modal Petty Cash outlet ini belum diisi.{' '}
          {data.can.owner ? (
            <Link href={`${base}/atur${at}`} className="font-semibold text-brand">
              Atur Sekarang
            </Link>
          ) : (
            'Minta pemilik mengisinya.'
          )}
        </p>
      ) : (
        <>
          <dl className="grid gap-3 sm:grid-cols-3">
            {(
              [
                ['Saldo Petty Cash', data.cash, `Modal ${rupiah(data.fund.float)}`],
                ['AP - PC', data.ap, `Batas ${rupiah(data.fund.ap_limit ?? data.fund.float)}`],
                ['Saldo Bersih', cents(data.cash - data.ap), 'Petty Cash dikurangi AP - PC'],
              ] as const
            ).map(([label, value, note]) => (
              <div key={label} className="rounded-md border border-line bg-surface-200 p-4">
                <dt className="small text-ink-muted">{label}</dt>
                <dd className={`mt-1 font-mono text-xl font-semibold ${value < 0 ? 'text-error' : ''}`}>{rupiah(value)}</dd>
                <dd className="small text-ink-muted">{note}</dd>
              </div>
            ))}
          </dl>
          <div className="flex flex-wrap items-start gap-2">
            {data.can.hold && (
              <Link href={`${base}/catat${at}`} className="btn btn-primary">
                Catat Pengeluaran
              </Link>
            )}
            {data.can.hold && !open && <RequestTopup business={id} outlet={outlet.id} />}
            {(data.can.hold || data.can.approve) && (
              <Link href={`${base}/hitung${at}`} className="btn">
                Hitung Fisik
              </Link>
            )}
            {(data.can.owner || data.can.map) && (
              <Link href={`${base}/atur${at}`} className="btn btn-ghost tip" data-tip="Pengaturan Petty Cash" aria-label="Pengaturan Petty Cash">
                <Settings className="size-4" />
              </Link>
            )}
          </div>
        </>
      )}

      {data.uncounted.length > 0 && (
        <p className="small flex items-start gap-2 text-ink-muted">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" />
          Belum hitung fisik bulan ini: {data.uncounted.join(', ')}.
        </p>
      )}

      {data.pending.length > 0 && (
        <section className="space-y-3">
          <h2 className="heading">Menunggu Persetujuan</h2>
          <ul className="divide-y divide-line rounded-md border border-line bg-surface-200">
            {data.pending.map(p => (
              <li key={p.id} className="space-y-2 px-4 py-3">
                <div className="flex flex-wrap items-center gap-3">
                  <span className="min-w-0 flex-1 basis-full sm:basis-0">
                    <span className="block font-semibold">
                      {expenseTitle(p) ?? 'Bayar Vendor'} <span className="small font-mono font-normal">{p.number}</span>
                    </span>
                    <span className="small text-ink-muted">
                      {formatDay(p.date)} · {p.note ?? 'tanpa keterangan'} · masuk AP - PC {rupiah(p.ap)} · {p.by}
                    </span>
                  </span>
                  <span className="font-mono">{rupiah(p.amount)}</span>
                  {attachment(p.photo_path, 'Lihat Foto Nota')}
                </div>
                {data.can.approve && (!p.mine || data.can.own) && <DecideExpense business={id} id={p.id} />}
              </li>
            ))}
          </ul>
        </section>
      )}

      {data.topups.length > 0 && (
        <section className="space-y-3">
          <h2 className="heading">Isi Ulang</h2>
          <ul className="divide-y divide-line rounded-md border border-line bg-surface-200">
            {data.topups.slice(0, 5).map(t => (
              <li key={t.id} className="space-y-2 px-4 py-3">
                <div className="flex flex-wrap items-center gap-3">
                  <span className="min-w-0 flex-1 basis-full sm:basis-0">
                    <span className="block font-semibold">
                      {t.number} <span className="tag">{topupStatusLabel[t.status]}</span>
                    </span>
                    <span className="small text-ink-muted">
                      Diajukan {formatDay(t.at.slice(0, 10))} oleh {t.by}
                      {t.ap_part > 0 && ` · termasuk AP - PC ${rupiah(t.ap_part)}`}
                      {t.self && ' · disetujui sendiri'}
                    </span>
                    {t.reason && <span className="small block text-ink-muted">Alasan: {t.reason}</span>}
                    {t.status === 'requested' && data.pending.length > 0 && (
                      <span className="small block text-error">
                        Ada {data.pending.length} pengeluaran di atas batas yang belum disetujui; uangnya sudah keluar dan ikut diganti.
                      </span>
                    )}
                  </span>
                  <span className="font-mono">{rupiah(t.amount)}</span>
                  {attachment(t.proof_path, 'Lihat Bukti Transfer')}
                </div>
                <TopupActions business={id} outlet={outlet.id} today={data.today} topup={t} can={data.can} accounts={data.bank_accounts} />
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="space-y-3">
        <h2 className="heading">Riwayat Petty Cash</h2>
        <form className="flex flex-wrap items-end gap-3" action={base}>
          <input type="hidden" name="outlet" value={outlet.id} />
          <label className="block">
            Dari
            <input className="field" type="date" name="dari" defaultValue={query.dari ?? `${data.today.slice(0, 8)}01`} max={data.today} />
          </label>
          <label className="block">
            Sampai
            <input className="field" type="date" name="sampai" defaultValue={query.sampai ?? data.today} max={data.today} />
          </label>
          <button type="submit" className="btn">
            Tampilkan
          </button>
          <a href={`${base}/unduh?${range}`} className="btn btn-ghost">
            <Download className="size-4" />
            Unduh Excel
          </a>
        </form>
        {data.entries.length === 0 ? (
          <p className="small text-ink-muted">Belum ada mutasi pada periode ini.</p>
        ) : (
          <ul className="divide-y divide-line rounded-md border border-line bg-surface-200">
            {data.entries.map(e => {
              const flow = entryFlow(e)
              return (
                <li key={e.id} className="space-y-2 px-4 py-3">
                  <div className="flex flex-wrap items-center gap-3">
                    <span className="min-w-0 flex-1 basis-full sm:basis-0">
                      <span className="block font-semibold">
                        {(e.kind === 'expense' && expenseTitle(e)) || entryKindLabel[e.kind]}{' '}
                        <span className="small font-mono font-normal">{e.number}</span>{' '}
                        {entryStatusLabel[e.status] && <span className="tag">{entryStatusLabel[e.status]}</span>}
                      </span>
                      <span className="small block text-ink-muted">
                        {formatDay(e.date)}
                        {e.note && ` · ${e.note}`}
                        {e.kind === 'count' && ` · tunai ${rupiah(e.counted_cash ?? 0)}, digital ${rupiah(e.counted_digital ?? 0)}`}
                        {e.by && ` · ${e.by}`}
                      </span>
                      {e.reason && <span className="small block text-ink-muted">Alasan: {e.reason}</span>}
                      <span className="small block text-ink-muted">
                        Saldo {rupiah(e.cash)} · AP - PC {rupiah(e.ap)}
                      </span>
                    </span>
                    <span className="font-mono">{flow.out > 0 ? `- ${rupiah(flow.out)}` : `+ ${rupiah(flow.in)}`}</span>
                    {attachment(e.photo_path, 'Lihat Foto')}
                  </div>
                  {e.kind === 'expense' && e.status !== 'cancelled' && (data.can.hold || data.can.approve) && <CancelExpense business={id} id={e.id} />}
                </li>
              )
            })}
          </ul>
        )}
      </section>
    </div>
  )
}
