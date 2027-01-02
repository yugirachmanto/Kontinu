'use client'

import { useState } from 'react'
import { Select } from '@/components/select'
import { aiProviderName, aiProviders, suggestedModels, usd, type AiProvider } from '@/lib/ai'

const other = 'lainnya'
const prefix: Record<AiProvider, string> = { anthropic: 'claude-', openai: 'gpt-', gemini: 'gemini-' }

/** Penyedia, model, dan harganya: memilih model dari daftar langsung mengisi harga; nama lain lewat "Lainnya". */
export function ModelFields({ provider: initial = 'openai', model, priceIn, priceOut }: { provider?: AiProvider; model?: string; priceIn?: number; priceOut?: number }) {
  const [provider, setProvider] = useState<AiProvider>(initial)
  const listed = suggestedModels.filter(m => m.id.startsWith(prefix[provider]))
  const [choice, setChoice] = useState(() => (!model ? '' : listed.some(m => m.id === model) ? model : other))
  const [custom, setCustom] = useState(model ?? '')
  const [price, setPrice] = useState({ in: priceIn?.toString() ?? '', out: priceOut?.toString() ?? '' })
  const name = choice === other ? custom : choice
  const known = listed.find(m => m.id === name)

  function pick(value: string) {
    setChoice(value)
    const found = suggestedModels.find(m => m.id === value)
    if (found) setPrice({ in: String(found.priceIn), out: String(found.priceOut) })
    else {
      setCustom('')
      setPrice({ in: '', out: '' })
    }
  }

  return (
    <>
      <Select
        label="Penyedia"
        name="provider"
        defaultValue={initial}
        options={aiProviders.map(p => ({ value: p, label: aiProviderName[p] }))}
        onChange={value => {
          setProvider(value as AiProvider)
          setChoice('')
          setCustom('')
          setPrice({ in: '', out: '' })
        }}
      />
      {/* key: daftar model berganti mengikuti penyedia. */}
      <Select
        key={provider}
        label="Model"
        name="model_choice"
        placeholder="Pilih Model"
        defaultValue={choice}
        onChange={pick}
        help={known?.ends ? `Model ini dimatikan penyedianya pada ${known.ends}.` : undefined}
        options={[
          ...listed.map(m => ({
            value: m.id,
            label: m.id,
            hint: `${usd(m.priceIn)} masuk, ${usd(m.priceOut)} keluar${m.ends ? ` · berhenti ${m.ends}` : ''}`,
          })),
          { value: other, label: 'Lainnya', hint: 'Ketik sendiri nama modelnya' },
        ]}
      />
      {choice === other ? (
        <label className="block">
          Nama Model
          <input className="field font-mono" name="model" required maxLength={100} value={custom} onChange={e => setCustom(e.target.value)} autoCapitalize="none" spellCheck={false} />
          <span className="hint">Tulis persis seperti nama model di penyedia.</span>
        </label>
      ) : (
        <input type="hidden" name="model" value={choice} />
      )}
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
