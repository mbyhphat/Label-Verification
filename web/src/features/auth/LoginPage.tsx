import { useState, type FormEvent } from 'react'
import { ArrowRight, Eye, EyeOff } from 'lucide-react'
import { supabase } from '@/lib/supabase/client'
import { formatSupabaseError } from '@/lib/supabase/errors'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Brand } from '@/components/layout/Feedback'

export function LoginPage({ invited = false }: { invited?: boolean }) {
  const [show, setShow] = useState(false)
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const fields = new FormData(event.currentTarget)
    const email = String(fields.get('email')).trim()
    setPending(true)
    setError('')
    try {
      const result = await supabase.auth.signInWithPassword({ email, password: String(fields.get('password')) })
      if (result.error) throw result.error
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
              ? 'Sign in with the invited email or ask your admin for a new invite link.'
              : 'New here? Open the invite link shared by your project admin.'}</p>
          </div>
          <div className="space-y-2">
            <Label htmlFor="email">Email address</Label>
            <Input disabled={pending} id="email" type="email" name="email" autoComplete="email" required
              className="h-12 text-base md:text-base" placeholder="you@company.com" />
          </div>
          <div className="space-y-2">
            <Label htmlFor="password">Password</Label>
            <div className="relative">
              <Input id="password" name="password" autoComplete="current-password" required
                className="h-12 pr-12 text-base md:text-base" type={show ? 'text' : 'password'} />
              <Button type="button" size="icon-sm" variant="ghost" className="absolute right-2 top-2"
                aria-label={show ? 'Hide password' : 'Show password'} onClick={() => setShow(!show)}>
                {show ? <EyeOff /> : <Eye />}
              </Button>
            </div>
          </div>
          {error && <p role="alert" className="text-destructive">{error}</p>}
          <Button type="submit" size="lg" className="h-12 w-full text-base" disabled={pending}>
            {pending ? 'Please wait…' : 'Sign in'} <ArrowRight />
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
