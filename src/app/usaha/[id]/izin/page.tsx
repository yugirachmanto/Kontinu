import { notFound } from 'next/navigation'
import { ActionForm } from '@/components/action-form'
import { Select } from '@/components/select'
import {
  configurableRoles,
  defaultPermission,
  permissionName,
  permissions,
  type ConfigurableRole,
  type Override,
  type Permission,
} from '@/lib/permissions'
import { roleName, type Role } from '@/lib/roles'
import { requireUser } from '@/lib/supabase/server'
import { saveMemberPermissions, saveRolePermissions } from './actions'

export default async function PermissionsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const { supabase, user } = await requireUser()
  const [business, members, rolePermissions, memberPermissions] = await Promise.all([
    supabase.from('businesses').select('id, name').eq('id', id).maybeSingle(),
    supabase.from('memberships').select('user_id, role, active').eq('business_id', id),
    supabase.from('role_permissions').select('role, permission, allowed').eq('business_id', id),
    supabase.from('member_permissions').select('user_id, permission, allowed').eq('business_id', id),
  ])
  if (!business.data) notFound()
  if (members.error || rolePermissions.error || memberPermissions.error) throw new Error('Data tidak bisa dimuat')
  // Hanya untuk tampilan; fungsi database yang menolak bila bukan pemilik.
  const isOwner = members.data.some(m => m.user_id === user.id && m.role === 'owner' && m.active)
  if (!isOwner) notFound()

  const others = members.data.filter(m => m.role !== 'owner' && m.active)
  const profiles = await supabase
    .from('profiles')
    .select('user_id, full_name')
    .in('user_id', others.map(m => m.user_id))
  const names = new Map(profiles.data?.map(p => [p.user_id, p.full_name]))

  const roleAllows = (role: ConfigurableRole, permission: Permission) =>
    rolePermissions.data.find(r => r.role === role && r.permission === permission)?.allowed ??
    defaultPermission[permission][role]
  const memberOverride = (userId: string, permission: Permission): Override => {
    const row = memberPermissions.data.find(r => r.user_id === userId && r.permission === permission)
    return row ? (row.allowed ? 'allow' : 'deny') : 'role'
  }

  return (
    <div className="max-w-2xl space-y-4">
      <h1 className="title">Izin · {business.data.name}</h1>
      <p className="text-ink-muted">Pemilik selalu boleh semuanya. Pengecualian per orang mengalahkan aturan peran.</p>

      {permissions.map(permission => (
        <div key={permission} className="space-y-4">
          <h2 className="text-lg font-semibold">{permissionName[permission]}</h2>

          <section className="card">
            <h3 className="mb-2 font-semibold">Per peran</h3>
            <ActionForm action={saveRolePermissions} submit="Simpan izin peran">
              <input type="hidden" name="business" value={id} />
              <input type="hidden" name="permission" value={permission} />
              {configurableRoles.map(role => (
                <label key={role} className="flex min-h-12 items-center gap-2">
                  <input
                    type="checkbox"
                    name="role"
                    value={role}
                    defaultChecked={roleAllows(role, permission)}
                    className="size-5"
                  />
                  {roleName[role]}
                </label>
              ))}
            </ActionForm>
          </section>

          <section className="card">
            <h3 className="mb-2 font-semibold">Pengecualian per orang</h3>
            {others.length === 0 ? (
              <p className="text-ink-muted">Belum ada anggota selain pemilik.</p>
            ) : (
              <ActionForm action={saveMemberPermissions} submit="Simpan pengecualian">
                <input type="hidden" name="business" value={id} />
                <input type="hidden" name="permission" value={permission} />
                {others.map(member => {
                  const role = member.role as ConfigurableRole
                  return (
                    <Select
                      key={member.user_id}
                      label={`${names.get(member.user_id) || 'Tanpa nama'} · ${roleName[member.role as Role]}`}
                      name={`member:${member.user_id}`}
                      defaultValue={memberOverride(member.user_id, permission)}
                      options={[
                        {
                          value: 'role',
                          label: 'Ikut peran',
                          hint: `${roleName[role]} saat ini ${roleAllows(role, permission) ? 'boleh' : 'tidak boleh'}`,
                        },
                        { value: 'allow', label: 'Selalu boleh' },
                        { value: 'deny', label: 'Tidak boleh' },
                      ]}
                    />
                  )
                })}
              </ActionForm>
            )}
          </section>
        </div>
      ))}
    </div>
  )
}
