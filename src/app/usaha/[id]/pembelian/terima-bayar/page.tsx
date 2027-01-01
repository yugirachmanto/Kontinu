import { Paperclip } from 'lucide-react'
import Link from 'next/link'
import { PageTitle } from '@/components/page-title'
import { directStatusLabel, type DirectRow } from '@/lib/direct'
import { formatDay, rupiah } from '@/lib/purchasing'
import { PURCHASE_BUCKET } from '@/lib/receiving'
import { OutletLinks } from '../outlet-links'
import { DirectButtons } from './buttons'
import { loadDirect } from './load'

/** Riwayat, tinjauan, dan persetujuan Terima dan Bayar satu outlet (butir 24, 61-62). */
export default async function DirectPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ outlet?: string }> }) {
  const { id } = await params
  const { supabase, outlets, outlet, data } = await loadDirect(id, (await searchParams).outlet)
  const base = `/usaha/${id}/pembelian/terima-bayar`
  if (!outlet || !data) {
    return (
      <div className="space-y-6">
        <PageTitle title="Terima dan Bayar">Pilih outlet.</PageTitle>
        <OutletLinks outlets={outlets} href={o => `${base}?outlet=${o}`} />
      </div>
    )
  }
  const paths = [...new Set(data.rows.map(r => r.photo_path))]
  const links = paths.length ? (await supabase.storage.from(PURCHASE_BUCKET).createSignedUrls(paths, 600)).data : []
  const url = new Map((links ?? []).map(l => [l.path, l.signedUrl]))
  // Nomor GR hanya jadi tautan bila GR-nya memang boleh dibaca pengguna ini.
  const receiptIds = data.rows.map(r => r.receipt_id)
  const readable = receiptIds.length ? (await supabase.from('goods_receipts').select('id').in('id', receiptIds)).data : []
  const open = new Set((readable ?? []).map(r => r.id))
  const waiting = data.rows.filter(r => !r.reviewed_by && !r.cancelled)
  const rest = data.rows.filter(r => r.reviewed_by || r.cancelled)
  const limits = [
    data.limit === null ? null : `${rupiah(data.limit)} per pembelian`,
    data.daily_limit === null ? null : `${rupiah(data.daily_limit)} per hari`,
  ].filter(Boolean)

  const list = (title: string, rows: DirectRow[], empty: string) => (
    <section className="space-y-2">
      <h2 className="font-semibold">{title}</h2>
      {rows.length === 0 ? (
        <p className="small text-ink-muted">{empty}</p>
      ) : (
        <ul className="divide-y divide-line rounded-md border border-line bg-surface-200">
          {rows.map(r => (
            <li key={r.id} className="space-y-3 px-4 py-3">
              <div className="flex items-start gap-3">
                <div className="min-w-0 flex-1">
                  <p className="font-semibold">
                    {open.has(r.receipt_id) ? (
                      <Link href={`/usaha/${id}/pembelian/penerimaan/${r.receipt_id}`} className="font-mono text-brand">
                        {r.number}
                      </Link>
                    ) : (
                      <span className="font-mono">{r.number}</span>
                    )}{' '}
                    · {r.vendor}
                  </p>
                  <p className="small text-ink-muted">
                    {formatDay(r.date)} · {r.by ?? '-'} · {r.paid ? `Dibayar dari ${r.source === 'bank' ? 'Bank' : 'Petty Cash'}` : 'Belum Dibayar'}
                  </p>
                  <p className="small">{r.reason}</p>
                  {r.cancelled && <p className="small font-semibold text-error">Dibatalkan</p>}
                  {!r.cancelled && directStatusLabel[r.status] && (
                    <p className={`small font-semibold ${r.status === 'rejected' ? 'text-error' : ''}`}>
                      {directStatusLabel[r.status]}
                      {r.decided_by ? ` oleh ${r.decided_by}` : ''}
                      {r.decision_reason ? `: ${r.decision_reason}` : ''}
                    </p>
                  )}
                  {r.reviewed_by && <p className="small text-ink-muted">Ditinjau {r.reviewed_by}</p>}
                </div>
                <p className="font-mono font-semibold">{rupiah(r.total)}</p>
                {url.get(r.photo_path) && (
                  <a href={url.get(r.photo_path)!} target="_blank" rel="noreferrer" className="btn btn-ghost tip" data-tip="Foto Nota" aria-label="Foto Nota">
                    <Paperclip className="size-4" />
                  </a>
                )}
              </div>
              {!r.cancelled && (
                <DirectButtons
                  business={id}
                  id={r.id}
                  approve={r.status === 'pending' && data.can.approve && (!r.mine || data.can.own)}
                  review={!r.reviewed_by && data.can.review && (!r.mine || data.can.owner)}
                />
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  )

  return (
    <div className="space-y-6">
      <PageTitle title="Terima dan Bayar">{outlet.name}. Belanja mendadak: barang diterima dan pembayarannya dicatat di satu layar.</PageTitle>
      <div className="flex flex-wrap gap-2">
        {data.can.buy && (
          <Link href={`${base}/baru?outlet=${outlet.id}`} className="btn btn-primary">
            Catat Pembelian
          </Link>
        )}
        {data.can.owner && (
          <>
            <Link href={`${base}/laporan`} className="btn">
              Laporan Pengecualian
            </Link>
            <Link href={`${base}/atur?outlet=${outlet.id}`} className="btn btn-ghost">
              Atur Batas
            </Link>
          </>
        )}
      </div>
      <p className="small text-ink-muted">
        {limits.length ? `Batas yang sudah dibayar: ${limits.join(', ')}. Di atasnya menunggu persetujuan.` : 'Belum ada batas nominal.'}
      </p>
      {list('Belum Ditinjau', waiting, 'Tidak ada yang menunggu ditinjau.')}
      {rest.length > 0 && list('Sudah Ditinjau dan Dibatalkan', rest, '')}
    </div>
  )
}
