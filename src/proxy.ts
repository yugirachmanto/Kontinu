import { createServerClient } from '@supabase/ssr'
import { NextResponse, type NextRequest } from 'next/server'
import { publicEnv } from './lib/supabase/env'

/** Menyegarkan sesi dan mengarahkan pengunjung tanpa sesi. Izin tetap diperiksa database. */
export async function proxy(request: NextRequest) {
  let response = NextResponse.next({ request })
  const { url, key } = publicEnv()
  const supabase = createServerClient(url, key, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: list => {
        list.forEach(({ name, value }) => request.cookies.set(name, value))
        response = NextResponse.next({ request })
        list.forEach(({ name, value, options }) => response.cookies.set(name, value, options))
      },
    },
  })
  // getClaims memeriksa token secara lokal dengan kunci publik proyek (ES256) dan menyegarkan sesi
  // yang kedaluwarsa; tidak perlu bertanya ke server Auth di setiap permintaan.
  const { data } = await supabase.auth.getClaims()
  const path = request.nextUrl.pathname
  const open = path === '/masuk' || path === '/lupa-sandi' || path.startsWith('/auth/')
  if (!data?.claims && !open) {
    return NextResponse.redirect(new URL('/masuk', request.url))
  }
  return response
}

export const config = {
  // Logo kanal, ikon aplikasi, manifest, dan service worker kasir adalah berkas statis; tidak perlu
  // pemeriksaan sesi. Manifest dan ikon juga dibaca browser tanpa cookie saat aplikasi dipasang.
  matcher: ['/((?!_next/static|_next/image|favicon.ico|kanal/|ikon/|icon\\.svg|apple-icon\\.png|manifest\\.webmanifest|sw\\.js).*)'],
}
