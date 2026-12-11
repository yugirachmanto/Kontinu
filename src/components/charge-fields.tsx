'use client'

import { useState, type ReactNode } from 'react'
import { calculateTotals } from '@/domain/bill'
import { roundToStep } from '@/domain/money'
import {
  cashRoundingName,
  cashRoundingSteps,
  formatRate,
  parseRate,
  serviceTreatmentName,
  taxTypeName,
  toChargeSettings,
  type ChargeRow,
  type ServiceTreatment,
  type TaxType,
} from '@/lib/charges'
import { formatAmount, formatRupiah } from '@/lib/menu'

/** Contoh pesanan di pratinjau; cukup satu angka yang mudah dibayangkan. */
const sample = 100_000

function Toggle({ name, label, hint, checked, onChange }: {
  name: string
  label: string
  hint?: string
  checked: boolean
  onChange: (value: boolean) => void
}) {
  return (
    <label className="flex min-h-12 cursor-pointer items-center justify-between gap-4 py-2">
      <span>
        {label}
        {hint && <span className="small block text-ink-muted">{hint}</span>}
      </span>
      <input
        type="checkbox"
        role="switch"
        name={name}
        checked={checked}
        onChange={event => onChange(event.target.checked)}
        className="switch"
      />
    </label>
  )
}

function RateField({ name, label, value, onChange }: { name: string; label: string; value: string; onChange: (v: string) => void }) {
  return (
    <label className="block py-2">
      {label}
      <div className="relative mt-1 w-40">
        <input
          className="field mt-0 pr-9 font-mono"
          name={name}
          inputMode="decimal"
          value={value}
          onChange={event => onChange(event.target.value)}
          placeholder="10"
        />
        <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-ink-muted">%</span>
      </div>
    </label>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="rounded-md border border-line bg-surface-200">
      <h2 className="heading border-b border-line px-4 py-3">{title}</h2>
      <div className="divide-y divide-line px-4">{children}</div>
    </section>
  )
}

function Row({ label, value, strong, muted }: { label: string; value: string; strong?: boolean; muted?: boolean }) {
  return (
    <div className={`flex justify-between gap-4 py-1 ${strong ? 'font-semibold' : ''} ${muted ? 'text-ink-muted' : ''}`}>
      <dt>{label}</dt>
      <dd className="font-mono">{value}</dd>
    </div>
  )
}

/** Isian pajak, service, dan pembulatan tunai, dengan contoh hitungan yang ikut berubah. */
export function ChargeFields({
  initial,
  openingCash,
  discountFreeBps,
  serviceTreatment,
}: {
  initial: ChargeRow
  openingCash: number
  discountFreeBps: number
  /** Berlaku untuk seluruh usaha, bukan hanya outlet ini. */
  serviceTreatment: ServiceTreatment
}) {
  const [taxOn, setTaxOn] = useState(initial.tax_enabled)
  const [taxType, setTaxType] = useState<TaxType>(initial.tax_type ?? 'pb1')
  const [taxRate, setTaxRate] = useState(initial.tax_bps ? formatRate(initial.tax_bps) : '')
  const [taxIncluded, setTaxIncluded] = useState(initial.tax_included)
  const [serviceOn, setServiceOn] = useState(initial.service_enabled)
  const [serviceRate, setServiceRate] = useState(initial.service_bps ? formatRate(initial.service_bps) : '')
  const [serviceIncluded, setServiceIncluded] = useState(initial.service_included)
  const [serviceTaxable, setServiceTaxable] = useState(initial.service_taxable)
  const [step, setStep] = useState(initial.cash_rounding_step)

  const taxBps = parseRate(taxRate)
  const serviceBps = parseRate(serviceRate)
  const valid = (!taxOn || (taxBps ?? 0) > 0) && (!serviceOn || (serviceBps ?? 0) > 0)
  const totals = valid
    ? calculateTotals(
        [{ id: 'contoh', qty: 1, unitPrice: sample }],
        toChargeSettings({
          tax_enabled: taxOn,
          tax_bps: taxBps ?? 0,
          tax_included: taxIncluded,
          service_enabled: serviceOn,
          service_bps: serviceBps ?? 0,
          service_included: serviceIncluded,
          service_taxable: serviceTaxable,
          cash_rounding_step: step,
        }),
      )
    : null
  const cash = totals ? roundToStep(totals.total, step, 'down') : 0
  const included = [taxOn && taxIncluded && 'pajak', serviceOn && serviceIncluded && 'service'].filter(Boolean)

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px] lg:items-start">
      <div className="space-y-6">
        <Section title={`Pajak (${taxTypeName[taxType]})`}>
          <Toggle name="tax_enabled" label="Kenakan Pajak" checked={taxOn} onChange={setTaxOn} />
          <div hidden={!taxOn}>
            <fieldset className="py-2">
              <legend className="mb-2">Jenis Pajak</legend>
              <div className="grid gap-2 sm:grid-cols-2">
                {(Object.keys(taxTypeName) as TaxType[]).map(value => (
                  <label
                    key={value}
                    className={`flex h-12 cursor-pointer items-center gap-3 rounded-md border px-3 ${
                      taxType === value ? 'border-brand bg-surface-100' : 'border-line hover:bg-surface-100'
                    }`}
                  >
                    <input
                      type="radio"
                      name="tax_type"
                      value={value}
                      checked={taxType === value}
                      onChange={() => setTaxType(value)}
                      className="check"
                    />
                    {value === 'pb1' ? 'PB1 (Pajak Restoran)' : 'PPN'}
                  </label>
                ))}
              </div>
              <span className="hint">Dicatat terpisah di setiap tagihan, supaya jurnal pajaknya masuk ke akun yang benar.</span>
            </fieldset>
            <RateField name="tax_rate" label="Tarif Pajak" value={taxRate} onChange={setTaxRate} />
            <Toggle
              name="tax_included"
              label="Harga Menu Sudah Termasuk Pajak"
              hint="Pajak dihitung dari dalam harga; total yang dibayar tidak bertambah."
              checked={taxIncluded}
              onChange={setTaxIncluded}
            />
          </div>
        </Section>

        <Section title="Service Charge">
          <Toggle name="service_enabled" label="Kenakan Service Charge" checked={serviceOn} onChange={setServiceOn} />
          <div hidden={!serviceOn}>
            <RateField name="service_rate" label="Tarif Service" value={serviceRate} onChange={setServiceRate} />
            <Toggle
              name="service_included"
              label="Harga Menu Sudah Termasuk Service"
              checked={serviceIncluded}
              onChange={setServiceIncluded}
            />
            <Toggle
              name="service_taxable"
              label="Service Ikut Dikenai Pajak"
              hint="Umumnya PB1 dihitung dari harga ditambah service. Hanya berlaku bila pajak aktif."
              checked={serviceTaxable}
              onChange={setServiceTaxable}
            />
          </div>
          <fieldset className="py-3">
            <legend className="mb-2">Service Dicatat Sebagai</legend>
            <div className="grid gap-2 sm:grid-cols-2">
              {(Object.keys(serviceTreatmentName) as ServiceTreatment[]).map(value => (
                <label
                  key={value}
                  className="flex h-12 cursor-pointer items-center gap-3 rounded-md border border-line px-3 hover:bg-surface-100 has-[:checked]:border-brand has-[:checked]:bg-surface-100"
                >
                  <input type="radio" name="service_treatment" value={value} defaultChecked={serviceTreatment === value} className="check" />
                  {serviceTreatmentName[value]}
                </label>
              ))}
            </div>
            <span className="hint">
              Titipan: service dibagikan ke karyawan, jadi dicatat sebagai utang. Pendapatan: service milik usaha. Berlaku untuk semua outlet.
            </span>
          </fieldset>
          <p className="small py-3 text-ink-muted">Jenis pesanan yang tidak kena service, misalnya bawa pulang, diatur di Jenis Pesanan.</p>
        </Section>

        <Section title="Pembulatan Tunai">
          <fieldset className="py-3">
            <legend className="small mb-3 text-ink-muted">
              Total di struk tidak dibulatkan. Hanya saat dibayar tunai, tagihan dibulatkan ke bawah dan selisihnya dicatat
              terpisah. QRIS, transfer, dan kartu dibayar persis.
            </legend>
            <div className="grid gap-2 sm:grid-cols-2">
              {cashRoundingSteps.map(value => (
                <label
                  key={value}
                  className={`flex h-12 cursor-pointer items-center gap-3 rounded-md border px-3 ${
                    step === value ? 'border-brand bg-surface-100' : 'border-line hover:bg-surface-100'
                  }`}
                >
                  <input
                    type="radio"
                    name="cash_rounding_step"
                    value={value}
                    checked={step === value}
                    onChange={() => setStep(value)}
                    className="check"
                  />
                  {cashRoundingName[value]}
                </label>
              ))}
            </div>
          </fieldset>
        </Section>

        <Section title="Diskon">
          <label className="block py-3">
            Batas Diskon Tanpa Persetujuan
            <div className="relative mt-1 w-40">
              <input
                className="field mt-0 pr-9 font-mono"
                name="discount_free_rate"
                inputMode="decimal"
                defaultValue={formatRate(discountFreeBps)}
                placeholder="0"
              />
              <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-ink-muted">%</span>
            </div>
            <span className="hint">
              Diskon sampai persen ini boleh diberikan kasir mana pun. Di atasnya perlu izin Beri Diskon atau PIN penyetuju. 0 berarti
              setiap diskon perlu persetujuan. Compliment selalu perlu persetujuan.
            </span>
          </label>
        </Section>

        <Section title="Laci Kas">
          <label className="block py-3">
            Modal Awal Bawaan
            <div className="relative mt-1 w-48">
              <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-ink-muted">Rp</span>
              <input
                className="field mt-0 pl-10 font-mono"
                name="opening_cash"
                inputMode="numeric"
                defaultValue={formatAmount(openingCash)}
                placeholder="0"
              />
            </div>
            <span className="hint">Terisi otomatis saat kasir membuka shift; kasir boleh mengubah sesuai uang di laci.</span>
          </label>
        </Section>
      </div>

      <aside aria-labelledby="contoh-hitungan" className="rounded-md border border-line bg-surface-200 p-4 lg:sticky lg:top-20">
        <h2 id="contoh-hitungan" className="heading">
          Contoh Hitungan
        </h2>
        <p className="small mt-1 text-ink-muted">Pesanan dengan harga menu {formatRupiah(sample)}.</p>
        {totals ? (
          <dl className="mt-4 space-y-1">
            <Row label="Harga Menu" value={formatRupiah(sample)} />
            {included.length > 0 && (
              <Row label={`Sebelum ${included.join(' & ')}`} value={formatRupiah(totals.net)} muted />
            )}
            {serviceOn && <Row label={`Service ${serviceRate}%`} value={formatRupiah(totals.service)} />}
            {taxOn && <Row label={`${taxTypeName[taxType]} ${taxRate}%`} value={formatRupiah(totals.tax)} />}
            <div className="my-2 border-t border-line" />
            <Row label="Total di Struk" value={formatRupiah(totals.total)} strong />
            <Row label="Dibayar Tunai" value={formatRupiah(cash)} />
            {cash !== totals.total && <Row label="Pembulatan Tunai" value={`−${formatRupiah(totals.total - cash)}`} muted />}
          </dl>
        ) : (
          <p className="small mt-4 text-error">Isi tarif yang aktif dengan angka lebih dari 0 untuk melihat contoh.</p>
        )}
      </aside>
    </div>
  )
}
