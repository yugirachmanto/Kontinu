import { BomView } from '../bom-view'

/** BoM per pilihan tambahan (tahap I2): tambah atau ganti bahan menu. */
export default async function BomModifierPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<{ pilihan?: string }>
}) {
  const [{ id }, { pilihan }] = await Promise.all([params, searchParams])
  return <BomView business={id} mode="pilihan" open={pilihan} />
}
