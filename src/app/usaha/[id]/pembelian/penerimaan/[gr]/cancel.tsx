'use client'

import { DecisionButtons } from '../../decision-buttons'
import { cancelReceipt } from '../../receiving-actions'

export function CancelReceipt({ business, receipt, draft }: { business: string; receipt: string; draft: boolean }) {
  const label = draft ? 'Batalkan Draf' : 'Batalkan GR'
  return (
    <DecisionButtons
      decisions={[{ label, style: 'danger', reason: 'Alasan Pembatalan', run: reason => cancelReceipt(business, receipt, reason) }]}
    />
  )
}
