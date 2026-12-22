import { useEffect, useState, type FormEvent } from 'react'
import { FunctionsHttpError } from '@supabase/supabase-js'
import { Link, useNavigate } from 'react-router-dom'
import { Brand, Loading } from '@/components/layout/Feedback'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { supabase } from '@/lib/supabase/client'
import type { Database } from '@/lib/supabase/database.types'
import { formatSupabaseError } from '@/lib/supabase/errors'
import { projectPath } from '../projects/access'
import { SignOut } from './SignOut'

type Invite = Database['public']['Functions']['inspect_invite_link']['Returns'][number]

async function inspect(token: string) {
  if (!/^[a-f\d]{8}(-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(token)) throw new Error('invitation_unavailable')
  const { data, error } = await supabase.rpc('inspect_invite_link', { p_token: token }).maybeSingle()
  if (error) throw error
  if (!data) throw new Error('invitation_unavailable')
  return data
}

export default function InviteLink({ token, signedInEmail }: { token: string; signedInEmail?: string }) {
  const navigate = useNavigate()
  const [invite, setInvite] = useState<Invite>()
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)
  useEffect(() => {
    let active = true
    inspect(token).then(data => { if (active) setInvite(data) })
      .catch(reason => { if (active) setError(formatSupabaseError(reason)) })
    return () => { active = false }
  }, [token])

  async function join(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending || !invite) return
    setPending(true)
    setError('')
    try {
      if (!signedInEmail) {
        const fields = new FormData(event.currentTarget)
        const password = String(fields.get('password'))
        if (!invite.account_exists) {
          if (password !== fields.get('confirm')) throw new Error('Passwords do not match.')
          const { error } = await supabase.functions.invoke('invite-member', { body: { token, password } })
          if (error instanceof FunctionsHttpError) {
            const response = await error.context.json().catch(() => null)
            if (response?.error === 'account_exists') setInvite({ ...invite, account_exists: true })
            throw new Error(response?.error || 'invite_configuration')
          }
          if (error) throw error
          setInvite({ ...invite, account_exists: true })
        }
        const login = await supabase.auth.signInWithPassword({ email: invite.email, password })
        if (login.error) throw login.error
      }
      const { data, error } = await supabase.rpc('project_invitation', { p_id: token, p_accept: true }).single()
      if (error) throw error
      navigate(projectPath(data.project_id), { replace: true })
    } catch (reason) {
      setError(formatSupabaseError(reason))
    } finally {
      setPending(false)
    }
  }

  if (!invite && !error) return <Loading title="Checking invite link…" />
  const mismatch = signedInEmail && signedInEmail.toLowerCase() !== invite?.email
  const create = !signedInEmail && !invite?.account_exists
  return (
    <main className="center-screen">
      <section className="panel w-full max-w-md space-y-5 p-6 sm:p-8">
        <Brand />
        <h1 className="break-words">{invite ? 'Join ' + invite.project_name : 'Invitation unavailable'}</h1>
        {invite && <p className="break-all">{invite.email} · <strong className="capitalize">{invite.role}</strong></p>}
        {error && <p role="alert" className="text-destructive">{error}</p>}
        {invite && (mismatch
          ? <p>Signed in as {signedInEmail}. Sign out to continue with the invited account.</p>
          : <form className="space-y-5" onSubmit={join}>
            {!signedInEmail && <div className="space-y-2">
              <input type="hidden" name="email" autoComplete="username" value={invite.email} />
              <Label htmlFor="password">{create ? 'Create a password' : 'Password'}</Label>
              <Input key={create ? 'new' : 'existing'} id="password" name="password" type="password" required
                autoComplete={create ? 'new-password' : 'current-password'} disabled={pending}
                minLength={create ? 8 : undefined} maxLength={create ? 256 : undefined}
                placeholder={create ? 'At least 8 characters' : 'Enter your existing password'} />
            </div>}
            {create && <div className="space-y-2">
              <Label htmlFor="confirm">Confirm password</Label>
              <Input id="confirm" name="confirm" type="password" autoComplete="new-password" required disabled={pending} />
            </div>}
            <Button type="submit" className="w-full" disabled={pending}>
              {pending ? 'Joining…' : signedInEmail ? 'Accept invitation' : create ? 'Create password and join' : 'Sign in and join'}
            </Button>
          </form>)}
        <div className="flex items-center justify-between">
          <Link className="text-link underline" to="/" replace>Go to workspace</Link>
          {signedInEmail && !pending && <SignOut />}
        </div>
      </section>
    </main>
  )
}
