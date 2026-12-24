import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { ArrowUpRight, Database, PencilLine, Trash2 } from 'lucide-react'
import { PageHeading } from '@/components/layout/PageHeading'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { buttonVariants } from '@/components/ui/button-variants'
import { Link, useSearchParams } from 'react-router-dom'
import { Empty, Loading, Failure } from '@/components/layout/Feedback'
import { useProject } from '@/features/projects/useProject'
import { isAdmin, projectPath } from '@/features/projects/access'
import { supabase } from '@/lib/supabase/client'
import { formatSupabaseError } from '@/lib/supabase/errors'
import { useDatasets } from './queries'

export function Datasets() {
  const project = useProject()
  const admin = isAdmin(project.role)
  const query = useDatasets(project.id, admin)
  const client = useQueryClient()
  const [params, setParams] = useSearchParams()
  const [editing, setEditing] = useState<{ id: string; name: string }>()
  const newName = editing?.name.trim()

  function refreshDatasets() {
    return Promise.all(['datasets', 'imports', 'calibration', 'assignments'].map(key => {
      const queryKey = [key, project.id]
      client.removeQueries({ queryKey, type: 'inactive' })
      return client.invalidateQueries({ queryKey })
    }))
  }

  const rename = useMutation({
    mutationFn: async ({ id, name }: { id: string; name: string }) => {
      const { error } = await supabase.rpc('rename_dataset', { p_dataset_id: id, p_name: name })
      if (error) throw error
    },
    onSuccess: async () => {
      await refreshDatasets()
      setEditing(undefined)
    },
  })
  const deletion = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.rpc('delete_dataset', { p_dataset_id: id })
      if (error) throw error
    },
    onSuccess: async id => {
      for (const key of ['samples', 'statistics', 'exports']) {
        client.removeQueries({ queryKey: [key, id] })
      }
      client.removeQueries({ queryKey: ['history'], type: 'inactive' })
      await refreshDatasets()
    },
  })

  function confirmDelete(id: string, name: string) {
    if (!window.confirm('Permanently delete “' + name + '” from “' + project.name + '”?\n\n' +
      'This deletes all samples, annotations, history, assignments, import records, stored exports and calibration rounds. ' +
      'This cannot be undone.')) return
    deletion.mutate(id, { onSuccess: () => {
      if (params.get('dataset') === id) setParams({}, { replace: true })
    } })
  }
  if (query.isPending) return <Loading />
  if (query.isError) return <Failure error={query.error} retry={query.refetch} />
  return (
    <>
      <PageHeading title="Datasets">
        {admin && <Link className={buttonVariants()} to={projectPath(project.id, 'imports')}>Import JSON</Link>}
      </PageHeading>
      <p>{query.data.filter(d => d.ready_at).length} ready</p>
      {deletion.isError && <p role="alert" className="text-destructive">{formatSupabaseError(deletion.error)}</p>}
      {query.data.length ? <div className="panel divide-y">
        {query.data.map(d => admin && editing?.id === d.id ? (
          <form key={d.id} className="admin-form py-3" onSubmit={event => {
            event.preventDefault()
            if (!rename.isPending && newName && newName !== d.name) rename.mutate({ id: d.id, name: newName })
          }}>
            <Input autoFocus required aria-label="Dataset name" value={editing.name} disabled={rename.isPending}
              onChange={event => {
                if (rename.isError) rename.reset()
                setEditing({ id: d.id, name: event.target.value })
              }}
              onKeyDown={event => { if (event.key === 'Escape') setEditing(undefined) }} />
            <Button type="submit" disabled={rename.isPending || !newName || newName === d.name}>
              {rename.isPending ? 'Saving…' : 'Save name'}
            </Button>
            <Button type="button" variant="ghost" disabled={rename.isPending} onClick={() => setEditing(undefined)}>Cancel</Button>
            {rename.isError && <p role="alert" className="w-full text-destructive">{formatSupabaseError(rename.error)}</p>}
          </form>
        ) : (
          <div key={d.id} className="flex items-center gap-2">
            {d.ready_at ? (
              <Link className="list-row min-w-0 flex-1 hover:bg-muted" to={projectPath(project.id) + '?dataset=' + d.id}>
                <Database size={18} className="text-foreground shrink-0" />
                <strong className="truncate">{d.name}</strong>
                <time className="ml-auto text-muted-foreground text-sm max-sm:hidden">{new Date(d.ready_at).toLocaleDateString()}</time>
                <ArrowUpRight size={18} />
              </Link>
            ) : (
              <div className="list-row min-w-0 flex-1">
                <Database size={18} />
                <strong className="truncate">{d.name}</strong>
                <span className="ml-auto text-muted-foreground text-sm">Incomplete</span>
              </div>
            )}
            {admin && <Button variant="outline" size="sm" disabled={deletion.isPending || rename.isPending}
              aria-label={'Rename dataset ' + d.name} onClick={() => {
                rename.reset()
                setEditing({ id: d.id, name: d.name })
              }}>
              <PencilLine /><span className="max-sm:sr-only">Rename</span>
            </Button>}
            {admin && <Button variant="destructive" size="sm" disabled={deletion.isPending || rename.isPending}
              aria-label={'Delete dataset ' + d.name} onClick={() => confirmDelete(d.id, d.name)}>
              <Trash2 />{deletion.isPending && deletion.variables === d.id ? 'Deleting…' : 'Delete'}
            </Button>}
          </div>
        ))}
      </div> : <Empty title="No datasets ready">Completed imports will appear here.</Empty>}
    </>
  )
}
