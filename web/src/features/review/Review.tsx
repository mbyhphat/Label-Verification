import { useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useLocation, useSearchParams } from 'react-router-dom'
import { ArrowLeft, ArrowRight, ChevronDown, ChevronsLeft, FileUp, FilterX, LockKeyhole, Search, UserRound } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Empty, Failure, Loading } from '@/components/layout/Feedback'
import { DatasetScope } from '@/features/datasets/DatasetScope'
import { useProject } from '@/features/projects/useProject'
import { useProjectLabels, useProjectMembers } from '@/features/projects/queries'
import { supabase } from '@/lib/supabase/client'
import { sampleNumber, statuses, type Status } from './model'
import { SampleDialog } from './SampleDialog'
import { ReviewByIds } from './ReviewByIds'
import { idSamples, versionChanged, type IdQueue } from './id-queue'
import { assignmentSamples, useReviewSession, valueSamples, type AssignmentQueue, type ValueMatch } from './useReviewSession'

const pageSize = 50

export function SampleList({ datasetId, userId, match, assignment, ids, selectIds }: {
  datasetId: string; userId: string; match?: ValueMatch; assignment?: AssignmentQueue
  ids?: IdQueue; selectIds?: () => void
}) {
  const project = useProject()
  const scoped = !!(match || assignment || ids)
  const viewer = project.role === 'viewer' || !!assignment && (assignment.checked || assignment.assignee !== userId)
  const session = useReviewSession(datasetId, viewer, match, assignment, ids)
  const labels = useProjectLabels(project.id)
  const [usage, setUsage] = useState(new Map<string, number>())
  const members = useProjectMembers(project.id, !scoped)
  const [params, setParams] = useSearchParams()
  const { state } = useLocation()
  const tools = useRef<HTMLDivElement>(null)
  const [page, setPage] = useState({ after: -1, previous: [] as number[] })
  const requestedStatus = scoped ? null : params.get('status')
  const status = statuses.find(value => value === requestedStatus)
  const raw = Number(params.get('after') ?? -1)
  const urlCursor = Number.isSafeInteger(raw) && raw >= -1 && raw <= 2147483647 ? raw : -1
  const after = scoped ? page.after : urlCursor
  const previous: number[] = scoped ? page.previous : (after >= 0 && Array.isArray(state?.cursors) ? state.cursors : [])
  // Keep potentially sensitive search text out of the address bar and browser history.
  const [search, setSearch] = useState('')
  const [input, setInput] = useState('')
  const [label, setLabel] = useState('')
  const [reviewer, setReviewer] = useState('')
  const query = useQuery({
    queryKey: ['samples', datasetId, status, after, label, reviewer, search, match, assignment, ids?.key],
    staleTime: 0,
    refetchOnWindowFocus: !session.sample,
    queryFn: async ({ signal }) => {
      if (ids) return idSamples(datasetId, ids, after, pageSize + 1, signal)
      if (assignment) return assignmentSamples(assignment, after, pageSize + 1, signal)
      if (match) return valueSamples(datasetId, match, after, pageSize + 1, signal)
      const { data, error } = await supabase.rpc('list_samples', {
        p_dataset_id: datasetId, p_after: after, p_limit: pageSize + 1, p_status: status,
        p_label: label || undefined, p_search: search || undefined, p_reviewer: reviewer || undefined,
      }).abortSignal(signal)
      if (error) throw error
      return data
    },
  })

  function go(filter: Status | 'all' | undefined = status, cursor = -1, cursors: number[] = []) {
    if (scoped) setPage({ after: cursor, previous: cursors })
    else {
      const next = new URLSearchParams({ dataset: datasetId })
      if (filter && filter !== 'all') next.set('status', filter)
      if (cursor >= 0) next.set('after', String(cursor))
      setParams(next, { state: { cursors } })
    }
    if (cursor >= 0 || after >= 0) tools.current?.scrollIntoView({ block: 'start' })
  }

  function pagination(compact = false) {
    const more = query.data && query.data.length > pageSize
    if (after < 0 && !more) return null
    return (
      <nav className="queue-pages" aria-label={compact ? 'Quick page navigation' : 'Sample pages'}>
        {(after < 0 || previous[0] === -1) &&
          <span className="text-sm text-muted-foreground mr-1">Page {previous.length + 1}</span>}
        {after >= 0 && previous.at(-1) !== -1 &&
          <Button size="icon-sm" variant="ghost" aria-label="First page" title="First page" onClick={() => go()}>
            <ChevronsLeft />
          </Button>}
        <Button size={compact ? 'icon-sm' : 'sm'} variant="outline" disabled={!previous.length}
          title="Previous page" aria-label="Previous page"
          onClick={() => go(status, previous.at(-1), previous.slice(0, -1))}>
          <ArrowLeft />{!compact && 'Previous'}
        </Button>
        <Button size={compact ? 'icon-sm' : 'sm'} variant="outline" disabled={!more}
          title="Next page" aria-label="Next page"
          onClick={() => go(status, query.data?.[pageSize - 1].sample_index, [...previous, after])}>
          {!compact && 'Next'}<ArrowRight />
        </Button>
      </nav>
    )
  }

  const filters = scoped ? (
    <div className="review-tools justify-between" ref={tools}>
      <h2 className="min-w-0 wrap-anywhere whitespace-pre-wrap">
        {ids ? 'Matched samples' : match ? match.label + ' · ' + match.value : assignment?.checked ? 'Checked samples' : 'Samples to check'}
      </h2>
      {pagination(true)}
    </div>
  ) : (
    <>
      <div className="review-tools flex-wrap" ref={tools}>
        <div className="segmented" role="group" aria-label="Filter by status">
          {(['all', ...statuses] as const).map(value => (
            <button type="button" key={value} className="capitalize" aria-pressed={value === (status ?? 'all')}
              onClick={() => go(value)}>{value}</button>
          ))}
        </div>
        {selectIds && <Button variant="outline" disabled={session.busy} onClick={selectIds}><FileUp />Review by IDs</Button>}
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
                {project.names.get(member.user_id) ?? (member.user_id === userId ? 'Me' : member.user_id)}
              </option>
            ))}
          </select>
          <ChevronDown size={16} />
        </div>
        {(label || reviewer || search || status) && <Button variant="ghost" size="icon" title="Clear filters" aria-label="Clear filters" onClick={() => {
          setInput(''); setSearch(''); setLabel(''); setReviewer(''); go('all')
        }}><FilterX /></Button>}
        {pagination(true)}
      </div>
    </>
  )

  return (
    <>
      {filters}
      {(labels.isError || (!scoped && members.isError)) && <p role="alert">Some filters are unavailable. Refresh the workspace to retry.</p>}
      {!session.sample && session.error && <p role="alert" className="text-destructive">{session.error}</p>}
      {!session.sample && (session.notice || session.busy) &&
        <p role="status">{session.busy ? 'Opening sample…' : session.notice}</p>}
      {query.isPending ? <Loading /> : query.isError ? <Failure error={query.error} retry={query.refetch} />
        : !query.data.length && assignment ? <p>{after >= 0 ? 'No more samples on this page.'
          : assignment.checked ? 'No samples checked yet.' : 'No samples left to check.'}</p>
        : !query.data.length ? <Empty title="No samples found">Try a different filter or dataset.</Empty>
        : <section className="sample-list" aria-label="Samples">
          <div className="sample-row column-labels" aria-hidden="true">
            <span>Sample</span><span>Text preview</span><span>Tags</span><span>{assignment ? 'Dataset status' : 'Status'}</span>
          </div>
          {query.data.slice(0, pageSize).map(row => (
            <button type="button" className="sample-row" key={row.id} disabled={session.busy} onClick={() => session.start(row)}>
              <code className="text-muted-foreground">{sampleNumber(row.sample_index)}</code>
              <span className="preview" title={row.preview}>
                {versionChanged(ids?.versions, row) && <strong className="text-destructive">Version changed · </strong>}
                {row.preview}
              </span>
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
      {pagination()}
      {session.sample && <SampleDialog key={session.sample.id + ':' + session.sample.version} sample={session.sample}
        session={session} userId={userId} viewer={viewer}
        labels={[...(labels.data ?? [])].sort((a, b) => (usage.get(b) ?? 0) - (usage.get(a) ?? 0))}
        onLabel={name => setUsage(previous => new Map(previous).set(name, (previous.get(name) ?? 0) + 1))} />}
    </>
  )
}

function DatasetReview({ datasetId, userId }: { datasetId: string; userId: string }) {
  const [byIds, setByIds] = useState(false)
  if (!byIds) return <SampleList datasetId={datasetId} userId={userId} selectIds={() => setByIds(true)} />
  return <ReviewByIds datasetId={datasetId} close={() => setByIds(false)}>
    {ids => <SampleList datasetId={datasetId} userId={userId} ids={ids} />}
  </ReviewByIds>
}

export function Review({ userId }: { userId: string }) {
  const project = useProject()
  return <DatasetScope title="Review">{id => <DatasetReview key={project.role} datasetId={id} userId={userId} />}</DatasetScope>
}
