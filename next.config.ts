import { networkInterfaces } from 'node:os'
import type { NextConfig } from 'next'

/**
 * Alamat IPv4 komputer ini di jaringan lokal. Saat dev dibuka dari HP lewat alamat itu,
 * Next.js memblokir JavaScript dev dari asal lain kecuali diizinkan, sehingga tombol
 * (misalnya buka sidebar) tidak berfungsi. Hanya berlaku untuk `next dev`.
 */
const lanAddresses = Object.values(networkInterfaces())
  .flat()
  .filter(net => net && net.family === 'IPv4' && !net.internal)
  .map(net => net!.address)

const nextConfig: NextConfig = {
  turbopack: { root: import.meta.dirname },
  allowedDevOrigins: lanAddresses,
}

export default nextConfig
