import { Pencil, Plus, Trash2 } from 'lucide-react'
import Link from 'next/link'
import { ActionForm } from '@/components/action-form'
import { CancelLink, Confirm, Drawer } from '@/components/overlay'
import { PageTitle } from '@/components/page-title'
import { Select } from '@/components/select'
import { aiProviderName, aiProviders, usd, type AiProvider } from '@/lib/ai'
import { requireUser } from '@/lib/supabase/server'
import { deleteAiKey, saveAiKey, setAiRole } from './actions'
import { ModelFields } from './model-fields'

interface Connection {
  id: string
  provider: AiProvider
  label: string
  model: string
  price_in: number
  price_out: number
  last4: string
  role: 'primary' | 'backup' | null
}

const roleName = { primary: 'Model Utama', backup: 'Cadangan' }
const here = '/admin/ai'

/** Sambungan AI milik Kontinu, dipakai untuk membaca invoice. Hanya super admin (dijaga layout dan database). */
export default async function AiKeysPage({ searchParams }: { searchParams: Promise<{ tambah?: string; ubah?: string; hapus?: string }> }) {
  const search = await searchParams
  const { supabase } = await requireUser()
  const { data, error } = await supabase.rpc('admin_ai_keys')
  if (error) throw new Error('Daftar API key tidak bisa dimuat')
  const list = (data ?? []) as Connection[]
  const editing = list.find(c => c.id === search.ubah)
  const removing = list.find(c => c.id === search.hapus)

  return (
    <div className="max-w-3xl space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <PageTitle title="API Key">Sambungan AI milik Kontinu untuk membaca invoice. Key disimpan terenkripsi dan tidak bisa dilihat lagi.</PageTitle>
        <Link href={`${here}?tambah=1`} scroll={false} className="btn btn-primary">
          <Plus className="size-4" aria-hidden="true" />
          Tambah API Key
        </Link>
      </div>

      {list.length === 0 ? (
        <div className="rounded-lg border border-line bg-surface-200 px-4 py-8 text-center">
          <p className="font-semibold">Belum ada API key</p>
          <p className="small mt-1 text-ink-muted">Tambahkan key dari Claude, OpenAI, atau Gemini.</p>
        </div>
      ) : (
        <>
          {!list.some(c => c.role === 'primary') && <p className="small text-ink-muted">Belum ada model utama. Pilih salah satu dengan “Jadikan Utama”.</p>}
          <ul className="divide-y divide-line rounded-lg border border-line bg-surface-200">
            {list.map(c => (
              <li key={c.id} className="space-y-2 px-4 py-3">
                <div className="flex items-start gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold">
                      {c.label} {c.role && <span className={c.role === 'primary' ? 'tag tag-ok' : 'tag tag-warn'}>{roleName[c.role]}</span>}
                    </p>
                    <p className="small text-ink-muted">
                      {aiProviderName[c.provider]} · <span className="font-mono">{c.model}</span>
                    </p>
                    <p className="small text-ink-muted">
                      Key <span className="font-mono">••••{c.last4}</span> · {usd(c.price_in)} masuk, {usd(c.price_out)} keluar per 1 juta token
                    </p>
                  </div>
                  <Link href={`${here}?ubah=${c.id}`} scroll={false} className="btn btn-icon tip" aria-label={`Ubah ${c.label}`} data-tip="Ubah">
                    <Pencil className="size-4" aria-hidden="true" />
                  </Link>
                  <Link href={`${here}?hapus=${c.id}`} scroll={false} className="btn btn-icon tip" aria-label={`Hapus ${c.label}`} data-tip="Hapus">
                    <Trash2 className="size-4" aria-hidden="true" />
                  </Link>
                </div>
                <div className="flex flex-wrap gap-2">
                  {(['primary', 'backup'] as const).map(role => (
                    <ActionForm key={role} action={setAiRole} variant="secondary" submit={c.role === role ? `Lepas ${roleName[role]}` : role === 'primary' ? 'Jadikan Utama' : 'Jadikan Cadangan'}>
                      <input type="hidden" name="target" value={c.id} />
                      <input type="hidden" name="role" value={c.role === role ? '' : role} />
                    </ActionForm>
                  ))}
                </div>
              </li>
            ))}
          </ul>
        </>
      )}

      {(search.tambah || editing) && (
        <Drawer title={editing ? `Ubah ${editing.label}` : 'Tambah API Key'} closeHref={here}>
          <ActionForm action={saveAiKey} submit="Simpan" extra={<CancelLink href={here} />}>
            <input type="hidden" name="target" value={editing?.id ?? ''} />
            <Select
              label="Penyedia"
              name="provider"
              defaultValue={editing?.provider ?? 'openai'}
              options={aiProviders.map(p => ({ value: p, label: aiProviderName[p] }))}
            />
            <label className="block">
              Nama Sambungan
              <input className="field" name="label" required maxLength={60} defaultValue={editing?.label} placeholder="OpenAI Hemat" />
            </label>
            <ModelFields model={editing?.model} priceIn={editing?.price_in} priceOut={editing?.price_out} />
            <label className="block">
              API Key
              <input className="field font-mono" name="api_key" type="password" autoComplete="off" required={!editing} />
              <span className="hint">
                {editing ? `Kosongkan untuk tetap memakai key ••••${editing.last4}.` : 'Tempel dari halaman penyedia.'}
              </span>
            </label>
          </ActionForm>
        </Drawer>
      )}

      {removing && (
        <Confirm title={`Hapus ${removing.label}?`} closeHref={here}>
          <p className="text-ink-muted">
            Key ••••{removing.last4} dihapus dari Kontinu dan tidak bisa dikembalikan. Key di akun penyedia tidak ikut dicabut.
          </p>
          <ActionForm action={deleteAiKey} submit="Hapus" variant="danger-solid" extra={<CancelLink href={here} />}>
            <input type="hidden" name="target" value={removing.id} />
          </ActionForm>
        </Confirm>
      )}
    </div>
  )
}
