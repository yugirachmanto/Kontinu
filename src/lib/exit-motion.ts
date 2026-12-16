/** Bagian elemen yang dipakai animasi keluar; HTMLElement memenuhinya, tes memakai tiruan. */
export interface ExitTarget {
  classList: { add(token: string): void }
  addEventListener(type: 'animationend', listener: (event: { target: unknown }) => void): void
}

/**
 * Pasang kelas .closing, lalu panggil done sekali: saat animasi elemen itu sendiri selesai, atau setelah
 * batas waktu bila animationend tidak datang. Bila pengguna memilih kurangi gerak, done langsung dipanggil.
 */
export function playExit(el: ExitTarget, done: () => void, { reduced, timeoutMs = 300 }: { reduced: boolean; timeoutMs?: number }) {
  if (reduced) return done()
  let finished = false
  const finish = () => {
    if (finished) return
    finished = true
    done()
  }
  el.addEventListener('animationend', event => {
    if (event.target === el) finish()
  })
  setTimeout(finish, timeoutMs)
  el.classList.add('closing')
}
