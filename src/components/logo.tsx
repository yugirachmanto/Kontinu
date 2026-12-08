import { Outfit } from 'next/font/google'

// Hanya untuk tulisan logo. next/font menyimpan berkasnya bersama aplikasi, jadi tetap jalan offline.
const outfit = Outfit({ subsets: ['latin'], weight: '800', display: 'swap' })

/**
 * Logo tulisan KONTINU dengan gradasi yang memudar ke kanan.
 * tone="dark" untuk latar hijau tua, "light" untuk latar terang.
 */
export function Logo({ tone = 'light', className = '' }: { tone?: 'light' | 'dark'; className?: string }) {
  return (
    <span role="img" aria-label="Kontinu" className={`logo logo-${tone} ${outfit.className} ${className}`}>
      KONTINU
    </span>
  )
}
