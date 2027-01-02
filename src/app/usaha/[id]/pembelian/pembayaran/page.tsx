import { ChevronRight, Paperclip } from 'lucide-react'
import Link from 'next/link'
import { PageTitle } from '@/components/page-title'
import { cents } from '@/lib/payments'
import { formatDay, rupiah } from '@/lib/purchasing'
import { PURCHASE_BUCKET } from '@/lib/receiving'
import { OutletLinks } from '../outlet-links'
import { CancelEntry } from './cancel-button'
import { loadPayables } from './load'
import { PurchaseFlow } from '../flow'

/** Hutang ke vendor yang belum lunas dan riwayat pembayaran (tahap P2c-1). */
export default async function PaymentsPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ outlet?: string }> }) {
  const { id } = await params
  const query = await searchParams
  const { supabase, canPay, outlets, outlet, data } = await loadPayables(id, query.outlet)
  const base = `/usaha/${id}/pembelian/pembayaran`
  if (!outlet || !data) {
    return (
      <div className="space-y-6">
        <PageTitle title="Pembayaran Vendor">Pilih outlet.</PageTitle>
        <OutletLinks outlets={outlets} href={o => `${base}?outlet=${o}`} />
      </div>
    )
  }
  const name = new Map(data.vendors.map(v => [v.id, v.name]))
  const owing = data.vendors
    .map(v => {
      const open = data.invoices.filter(i => i.vendor_id === v.id)
      const next = open.flatMap(i => (i.due_date ? [i.due_date] : [])).sort()[0]
      return { ...v, next, count: open.length, due: cents(open.reduce((sum, i) => sum + i.payable - i.paid, 0)) }
    })
    .filter(v => v.count > 0 || v.credit > 0)
  const paths = data.payments.flatMap(p => (p.proof_path ? [p.proof_path] : []))
  const links = paths.length ? (await supabase.storage.from(PURCHASE_BUCKET).createSignedUrls(paths, 600)).data : []
  const url = new Map((links ?? []).map(l => [l.path, l.signedUrl]))

  return (
    <div className="space-y-6">
      <PageTitle title="Pembayaran Vendor">
        {outlet.name}. Hutang dari invoice yang sudah terverifikasi.
      </PageTitle>
      <PurchaseFlow business={id} current="pembayaran" outlet={outlet.id} />
      {owing.length === 0 ? (
        <p className="small text-ink-muted">Tidak ada hutang atau saldo lebih bayar.</p>
      ) : (
        <ul className="divide-y divide-line rounded-md border border-line bg-surface-200">
          {owing.map(v => (
            <li key={v.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
              <span className="min-w-0 flex-1 basis-full sm:basis-0">
                <span className="block font-semibold">{v.name}</span>
                <span className="small text-ink-muted">
                  {v.count} invoice belum lunas
                  {v.next && (v.next < data.today ? <span className="text-error"> · lewat jatuh tempo {formatDay(v.next)}</span> : ` · jatuh tempo ${formatDay(v.next)}`)}
                  {v.credit > 0 && ` · saldo lebih bayar ${rupiah(v.credit)}`}
                </span>
              </span>
              <span className="font-mono">{rupiah(v.due)}</span>
              {canPay && v.credit > 0 && (
                <Link href={`${base}/pengembalian?outlet=${outlet.id}&vendor=${v.id}`} className="btn btn-ghost">
                  Terima Pengembalian
                </Link>
              )}
              {canPay && (
                <Link href={`${base}/baru?outlet=${outlet.id}&vendor=${v.id}`} className="btn btn-primary">
                  Bayar
                  <ChevronRight className="size-4" aria-hidden="true" />
                </Link>
              )}
            </li>
          ))}
        </ul>
      )}
      <section className="space-y-3">
        <h2 className="heading">Riwayat</h2>
        {data.payments.length === 0 ? (
          <p className="small text-ink-muted">Belum ada pembayaran.</p>
        ) : (
          <ul className="divide-y divide-line rounded-md border border-line bg-surface-200">
            {data.payments.map(p => (
              <li key={p.id} className="space-y-2 px-4 py-3">
                <div className="flex flex-wrap items-center gap-3">
                  <span className="min-w-0 flex-1 basis-full sm:basis-0">
                    <span className="block font-semibold">
                      {name.get(p.vendor_id)} <span className="small font-mono font-normal">{p.number ?? 'Pengembalian'}</span>
                    </span>
                    <span className="small text-ink-muted">
                      {formatDay(p.date)} · {p.sources.map(s => `${s.name} ${rupiah(s.amount)}`).join(', ')}
                      {p.invoices && ` · ${p.invoices.join(', ')}`}
                    </span>
                    {p.payee && <span className="small block text-ink-muted">Ke {p.payee}</span>}
                    {p.excess > 0 && <span className="small block text-ink-muted">Lebih bayar {rupiah(p.excess)}</span>}
                    {p.note && <span className="small block text-ink-muted">{p.note}</span>}
                    {p.cancel_reason && <span className="small block text-ink-muted">Alasan batal: {p.cancel_reason}</span>}
                  </span>
                  <span className="font-mono">{rupiah(p.amount)}</span>
                  {p.status === 'cancelled' && <span className="tag">Dibatalkan</span>}
                  {p.proof_path && url.get(p.proof_path) && (
                    <a href={url.get(p.proof_path)!} target="_blank" rel="noreferrer" className="btn btn-ghost tip" data-tip="Lihat Bukti" aria-label="Lihat Bukti">
                      <Paperclip className="size-4" />
                    </a>
                  )}
                </div>
                {canPay && p.status === 'posted' && <CancelEntry business={id} id={p.id} kind={p.kind} />}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}
