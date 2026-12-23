import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useSearchParams } from 'react-router-dom'
import { ArrowLeft, ChevronRight, Plus } from 'lucide-react'
import { Empty, Failure, Loading } from '@/components/layout/Feedback'
import { PageHeading } from '@/components/layout/PageHeading'
import { Button } from '@/components/ui/button'
import { supabase } from '@/lib/supabase/client'
import { isAdmin } from '../projects/access'
import { useProject } from '../projects/useProject'
import { SampleList } from '../review/Review'
import { formatCount } from '../statistics/model'
import { AssignmentForm } from './AssignmentForm'

export function Assignments({ userId }: { userId: string }) {
  const project = useProject()
  const admin = isAdmin(project.role)
  const [params, setParams] = useSearchParams()
  const [mine, setMine] = useState(false)
  const id = params.get('assignment')
  const checked = params.get('view') === 'checked'
  const assignments = useQuery({
    queryKey: ['assignments', project.id, project.role],
    enabled: project.role !== 'viewer',
    queryFn: async ({ signal }) => {
      const { data, error } = await supabase.rpc('list_assignments', { p_project: project.id }).abortSignal(signal)
      if (error) throw error
      return data
    },
    staleTime: 0,
    refetchInterval: id ? false : 30000,
  })
  const team = useQuery({
    queryKey: ['assignment-members', project.id],
    enabled: admin,
    queryFn: async ({ signal }) => {
      const { data, error } = await supabase.rpc('list_project_members', { p_project: project.id }).abortSignal(signal)
      if (error) throw error
      return data
    },
    staleTime: 0,
  })
  function open(next?: string, showChecked = false) {
    const search = new URLSearchParams(params)
    if (next) search.set('assignment', next)
    else search.delete('assignment')
    if (showChecked) search.set('view', 'checked')
    else search.delete('view')
    setParams(search)
  }
  if (project.role === 'viewer') return <Empty title="Review access required">Ask a project admin for review access.</Empty>
  const current = assignments.data?.find(a => a.id === id)
  const list = assignments.data?.filter(a => !mine || a.assignee === userId) ?? []
  const creating = admin && id === 'new'
  const assignee = (uid: string) => uid === userId ? 'You' : project.names.get(uid)
    ?? team.data?.find(m => m.user_id === uid)?.email ?? uid.slice(0, 8)
  return <>
    <PageHeading title={creating ? 'New assignment' : admin ? 'Assignments' : 'My assignments'}>
      {id ? <Button variant="outline" onClick={() => open()}><ArrowLeft />All assignments</Button>
        : admin && <Button onClick={() => open('new')}><Plus />New assignment</Button>}
    </PageHeading>
    {creating ? team.isError ? <Failure error={team.error} retry={team.refetch} />
      : team.data ? <AssignmentForm members={team.data} initialDataset={params.get('dataset')} open={open} /> : <Loading />
    : assignments.isPending ? <Loading />
    : assignments.isError && !assignments.data ? <Failure error={assignments.error} retry={assignments.refetch} />
    : current ? <div className="stack">
      <section className="space-y-3 wrap-anywhere">
        <h2>{current.name}</h2>
        <p>{current.dataset} · {assignee(current.assignee)} · {formatCount(current.checked)} of {formatCount(current.total)} checked</p>
        <progress aria-label="Assignment progress" className="report-progress" value={current.checked} max={current.total || 1} />
        {current.assignee !== userId && <p>Read only. Only the assigned member can check these samples.</p>}
      </section>
      <div className="segmented" role="group" aria-label="Assignment progress filter">
        <button aria-pressed={!checked} onClick={() => open(current.id)}>To check ({formatCount(current.total - current.checked)})</button>
        <button aria-pressed={checked} onClick={() => open(current.id, true)}>Checked ({formatCount(current.checked)})</button>
      </div>
      <SampleList key={current.id + checked + project.role} datasetId={current.dataset_id} userId={userId}
        assignment={{ id: current.id, assignee: current.assignee, checked }} />
    </div> : id ? <Empty title="Assignment unavailable">Return to the list to choose an assignment.</Empty> : <>
      {admin && <div className="segmented" role="group" aria-label="Assignment scope">
        <button aria-pressed={!mine} onClick={() => setMine(false)}>Team assignments</button>
        <button aria-pressed={mine} onClick={() => setMine(true)}>My assignments</button>
      </div>}
      {!list.length ? <Empty title="No assignments">{admin && !mine
        ? 'Create an assignment to distribute samples for review.' : 'Assignments from your project admins will appear here.'}</Empty>
        : <section className="divide-y">
          {list.map(a => <button key={a.id} className="list-row w-full flex-wrap text-left hover:bg-muted"
            onClick={() => open(a.id, a.total > 0 && a.total === a.checked)}>
            <div className="flex-1 min-w-40 wrap-anywhere">
              <strong>{a.name}</strong>
              <p className="text-sm">{a.dataset} · {assignee(a.assignee)} · {new Date(a.created_at).toLocaleDateString()}</p>
            </div>
            <div className="w-48 space-y-2">
              <span className="text-sm">{formatCount(a.checked)} of {formatCount(a.total)} checked</span>
              <progress className="report-progress" value={a.checked} max={a.total || 1} />
            </div>
            <ChevronRight size={18} />
          </button>)}
        </section>}
    </>}
  </>
}
