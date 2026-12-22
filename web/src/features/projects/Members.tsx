import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ChevronDown, Copy } from 'lucide-react'
import { Failure, Loading } from '@/components/layout/Feedback'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { supabase } from '@/lib/supabase/client'
import { formatSupabaseError } from '@/lib/supabase/errors'
import type { Role } from './access'
import { memberNameOptions } from './queries'
import { useProject } from './useProject'

function MemberName({ id, account, editable }: { id: string; account: string; editable: boolean }) {
  const project = useProject()
  const client = useQueryClient()
  const name = project.names.get(id)
  const [editing, setEditing] = useState(false)
  const rename = useMutation({
    mutationFn: async (value: string) => {
      const { error } = await supabase.rpc('set_project_member_name', {
        p_project: project.id, p_user: id, p_name: value,
      })
      if (error) throw error
    },
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: memberNameOptions(project.id).queryKey })
      setEditing(false)
    },
  })
  return (
    <>
      <div className="mr-auto min-w-0 break-words">
        {name && <strong className="block">{name}</strong>}
        <code className="select-all">{account}</code>
      </div>
      {editable && (editing ? (
        <form className="admin-form order-last w-full" onSubmit={event => {
          event.preventDefault()
          if (!rename.isPending) rename.mutate(String(new FormData(event.currentTarget).get('name')).trim())
        }}>
          <Input autoFocus aria-label={'Display name for ' + account} name="name" maxLength={80}
            placeholder="Display name" defaultValue={name ?? ''} disabled={rename.isPending}
            onKeyDown={event => { if (event.key === 'Escape') setEditing(false) }} />
          <Button type="submit" disabled={rename.isPending}>{rename.isPending ? 'Saving…' : 'Save name'}</Button>
          <Button type="button" variant="ghost" onClick={() => setEditing(false)} disabled={rename.isPending}>Cancel</Button>
          <small className="w-full text-muted-foreground">Shown in this project, including past activity. Leave blank to clear.</small>
          {rename.isError && <p role="alert" className="text-destructive">{formatSupabaseError(rename.error)}</p>}
        </form>
      ) : (
        <Button size="sm" variant="outline" onClick={() => { rename.reset(); setEditing(true) }}>
          {name ? 'Rename' : 'Set name'}
        </Button>
      ))}
    </>
  )
}

export function Members({ userId }: { userId: string }) {
  const project = useProject()
  const names = useQuery(memberNameOptions(project.id))
  const roles: Role[] = project.role === 'owner' ? ['reviewer', 'viewer', 'admin'] : ['reviewer', 'viewer']
  const [email, setEmail] = useState('')
  const [link, setLink] = useState<{ email: string; url: string }>()
  const [copyStatus, setCopyStatus] = useState('')
  const [role, setRole] = useState<Role>('reviewer')
  const client = useQueryClient()
  const queryKey = ['team', project.id]
  const team = useQuery({
    queryKey,
    queryFn: async () => {
      const [members, invitations] = await Promise.all([
        supabase.rpc('list_project_members', { p_project: project.id }),
        supabase.from('project_invitations').select('id,email,role,expires_at')
          .eq('project_id', project.id).order('email'),
      ])
      if (members.error) throw members.error
      if (invitations.error) throw invitations.error
      return { members: members.data, invitations: invitations.data }
    },
    refetchOnWindowFocus: 'always',
    refetchInterval: 60_000,
  })
  const invite = useMutation({
    mutationFn: async () => {
      const { data, error } = await supabase.rpc('create_invite_link', {
        p_project: project.id, p_email: email.trim(), p_role: role,
      })
      if (error) throw error
      setLink({ email: email.trim().toLowerCase(), url: window.location.origin + '/#invite=' + data })
      setCopyStatus('')
    },
    onSuccess: async () => {
      setEmail('')
      setRole('reviewer')
      await client.invalidateQueries({ queryKey })
    },
  })
  const cancel = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from('project_invitations').delete().eq('id', id).select('id').single()
      if (error) throw error
    },
    onSettled: () => client.invalidateQueries({ queryKey }),
  })
  const update = useMutation({
    mutationFn: async ({ target, next }: { target: string; next: Role | null }) => {
      const { error } = await supabase.rpc('set_project_member', {
        p_project_id: project.id, p_user_id: target, p_role: next,
      })
      if (error) throw error
    },
    onSuccess: async () => {
      await Promise.all([client.invalidateQueries({ queryKey }), client.invalidateQueries({ queryKey: ['members', project.id] })])
    },
  })
  if (team.isPending) return <Loading title="Loading members…" />
  if (team.isError) return <Failure error={team.error} retry={team.refetch} />
  const options = roles.map(item => <option key={item} value={item}>{item}</option>)
  return (
    <section className="panel padded">
      <h2>Members</h2>
      <p>Share a private link with your teammate. No email will be sent.</p>
      <form className="admin-form" onSubmit={event => {
        event.preventDefault()
        if (!invite.isPending && roles.includes(role)) invite.mutate()
      }}>
        <Input required type="email" aria-label="Invite email" placeholder="teammate@example.com"
          maxLength={254} disabled={invite.isPending} value={email}
          onChange={event => { setEmail(event.target.value); invite.reset() }} />
        <div className="relative">
          <select aria-label="New member role" value={role} disabled={invite.isPending}
            onChange={event => setRole(event.target.value as Role)}>{options}</select>
          <ChevronDown size={16} />
        </div>
        <Button type="submit" disabled={!email.trim() || invite.isPending}>{invite.isPending ? 'Creating…' : 'Create invite'}</Button>
      </form>
      {link && team.data.invitations.some(item => item.email === link.email) && (
        <div className="space-y-3 rounded-lg bg-muted p-4">
          <p className="break-words">Only share this link with <strong>{link.email}</strong>. It expires in 7 days
            and works once. Copy it now. To replace a lost link, cancel the invite and create another.</p>
          <div className="admin-form">
            <Input aria-label="Invite link" readOnly value={link.url} onFocus={event => event.target.select()} />
            <Button variant="outline" onClick={async () => {
              try {
                await navigator.clipboard.writeText(link.url)
                setCopyStatus('Link copied.')
              } catch {
                setCopyStatus('Select the link and copy it manually.')
              }
            }}><Copy /> Copy invite link</Button>
          </div>
          {copyStatus && <p role="status">{copyStatus}</p>}
        </div>
      )}
      {invite.isError && <p role="alert" className="text-destructive">{formatSupabaseError(invite.error)}</p>}
      {cancel.isError && <p role="alert" className="text-destructive">{formatSupabaseError(cancel.error)}</p>}
      {update.isError && <p role="alert" className="text-destructive">{formatSupabaseError(update.error)}</p>}
      {names.isError && <Failure error={names.error} retry={names.refetch} />}
      <ul className="divide-y">
        {team.data.invitations.map(item => (
          <li key={item.id} className="member-row">
            <code>{item.email}</code>
            <span className="rounded bg-muted px-2 py-1 text-sm">
              {Date.parse(item.expires_at) <= team.dataUpdatedAt ? 'Expired' : 'Pending'}
            </span>
            <span className="capitalize">{item.role}</span>
            {roles.includes(item.role) && <Button variant="ghost" size="sm" disabled={cancel.isPending}
              onClick={() => {
                if (window.confirm('Cancel the invitation for ' + item.email + '?')) {
                  if (link?.email === item.email) setLink(undefined)
                  cancel.mutate(item.id)
                }
              }}>Cancel invite</Button>}
          </li>
        ))}
        {team.data.members.map(member => (
          <li key={member.user_id} className="member-row">
            <MemberName id={member.user_id} account={member.email ?? member.user_id}
              editable={names.isSuccess && (project.role === 'owner' || member.user_id === userId || roles.includes(member.role))} />
            {userId === member.user_id || !roles.includes(member.role) ? <span><span className="capitalize">{member.role}</span>{userId === member.user_id && ' (you)'}</span>
              : <>
                <div className="relative">
                  <select aria-label={'Role for ' + (member.email ?? member.user_id)} value={member.role} disabled={update.isPending}
                    onChange={event => update.mutate({ target: member.user_id, next: event.target.value as Role })}>
                    {options}
                  </select>
                  <ChevronDown size={16} />
                </div>
                <Button variant="ghost" disabled={update.isPending} onClick={() => {
                  if (window.confirm('Remove ' + (member.email ?? member.user_id) + ' from ' + project.name + '?')) {
                    update.mutate({ target: member.user_id, next: null })
                  }
                }}>Remove</Button>
              </>}
          </li>
        ))}
      </ul>
    </section>
  )
}
