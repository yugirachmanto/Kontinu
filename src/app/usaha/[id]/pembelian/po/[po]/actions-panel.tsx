'use client'

import { decideOrder } from '../../actions'
import { closeOrder } from '../../receiving-actions'
import { DecisionButtons, type Decision } from '../../decision-buttons'

export function OrderActions({ business, order, approve, sent, cancel, close }: { business: string; order: string; approve: boolean; sent: boolean; cancel: boolean; close: boolean }) {
  const decisions: Decision[] = []
  if (approve) decisions.push({ label: 'Setujui PO', style: 'primary', run: () => decideOrder(business, order, 'approve') })
  if (sent) decisions.push({ label: 'Tandai Terkirim', run: () => decideOrder(business, order, 'sent') })
  if (cancel) decisions.push({ label: 'Batalkan PO', style: 'danger', reason: 'Alasan Pembatalan', run: r => decideOrder(business, order, 'cancel', r) })
  if (close) decisions.push({ label: 'Tutup Sisa PO', reason: 'Alasan Menutup', run: r => closeOrder(business, order, r) })
  return <DecisionButtons decisions={decisions} />
}
