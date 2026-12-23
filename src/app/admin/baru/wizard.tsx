'use client'

import { Check } from 'lucide-react'
import { useActionState, useRef, useState } from 'react'
import { FinanceProfileFields } from '@/components/finance-profile-fields'
import { Select } from '@/components/select'
import { defaultChannels } from '@/lib/channels'
import { idle, type FormState } from '@/lib/form'
import { timezoneName, timezones, type Timezone } from '@/lib/outlet'
import { posModeHint, posModeName, posModes, type PosMode } from '@/lib/pos-mode'
import { productGroup, productName, products, type Product } from '@/lib/products'

const steps = ['Usaha dan Pemilik', 'Outlet Pertama', 'Produk yang Dibeli', 'Profil Keuangan', 'Tinjau dan Kirim'] as const
const lastStep = steps.length - 1
const REVIEW = lastStep

interface Summary {
  business: string
  email: string
  outlet: string
  code: string
  timezone: string
  mode: string
  products: string[]
  profile: string
}

const legalFormLabel: Record<string, string> = { perorangan: 'Perorangan', cv: 'CV', pt: 'PT' }

/** Pendaftaran usaha 5 langkah. Semua isian tetap ada di satu form (langkah lain hanya disembunyikan), dikirim sekali di langkah terakhir. */
export function RegistrationWizard({ action }: { action: (state: FormState, data: FormData) => Promise<FormState> }) {
  const [state, formAction, pending] = useActionState(action, idle)
  const [step, setStep] = useState(0)
  const [summary, setSummary] = useState<Summary | null>(null)
  const formRef = useRef<HTMLFormElement>(null)
  const panels = useRef<(HTMLElement | null)[]>([])

  /** Periksa isian langkah ini dengan validasi bawaan browser sebelum pindah. */
  const valid = () => {
    const fields = panels.current[step]?.querySelectorAll<HTMLInputElement>('input, select, textarea') ?? []
    for (const field of fields) if (!field.reportValidity()) return false
    return true
  }

  const readSummary = (): Summary => {
    const data = new FormData(formRef.current!)
    const get = (name: string) => String(data.get(name) ?? '').trim()
    const form = get('legal_form')
    return {
      business: get('business_name'),
      email: get('owner_email'),
      outlet: get('outlet_name'),
      code: get('outlet_code').toUpperCase(),
      timezone: timezoneName[get('timezone') as Timezone] ?? get('timezone'),
      mode: posModeName[get('pos_mode') as PosMode] ?? get('pos_mode'),
      products: data.getAll('product').map(v => productName[String(v) as Product] ?? String(v)),
      profile: `${legalFormLabel[form] ?? form}${data.get('pkp') ? ', PKP' : ''}, ${data.getAll('cash_kind').length} rekening`,
    }
  }

  const go = (to: number) => {
    if (to > step && !valid()) return
    if (to === REVIEW) setSummary(readSummary())
    setStep(to)
  }

  const panel = (index: number) => ({
    ref: (el: HTMLElement | null) => {
      panels.current[index] = el
    },
    hidden: step !== index,
  })

  return (
    <form
      ref={formRef}
      action={formAction}
      className="space-y-6"
      onKeyDown={e => e.key === 'Enter' && step !== REVIEW && (e.target as HTMLElement).tagName === 'INPUT' && e.preventDefault()}
    >
      <ol className="flex flex-wrap gap-x-4 gap-y-2" aria-label="Langkah pendaftaran">
        {steps.map((name, i) => (
          <li
            key={name}
            aria-current={i === step ? 'step' : undefined}
            className={`flex items-center gap-2 small ${i === step ? 'font-semibold text-ink' : 'text-ink-muted'}`}
          >
            <span
              className={`flex size-5 items-center justify-center rounded-full border text-xs ${i < step ? 'border-brand bg-brand text-white' : 'border-line'}`}
            >
              {i < step ? <Check className="size-3" aria-hidden="true" /> : i + 1}
            </span>
            {name}
          </li>
        ))}
      </ol>

      <section {...panel(0)} className="card space-y-4">
        <h2 className="heading">Usaha dan Pemilik</h2>
        <label className="block">
          Nama Usaha
          <input className="field" name="business_name" autoFocus required />
        </label>
        <label className="block">
          Email Pemilik
          <input className="field" type="email" name="owner_email" autoComplete="off" required />
          <span className="hint">Pemilik masuk dengan email ini setelah menerima undangan.</span>
        </label>
      </section>

      <section {...panel(1)} className="card space-y-4">
        <h2 className="heading">Outlet Pertama</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block">
            Nama Outlet
            <input className="field" name="outlet_name" required />
          </label>
          <label className="block">
            Kode Outlet
            <input
              className="field font-mono uppercase"
              name="outlet_code"
              pattern="[A-Za-z0-9]{2,8}"
              maxLength={8}
              autoCapitalize="characters"
              required
            />
            <span className="hint">2–8 huruf atau angka, muncul di nomor struk. Tidak bisa diubah nanti.</span>
          </label>
          <Select
            label="Zona Waktu"
            name="timezone"
            defaultValue="Asia/Jakarta"
            options={timezones.map(tz => ({ value: tz, label: timezoneName[tz] }))}
          />
          <Select
            label="Mode POS"
            name="pos_mode"
            defaultValue="full"
            options={posModes.map(m => ({ value: m, label: posModeName[m], hint: posModeHint[m] }))}
          />
        </div>
        <p className="small text-ink-muted">Outlet berikutnya hanya ditambahkan oleh Kontinu; pemilik memintanya lewat kami.</p>
      </section>

      <section {...panel(2)} className="card space-y-4">
        <h2 className="heading">Produk yang Dibeli</h2>
        <p className="small text-ink-muted">Produk lain bisa ditambahkan atau dinonaktifkan nanti di Daftar Usaha.</p>
        <div className="grid gap-2 sm:grid-cols-2">
          {products.map(p => (
            <label
              key={p}
              className={`flex gap-3 rounded-md border border-line px-3 py-2 has-[:checked]:border-brand ${p === 'pos' ? '' : 'cursor-pointer hover:bg-surface-100'}`}
            >
              <input type="checkbox" name="product" value={p} className="check mt-1" defaultChecked={p === 'pos'} disabled={p === 'pos'} />
              <span>
                <span className="font-semibold">{productName[p]}</span>
                <span className="small block text-ink-muted">{productGroup[p]}</span>
              </span>
            </label>
          ))}
        </div>
        <input type="hidden" name="product" value="pos" />
      </section>

      <section {...panel(3)} className="card space-y-4">
        <div>
          <h2 className="heading">Profil Keuangan</h2>
          <p className="small text-ink-muted">Menyiapkan Bagan Akun usaha. Boleh dilewati; pemilik bisa melengkapinya nanti di Pengaturan Usaha.</p>
        </div>
        <FinanceProfileFields
          legalForm="perorangan"
          pkp={false}
          cash={[]}
          channels={defaultChannels.map(c => ({ value: c.logo, name: c.name, logo: c.logo, checked: false }))}
        />
      </section>

      <section {...panel(REVIEW)} className="card space-y-4">
        <h2 className="heading">Tinjau dan Kirim</h2>
        {summary && (
          <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-[10rem_1fr]">
            {(
              [
                ['Nama Usaha', summary.business],
                ['Email Pemilik', summary.email],
                ['Outlet Pertama', `${summary.outlet} (${summary.code})`],
                ['Zona Waktu', summary.timezone],
                ['Mode POS', summary.mode],
                ['Produk', summary.products.join(', ')],
                ['Profil Keuangan', summary.profile],
              ] as const
            ).map(([label, value]) => (
              <div key={label} className="contents">
                <dt className="text-ink-muted">{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
        )}
        <p className="small text-ink-muted">Kirim membuat usaha dan outlet, lalu mengirim email undangan ke pemilik.</p>
      </section>

      {state.message && (
        <p role="status" className={state.ok ? 'small text-brand-strong' : 'small text-error'}>
          {state.message}
        </p>
      )}

      <div className="flex flex-wrap justify-end gap-2">
        {step > 0 && !state.ok && (
          <button type="button" className="btn" onClick={() => go(step - 1)} disabled={pending}>
            Kembali
          </button>
        )}
        {step < REVIEW && (
          <button type="button" className="btn btn-primary" onClick={() => go(step + 1)}>
            Lanjut
          </button>
        )}
        {step === REVIEW && !state.ok && (
          <button type="submit" className="btn btn-primary" disabled={pending}>
            {pending ? 'Memproses…' : 'Buat Usaha dan Kirim Undangan'}
          </button>
        )}
      </div>
    </form>
  )
}
