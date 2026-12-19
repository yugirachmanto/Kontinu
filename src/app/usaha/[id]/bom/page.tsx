import { BomView } from './bom-view'

/** BoM per menu (tahap I2). */
export default async function BomPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ menu?: string }> }) {
  const [{ id }, { menu }] = await Promise.all([params, searchParams])
  return <BomView business={id} mode="menu" open={menu} />
}
