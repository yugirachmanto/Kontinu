'use client'

import { DecisionButtons } from '../decision-buttons'
import { cancelPayment } from '../payment-actions'

export function CancelEntry({ business, id, kind }: { business: string; id: string; kind: 'payment' | 'refund' }) {
  return (
    <DecisionButtons
      decisions={[{ label: 'Batalkan', style: 'danger', reason: 'Alasan Pembatalan (salah catat)', run: reason => cancelPayment(business, id, kind, reason) }]}
    />
  )
}
