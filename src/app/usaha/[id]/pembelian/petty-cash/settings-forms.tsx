'use client'

import { TriangleAlert } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useState, useTransition } from 'react'
import { Select } from '@/components/select'
import type { PettyView } from '@/lib/petty'
import { amountText, parseAmount } from '@/lib/receiving'
import type { PurchaseOutcome } from '../actions'
import { savePettyCategory, savePettySettings, setPettyOpening } from '../petty-actions'

function useSave() {
  const router = useRouter()
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)
  const [busy, start] = useTransition()
  const save = (run: () => Promise<PurchaseOutcome>, done?: () => void) =>
    start(async () => {
      const result = await run()
      setMessage(result.ok ? { ok: true, text: 'Tersimpan.' } : { ok: false, text: result.message })
      if (result.ok) {
        done?.()
        router.refresh()
      }
    })
  const note = message && (
    <p role={message.ok ? 'status' : 'alert'} className={`small flex items-start gap-2 ${message.ok ? 'text-ink-muted' : 'text-error'}`}>
      {!message.ok && <TriangleAlert className="mt-0.5 size-4 shrink-0" />}
      {message.text}
    </p>
  )
  return { save, busy, note, fail: (text: string) => setMessage({ ok: false, text }) }
}

export function FundForm({ business, outlet, fund, noPhotoLimit }: { business: string; outlet: string; fund: PettyView['fund']; noPhotoLimit: number }) {
  const [float, setFloat] = useState(fund ? amountText(fund.float) : '')
  const [limit, setLimit] = useState(fund?.ap_limit != null ? amountText(fund.ap_limit) : '')
  const [free, setFree] = useState(amountText(noPhotoLimit))
  const { save, busy, note, fail } = useSave()

  function submit() {
    const value = parseAmount(float)
    const ap = limit.trim() ? parseAmount(limit) : null
    const photo = parseAmount(free)
    if (!(value > 0)) return fail('Isi modal Petty Cash.')
    if ((ap !== null && !(ap >= 0)) || !(photo >= 0)) return fail('Batas tidak boleh kurang dari nol.')
    save(() => savePettySettings(business, outlet, value, ap, photo))
  }

  return (
    <section className="space-y-4 rounded-md border border-line bg-surface-200 p-4">
      <h2 className="heading">Modal dan Batas</h2>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block">
          Modal Petty Cash (Rp)
          <input className="field" inputMode="decimal" value={float} onChange={e => setFloat(e.target.value)} />
        </label>
        <label className="block">
          Batas AP - PC (Rp)
          <input className="field" inputMode="decimal" value={limit} onChange={e => setLimit(e.target.value)} placeholder={float} />
          <span className="hint">Kosong berarti sama dengan modal.</span>
        </label>
        <label className="block">
          Batas Tanpa Foto Nota (Rp)
          <input className="field" inputMode="decimal" value={free} onChange={e => setFree(e.target.value)} />
          <span className="hint">Berlaku untuk semua outlet.</span>
        </label>
      </div>
      {note}
      <button type="button" className="btn btn-primary" disabled={busy} onClick={submit}>
        {busy ? 'Menyimpan…' : 'Simpan'}
      </button>
    </section>
  )
}

export function OpeningForm({ business, outlet }: { business: string; outlet: string }) {
  const [amount, setAmount] = useState('')
  const { save, busy, note, fail } = useSave()

  function submit() {
    const value = parseAmount(amount)
    if (!(value > 0)) return fail('Isi saldo awal.')
    save(() => setPettyOpening(business, outlet, value))
  }

  return (
    <section className="space-y-4 rounded-md border border-line bg-surface-200 p-4">
      <h2 className="heading">Saldo Awal</h2>
      <p className="small text-ink-muted">Uang petty cash yang sudah ada sekarang, tunai ditambah digital. Hanya sekali, sebelum ada mutasi.</p>
      <label className="block sm:w-64">
        Saldo Awal (Rp)
        <input className="field" inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value)} />
      </label>
      {note}
      <button type="button" className="btn" disabled={busy} onClick={submit}>
        {busy ? 'Menyimpan…' : 'Simpan Saldo Awal'}
      </button>
    </section>
  )
}

function CategoryRow({ business, category, accounts }: { business: string; category: PettyView['categories'][number] | null; accounts: PettyView['expense_accounts'] }) {
  const [name, setName] = useState(category?.name ?? '')
  const [account, setAccount] = useState(category?.account_id ?? '')
  const [active, setActive] = useState(category?.active ?? true)
  const [version, setVersion] = useState(0)
  const { save, busy, note, fail } = useSave()

  function submit() {
    if (!name.trim()) return fail('Isi nama kategori.')
    if (!account) return fail('Pilih akun beban.')
    save(
      () => savePettyCategory(business, category?.id ?? null, name, account, active),
      category
        ? undefined
        : () => {
            setName('')
            setAccount('')
            setVersion(v => v + 1)
          },
    )
  }

  return (
    <li className="space-y-2 py-3">
      <div className="flex flex-wrap items-end gap-3">
        <label className="block w-full sm:w-52">
          {category ? 'Nama' : 'Kategori Baru'}
          <input className="field" value={name} maxLength={60} disabled={category?.other} onChange={e => setName(e.target.value)} />
        </label>
        <div className="min-w-56 flex-1">
          <Select
            key={version}
            label="Akun Beban"
            name={`akun-${category?.id ?? 'baru'}`}
            defaultValue={account}
            placeholder="Pilih Akun"
            options={accounts.map(a => ({ value: a.id, label: a.name }))}
            onChange={setAccount}
          />
        </div>
        {category && !category.other && (
          <label className="flex cursor-pointer items-center gap-2 pb-2">
            <input type="checkbox" className="check" checked={active} onChange={e => setActive(e.target.checked)} />
            Aktif
          </label>
        )}
        <button type="button" className="btn" disabled={busy} onClick={submit}>
          {category ? 'Simpan' : 'Tambah'}
        </button>
      </div>
      {note}
    </li>
  )
}

export function CategoryList({ business, categories, accounts }: { business: string; categories: PettyView['categories']; accounts: PettyView['expense_accounts'] }) {
  return (
    <section className="space-y-2 rounded-md border border-line bg-surface-200 p-4">
      <h2 className="heading">Kategori Pengeluaran</h2>
      <p className="small text-ink-muted">Staf memilih nama kategori; akunnya diatur di sini.</p>
      <ul className="divide-y divide-line">
        {categories.map(c => (
          <CategoryRow key={c.id} business={business} category={c} accounts={accounts} />
        ))}
        <CategoryRow business={business} category={null} accounts={accounts} />
      </ul>
    </section>
  )
}
