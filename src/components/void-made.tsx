/** Porsi yang di-void sudah dibuat atau belum: yang sudah dibuat tetap memakai bahan (Waste). */
export function VoidMade({ value, onChange }: { value: boolean | null; onChange: (made: boolean) => void }) {
  return (
    <fieldset>
      <legend className="mb-2">Sudah Dibuat?</legend>
      <div className="grid grid-cols-2 gap-2">
        {([true, false] as const).map(made => (
          <button
            key={String(made)}
            type="button"
            aria-pressed={value === made}
            className={`btn ${value === made ? 'btn-primary' : ''}`}
            onClick={() => onChange(made)}
          >
            {made ? 'Sudah Dibuat' : 'Belum Dibuat'}
          </button>
        ))}
      </div>
      <p className="hint">Yang sudah dibuat dicatat sebagai Waste. Yang belum dibuat tidak mengurangi stok.</p>
    </fieldset>
  )
}
