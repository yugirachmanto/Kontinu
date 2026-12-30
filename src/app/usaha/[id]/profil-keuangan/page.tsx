import { redirect } from 'next/navigation'

/** Halaman lama: Profil Keuangan sudah pindah ke Pengaturan Usaha (tahap O1). */
export default async function OldFinanceProfilePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  redirect(`/usaha/${id}/pengaturan-usaha`)
}
