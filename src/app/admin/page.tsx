import { ActionForm } from '@/components/action-form'
import { Select } from '@/components/select'
import { timezoneName, timezones } from '@/lib/outlet'
import { createBusiness } from './actions'

export default function AdminPage() {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="title">Usaha Baru</h1>
        <p className="small mt-1 text-ink-muted">
          Membuat usaha dengan satu outlet dan langganan Kontinu POS, lalu mengirim undangan ke pemiliknya.
        </p>
      </div>

      <section className="card max-w-3xl">
        <ActionForm action={createBusiness} submit="Buat Usaha dan Undang Pemilik">
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block sm:col-span-2">
              Nama Usaha
              <input className="field" name="business_name" autoFocus required />
            </label>
            <label className="block">
              Nama Outlet Pertama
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
              <span className="hint">2–8 huruf atau angka, muncul di nomor struk.</span>
            </label>
            <Select
              label="Zona Waktu"
              name="timezone"
              defaultValue="Asia/Jakarta"
              options={timezones.map(tz => ({ value: tz, label: timezoneName[tz] }))}
            />
            <label className="block">
              Email Pemilik
              <input className="field" type="email" name="owner_email" autoComplete="off" required />
              <span className="hint">Pemilik masuk dengan email ini setelah menerima undangan.</span>
            </label>
          </div>
        </ActionForm>
      </section>
    </div>
  )
}
