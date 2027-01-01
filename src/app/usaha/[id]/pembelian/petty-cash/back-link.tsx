import { ArrowLeft } from 'lucide-react'
import Link from 'next/link'

export function BackLink({ business, outlet }: { business: string; outlet: string }) {
  return (
    <Link href={`/usaha/${business}/pembelian/petty-cash?outlet=${outlet}`} className="small inline-flex items-center gap-1 font-semibold text-brand">
      <ArrowLeft className="size-4" />
      Petty Cash
    </Link>
  )
}
