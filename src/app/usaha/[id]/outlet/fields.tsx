import { formatCutoff, timezoneName, timezones, type Timezone } from '@/lib/outlet'

interface Props {
  name?: string
  timezone?: Timezone
  cutoffMinutes?: number
}

/** Isian yang sama untuk tambah dan ubah outlet. Kode tidak ada di sini karena tidak bisa diubah. */
export function OutletFields({ name = '', timezone = 'Asia/Jakarta', cutoffMinutes = 0 }: Props) {
  return (
    <>
      <label className="block">
        Nama outlet
        <input className="field" name="name" defaultValue={name} required />
      </label>
      <label className="block">
        Zona waktu
        <select className="field" name="timezone" defaultValue={timezone}>
          {timezones.map(tz => (
            <option key={tz} value={tz}>
              {timezoneName[tz]}
            </option>
          ))}
        </select>
      </label>
      <label className="block">
        Jam ganti hari bisnis
        <input className="field" type="time" name="cutoff" defaultValue={formatCutoff(cutoffMinutes)} required />
        <span className="text-ink-muted">Penjualan sebelum jam ini masuk ke hari sebelumnya. Biasanya 00:00.</span>
      </label>
    </>
  )
}
