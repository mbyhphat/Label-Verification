import { useState, type FormEvent } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link, useNavigate } from 'react-router-dom'
import { Brand, Loading } from '@/components/layout/Feedback'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { supabase } from '@/lib/supabase/client'
import { formatSupabaseError } from '@/lib/supabase/errors'
import { projectPath } from '../projects/access'
import { SignOut } from './SignOut'

async function invitation(id: string, accept = false) {
  if (!/^[a-f\d]{8}(-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(id)) throw new Error('invitation_unavailable')
  const { data, error } = await supabase.rpc('project_invitation', { p_id: id, p_accept: accept }).single()
  if (error) throw error
  return data
}

export function Invitation({ id, email }: { id: string; email: string }) {
  const navigate = useNavigate()
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)
  const [saved, setSaved] = useState(false)
  const info = useQuery({
    queryKey: ['invitation', id], queryFn: () => invitation(id), retry: false, staleTime: 0,
  })
  const needsPassword = info.data?.needs_password && !saved

  async function join(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending || !info.data) return
    setError('')
    setPending(true)
    try {
      if (needsPassword) {
        const fields = new FormData(event.currentTarget)
        const password = String(fields.get('password'))
        if (password !== fields.get('confirm')) throw new Error('Passwords do not match.')
        const result = await supabase.auth.updateUser({ password })
        if (result.error) throw result.error
        setSaved(true)
      }
      const project = await invitation(id, true)
      navigate(projectPath(project.project_id), { replace: true })
    } catch (reason) {
      setError(formatSupabaseError(reason))
    } finally {
      setPending(false)
    }
  }

  if (info.isPending) return <Loading title="Checking invitation…" />
  return (
    <main className="center-screen">
      <section className="panel w-full max-w-md space-y-5 p-6 sm:p-8">
        <Brand />
        <h1 className="break-words">{info.isError ? 'Invitation unavailable' : 'Join ' + info.data.project_name}</h1>
        <p className="break-all">Signed in as {email}</p>
        {info.isError ? <p role="alert">{formatSupabaseError(info.error)}</p> : (
          <form className="space-y-5" onSubmit={join}>
            <p>You’ve been invited as a <strong>{info.data.role}</strong>.</p>
            {needsPassword && <>
              <div className="space-y-2">
                <Label htmlFor="password">Create a password</Label>
                <Input id="password" name="password" type="password" autoComplete="new-password" required
                  minLength={8} placeholder="At least 8 characters" disabled={pending} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="confirm">Confirm password</Label>
                <Input id="confirm" name="confirm" type="password" autoComplete="new-password" required disabled={pending} />
              </div>
            </>}
            {error && <p role="alert" className="text-destructive">{error}</p>}
            <Button type="submit" className="w-full" disabled={pending}>
              {pending ? 'Joining…' : needsPassword ? 'Create password and join' : 'Accept invitation'}
            </Button>
          </form>
        )}
        <div className="flex items-center justify-between">
          <Link className="text-link underline" to="/" replace>Go to workspace</Link>
          <SignOut />
        </div>
      </section>
    </main>
  )
}
