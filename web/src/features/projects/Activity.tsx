import { ImportForm } from '../imports/ImportForm'
import { PageHeading } from '@/components/layout/PageHeading'
import { useQuery } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase/client'
import { Failure, Loading } from '@/components/layout/Feedback'
import { Exports } from '../exports/Exports'
import { ReviewerId } from '../review/ReviewerId'
import { useProject } from './useProject'
import { formatCount } from '@/features/statistics/model'

type Kind = 'imports' | 'exports'

function RecentImports({ projectId }: { projectId: string }) {
  const query = useQuery({
    queryKey: ['imports', projectId],
    queryFn: async ({ signal }) => {
      const { data, error } = await supabase.from('import_runs')
        .select('id,created_at,created_by,next_index,sample_count,completed_at,datasets(name)')
        .eq('project_id', projectId).order('created_at', { ascending: false }).limit(50).abortSignal(signal)
      if (error) throw error
      return data.map(row => ({ ...row, title: row.datasets?.name ?? 'Dataset',
        summary: (row.completed_at ? 'Complete' : 'Incomplete') + ' · ' + formatCount(row.next_index) + ' / ' + formatCount(row.sample_count) }))
    },
  })
  if (query.isPending) return <Loading />
  if (query.isError) return <Failure error={query.error} retry={query.refetch} />
  if (!query.data.length) return null
  return (
    <section className="panel divide-y">
      <h2 className="list-row">Recent imports</h2>
      {query.data.map(row => (
        <div className="list-row flex-wrap" key={row.id}>
          <code title={row.id}>{row.id.slice(0, 8)}</code>
          <strong className="break-all">{row.title}</strong>
          <span>{row.summary} samples</span>
          <small>By <ReviewerId id={row.created_by} /></small>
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
      <RecentImports projectId={project.id} />
    </>
  )
  return <Exports />
}
