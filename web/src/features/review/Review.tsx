import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useSearchParams } from 'react-router-dom'
import { ArrowLeft, ArrowRight, ChevronDown, LockKeyhole, Search, UserRound } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Empty, Failure, Loading } from '@/components/layout/Feedback'
import { DatasetScope } from '@/features/datasets/DatasetScope'
import { useProject } from '@/features/projects/useProject'
import { useProjectLabels, useProjectMembers } from '@/features/projects/queries'
import { supabase } from '@/lib/supabase/client'
import { sampleNumber, statuses, type Status } from './model'
import { SampleDialog } from './SampleDialog'
import { useReviewSession } from './useReviewSession'

const pageSize = 50

function SampleList({ datasetId, userId }: { datasetId: string; userId: string }) {
  const project = useProject()
  const viewer = project.role === 'viewer'
  const session = useReviewSession(datasetId, viewer)
  const labels = useProjectLabels(project.id)
  const [usage, setUsage] = useState(new Map<string, number>())
  const members = useProjectMembers(project.id)
  const [params, setParams] = useSearchParams()
  const status = statuses.find(value => value === params.get('status'))
  const raw = Number(params.get('after') ?? -1)
  const after = Number.isSafeInteger(raw) && raw >= -1 && raw <= 2147483647 ? raw : -1
  // Keep potentially sensitive search text out of the address bar and browser history.
  const [search, setSearch] = useState('')
  const [input, setInput] = useState('')
  const [label, setLabel] = useState('')
  const [reviewer, setReviewer] = useState('')
  const query = useQuery({
    queryKey: ['samples', datasetId, status, after, label, reviewer, search],
    staleTime: 0,
    refetchOnWindowFocus: !session.sample,
    queryFn: async ({ signal }) => {
      const { data, error } = await supabase.rpc('list_samples', {
        p_dataset_id: datasetId, p_after: after, p_limit: pageSize + 1, p_status: status,
        p_label: label || undefined, p_search: search || undefined, p_reviewer: reviewer || undefined,
      }).abortSignal(signal)
      if (error) throw error
      return data
    },
  })

  function go(filter: Status | 'all' | undefined = status, cursor?: number) {
    const next = new URLSearchParams({ dataset: datasetId })
    if (filter && filter !== 'all') next.set('status', filter)
    if (cursor != null) next.set('after', String(cursor))
    setParams(next)
  }

  return (
    <>
      <div className="review-tools">
        <div className="segmented" role="group" aria-label="Filter by status">
          {(['all', ...statuses] as const).map(value => (
            <button type="button" key={value} className="capitalize" aria-pressed={value === (status ?? 'all')}
              onClick={() => go(value)}>{value}</button>
          ))}
        </div>
        {!viewer && <Button disabled={session.busy} onClick={() => session.start()}
          title="Open the next available pending sample in this dataset, regardless of filters">
          Next pending <ArrowRight />
        </Button>}
      </div>
      <div className="review-filters">
        <form className="relative" onSubmit={event => {
          event.preventDefault()
          setSearch(input.trim())
          go()
        }}>
          <Input type="search" aria-label="Search sample text" placeholder="Search sample text"
            className="h-10 pr-10" value={input} onChange={event => {
              setInput(event.target.value)
              if (!event.target.value && search) { setSearch(''); go() }
            }} />
          <Button type="submit" size="icon" variant="ghost" className="absolute top-0.5 right-0.5" aria-label="Search">
            <Search />
          </Button>
        </form>
        <div className="relative">
          <select aria-label="Filter by label" value={label} onChange={event => { setLabel(event.target.value); go() }}>
            <option value="">All labels</option>
            {labels.data?.map(item => <option key={item}>{item}</option>)}
          </select>
          <ChevronDown size={16} />
        </div>
        <div className="relative">
          <select aria-label="Filter by reviewer" value={reviewer} onChange={event => { setReviewer(event.target.value); go() }}>
            <option value="">All reviewers</option>
            {members.data?.map(member => (
              <option key={member.user_id} value={member.user_id}>
                {member.user_id === userId ? 'Me' : member.user_id}
              </option>
            ))}
          </select>
          <ChevronDown size={16} />
        </div>
        {(label || reviewer || search || status) && <Button variant="ghost" onClick={() => {
          setInput(''); setSearch(''); setLabel(''); setReviewer(''); go('all')
        }}>Clear filters</Button>}
      </div>
      {(labels.isError || members.isError) && <p role="alert">Some filters are unavailable. Refresh the workspace to retry.</p>}
      {!session.sample && session.error && <p role="alert" className="text-destructive">{session.error}</p>}
      {!session.sample && (session.notice || session.busy) &&
        <p role="status">{session.busy ? 'Opening sample…' : session.notice}</p>}
      {query.isPending ? <Loading /> : query.isError ? <Failure error={query.error} retry={query.refetch} />
        : !query.data.length ? <Empty title="No samples found">Try a different filter or dataset.</Empty>
        : <section className="sample-list" aria-label="Samples">
          <div className="sample-row column-labels" aria-hidden="true">
            <span>Sample</span><span>Text preview</span><span>Tags</span><span>Status</span>
          </div>
          {query.data.slice(0, pageSize).map(row => (
            <button type="button" className="sample-row" key={row.id} disabled={session.busy} onClick={() => session.start(row)}>
              <code className="text-muted-foreground">{sampleNumber(row.sample_index)}</code>
              <span className="preview" title={row.preview}>{row.preview}</span>
              <small>
                {row.tag_count.toLocaleString('en-US')}
                <span className="tag-unit"> {row.tag_count === 1 ? 'tag' : 'tags'}</span>
              </small>
              <span className={'status capitalize ' + row.review_status}>
                {row.review_status}
                {row.approved_at ? <LockKeyhole size={16} aria-label="Locked by admin" />
                  : row.locked_until && Date.parse(row.locked_until) > query.dataUpdatedAt &&
                    <UserRound size={16} aria-label="In review" />}
              </span>
            </button>
          ))}
        </section>}
      <div className="flex justify-between">
        {after >= 0 && <Button variant="outline" onClick={() => go()}><ArrowLeft />First page</Button>}
        {query.data && query.data.length > pageSize &&
          <Button className="ml-auto" variant="outline" onClick={() => go(status, query.data[pageSize - 1].sample_index)}>
            Next page <ArrowRight />
          </Button>}
      </div>
      {session.sample && <SampleDialog key={session.sample.id} sample={session.sample}
        session={session} userId={userId} viewer={viewer}
        labels={[...(labels.data ?? [])].sort((a, b) => (usage.get(b) ?? 0) - (usage.get(a) ?? 0))}
        onLabel={name => setUsage(previous => new Map(previous).set(name, (previous.get(name) ?? 0) + 1))} />}
    </>
  )
}

export function Review({ userId }: { userId: string }) {
  const project = useProject()
  return <DatasetScope title="Review">{id => <SampleList key={project.role} datasetId={id} userId={userId} />}</DatasetScope>
}
