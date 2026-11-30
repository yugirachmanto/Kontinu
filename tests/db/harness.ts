import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PGlite } from '@electric-sql/pglite'

const root = join(import.meta.dirname, '..', '..')

export const id = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`

/** Database kosong dengan tiruan Supabase dan seluruh migrasi. */
export async function createDatabase() {
  const db = new PGlite()
  await db.exec(readFileSync(join(root, 'tests/db/supabase-shim.sql'), 'utf8'))
  const migrations = join(root, 'supabase/migrations')
  for (const file of readdirSync(migrations).sort()) {
    await db.exec(readFileSync(join(migrations, file), 'utf8'))
  }

  /** Jalankan SQL sebagai pengguna masuk (atau anon), seperti lewat API. */
  async function as(user: string | null, sql: string) {
    await db.exec(`set role ${user ? 'authenticated' : 'anon'}; set request.jwt.claim.sub = '${user ?? ''}';`)
    try {
      return await db.query<Record<string, unknown>>(sql)
    } finally {
      await db.exec(`reset role; reset request.jwt.claim.sub;`)
    }
  }

  return { db, as }
}
