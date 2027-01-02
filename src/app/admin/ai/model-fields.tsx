'use client'

import { useState } from 'react'
import { suggestedModels, usd } from '@/lib/ai'

/** Model dan harganya: memilih model dari saran langsung mengisi harga; nama lain boleh diketik sendiri. */
export function ModelFields({ model, priceIn, priceOut }: { model?: string; priceIn?: number; priceOut?: number }) {
  const [name, setName] = useState(model ?? '')
  const [price, setPrice] = useState({ in: priceIn?.toString() ?? '', out: priceOut?.toString() ?? '' })
  const known = suggestedModels.find(m => m.id === name.trim())

  function pick(value: string) {
    setName(value)
    const found = suggestedModels.find(m => m.id === value.trim())
    if (found) setPrice({ in: String(found.priceIn), out: String(found.priceOut) })
  }

  return (
    <>
      <label className="block">
        Model
        <input
          className="field font-mono"
          name="model"
          required
          maxLength={100}
          list="model-saran"
          value={name}
          onChange={e => pick(e.target.value)}
          autoCapitalize="none"
          spellCheck={false}
        />
        <span className="hint">
          {known?.ends ? `Model ini dimatikan penyedianya pada ${known.ends}.` : 'Pilih dari daftar, atau tulis persis seperti nama model di penyedia.'}
        </span>
        <datalist id="model-saran">
          {suggestedModels.map(m => (
            <option key={m.id} value={m.id}>
              {`${usd(m.priceIn)} / ${usd(m.priceOut)}${m.ends ? ` · berhenti ${m.ends}` : ''}`}
            </option>
          ))}
        </datalist>
      </label>
      <div className="grid grid-cols-2 gap-3">
        <label className="block">
          Harga Masuk ($)
          <input className="field" name="price_in" required inputMode="decimal" value={price.in} onChange={e => setPrice(p => ({ ...p, in: e.target.value }))} />
        </label>
        <label className="block">
          Harga Keluar ($)
          <input className="field" name="price_out" required inputMode="decimal" value={price.out} onChange={e => setPrice(p => ({ ...p, out: e.target.value }))} />
        </label>
      </div>
      <p className="small text-ink-muted">Per 1 juta token, untuk perkiraan biaya. Harga terisi otomatis dan bisa diubah.</p>
    </>
  )
}
