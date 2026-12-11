/**
 * Kerangka halaman selama modul back office dimuat di server: muncul begitu menu diketuk, jadi
 * ketukan langsung terasa. Sidebar, header, dan navigasi bawah tetap (dari layout).
 */
export default function Loading() {
  const bar = 'rounded-md bg-line/60 motion-safe:animate-pulse'
  return (
    <div className="space-y-6" role="status" aria-label="Memuat halaman">
      <div className="space-y-2">
        <div className={`h-7 w-40 ${bar}`} />
        <div className={`h-4 w-64 max-w-full ${bar}`} />
      </div>
      <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
        {[0, 1, 2, 3].map(i => (
          <div key={i} className="space-y-3 rounded-lg border border-line bg-surface-200 p-4">
            <div className={`h-3 w-20 ${bar}`} />
            <div className={`h-6 w-28 max-w-full ${bar}`} />
          </div>
        ))}
      </div>
      <div className="space-y-3 rounded-lg border border-line bg-surface-200 p-4">
        {[0, 1, 2, 3, 4].map(i => (
          <div key={i} className={`h-5 ${i % 2 ? 'w-3/4' : 'w-full'} ${bar}`} />
        ))}
      </div>
      <span className="sr-only">Memuat…</span>
    </div>
  )
}
