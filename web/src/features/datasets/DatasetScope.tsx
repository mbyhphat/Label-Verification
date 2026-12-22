import { PageHeading } from '@/components/layout/PageHeading'
import type { ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'
import { useSearchParams } from 'react-router-dom'
import { Empty, Failure, Loading } from '@/components/layout/Feedback'
import { useProject } from '@/features/projects/useProject'
import { useDatasets } from './queries'

export function DatasetScope({ title, children }: { title: string; children: (datasetId: string) => ReactNode }) {
  const project = useProject()
  const query = useDatasets(project.id)
  const [params, setParams] = useSearchParams()
  const selected = query.data?.find(d => d.id === params.get('dataset')) ?? query.data?.[0]

  return (
    <>
      <PageHeading title={title}>
        {selected && <label className="dataset-select"><span>Dataset</span>
          <select value={selected.id} aria-label="Dataset"
            onChange={event => setParams({ dataset: event.target.value })}>
            {query.data?.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
          </select>
          <ChevronDown size={16} />
        </label>}
      </PageHeading>
      {query.isPending ? <Loading /> : query.isError && !query.data ? <Failure error={query.error} retry={query.refetch} />
        : selected ? <div key={selected.id} className="stack">{children(selected.id)}</div>
        : <Empty title="No datasets ready">Datasets appear here once their import is complete.</Empty>}
    </>
  )
}
