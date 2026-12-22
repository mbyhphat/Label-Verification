import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { Failure, Loading } from '@/components/layout/Feedback'
import { PageHeading } from '@/components/layout/PageHeading'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { supabase } from '@/lib/supabase/client'
import { formatSupabaseError } from '@/lib/supabase/errors'
import { validLabel } from '../imports/training'
import { Members } from './Members'
import { projectPath } from './access'
import { useProject } from './useProject'
import { useProjectLabels } from './queries'

function ProjectLabels({ projectId }: { projectId: string }) {
  const labels = useProjectLabels(projectId)
  const client = useQueryClient()
  const [input, setInput] = useState('')
  const add = useMutation({
    mutationFn: async (names: string[]) => {
      const { error } = await supabase.rpc('add_project_labels', { p_project_id: projectId, p_labels: names })
      if (error) throw error
    },
    onSuccess: async () => {
      setInput('')
      await client.invalidateQueries({ queryKey: ['labels', projectId] })
    },
  })
  const names = [...new Set(input.split(',').map(label => label.trim()).filter(Boolean))]
  const invalid = names.some(label => !validLabel(label))
  return (
    <section className="panel padded">
      <h2>Project labels</h2>
      <p>Imports add labels automatically. Separate additional labels with commas.</p>
      <form className="admin-form" onSubmit={event => {
        event.preventDefault()
        if (names.length && !invalid && !add.isPending) add.mutate(names)
      }}>
        <Input aria-label="New labels" placeholder="PRESSURE, TEMPERATURE" required disabled={add.isPending}
          value={input} onChange={event => setInput(event.target.value)} />
        <Button type="submit" variant="outline" disabled={invalid || !names.length || add.isPending}>Add labels</Button>
      </form>
      {invalid && <p role="alert">Each label must be valid text of up to 128 characters.</p>}
      {add.isError && <p role="alert" className="text-destructive">{formatSupabaseError(add.error)}</p>}
      {labels.isPending ? <Loading /> : labels.isError ? <Failure error={labels.error} retry={labels.refetch} />
        : labels.data.length ? <div className="flex flex-wrap gap-2">
          {labels.data.map(label => <code key={label} className="rounded bg-muted px-2 py-1 text-sm break-all">{label}</code>)}
        </div> : <p>No labels configured.</p>}
    </section>
  )
}

export function Settings({ userId }: { userId: string }) {
  const project = useProject()
  return (
    <>
      <PageHeading title="Project settings" />
      <section className="panel padded">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="break-all">{project.name}</h2>
          <Link className="text-link underline" to={projectPath(project.id, 'imports')}>Import dataset</Link>
        </div>
        <p className="break-all">Project ID <code>{project.id}</code></p>
        <p>Your role <strong className="capitalize text-foreground">{project.role}</strong></p>
      </section>
      <Members userId={userId} />
      <ProjectLabels projectId={project.id} />
    </>
  )
}
