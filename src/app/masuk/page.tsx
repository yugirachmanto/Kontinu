import { Logo } from '@/components/logo'
import { FlowLines } from './flow-lines'
import { SignInForm } from './sign-in-form'

/**
 * Layar dibelah dua: panel hijau tua dengan logo di kiri, form di kanan.
 * Di layar sempit panel disembunyikan; logo pindah ke atas form dan garis ke belakang form.
 */
export default function SignInPage() {
  return (
    <div className="auth-shell">
      <aside className="auth-panel">
        <FlowLines className="flow-on-dark" />
        <Logo tone="dark" className="text-[88px]" />
      </aside>
      <main className="auth-side">
        <FlowLines className="flow-on-light" />
        <Logo className="auth-mobile-logo text-[34px]" />
        <SignInForm />
      </main>
    </div>
  )
}
