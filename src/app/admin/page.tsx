import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ActionForm } from '@/components/action-form'
import { requireUser } from '@/lib/supabase/server'
import { createBusiness } from './actions'

export default async function AdminPage() {
  const { supabase } = await requireUser()
  const { data: isAdmin } = await supabase.rpc('am_i_platform_admin')
  if (isAdmin !== true) notFound()

  return (
    <main className="page space-y-4">
      <Link href="/" className="btn">
        Kembali
      </Link>
      <h1 className="text-2xl font-bold">Usaha baru</h1>
      <div className="card">
        <ActionForm action={createBusiness} submit="Buat usaha dan undang pemilik">
          <label className="block">
            Nama usaha
            <input className="field" name="business_name" required />
          </label>
          <label className="block">
            Nama outlet pertama
            <input className="field" name="outlet_name" required />
          </label>
          <label className="block">
            Kode outlet (2–8 huruf atau angka)
            <input className="field font-mono" name="outlet_code" pattern="[A-Za-z0-9]{2,8}" required />
          </label>
          <label className="block">
            Zona waktu
            <select className="field" name="timezone" defaultValue="Asia/Jakarta">
              <option value="Asia/Jakarta">WIB</option>
              <option value="Asia/Makassar">WITA</option>
              <option value="Asia/Jayapura">WIT</option>
            </select>
          </label>
          <label className="block">
            Email pemilik
            <input className="field" type="email" name="owner_email" required />
          </label>
        </ActionForm>
      </div>
    </main>
  )
}
