import { failure, type FormState } from '@/lib/form'

// Izin dan langganan ditegakkan database; pesan di sini hanya agar jelas.
export const noItemAccess: FormState = {
  ok: false,
  message: 'Tidak tersimpan. Anda tidak punya izin Kelola Item Master, atau Inventory tidak aktif.',
}

export function explainItemError(error: { code?: string; message: string }, duplicate = ''): FormState {
  if (error.code === '23505' && duplicate) return { ok: false, message: duplicate }
  if (error.code === '42501' && /row-level security/.test(error.message)) return noItemAccess
  return failure(error)
}
