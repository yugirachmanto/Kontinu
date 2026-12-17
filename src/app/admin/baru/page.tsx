import { ActionForm } from '@/components/action-form'
import { PageTitle } from '@/components/page-title'
import { FinanceProfileFields } from '@/components/finance-profile-fields'
import { Select } from '@/components/select'
import { defaultChannels } from '@/lib/channels'
import { timezoneName, timezones } from '@/lib/outlet'
import { posModeHint, posModeName, posModes } from '@/lib/pos-mode'
import { createBusiness } from '../actions'

export default function AdminPage() {
  return (
    <div className="space-y-6">
      <div>
        <PageTitle title="Usaha Baru">
          Membuat usaha dengan satu outlet, langganan Kontinu POS, dan Bagan Akun bawaan, lalu mengirim undangan ke pemiliknya.
        </PageTitle>
      </div>

      <section className="card">
        <ActionForm action={createBusiness} submit="Buat Usaha dan Undang Pemilik">
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            <label className="block sm:col-span-2 xl:col-span-1">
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
            <Select
              label="Mode POS"
              name="pos_mode"
              defaultValue="full"
              options={posModes.map(m => ({ value: m, label: posModeName[m], hint: posModeHint[m] }))}
            />
            <label className="block">
              Email Pemilik
              <input className="field" type="email" name="owner_email" autoComplete="off" required />
              <span className="hint">Pemilik masuk dengan email ini setelah menerima undangan.</span>
            </label>
          </div>

          <div className="border-t border-line pt-4">
            <h2 className="font-semibold">Profil Keuangan</h2>
            <p className="small mb-4 text-ink-muted">
              Menyiapkan Bagan Akun usaha. Semua isian boleh dilewati; pemilik bisa melengkapinya nanti di Pengaturan, Profil Keuangan.
            </p>
            <FinanceProfileFields
              legalForm="perorangan"
              pkp={false}
              cash={[]}
              channels={defaultChannels.map(c => ({ value: c.logo, name: c.name, logo: c.logo, checked: false }))}
            />
          </div>
        </ActionForm>
      </section>
    </div>
  )
}
