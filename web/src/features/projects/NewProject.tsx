import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from 'react-router-dom'
import { PageHeading } from '@/components/layout/PageHeading'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { supabase } from '@/lib/supabase/client'
import { formatSupabaseError } from '@/lib/supabase/errors'
import { projectPath, type Project } from './access'
import { useProject } from './useProject'

export function NewProject({ userId }: { userId: string }) {
  const project = useProject()
  const [name, setName] = useState('')
  const client = useQueryClient()
  const navigate = useNavigate()
  const create = useMutation({
    mutationFn: async () => {
      const { data, error } = await supabase.rpc('create_project', { p_name: name.trim() })
      if (error) throw error
      return data
    },
    onSuccess: async id => {
      const key = ['memberships', userId]
      await client.cancelQueries({ queryKey: key })
      client.setQueryData<Project[]>(key, (current = []) => [
        ...current.filter(item => item.id !== id), { id, name: name.trim(), role: 'owner' },
      ])
      void client.invalidateQueries({ queryKey: key })
    },
  })
  return (
    <>
      <PageHeading title="New project" />
      <form className="max-w-lg space-y-5" onSubmit={event => {
        event.preventDefault()
        if (name.trim() && !create.isPending) create.mutate(undefined, {
          onSuccess: id => navigate(projectPath(id, 'settings'), { replace: true }),
        })
      }}>
        <label className="block space-y-2">
          <span className="font-medium">Project name</span>
          <Input required value={name} disabled={create.isPending} onChange={event => setName(event.target.value)} />
        </label>
        <p>You'll be the owner. Add members and labels in Settings or import a dataset to detect its labels.</p>
        {create.isError && <p role="alert" className="text-destructive">{formatSupabaseError(create.error)}</p>}
        <div className="flex items-center gap-5">
          <Button type="submit" disabled={!name.trim() || create.isPending}>Create project</Button>
          <Link className="text-link underline" to={projectPath(project.id)}>Cancel</Link>
        </div>
      </form>
    </>
  )
}
