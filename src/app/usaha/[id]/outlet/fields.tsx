import { Select } from '@/components/select'
import { defaultCutoffMinutes, formatCutoff, timezoneName, timezones, type Timezone } from '@/lib/outlet'

interface Props {
  name?: string
  timezone?: Timezone
  cutoffMinutes?: number
}

/** Isian yang sama untuk tambah dan ubah outlet. Kode tidak ada di sini karena tidak bisa diubah. */
export function OutletFields({ name = '', timezone = 'Asia/Jakarta', cutoffMinutes = defaultCutoffMinutes }: Props) {
  return (
    <>
      <label className="block">
        Nama Outlet
        <input className="field" name="name" defaultValue={name} required />
      </label>
      <Select
        label="Zona Waktu"
        name="timezone"
        defaultValue={timezone}
        options={timezones.map(tz => ({ value: tz, label: timezoneName[tz] }))}
      />
      <label className="block">
        Jam Ganti Hari Bisnis
        <input className="field font-mono" type="time" name="cutoff" defaultValue={formatCutoff(cutoffMinutes)} required />
        <span className="hint">Tanggal hari bisnis ditetapkan saat shift pertama dibuka, lalu berlaku sampai hari ditutup. Shift yang dibuka sebelum jam ini masuk tanggal sebelumnya. Bawaan 04:00, supaya Settlement lewat tengah malam tetap masuk hari yang sama.</span>
      </label>
    </>
  )
}
