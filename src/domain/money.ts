/** Uang selalu bilangan bulat rupiah; tarif dalam basis poin (11% = 1100). */

export const BPS = 10_000

export function assertAmount(value: number, label: string): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`${label} harus bilangan bulat tidak negatif, bukan ${value}`)
  }
}

/** Pembagian bilangan bulat tidak negatif, setengah dibulatkan ke atas. */
export function divRound(numerator: bigint, denominator: bigint): number {
  return Number((numerator * 2n + denominator) / (denominator * 2n))
}

export type RoundingMode = 'up' | 'down' | 'nearest'

export function roundToStep(amount: number, step: number, mode: RoundingMode): number {
  assertAmount(amount, 'Jumlah')
  assertAmount(step, 'Kelipatan pembulatan')
  if (step <= 1) return amount
  const rest = amount % step
  if (rest === 0) return amount
  const down = amount - rest
  if (mode === 'down') return down
  if (mode === 'up') return down + step
  return rest * 2 >= step ? down + step : down
}

/**
 * Bagi `amount` menurut bobot tanpa kehilangan satu rupiah pun
 * (sisa diberikan ke pecahan terbesar; seri dimenangkan yang lebih dulu).
 */
export function allocate(amount: number, weights: readonly number[]): number[] {
  assertAmount(amount, 'Jumlah')
  weights.forEach(w => assertAmount(w, 'Bobot'))
  const totalWeight = weights.reduce((sum, w) => sum + BigInt(w), 0n)
  if (totalWeight === 0n) {
    if (amount !== 0) throw new RangeError('Tidak bisa membagi jumlah ke bobot nol')
    return weights.map(() => 0)
  }
  const parts = weights.map((w, index) => {
    const product = BigInt(amount) * BigInt(w)
    return { index, share: Number(product / totalWeight), rest: product % totalWeight }
  })
  let left = amount - parts.reduce((sum, p) => sum + p.share, 0)
  const byRest = [...parts].sort((a, b) => (a.rest === b.rest ? a.index - b.index : a.rest > b.rest ? -1 : 1))
  for (const part of byRest) {
    if (left === 0) break
    part.share += 1
    left -= 1
  }
  return parts.map(p => p.share)
}

/** Bagi rata; sisa rupiah diberikan ke bagian-bagian pertama. */
export function splitEqually(amount: number, people: number): number[] {
  if (!Number.isInteger(people) || people < 1) throw new RangeError('Jumlah orang minimal 1')
  return allocate(amount, Array.from({ length: people }, () => 1))
}
