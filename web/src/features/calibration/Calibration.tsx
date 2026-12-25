import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useSearchParams } from 'react-router-dom'
import { ArrowLeft, Plus } from 'lucide-react'
import { supabase } from '@/lib/supabase/client'
import { formatSupabaseError } from '@/lib/supabase/errors'
import { Button } from '@/components/ui/button'
import { PageHeading } from '@/components/layout/PageHeading'
import { Empty, Failure, Loading } from '@/components/layout/Feedback'
import { useProject } from '../projects/useProject'
import { isAdmin } from '../projects/access'
import { useProjectLabels } from '../projects/queries'
import { ReviewerId } from '../review/ReviewerId'
import { SampleDialog } from '../review/SampleDialog'
import { sampleNumber, type Annotation, type Draft } from '../review/model'
import { RoundForm } from './RoundForm'
import { Results } from './Results'
import type { Item, Round } from './agreement'

const phases = { draft: 'Draft', active: 'In progress', discussion: 'Discussion', closed: 'Closed' }

function Progress({ round, userId }: { round: Round; userId: string }) {
  const total = round.size * round.participants.length
  const done = Object.values(round.progress ?? {}).reduce((a, b) => a + b, 0)
  return <div className="grid gap-2">
    <div className="flex gap-4 flex-wrap text-sm">
      {round.participants.includes(userId) && <span>My progress · {round.progress?.[userId] ?? 0}/{round.size}</span>}
      <span>Team · {Math.round(100 * done / total)}%</span>
      <span>{round.submitted.length}/{round.participants.length} submitted</span>
    </div>
    <div className="bg-muted h-1.5 rounded-full overflow-hidden"><div className="bg-primary h-full" style={{ width: done / total * 100 + '%' }} /></div>
  </div>
}

export function Calibration({ userId }: { userId: string }) {
  const project = useProject()
  const admin = isAdmin(project.role)
  const [params, setParams] = useSearchParams()
  const id = params.get('round')
  const rounds = useQuery({
    queryKey: ['calibration', project.id, userId, project.role],
    queryFn: async ({ signal }) => {
      const { data, error } = await supabase.rpc('calibration_rounds', { p_project: project.id }).abortSignal(signal)
      if (error) throw error
      return data as Round[]
    },
    refetchInterval: 20000,
  })
  function open(rid?: string) {
    const next = new URLSearchParams(params)
    if (rid) next.set('round', rid)
    else next.delete('round')
    setParams(next)
  }
  const round = rounds.data?.find(r => r.id === id)
  return <>
    <PageHeading title="Calibration">
      {id ? <Button variant="outline" onClick={() => open()}><ArrowLeft />Rounds</Button>
        : admin && <Button onClick={() => open('new')}><Plus />New round</Button>}
    </PageHeading>
    {rounds.isPending ? <Loading /> : rounds.isError ? <Failure error={rounds.error} retry={rounds.refetch} />
      : admin && (id === 'new' || round?.phase === 'draft') ?
        <RoundForm key={id} dataset={params.get('dataset')} round={round} userId={userId} open={open} />
      : round ? <RoundView key={round.id + round.phase} round={round} userId={userId} admin={admin} />
      : id ? <Empty title="Round unavailable">Go back to the round list.</Empty>
      : !rounds.data.length ? <Empty title="No calibration rounds">
        {admin ? 'Create a round to compare independent reviews of the same samples.' : 'Rounds assigned to you will appear here.'}
      </Empty> : <div className="divide-y">
        {rounds.data.map(r => <section key={r.id} className="flex flex-wrap items-center gap-6 py-6 first:pt-0">
          <div className="flex-1 min-w-48 grid gap-3 wrap-anywhere">
            <div className="flex flex-wrap gap-3 items-center">
              <h2>{r.name}</h2><span className="text-primary font-medium">{phases[r.phase]}</span>
            </div>
            <p>{r.dataset} · {r.size} samples · {r.participants.length} participants{r.blind && ' · Blind annotation'}</p>
            {r.phase === 'active' && <Progress round={r} userId={userId} />}
          </div>
          <Button variant="outline" onClick={() => open(r.id)}>
            {r.phase === 'draft' ? 'Edit draft' : r.phase === 'active' ? 'Open round' : 'View results'}
          </Button>
        </section>)}
      </div>}
  </>
}

function RoundView({ round, userId, admin }: { round: Round; userId: string; admin: boolean }) {
  const project = useProject()
  const client = useQueryClient()
  const labels = useProjectLabels(project.id)
  const active = round.phase === 'active'
  const assigned = round.participants.includes(userId)
  const submitted = round.submitted.includes(userId)
  const reviewing = active && assigned && !submitted
  const [index, setIndex] = useState<number>()
  const queryKey = ['calibration-items', project.id, round.id, round.phase, userId]
  const items = useQuery({
    queryKey,
    enabled: reviewing || !active,
    queryFn: async ({ signal }) => {
      const { data, error } = await supabase.rpc('calibration_items', { p_round: round.id }).abortSignal(signal)
      if (error) throw error
      const rows = data as Item[]
      if (rows.length !== round.size || (!active && rows.some(row => round.submitted.some(id => !row.answers[id]))))
        throw new Error('Round changed. Refresh the workspace.')
      return rows
    },
    refetchInterval: round.phase === 'discussion' ? 15000 : false,
    refetchOnWindowFocus: false,
  })
  const invalidate = () => client.invalidateQueries({ queryKey: ['calibration', project.id] })
  const advance = useMutation({
    mutationFn: async (action: string) => {
      const { error } = await supabase.rpc('advance_calibration', { p_round: round.id, p_action: action })
      if (error) throw error
    },
    onSuccess: invalidate,
  })
  const save = useMutation({
    mutationFn: async ({ item, draft, note }: { item: Item; draft: Draft; note?: string }) => {
      const { data, error } = await supabase.rpc('save_calibration', {
        p_round: round.id, p_index: item.sample_index, p_version: item.answers[userId]?.version ?? 0,
        p_annotations: draft.annotations.map(({ start, end, label, value }) => ({ start, end, label, value })),
        p_decision: !active, p_note: note ?? '', p_text: draft.text,
      })
      if (error) throw error
      return data as Annotation[]
    },
    onSuccess: async (tags, { item, draft }) => {
      if (!active) return client.invalidateQueries({ queryKey })
      await client.cancelQueries({ queryKey })
      client.setQueryData<Item[]>(queryKey, rows => rows?.map(row => {
        if (row.sample_index !== item.sample_index) return row
        return { ...row, answers: { [userId]: { annotations: tags, edited_text: draft.text === item.text ? null : draft.text,
          version: (item.answers[userId]?.version ?? 0) + 1 } } }
      }))
      const pending = items.data?.filter(i => i.sample_index !== item.sample_index && !i.answers[userId]) ?? []
      setIndex((pending.find(i => i.sample_index > item.sample_index) ?? pending[0])?.sample_index)
      void invalidate()
    },
  })
  const apply = useMutation({
    mutationFn: async (item: Item) => {
      const { error } = await supabase.rpc('apply_calibration_decision', {
        p_round: round.id, p_index: item.sample_index, p_version: item.current_sample!.version,
      })
      if (error) throw error
    },
    onSuccess: () => {
      for (const key of [['samples', round.dataset_id], ['statistics', round.dataset_id], ['assignments']]) {
        void client.invalidateQueries({ queryKey: key })
      }
    },
    onSettled: () => client.invalidateQueries({ queryKey }),
  })
  const rows = items.data ?? []
  const current = rows.find(i => i.sample_index === index)
  const pending = rows.find(i => !i.answers[userId])
  const canDiscuss = round.submitted.length >= 2
  const missing = round.participants.length - round.submitted.length
  const error = save.error || apply.error ? formatSupabaseError(save.error ?? apply.error) : ''
  return <div className="stack">
    <section className="space-y-3 wrap-anywhere">
      <div className="flex flex-wrap gap-3 items-center">
        <h2>{round.name}</h2><span className="font-medium text-primary">{phases[round.phase]}</span>
      </div>
      <p>{round.dataset} · {round.size} samples · {active ? round.participants.length + ' participants' :
        round.submitted.length + ' submissions'}{round.blind && ' · Blind annotation'}</p>
      {round.instructions && <p className="whitespace-pre-wrap border-l-2 border-primary pl-3">{round.instructions}</p>}
      {active && <Progress round={round} userId={userId} />}
      {active && admin && <details>
        <summary className="cursor-pointer">Participant progress</summary>
        {round.participants.map(uid => <div key={uid} className="flex gap-3 border-b py-2">
          <ReviewerId id={uid} userId={userId} />
          <span>{round.progress?.[uid] ?? 0}/{round.size}</span>{round.submitted.includes(uid) && 'Submitted'}
        </div>)}
      </details>}
      {active && submitted && <p role="status">Submitted. Your answers are locked until discussion.</p>}
      {active && admin && <div className="flex items-center gap-3 flex-wrap">
        <Button variant="outline" disabled={!canDiscuss || advance.isPending || save.isPending}
          onClick={() => {
            if (window.confirm((missing ? missing + ' participants have not submitted. Their work will be excluded. ' : '') +
              'Lock all answers and reveal submissions to the group?')) advance.mutate('discuss')
          }}>Start discussion</Button>
        {!canDiscuss && <p>Requires at least two submissions.</p>}
      </div>}
      {advance.error && <p role="alert" className="text-destructive">{formatSupabaseError(advance.error)}</p>}
    </section>
    {(reviewing || !active) && (items.isError ? <Failure error={items.error} retry={items.refetch} />
      : labels.isError ? <Failure error={labels.error} retry={labels.refetch} />
      : !items.data || !labels.data ? <Loading />
      : active ? <>
        <div className="flex gap-3 flex-wrap items-center">
          {pending ? <Button onClick={() => setIndex(pending.sample_index)}>
            {round.blind ? 'Continue annotation' : 'Continue verification'}
          </Button>
            : <Button disabled={advance.isPending} onClick={() => {
              if (window.confirm('Submit and lock all your answers for this round?')) advance.mutate('submit')
            }}>Submit round</Button>}
          <p>{round.blind ? 'Annotate from scratch. Confirm samples with no entities too.'
            : 'Confirm every sample, including unchanged tags.'} You can revise answers until you submit.</p>
        </div>
        <section className="sample-list" aria-label="Calibration samples">
          {rows.map(row => <button key={row.sample_index} className="sample-row" onClick={() => setIndex(row.sample_index)}>
            <code>{sampleNumber(row.sample_index)}</code><span className="preview">
              {row.answers[userId]?.edited_text && <strong className="text-primary">Text edited · </strong>}
              {row.answers[userId]?.edited_text ?? row.text}</span>
            <small>{(row.answers[userId]?.annotations ?? row.original).length} tags</small>
            {row.answers[userId] ? <span className="status completed">Confirmed</span> : <span className="status pending">Pending</span>}
          </button>)}
        </section>
        {current && <SampleDialog key={index} userId={userId} labels={labels.data}
          sample={{ ...current, text: current.answers[userId]?.edited_text ?? current.text,
            annotations: current.answers[userId]?.annotations ?? current.original,
            review_status: current.answers[userId] ? 'completed' : 'pending' }}
          calibration={{
            original: { text: current.text, annotations: current.original }, action: 'Confirm & next', blind: round.blind,
            busy: save.isPending, error, notice: 'Calibration · ' + (rows.indexOf(current) + 1) + ' / ' + round.size,
            close: () => { save.reset(); setIndex(undefined) },
            move: delta => { save.reset(); setIndex(rows[rows.indexOf(current) + delta]?.sample_index ?? index) },
            complete: draft => save.mutate({ item: current, draft }),
          }} />}
      </> : <Results items={rows} members={round.submitted} labels={labels.data} userId={userId}
        editable={admin && round.phase === 'discussion'} busy={save.isPending || advance.isPending || apply.isPending}
        apply={admin ? apply.mutate : undefined}
        close={() => advance.mutate('close')} error={error} reset={() => { save.reset(); apply.reset() }}
        resolve={(item, draft, note, done) => save.mutate({ item, draft, note }, { onSuccess: done })} />)}
  </div>
}
