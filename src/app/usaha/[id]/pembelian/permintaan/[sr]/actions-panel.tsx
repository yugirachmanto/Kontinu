'use client'

import { decideRequest } from '../../actions'
import { DecisionButtons, type Decision } from '../../decision-buttons'

export function RequestActions({ business, request, approve, cancel, close }: { business: string; request: string; approve: boolean; cancel: boolean; close: boolean }) {
  const decisions: Decision[] = []
  if (approve) {
    decisions.push({ label: 'Setujui', style: 'primary', run: () => decideRequest(business, request, 'approve') })
    decisions.push({ label: 'Tolak', style: 'danger', reason: 'Alasan Penolakan', run: r => decideRequest(business, request, 'reject', r) })
  }
  if (cancel) decisions.push({ label: 'Batalkan Permintaan', style: 'danger', reason: 'Alasan Pembatalan', run: r => decideRequest(business, request, 'cancel', r) })
  if (close) decisions.push({ label: 'Tutup Sisa', reason: 'Alasan Menutup', run: r => decideRequest(business, request, 'close', r) })
  return <DecisionButtons decisions={decisions} />
}
