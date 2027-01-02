import { ChevronRight, LogOut, ShieldCheck } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ActionForm } from "@/components/action-form";
import { roleName, type Role } from "@/lib/roles";
import { isAdminOnly } from "@/lib/supabase/admin-only";
import { requireUser } from "@/lib/supabase/server";
import { acceptInvitation } from "./actions";
import { signOut } from "./masuk/actions";

/** Beranda: memilih usaha, menerima undangan, dan pintu ke Admin Kontinu. */
export default async function Home() {
  const { supabase, user } = await requireUser();
  if (await isAdminOnly(supabase, user.id)) redirect("/admin");
  const [businesses, invitations, isAdmin] = await Promise.all([
    supabase.from("businesses").select("id, name").order("name"),
    supabase.rpc("my_invitations"),
    supabase.rpc("am_i_platform_admin"),
  ]);
  if (businesses.error || invitations.error)
    throw new Error("Data tidak bisa dimuat");
  const pending = (invitations.data ?? []) as {
    id: string;
    business_name: string;
    role: Role;
  }[];

  return (
    <div className="min-h-dvh">
      <header className="flex h-14 items-center gap-3 border-b border-line bg-surface-200 px-4 md:px-6">
        <span
          aria-hidden="true"
          className="grid size-7 place-items-center rounded-md bg-brand text-sm font-bold text-on-brand"
        >
          K
        </span>
        <span className="text-lg font-bold tracking-tight">Kontinu</span>
        <span className="small ml-auto hidden truncate text-ink-muted sm:inline">
          {user.email}
        </span>
        <form action={signOut} className="ml-auto sm:ml-0">
          <button className="btn btn-ghost">
            <LogOut className="size-4" />
            Keluar
          </button>
        </form>
      </header>

      <main className="mx-auto max-w-xl space-y-8 px-4 py-10">
        {/* Belum punya usaha tetapi ada undangan: undangan saja yang tampil. */}
        {(businesses.data.length > 0 || pending.length === 0) && (
          <section className="space-y-3">
            <h1 className="title">Pilih Usaha</h1>
            {businesses.data.length > 0 ? (
              <ul className="divide-y divide-line rounded-lg border border-line bg-surface-200">
                {businesses.data.map((business) => (
                  <li key={business.id}>
                    <Link
                      href={`/usaha/${business.id}`}
                      className="flex h-14 items-center gap-3 px-4 font-semibold hover:bg-surface-100"
                    >
                      <span className="flex-1 truncate">{business.name}</span>
                      <ChevronRight
                        className="size-4 text-ink-muted"
                        aria-hidden="true"
                      />
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              pending.length === 0 && (
                <p className="small rounded-lg border border-dashed border-line px-4 py-8 text-center text-ink-muted">
                  Anda belum menjadi anggota usaha mana pun. Minta pemilik usaha
                  mengirim undangan ke email ini.
                </p>
              )
            )}
          </section>
        )}

        {pending.length > 0 && (
          <section className="space-y-3">
            {businesses.data.length > 0 ? (
              <h2 className="heading">Undangan untuk Anda</h2>
            ) : (
              <h1 className="title">Undangan untuk Anda</h1>
            )}
            {pending.map((invitation) => (
              <div
                key={invitation.id}
                className="card flex flex-col gap-3 sm:flex-row sm:items-center sm:gap-4"
              >
                <p className="flex-1">
                  <strong>{invitation.business_name}</strong>
                  <span className="small block text-ink-muted">
                    sebagai {roleName[invitation.role]}
                  </span>
                </p>
                {/* HP: tombol selebar kartu di bawah nama usaha. */}
                <div className="[&_button]:w-full sm:[&_button]:w-auto">
                  <ActionForm
                    action={acceptInvitation}
                    submit="Terima Undangan"
                  >
                    <input type="hidden" name="id" value={invitation.id} />
                  </ActionForm>
                </div>
              </div>
            ))}
          </section>
        )}

        {isAdmin.data === true && (
          <Link href="/admin" className="btn">
            <ShieldCheck className="size-4" />
            Admin Kontinu
          </Link>
        )}
      </main>
    </div>
  );
}
