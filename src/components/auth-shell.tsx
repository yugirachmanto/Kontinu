import { FlowLines } from '@/app/masuk/flow-lines'
import { Logo } from '@/components/logo'

/**
 * Kerangka halaman masuk dan halaman dari tautan email: panel hijau tua dengan logo di kiri,
 * isi di kanan. Di layar sempit panel disembunyikan; logo pindah ke atas isi.
 */
export function AuthShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="auth-shell">
      <aside className="auth-panel">
        <FlowLines className="flow-on-dark" />
        <Logo tone="dark" className="text-[88px]" />
      </aside>
      <main className="auth-side">
        <FlowLines className="flow-on-light" />
        <Logo className="auth-mobile-logo text-[34px]" />
        {children}
      </main>
    </div>
  )
}

const steps = ['Konfirmasi Email', 'Atur Nama dan Sandi', 'Masuk ke Usaha']

/** Langkah orang yang baru diundang. current dimulai dari 0. */
export function AuthSteps({ current }: { current: number }) {
  return (
    <ol className="auth-steps" aria-label={`Langkah ${current + 1} dari ${steps.length}`}>
      {steps.map((step, i) => (
        <li key={step} className={i < current ? 'done' : i === current ? 'now' : ''} aria-current={i === current ? 'step' : undefined}>
          <span className="auth-step-name">{step}</span>
        </li>
      ))}
    </ol>
  )
}

/** Email akun yang sedang dipakai, ditampilkan terpisah supaya mudah dicek. */
export function AuthEmail({ label, email }: { label: string; email: string }) {
  return (
    <div className="mt-5">
      <span className="auth-label">{label}</span>
      <p className="auth-email">{email}</p>
    </div>
  )
}
