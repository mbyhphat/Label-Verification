import { useQuery } from '@tanstack/react-query'
import { useSearchParams } from 'react-router-dom'
import { ArrowLeft, ArrowRight, LockKeyhole } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Empty, Failure, Loading } from '@/components/layout/Feedback'
import { DatasetScope } from '@/features/datasets/DatasetScope'
import { supabase } from '@/lib/supabase/client'

const pageSize = 50
const statuses = ['pending', 'draft', 'completed'] as const

// Browsing a queue is read-only. A preview must never acquire an editing lease.
function SampleList({ datasetId }: { datasetId: string }) {
  const [params, setParams] = useSearchParams()
  const status = statuses.find(value => value === params.get('status'))
  const raw = Number(params.get('after') ?? -1)
  const after = Number.isSafeInteger(raw) && raw >= -1 && raw <= 2147483647 ? raw : -1
  const query = useQuery({
    queryKey: ['samples', datasetId, status, after],
    queryFn: async ({ signal }) => {
      const { data, error } = await supabase.rpc('list_samples', {
        p_dataset_id: datasetId, p_after: after, p_limit: pageSize + 1, p_status: status,
      }).abortSignal(signal)
      if (error) throw error
      return data
    },
  })

  function go(filter?: string, cursor?: number) {
    const search = new URLSearchParams({ dataset: datasetId })
    if (filter) search.set('status', filter)
    if (cursor != null) search.set('after', String(cursor))
    setParams(search)
  }

  return (
    <>
      <div className="segmented self-start" role="group" aria-label="Filter by status">
        {['all', ...statuses].map(value => (
          <button type="button" key={value} className="capitalize" aria-pressed={value === (status ?? 'all')}
            onClick={() => go(value === 'all' ? undefined : value)}>{value}</button>
        ))}
      </div>
      {query.isPending ? <Loading /> : query.isError ? <Failure error={query.error} retry={query.refetch} />
        : !query.data.length ? <Empty title="No samples found">Try a different status or dataset.</Empty>
        : <section className="sample-list" aria-label="Samples">
          <div className="sample-row column-labels" aria-hidden="true">
            <span>Sample</span><span>Text preview</span><span>Tags</span><span>Status</span>
          </div>
          {query.data.slice(0, pageSize).map(row => (
            <div className="sample-row" key={row.id}>
              <code className="text-muted-foreground">#{String(row.sample_index + 1).padStart(5, '0')}</code>
              <span className="preview" title={row.preview}>{row.preview}</span>
              <small>
                {row.tag_count.toLocaleString('en-US')}
                <span className="tag-unit"> {row.tag_count === 1 ? 'tag' : 'tags'}</span>
              </small>
              <span className={'status capitalize ' + row.review_status}>
                {row.review_status}
                {row.approved_at && <LockKeyhole size={16} aria-label="Locked by admin" />}
              </span>
            </div>
          ))}
        </section>}
      <div className="flex justify-between">
        {after >= 0 && <Button variant="outline" onClick={() => go(status)}><ArrowLeft />First page</Button>}
        {query.data && query.data.length > pageSize &&
          <Button className="ml-auto" variant="outline" onClick={() => go(status, query.data[pageSize - 1].sample_index)}>
            Next page <ArrowRight />
          </Button>}
      </div>
    </>
  )
}

export function Review() {
  return <DatasetScope title="Review">{id => <SampleList datasetId={id} />}</DatasetScope>
}
