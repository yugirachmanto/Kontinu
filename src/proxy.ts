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
  const { data } = await supabase.auth.getUser()
  const path = request.nextUrl.pathname
  if (!data.user && path !== '/masuk' && !path.startsWith('/auth/')) {
    return NextResponse.redirect(new URL('/masuk', request.url))
  }
  return response
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
}
