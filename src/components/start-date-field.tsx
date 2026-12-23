/** Tanggal mulai berlaku sebuah perubahan harga. Kosong atau hari ini = langsung berlaku. */
export function StartDateField({ today, hint }: { today: string; hint?: string }) {
  return (
    <label className="block">
      Berlaku Mulai
      <input className="field font-mono" type="date" name="start" defaultValue={today} min={today} required />
      <span className="hint">{hint ?? 'Harga baru dipakai mulai hari bisnis ini. Penjualan sebelumnya tidak berubah.'}</span>
    </label>
  )
}
