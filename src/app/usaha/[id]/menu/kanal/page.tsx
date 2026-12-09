import { Pencil, Plus, Tags, Trash2 } from 'lucide-react'
import Link from 'next/link'
import { ActionForm } from '@/components/action-form'
import { ChannelLogo } from '@/components/channel-logo'
import { CancelLink, Confirm, Drawer } from '@/components/overlay'
import { channelRoundingName, channelRoundingSteps } from '@/lib/channels'
import { formatRate } from '@/lib/charges'
import { formatAmount } from '@/lib/menu'
import { requireAnyPermission } from '@/lib/supabase/access'
import { requireUser } from '@/lib/supabase/server'
import { addChannel, deleteChannel, updateChannel } from './actions'

type Search = { panel?: string; kanal?: string; hapus?: string }

interface Channel {
  id: string
  name: string
  logo: string | null
  markup_bps: number
  rounding_step: number
}

export default async function ChannelsPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<Search>
}) {
  const { id } = await params
  const search = await searchParams
  const { supabase } = await requireUser()
  await requireAnyPermission(supabase, id, ['manage_menu'])
  const [channels, links, outlets, prices, canEdit] = await Promise.all([
    supabase.from('sales_channels').select('id, name, logo, markup_bps, rounding_step').eq('business_id', id).order('name'),
    supabase.from('outlet_sales_channels').select('outlet_id, channel_id').eq('business_id', id),
    supabase.from('outlets').select('id, code, name, active').eq('business_id', id).order('code'),
    supabase.from('channel_item_prices').select('channel_id').eq('business_id', id),
    supabase.rpc('can_i', { target_business: id, target_permission: 'manage_menu' }),
  ])
  if (channels.error || links.error || outlets.error || prices.error) throw new Error('Data tidak bisa dimuat')

  // Hanya untuk tampilan; database yang menolak bila tidak berizin.
  const editable = canEdit.data === true
  const base = `/usaha/${id}/menu/kanal`
  const all = channels.data as Channel[]
  const code = new Map(outlets.data.map(o => [o.id, o.code]))
  const activeIn = (channelId: string) => links.data.filter(l => l.channel_id === channelId).map(l => l.outlet_id as string)
  const specialCount = (channelId: string) => prices.data.filter(p => p.channel_id === channelId).length
  const hidden = <input type="hidden" name="business" value={id} />

  const editing = editable ? all.find(c => c.id === search.kanal) : undefined
  const deleting = editable ? all.find(c => c.id === search.hapus) : undefined

  const rule = (c: Channel) => {
    const markup = c.markup_bps ? `Naik ${formatRate(c.markup_bps)}%` : 'Tanpa kenaikan'
    const rounding = c.rounding_step > 1 ? ` · dibulatkan ke atas Rp${formatAmount(c.rounding_step)}` : ''
    return markup + rounding
  }

  const fields = (c?: Channel) => {
    const on = c ? activeIn(c.id) : []
    return (
      <>
        <label className="block">
          Nama Kanal
          <input className="field" name="name" defaultValue={c?.name} maxLength={40} autoFocus={!c} required />
        </label>
        <label className="block">
          Kenaikan Harga
          <div className="relative mt-1 w-40">
            <input
              className="field mt-0 pr-9 font-mono"
              name="markup"
              inputMode="decimal"
              defaultValue={c?.markup_bps ? formatRate(c.markup_bps) : ''}
              placeholder="0"
            />
            <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-ink-muted">%</span>
          </div>
          <span className="hint">Dihitung dari harga outlet, atau harga dasar bila outlet tidak punya harga khusus.</span>
        </label>
        <fieldset>
          <legend className="mb-2">Pembulatan Harga Kanal</legend>
          <div className="grid gap-2 sm:grid-cols-2">
            {channelRoundingSteps.map(step => (
              <label key={step} className="flex h-12 cursor-pointer items-center gap-3 rounded-md border border-line px-3 hover:bg-surface-100 has-[:checked]:border-brand has-[:checked]:bg-surface-100">
                <input type="radio" name="rounding" value={step} defaultChecked={(c?.rounding_step ?? 1) === step} className="check" />
                {channelRoundingName[step]}
              </label>
            ))}
          </div>
          <span className="hint">Harga khusus per menu tidak dibulatkan.</span>
        </fieldset>
        <fieldset>
          <legend className="mb-2">Aktif di Outlet</legend>
          <ul className="divide-y divide-line rounded-md border border-line">
            {outlets.data.map(outlet => (
              <li key={outlet.id}>
                <input type="hidden" name="shown" value={outlet.id} />
                <label className="flex min-h-12 cursor-pointer items-center gap-3 px-3 py-2 hover:bg-surface-100">
                  <input type="checkbox" name="outlet" value={outlet.id} defaultChecked={on.includes(outlet.id)} className="check" />
                  <span className="w-14 font-mono">{outlet.code}</span>
                  <span className="flex-1">{outlet.name}</span>
                  {!outlet.active && <span className="tag">Nonaktif</span>}
                </label>
              </li>
            ))}
          </ul>
          <span className="hint">Kasir di outlet yang dicentang bisa memilih kanal ini untuk pesanan online.</span>
        </fieldset>
      </>
    )
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end gap-4">
        <div className="flex-1">
          <h1 className="title">Kanal Online</h1>
          <p className="small mt-1 text-ink-muted">
            Aplikasi pesan antar dan harganya. Pesanan dari kanal dimasukkan manual oleh kasir dan dicatat dibayar lewat kanal.
          </p>
        </div>
        {editable && (
          <Link href={`${base}?panel=tambah`} scroll={false} className="btn btn-primary">
            <Plus className="size-4" />
            Tambah Kanal
          </Link>
        )}
      </div>

      {!editable && (
        <p className="small rounded-md border border-line bg-surface-200 px-4 py-3 text-ink-muted">
          Anda hanya bisa melihat. Izin ubah menu dan harga diberikan pemilik usaha.
        </p>
      )}

      <div className="rounded-md border border-line bg-surface-200">
        <table className="data-table">
          <thead>
            <tr>
              <th scope="col">Kanal</th>
              <th scope="col">Harga</th>
              <th scope="col">Aktif di Outlet</th>
              <th scope="col" className="w-px">
                <span className="sr-only">Aksi</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {all.map(channel => {
              const on = activeIn(channel.id)
              const special = specialCount(channel.id)
              return (
                <tr key={channel.id}>
                  <td>
                    <span className="flex items-center gap-3">
                      <ChannelLogo logo={channel.logo} name={channel.name} />
                      <span className="font-semibold">{channel.name}</span>
                    </span>
                  </td>
                  <td>
                    {rule(channel)}
                    {special > 0 && <span className="small block text-ink-muted">{special} menu dengan harga khusus</span>}
                  </td>
                  <td>
                    {on.length ? (
                      <span className="flex flex-wrap gap-1">
                        {on.map(o => (
                          <span key={o} className="tag tag-ok font-mono">
                            {code.get(o) ?? '—'}
                          </span>
                        ))}
                      </span>
                    ) : (
                      <span className="tag">Belum Aktif</span>
                    )}
                  </td>
                  <td className="text-right whitespace-nowrap">
                    <Link
                      href={`${base}/${channel.id}`}
                      className="btn btn-ghost btn-icon tip tip-left"
                      aria-label={`Harga khusus ${channel.name}`}
                      data-tip="Harga Khusus"
                    >
                      <Tags className="size-4" />
                    </Link>
                    {editable && (
                      <>
                        <Link
                          href={`${base}?kanal=${channel.id}`}
                          scroll={false}
                          className="btn btn-ghost btn-icon tip tip-left"
                          aria-label={`Ubah kanal ${channel.name}`}
                          data-tip="Ubah Kanal"
                        >
                          <Pencil className="size-4" />
                        </Link>
                        {on.length === 0 && (
                          <Link
                            href={`${base}?hapus=${channel.id}`}
                            scroll={false}
                            className="btn btn-ghost btn-icon tip tip-left text-error"
                            aria-label={`Hapus kanal ${channel.name}`}
                            data-tip="Hapus Kanal"
                          >
                            <Trash2 className="size-4" />
                          </Link>
                        )}
                      </>
                    )}
                  </td>
                </tr>
              )
            })}
            {all.length === 0 && (
              <tr>
                <td colSpan={4} className="small py-6 text-center text-ink-muted">
                  Belum ada kanal online.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {editable && search.panel === 'tambah' && (
        <Drawer title="Tambah Kanal" closeHref={base}>
          <ActionForm action={addChannel} submit="Tambah Kanal" extra={<CancelLink href={base} />}>
            {hidden}
            {fields()}
          </ActionForm>
        </Drawer>
      )}

      {editing && (
        <Drawer title={`Ubah ${editing.name}`} closeHref={base}>
          <ActionForm action={updateChannel} submit="Simpan Perubahan" extra={<CancelLink href={base} />}>
            {hidden}
            <input type="hidden" name="channel" value={editing.id} />
            {fields(editing)}
          </ActionForm>
        </Drawer>
      )}

      {deleting && (
        <Confirm title={`Hapus ${deleting.name}?`} closeHref={base}>
          <p className="text-ink-muted">
            Kanal ini dan {specialCount(deleting.id)} harga khususnya akan hilang. Kanal ini tidak aktif di outlet mana pun.
          </p>
          <ActionForm action={deleteChannel} submit={`Hapus ${deleting.name}`} variant="danger-solid" extra={<CancelLink href={base} />}>
            {hidden}
            <input type="hidden" name="channel" value={deleting.id} />
          </ActionForm>
        </Confirm>
      )}
    </div>
  )
}
