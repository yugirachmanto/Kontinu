'use server'

import { revalidatePath } from 'next/cache'
import { failure, text, type FormState } from '@/lib/form'
import { configurableRoles, isPermission, parseOverride } from '@/lib/permissions'
import { requireUser } from '@/lib/supabase/server'

export async function saveRolePermissions(_: FormState, data: FormData): Promise<FormState> {
  const { supabase } = await requireUser()
  const business = text(data, 'business')
  const permission = text(data, 'permission')
  if (!isPermission(permission)) return { ok: false, message: 'Izin tidak dikenali.' }
  const allowed = new Set(data.getAll('role').map(String))

  for (const role of configurableRoles) {
    const { error } = await supabase.rpc('set_role_permission', {
      target_business: business,
      target_role: role,
      target_permission: permission,
      make_allowed: allowed.has(role),
    })
    if (error) return failure(error)
  }
  revalidatePath(`/usaha/${business}`, 'layout')
  return { ok: true, message: 'Izin per peran tersimpan.' }
}

export async function saveMemberPermissions(_: FormState, data: FormData): Promise<FormState> {
  const { supabase } = await requireUser()
  const business = text(data, 'business')
  const permission = text(data, 'permission')
  if (!isPermission(permission)) return { ok: false, message: 'Izin tidak dikenali.' }

  for (const [key, value] of data.entries()) {
    if (!key.startsWith('member:')) continue
    const allowed = parseOverride(String(value))
    if (allowed === undefined) return { ok: false, message: 'Pilihan tidak dikenali.' }
    const { error } = await supabase.rpc('set_member_permission', {
      target_business: business,
      target_user: key.slice('member:'.length),
      target_permission: permission,
      make_allowed: allowed,
    })
    if (error) return failure(error)
  }
  revalidatePath(`/usaha/${business}`, 'layout')
  return { ok: true, message: 'Pengecualian per orang tersimpan.' }
}
