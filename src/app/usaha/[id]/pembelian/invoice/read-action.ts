'use server'

import { draftFrom, readRequest, replyText, type BillableLine, type InvoiceDraft } from '@/lib/invoice-read'
import { PURCHASE_BUCKET } from '@/lib/receiving'
import { serverAdminClient } from '@/lib/supabase/admin'
import { requireUser } from '@/lib/supabase/server'

export type ReadResult = { ok: true; draft: InvoiceDraft } | { ok: false; message: string }

const manual = 'Isi manual dari fotonya.'

/**
 * Kirim berkas invoice ke AI dan kembalikan draf isian. Izin, berkas, dan batas harian diperiksa database
 * sebagai pengguna; hanya sesudah itu server mengambil key dari Vault.
 */
export async function readInvoice(outlet: string, path: string, lines: BillableLine[]): Promise<ReadResult> {
  const { supabase } = await requireUser()
  if (lines.length === 0 || lines.length > 100) return { ok: false, message: `Baca otomatis untuk 1 sampai 100 barang. ${manual}` }
  const admin = serverAdminClient()
  if (!admin) return { ok: false, message: `Baca otomatis belum diatur. ${manual}` }

  const started = await supabase.rpc('start_invoice_read', { target_outlet: outlet, path })
  if (started.error) return { ok: false, message: started.error.message }
  const usage = started.data as string

  let used = { key: null as string | null, in: 0, out: 0 }
  const finish = (ok: boolean, failure: string | null) =>
    admin.rpc('finish_invoice_read', { usage_id: usage, key_id: used.key, used_in: used.in, used_out: used.out, succeeded: ok, failure })

  const [file, keys] = await Promise.all([supabase.storage.from(PURCHASE_BUCKET).download(path), admin.rpc('ai_keys_for_read')])
  if (file.error || keys.error) {
    await finish(false, 'berkas atau key tidak terbaca')
    return { ok: false, message: `Berkas belum bisa dibaca. ${manual}` }
  }
  const base64 = Buffer.from(await file.data.arrayBuffer()).toString('base64')
  // Baru OpenAI yang disambungkan; utama dulu, lalu cadangan.
  const usable = (keys.data as { key_id: string; provider: string; model: string; secret: string }[]).filter(k => k.provider === 'openai')

  let reason = 'tidak ada model OpenAI aktif'
  for (const key of usable) {
    used = { key: key.key_id, in: used.in, out: used.out }
    try {
      const response = await fetch('https://api.openai.com/v1/responses', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${key.secret}` },
        body: JSON.stringify(readRequest(key.model, { base64, pdf: path.endsWith('.pdf') }, lines)),
        signal: AbortSignal.timeout(90_000),
      })
      const body = await response.json()
      if (!response.ok) {
        // Pesan penyedia hanya dicatat; isinya tidak ditampilkan ke user.
        reason = `${response.status} ${body?.error?.code ?? body?.error?.type ?? ''}`.trim()
        continue
      }
      used = { key: key.key_id, in: used.in + (body.usage?.input_tokens ?? 0), out: used.out + (body.usage?.output_tokens ?? 0) }
      const text = replyText(body)
      const draft = text ? draftFrom(text, lines.length) : null
      if (!draft) {
        reason = 'jawaban tidak lengkap'
        continue
      }
      await finish(true, null)
      return { ok: true, draft }
    } catch (error) {
      reason = error instanceof Error ? error.name : 'gagal'
    }
  }
  await finish(false, reason)
  return { ok: false, message: `Foto belum bisa dibaca (${reason}). ${manual}` }
}
