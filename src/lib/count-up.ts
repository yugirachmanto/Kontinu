/** Lama angka bergerak dari nilai lama ke nilai baru di kartu Ringkasan. */
export const COUNT_UP_MS = 400

/**
 * Nilai pada saat elapsed (ms) selama perpindahan from → to: ease-out, dibulatkan ke bilangan bulat,
 * dan tepat to di akhir. Arah turun juga berlaku.
 */
export function countFrame(from: number, to: number, elapsed: number, duration = COUNT_UP_MS): number {
  if (elapsed >= duration || from === to) return to
  const t = Math.max(0, elapsed) / duration
  const eased = 1 - (1 - t) ** 3
  return Math.round(from + (to - from) * eased)
}
