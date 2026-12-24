import { useEffect, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, ArrowRight, Download } from 'lucide-react'
import { Failure, Loading } from '@/components/layout/Feedback'
import { Button } from '@/components/ui/button'
import { DatasetScope } from '../datasets/DatasetScope'
import { useProject } from '../projects/useProject'
import { memberNameOptions } from '../projects/queries'
import { ReviewerId } from '../review/ReviewerId'
import { formatCount } from '../statistics/model'
import { supabase } from '@/lib/supabase/client'
import { formatSupabaseError } from '@/lib/supabase/errors'
import { auditData, createBatch, downloadJson, selections, trainingData, type Batch, type Selection } from './download'

const pageSize = 20

function ExportPanel({ datasetId }: { datasetId: string }) {
  const project = useProject()
  const client = useQueryClient()
  const [selection, setSelection] = useState<Selection>('completed')
  const [offset, setOffset] = useState(0)
  const [progress, setProgress] = useState<{ count: number; total: number }>()
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const active = useRef<AbortController | null>(null)
  useEffect(() => () => { active.current?.abort() }, [])

  const history = useQuery({
    queryKey: ['exports', datasetId, offset],
    staleTime: 0,
    queryFn: async ({ signal }) => {
      const { data, error } = await supabase.from('export_batches')
        .select('id,dataset_id,created_at,created_by,selection,sample_count')
        .eq('dataset_id', datasetId).order('created_at', { ascending: false }).order('id', { ascending: false })
        .range(offset, offset + pageSize).abortSignal(signal)
      if (error) throw error
      return data
    },
  })

  async function download(source: 'create' | 'audit' | Batch) {
    if (active.current) return
    const controller = new AbortController()
    active.current = controller
    const { signal } = controller
    const update = (count: number, total: number) => setProgress({ count, total })
    setError('')
    setNotice('')
    update(0, 0)
    let batch: Batch | null = null
    try {
      if (source === 'audit') {
        const names = await client.fetchQuery({ ...memberNameOptions(project.id), staleTime: 0 })
        const events = await auditData(datasetId, signal, update)
        signal.throwIfAborted()
        if (events.length) downloadJson('audit-' + datasetId + '.json',
          events.map(event => ({ ...event, actor_name: names.get(event.actor_id) ?? null })))
        setNotice(events.length ? 'Audit download started · ' + formatCount(events.length) + ' events.' : 'No audit events yet.')
        return
      }
      batch = source === 'create' ? await createBatch(datasetId, selection, signal) : source
      if (!batch) {
        setNotice('No samples match this selection. No batch was created.')
        return
      }
      if (source === 'create') {
        setOffset(0)
        void client.invalidateQueries({ queryKey: ['exports', datasetId] })
      }
      const rows = await trainingData(batch, signal, update)
      signal.throwIfAborted()
      downloadJson('output_train_format.json', rows)
      setNotice('Download started · ' + formatCount(rows.length) + ' samples from batch ' + batch.id.slice(0, 8) + '.')
    } catch (reason) {
      if (source === 'create' && !batch) void client.invalidateQueries({ queryKey: ['exports', datasetId] })
      if (!signal.aborted) setError(formatSupabaseError(reason) + (batch
        ? ' Retry batch ' + batch.id.slice(0, 8) + ' from export history.'
        : source === 'create' ? ' Check export history before creating another batch.' : ''))
    } finally {
      active.current = null
      setProgress(undefined)
    }
  }

  return (
    <>
      <section className="export-options">
        <fieldset disabled={!!progress}>
          <legend>Training data</legend>
          {Object.entries(selections).map(([key, item]) => (
            <label key={key}>
              <input type="radio" name="selection" value={key} checked={selection === key}
                onChange={() => { setSelection(key as Selection); setNotice(''); setError('') }} />
              <span><strong>{item.title}</strong><small>{item.description}</small></span>
            </label>
          ))}
        </fieldset>
        <div className="space-y-4">
          <h2>Download JSON</h2>
          <p>Each row includes the sample ID, original index and version alongside the text, language and tags.
            Keep these fields when splitting data for Review by IDs.</p>
          {(selection === 'approved' || selection === 'new_approved') &&
            <p>Creating this batch marks its versions as exported, even if the download stops. Retry from export history.</p>}
          <Button disabled={!!progress} onClick={() => download('create')}><Download />Create &amp; download</Button>
          <div className="border-t pt-4 space-y-2">
            <h3 className="font-medium">Audit log</h3>
            <p>Includes user IDs, current display names and changes to text and tags. Downloaded separately from training data.</p>
            <Button variant="outline" disabled={!!progress} onClick={() => download('audit')}><Download />Download audit</Button>
          </div>
        </div>
      </section>
      {progress && <div role="status">
        {progress.total ? <>
          <progress className="report-progress" aria-label="Download progress" value={progress.count} max={progress.total} />
          <p>{formatCount(progress.count)} of {formatCount(progress.total)} rows</p>
        </> : 'Preparing export…'}
      </div>}
      {notice && <p role="status">{notice}</p>}
      {error && <p role="alert" className="text-destructive">{error}</p>}
      <section className="border-t pt-6 space-y-4">
        <h2>Export history</h2>
        {history.isPending ? <Loading /> : history.isError ? <Failure error={history.error} retry={history.refetch} />
          : !history.data.length ? <p>No training batches yet.</p> :
            <ul className="divide-y">
              {history.data.slice(0, pageSize).map(batch => (
                <li key={batch.id} className="export-row">
                  <div>
                    <strong>{selections[batch.selection].title}</strong> · {formatCount(batch.sample_count)} samples
                    <p className="text-sm"><code title={batch.id}>{batch.id.slice(0, 8)}</code> · {new Date(batch.created_at).toLocaleString()}</p>
                  </div>
                  <small>By <ReviewerId id={batch.created_by} /></small>
                  <Button variant="outline" size="sm" disabled={!!progress}
                    onClick={() => download(batch)}><Download />Download again</Button>
                </li>
              ))}
            </ul>}
        <div className="flex justify-between">
          {offset > 0 && <Button variant="outline" onClick={() => setOffset(offset - pageSize)}><ArrowLeft />Newer</Button>}
          {history.data && history.data.length > pageSize &&
            <Button variant="outline" className="ml-auto" onClick={() => setOffset(offset + pageSize)}>Older <ArrowRight /></Button>}
        </div>
      </section>
    </>
  )
}

export function Exports() {
  return <DatasetScope title="Exports">{id => <ExportPanel datasetId={id} />}</DatasetScope>
}
