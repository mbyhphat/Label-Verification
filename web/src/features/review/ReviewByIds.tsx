import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { useMutation } from '@tanstack/react-query'
import { ArrowLeft, ClipboardList, FileUp } from 'lucide-react'
import { Failure, Loading } from '@/components/layout/Feedback'
import { Button } from '@/components/ui/button'
import { formatSupabaseError } from '@/lib/supabase/errors'
import { AssignmentForm } from '../assignments/AssignmentForm'
import { isAdmin, projectPath } from '../projects/access'
import { useAssignmentMembers } from '../projects/queries'
import { useProject } from '../projects/useProject'
import { resolveIds, type IdQueue } from './id-queue'

export function ReviewByIds({ datasetId, close, children }: {
  datasetId: string; close: () => void; children: (queue: IdQueue) => ReactNode
}) {
  const project = useProject()
  const navigate = useNavigate()
  const [assigning, setAssigning] = useState(false)
  const team = useAssignmentMembers(project.id, assigning)
  const input = useRef<HTMLInputElement>(null)
  const active = useRef<AbortController | null>(null)
  useEffect(() => () => active.current?.abort(), [])
  const upload = useMutation({
    mutationFn: (file: File) => {
      active.current = new AbortController()
      return resolveIds(datasetId, file, active.current.signal)
    },
  })
  const queue = upload.data
  return <>
    <section className="space-y-3 border-b pb-4" aria-label="Review by IDs">
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="ghost" onClick={close}><ArrowLeft />Back to review</Button>
        <h2 className="mr-auto">Review by IDs</h2>
        {!assigning && <Button variant="outline" disabled={upload.isPending} onClick={() => input.current?.click()}>
          <FileUp />{queue ? 'Choose another file' : 'Choose file'}
        </Button>}
        <input type="file" hidden ref={input} aria-label="Sample ID file" accept=".csv,.json" onChange={event => {
          const file = event.target.files?.[0]
          if (file) upload.mutate(file)
          event.target.value = ''
        }} />
        {isAdmin(project.role) && !!queue?.rows.length && !assigning &&
          <Button onClick={() => setAssigning(true)}><ClipboardList />Assign matched samples</Button>}
      </div>
      {!queue && <p>Choose a JSON array of UUIDs or exported rows, or a CSV with a <code>sample_id</code> column.
        Include <code>version</code> to flag changes. For one fold, select a file containing only that fold’s rows.</p>}
      {upload.isPending && <p role="status">Matching sample IDs…</p>}
      {upload.isError && <p role="alert" className="text-destructive">{formatSupabaseError(upload.error)}</p>}
      {queue && <>
        <p role="status" className="wrap-anywhere">
          <strong className="text-foreground">{queue.rows.length} of {queue.versions.size} IDs matched</strong>
          {' · '}{upload.variables.name}
          {!!queue.duplicates && ' · ' + queue.duplicates + ' duplicate ' + (queue.duplicates === 1 ? 'ID' : 'IDs') + ' skipped'}
          {!!queue.changed && <strong className="text-destructive"> · {queue.changed} {queue.changed === 1 ? 'version mismatch' : 'version mismatches'} at upload</strong>}
        </p>
        {!!queue.missing.length && <details>
          <summary className="cursor-pointer text-destructive">
            {queue.missing.length} {queue.missing.length === 1 ? 'ID' : 'IDs'} not found in this dataset
          </summary>
          <pre className="mt-2 max-h-40 overflow-auto text-sm">{queue.missing.join('\n')}</pre>
        </details>}
      </>}
    </section>
    {queue && !!queue.rows.length && (assigning
      ? team.isError ? <Failure error={team.error} retry={team.refetch} /> : !team.data ? <Loading /> :
        <AssignmentForm members={team.data} initialDataset={datasetId} sampleIds={queue.rows.map(row => row.id)}
          open={id => {
            if (id) void navigate(projectPath(project.id, 'assignments') + '?dataset=' + datasetId + '&assignment=' + id)
            else setAssigning(false)
          }} />
      : children(queue))}
  </>
}
