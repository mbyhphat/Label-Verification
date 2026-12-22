import { ImportForm } from '../imports/ImportForm'
import { PageHeading } from '@/components/layout/PageHeading'
import { useQuery } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase/client'
import { Failure, Loading, Empty } from '@/components/layout/Feedback'
import { DatasetScope } from '@/features/datasets/DatasetScope'
import { useProject } from './useProject'
import { formatCount } from '@/features/statistics/model'

type Kind = 'imports' | 'exports'

function RecentRuns({ kind, scopeId }: { kind: Kind; scopeId: string }) {
  const query = useQuery({
    queryKey: [kind, scopeId],
    queryFn: async ({ signal }) => {
      if (kind === 'imports') {
        const { data, error } = await supabase.from('import_runs')
          .select('id,created_at,next_index,sample_count,completed_at,datasets(name)')
          .eq('project_id', scopeId).order('created_at', { ascending: false }).limit(50).abortSignal(signal)
        if (error) throw error
        return data.map(row => ({ ...row, title: row.datasets?.name ?? 'Dataset',
          summary: (row.completed_at ? 'Complete' : 'Incomplete') + ' · ' + formatCount(row.next_index) + ' / ' + formatCount(row.sample_count) }))
      }
      const { data, error } = await supabase.from('export_batches')
        .select('id,created_at,selection,sample_count')
        .eq('dataset_id', scopeId).order('created_at', { ascending: false }).limit(50).abortSignal(signal)
      if (error) throw error
      return data.map(row => ({ ...row, title: row.selection.replaceAll('_', ' '), summary: formatCount(row.sample_count) }))
    },
  })
  if (query.isPending) return <Loading />
  if (query.isError) return <Failure error={query.error} retry={query.refetch} />
  if (!query.data.length && kind === 'imports') return null
  if (!query.data.length) return <Empty title={'No ' + kind + ' yet'}>Recent {kind} will appear here.</Empty>
  return (
    <section className="panel divide-y">
      <h2 className="list-row">Recent {kind}</h2>
      {query.data.map(row => (
        <div className="list-row flex-wrap" key={row.id}>
          <code title={row.id}>{row.id.slice(0, 8)}</code>
          <strong className="break-all">{row.title}</strong>
          <span>{row.summary} samples</span>
          <time className="text-muted-foreground text-sm sm:ml-auto">{new Date(row.created_at).toLocaleString()}</time>
        </div>
      ))}
    </section>
  )
}

export function Activity({ kind }: { kind: Kind }) {
  const project = useProject()
  if (kind === 'imports') return (
    <>
      <PageHeading title="Imports" />
      <ImportForm />
      <RecentRuns kind={kind} scopeId={project.id} />
    </>
  )
  return <DatasetScope title="Exports">{id => <RecentRuns kind={kind} scopeId={id} />}</DatasetScope>
}
