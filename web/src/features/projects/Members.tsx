import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ChevronDown } from 'lucide-react'
import { Failure, Loading } from '@/components/layout/Feedback'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { supabase } from '@/lib/supabase/client'
import { formatSupabaseError } from '@/lib/supabase/errors'
import type { Role } from './access'
import { useProject } from './useProject'

export function Members({ userId }: { userId: string }) {
  const project = useProject()
  const roles: Role[] = project.role === 'owner' ? ['reviewer', 'viewer', 'admin'] : ['reviewer', 'viewer']
  const [id, setId] = useState('')
  const [role, setRole] = useState<Role>('reviewer')
  const client = useQueryClient()
  const queryKey = ['members', project.id]
  const members = useQuery({
    queryKey,
    queryFn: async ({ signal }) => {
      const { data, error } = await supabase.from('project_members').select('user_id,role')
        .eq('project_id', project.id).order('role').order('user_id').abortSignal(signal)
      if (error) throw error
      return data
    },
  })
  const update = useMutation({
    mutationFn: async ({ target, next }: { target: string; next: Role | null }) => {
      const { error } = await supabase.rpc('set_project_member', {
        p_project_id: project.id, p_user_id: target, p_role: next,
      })
      if (error) throw error
    },
    onSuccess: async (_, { target }) => {
      if (target === id) setId('')
      await client.invalidateQueries({ queryKey })
    },
  })
  if (members.isPending) return <Loading title="Loading members…" />
  if (members.isError) return <Failure error={members.error} retry={members.refetch} />
  const exists = members.data.some(member => member.user_id === id)
  const valid = /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id)
  const options = roles.map(item => <option key={item} value={item}>{item}</option>)
  return (
    <section className="panel padded">
      <h2>Members</h2>
      <p>Ask a teammate to sign in and share their user ID from the sidebar or welcome screen.</p>
      <form className="admin-form" onSubmit={event => {
        event.preventDefault()
        if (valid && !exists && !update.isPending && roles.includes(role)) update.mutate({ target: id, next: role })
      }}>
        <Input required aria-label="User ID" placeholder="User ID" disabled={update.isPending} value={id}
          onChange={event => setId(event.target.value.trim().toLowerCase())} />
        <div className="relative">
          <select aria-label="New member role" value={role} disabled={update.isPending}
            onChange={event => setRole(event.target.value as Role)}>{options}</select>
          <ChevronDown size={16} />
        </div>
        <Button type="submit" variant="outline" disabled={!valid || exists || update.isPending}>Add member</Button>
      </form>
      {exists && <p role="status">This user is already a member.</p>}
      {id && !valid && <p role="status">Enter the full user ID, including hyphens.</p>}
      {update.isError && <p role="alert" className="text-destructive">{formatSupabaseError(update.error)}</p>}
      <ul className="divide-y">
        {members.data.map(member => (
          <li key={member.user_id} className="member-row">
            <code className="select-all">{member.user_id}</code>
            {userId === member.user_id || !roles.includes(member.role) ? <span><span className="capitalize">{member.role}</span>{userId === member.user_id && ' (you)'}</span>
              : <>
                <div className="relative">
                  <select aria-label={'Role for ' + member.user_id} value={member.role} disabled={update.isPending}
                    onChange={event => update.mutate({ target: member.user_id, next: event.target.value as Role })}>
                    {options}
                  </select>
                  <ChevronDown size={16} />
                </div>
                <Button variant="ghost" disabled={update.isPending} onClick={() => {
                  if (window.confirm('Remove ' + member.user_id + ' from ' + project.name + '?')) {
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
