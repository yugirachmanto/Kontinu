/** Lama menunggu server bila tablet sudah punya salinan. */
export const SAVED_WAIT_MS = 4_000

/**
 * Baca dari server, tetapi jangan menahan layar bila tablet sudah punya salinan:
 * tanpa jaringan salinan dipakai langsung, dan server yang tidak menjawab hanya ditunggu sebentar.
 * `fetchFresh(retry)`: permintaan hanya diulang otomatis bila belum ada salinan.
 */
export async function serverOrSaved<S, F>(
  saved: S | undefined,
  fetchFresh: (retry: boolean) => Promise<F>,
  online: boolean = typeof navigator === 'undefined' || navigator.onLine,
): Promise<{ fresh: F } | { saved: S }> {
  if (saved === undefined) return { fresh: await fetchFresh(true) }
  if (!online) return { saved }
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('timeout')), SAVED_WAIT_MS)
  })
  try {
    return { fresh: await Promise.race([fetchFresh(false), late]) }
  } catch {
    return { saved }
  } finally {
    clearTimeout(timer)
  }
}
