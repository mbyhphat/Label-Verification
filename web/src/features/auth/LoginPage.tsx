import { useState, type FormEvent } from 'react'
import { ArrowRight, MailCheck, Eye, EyeOff } from 'lucide-react'
import { supabase } from '@/lib/supabase/client'
import { formatSupabaseError } from '@/lib/supabase/errors'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Brand } from '@/components/layout/Feedback'

export function LoginPage({ invited = false }: { invited?: boolean }) {
  const [magic, setMagic] = useState(false)
  const [show, setShow] = useState(false)
  const [sent, setSent] = useState(false)
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const fields = new FormData(event.currentTarget)
    const email = String(fields.get('email')).trim()
    setPending(true)
    setError('')
    try {
      const result = magic
        ? await supabase.auth.signInWithOtp({
            email,
            options: { shouldCreateUser: false, emailRedirectTo: window.location.origin + window.location.pathname + window.location.search },
          })
        : await supabase.auth.signInWithPassword({ email, password: String(fields.get('password')) })
      if (result.error) throw result.error
      if (magic) setSent(true)
    } catch (reason) {
      setError(formatSupabaseError(reason))
    } finally {
      setPending(false)
    }
  }

  return (
    <main className="login">
      <section className="login-form">
        <Brand />
        <form onSubmit={submit} className="mx-auto w-full max-w-sm space-y-6">
          <div>
            <h1 className="mb-2">Sign in</h1>
            <p>{invited
              ? 'Sign in with the invited email to continue. If the link expired, request a new email link below.'
              : 'Use your team account.'}</p>
          </div>
          <div className="segmented" role="group" aria-label="Sign in method">
            {['Password', 'Email link'].map((method, i) => (
              <button type="button" key={method} disabled={pending} aria-pressed={magic === Boolean(i)}
                onClick={() => { setMagic(Boolean(i)); setError(''); setSent(false); setShow(false) }}>
                {method}
              </button>
            ))}
          </div>
          <div className="space-y-2">
            <Label htmlFor="email">Email address</Label>
            <Input disabled={pending} id="email" type="email" name="email" autoComplete="email" required
              onChange={() => setSent(false)} className="h-12 text-base md:text-base" placeholder="you@company.com" />
          </div>
          {!magic && <div className="space-y-2">
            <Label htmlFor="password">Password</Label>
            <div className="relative">
              <Input id="password" name="password" autoComplete="current-password" required
                className="h-12 pr-12 text-base md:text-base" type={show ? 'text' : 'password'} />
              <Button type="button" size="icon-sm" variant="ghost" className="absolute right-2 top-2"
                aria-label={show ? 'Hide password' : 'Show password'} onClick={() => setShow(!show)}>
                {show ? <EyeOff /> : <Eye />}
              </Button>
            </div>
          </div>}
          {error && <p role="alert" className="text-destructive">{error}</p>}
          {sent && <p role="status" className="flex items-center gap-2 text-link"><MailCheck size={18} />Check your inbox for a sign-in link.</p>}
          <Button type="submit" size="lg" className="h-12 w-full text-base" disabled={pending || sent}>
            {pending ? 'Please wait…' : magic ? 'Send sign-in link' : 'Sign in'} <ArrowRight />
          </Button>
        </form>
      </section>
      <aside className="login-art" aria-label="Annotation example">
        <div className="specimen">
          <p>Example annotation</p>
          <div className="specimen-text">
            Inlet pressure reached <mark data-label="Pressure">500 psi</mark><br />
            at <mark data-label="Temperature">85 °C</mark> after <mark data-label="Duration">12 minutes</mark>.
          </div>
        </div>
      </aside>
    </main>
  )
}
