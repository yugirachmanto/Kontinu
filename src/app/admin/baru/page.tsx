import { PageTitle } from '@/components/page-title'
import { registerBusiness } from '../actions'
import { RegistrationWizard } from './wizard'

export default function NewBusinessPage() {
  return (
    <div className="max-w-3xl space-y-6">
      <PageTitle title="Usaha Baru">
        Mendaftarkan usaha dalam lima langkah: usaha dan pemilik, outlet pertama, produk, profil keuangan, lalu undangan untuk pemilik.
      </PageTitle>
      <RegistrationWizard action={registerBusiness} />
    </div>
  )
}
