import { assertAmount, BPS, divRound, roundToStep } from './money'

export interface ChannelPricing {
  markupBps: number
  /** Hasil persentase dibulatkan ke atas ke kelipatan ini. */
  roundingStep: number
}

/** Harga khusus per menu dipakai bila diisi; bila kosong, persentase kanal. */
export function channelPrice(outletPrice: number, channel: ChannelPricing, override?: number | null): number {
  assertAmount(outletPrice, 'Harga outlet')
  assertAmount(channel.markupBps, 'Persentase kanal')
  if (outletPrice === 0) throw new RangeError('Menu belum punya harga')
  if (override != null) {
    assertAmount(override, 'Harga khusus')
    if (override === 0) throw new RangeError('Harga khusus harus lebih dari nol')
    return override
  }
  const marked = divRound(BigInt(outletPrice) * BigInt(BPS + channel.markupBps), BigInt(BPS))
  return roundToStep(marked, channel.roundingStep, 'up')
}

/**
 * Tanggal bisnis (YYYY-MM-DD) menurut zona waktu outlet.
 * `cutoffMinutes` = menit setelah tengah malam saat hari berganti (bawaan 00.00).
 */
export function businessDate(at: Date, timeZone: string, cutoffMinutes = 0): string {
  const shifted = new Date(at.getTime() - cutoffMinutes * 60_000)
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(shifted)
}
