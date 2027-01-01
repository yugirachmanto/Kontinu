'use client'

import { DecisionButtons, type Decision } from '../decision-buttons'
import { decideDirectPurchase, reviewDirectPurchase } from '../direct-actions'

/** Tombol satu pembelian: persetujuan bila di atas batas, dan tanda Sudah Ditinjau. */
export function DirectButtons({ business, id, approve, review }: { business: string; id: string; approve: boolean; review: boolean }) {
  const decisions: Decision[] = []
  if (approve) {
    decisions.push(
      { label: 'Setujui', style: 'primary', run: () => decideDirectPurchase(business, id, true, '') },
      { label: 'Tolak', style: 'danger', reason: 'Alasan Penolakan', run: reason => decideDirectPurchase(business, id, false, reason) },
    )
  }
  if (review) decisions.push({ label: 'Sudah Ditinjau', run: () => reviewDirectPurchase(business, id) })
  return decisions.length ? <DecisionButtons decisions={decisions} /> : null
}
