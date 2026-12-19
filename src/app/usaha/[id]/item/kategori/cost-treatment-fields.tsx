'use client'

import { useState } from 'react'
import { Select, type SelectOption } from '@/components/select'
import { costTreatments, type CostTreatment } from '@/lib/bom'

/**
 * Perlakuan biaya kategori (tahap I2b): Persediaan dengan akun persediaan, atau Langsung Dibebankan
 * dengan akun HPP atau beban. Hanya akun milik perlakuan yang dipilih yang ikut dikirim.
 */
export function CostTreatmentFields(props: {
  treatment: CostTreatment
  inventoryAccount: string
  expenseAccount: string
  inventoryOptions: SelectOption[]
  expenseOptions: SelectOption[]
}) {
  const [treatment, setTreatment] = useState<CostTreatment>(props.treatment)
  return (
    <>
      <fieldset className="space-y-2">
        <legend className="mb-1">Perlakuan Biaya</legend>
        <div className="grid gap-2">
          {costTreatments.map(t => (
            <label
              key={t.value}
              className={`flex cursor-pointer flex-col gap-1 rounded-md border px-3 py-2 ${treatment === t.value ? 'border-brand bg-surface-100' : 'border-line'}`}
            >
              <span className="flex items-center gap-2 font-semibold">
                <input
                  type="radio"
                  name="treatment"
                  value={t.value}
                  checked={treatment === t.value}
                  onChange={() => setTreatment(t.value)}
                  className="check"
                />
                {t.label}
              </span>
              <span className="small text-ink-muted">{t.hint}</span>
            </label>
          ))}
        </div>
      </fieldset>
      {treatment === 'inventory' ? (
        <Select
          key="inventory"
          label="Akun Persediaan"
          name="account"
          defaultValue={props.inventoryAccount}
          options={props.inventoryOptions}
          help="Item di kategori ini dicatat ke akun ini saat stok bertambah atau dipakai."
        />
      ) : (
        <Select
          key="expense"
          label="Akun Beban"
          name="expense_account"
          defaultValue={props.expenseAccount}
          options={props.expenseOptions}
          help="Pembelian item di kategori ini langsung dicatat ke akun ini (tahap Procurement). Turunkan Biaya Tidak Langsung di BoM bila kemasan sudah dibebankan di sini."
        />
      )}
    </>
  )
}
