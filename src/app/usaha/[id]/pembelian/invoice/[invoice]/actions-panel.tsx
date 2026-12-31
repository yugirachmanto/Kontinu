'use client'

import { DecisionButtons, type Decision } from '../../decision-buttons'
import { decideInvoice } from '../../receiving-actions'

export function InvoiceActions({ business, invoice, approve, cancel }: { business: string; invoice: string; approve: boolean; cancel: boolean }) {
  const decisions: Decision[] = []
  if (approve) decisions.push({ label: 'Setujui Selisih', style: 'primary', run: () => decideInvoice(business, invoice, 'approve') })
  if (cancel) decisions.push({ label: 'Batalkan Invoice', style: 'danger', reason: 'Alasan Pembatalan', run: reason => decideInvoice(business, invoice, 'cancel', reason) })
  return <DecisionButtons decisions={decisions} />
}
