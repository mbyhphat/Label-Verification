import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ArrowLeft, ChevronDown, Search } from 'lucide-react'
import { Empty, Failure, Loading } from '@/components/layout/Feedback'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { DatasetScope } from '@/features/datasets/DatasetScope'
import { useProject } from '@/features/projects/useProject'
import { SampleList } from '@/features/review/Review'
import type { ValueMatch } from '@/features/review/useReviewSession'
import { supabase } from '@/lib/supabase/client'
import { formatCount } from './model'
import { useStatistics } from './queries'

const pageSize = 50

function Values({ datasetId, label, hidden, select }: {
  datasetId: string; label: string; hidden: boolean; select: (value: string) => void
}) {
  const [input, setInput] = useState('')
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(0)
  const query = useQuery({
    queryKey: ['statistics', datasetId, 'values', label, search, page],
    enabled: !hidden,
    queryFn: async ({ signal }) => {
      const { data, error } = await supabase.rpc('label_values', {
        p_dataset_id: datasetId, p_label: label, p_search: search || undefined,
        p_offset: page * pageSize, p_limit: pageSize,
      }).abortSignal(signal)
      if (error) throw error
      return data
    },
  })
  const total = query.data?.[0]?.total_values ?? 0

  function filter(value: string) {
    setSearch(value)
    setPage(0)
  }

  if (hidden) return null
  return (
    <section className="panel">
      <div className="section-heading">
        <h2 aria-live="polite">{query.isSuccess && (total > 0 || page === 0)
          ? formatCount(total) + (total === 1 ? ' value' : ' values') : 'Values'}</h2>
        <form className="relative w-full sm:w-80" onSubmit={event => {
          event.preventDefault()
          filter(input)
        }}>
          <Input type="search" aria-label="Search values" placeholder="Search values" className="h-10 pr-10"
            value={input} onChange={event => {
              setInput(event.target.value)
              if (!event.target.value) filter('')
            }} />
          <Button type="submit" size="icon" variant="ghost" className="absolute top-0.5 right-0.5" aria-label="Search">
            <Search />
          </Button>
        </form>
      </div>
      {query.isPending ? <Loading /> : query.isError ? <Failure error={query.error} retry={query.refetch} />
        : !total ? <p>{page ? 'No more values on this page.' : 'No matching values.'}</p> : (
          <Table>
            <TableHeader><TableRow>
              <TableHead>Value</TableHead>
              <TableHead className="text-right">Occurrences</TableHead>
              <TableHead className="text-right">Samples</TableHead>
            </TableRow></TableHeader>
            <TableBody>{query.data.map(row => (
              <TableRow key={row.value}>
                <TableCell className="w-full whitespace-pre-wrap wrap-anywhere">
                  <button className="block w-full text-left text-link underline underline-offset-2"
                    onClick={() => select(row.value)}>{row.value}</button>
                </TableCell>
                <TableCell className="text-right tabular-nums">{formatCount(row.occurrences)}</TableCell>
                <TableCell className="text-right tabular-nums">{formatCount(row.samples)}</TableCell>
              </TableRow>
            ))}</TableBody>
          </Table>
        )}
      {(page > 0 || total > pageSize) && (
        <nav className="queue-pages mt-4" aria-label="Value pages">
          <span className="text-sm text-muted-foreground">Page {page + 1}</span>
          <Button size="sm" variant="outline" disabled={!page} onClick={() => setPage(page - 1)}>Previous</Button>
          <Button size="sm" variant="outline" disabled={(page + 1) * pageSize >= total}
            onClick={() => setPage(page + 1)}>Next</Button>
        </nav>
      )}
    </section>
  )
}

function LabelValues({ datasetId, userId }: { datasetId: string; userId: string }) {
  const project = useProject()
  const [match, setMatch] = useState<ValueMatch>()
  const query = useStatistics(datasetId, !match)
  const [selected, setSelected] = useState('')
  if (query.isPending) return <Loading />
  if (query.isError) return <Failure error={query.error} retry={query.refetch} />
  const labels = Object.keys(query.data.labels).sort()
  if (!labels.length) return <Empty title="No annotations yet">This dataset has no labeled values.</Empty>
  const label = labels.includes(selected) ? selected : labels[0]
  return (
    <>
      {!match ? <div className="flex flex-wrap items-center gap-4">
        <label className="dataset-select"><span>Label</span>
          <select value={label} onChange={event => setSelected(event.target.value)}>
            {labels.map(name => <option key={name} value={name}>{name}</option>)}
          </select>
          <ChevronDown size={16} />
        </label>
        <p>Repeated values in one sample count as multiple occurrences and one sample.</p>
      </div> : <>
        <Button variant="outline" className="self-start" onClick={() => setMatch(undefined)}>
          <ArrowLeft />Back to values
        </Button>
        <SampleList key={project.role} datasetId={datasetId} userId={userId} match={match} />
      </>}
      <Values key={label} datasetId={datasetId} label={label} hidden={!!match} select={value => setMatch({ label, value })} />
    </>
  )
}

export function UniqueValues({ userId }: { userId: string }) {
  return <DatasetScope title="Unique values">{id => <LabelValues datasetId={id} userId={userId} />}</DatasetScope>
}
