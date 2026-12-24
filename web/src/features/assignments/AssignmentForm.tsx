import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Empty, Failure, Loading } from '@/components/layout/Feedback'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { supabase } from '@/lib/supabase/client'
import { formatSupabaseError } from '@/lib/supabase/errors'
import type { Database } from '@/lib/supabase/database.types'
import { useDatasets } from '../datasets/queries'
import { useProjectLabels } from '../projects/queries'
import { useProject } from '../projects/useProject'
import { statuses } from '../review/model'

type Member = Database['public']['Functions']['list_project_members']['Returns'][number]

export function AssignmentForm({ members, initialDataset, open, sampleIds }: {
  members: Member[]; initialDataset: string | null; open: (id?: string) => void; sampleIds?: string[]
}) {
  const project = useProject()
  const datasets = useDatasets(project.id)
  const labels = useProjectLabels(project.id)
  const [label, setLabel] = useState('')
  const [status, setStatus] = useState(sampleIds ? 'all' : 'pending')
  const client = useQueryClient()
  const create = useMutation({
    mutationFn: async (form: FormData) => {
      const field = (name: string) => String(form.get(name) ?? '')
      const first = Number(field('first')) || 1
      const last = Number(field('last')) || undefined
      if (last && first > last) throw new Error('The last sample must be at or after the first.')
      const { data, error } = await supabase.rpc('create_assignment', {
        p_dataset: field('dataset'), p_assignee: field('assignee'), p_name: field('name').trim(),
        p_sample_ids: sampleIds,
        p_status: statuses.find(s => s === status), p_reviewer: field('reviewer') || undefined,
        p_first: first, p_last: last, p_count: Number(field('count')) || undefined,
        p_label: label || undefined, p_value: field('value') || undefined,
        p_include_assigned: form.has('includeAssigned'),
      })
      if (error) throw error
      return data
    },
    onSuccess: async id => {
      await client.invalidateQueries({ queryKey: ['assignments', project.id] })
      open(id)
    },
  })
  if (datasets.isError) return <Failure error={datasets.error} retry={datasets.refetch} />
  if (labels.isError) return <Failure error={labels.error} retry={labels.refetch} />
  if (!datasets.data || !labels.data) return <Loading />
  if (!datasets.data.length) return <Empty title="No datasets">Import a dataset before assigning samples.</Empty>
  const options = members.filter(m => m.role !== 'viewer').map(m =>
    <option key={m.user_id} value={m.user_id}>{project.names.get(m.user_id) ?? m.email ?? m.user_id} · {m.role}</option>)

  return <form className="max-w-3xl space-y-6" onSubmit={event => {
    event.preventDefault()
    create.mutate(new FormData(event.currentTarget))
  }}>
    <fieldset className="grid gap-5 sm:grid-cols-2" disabled={create.isPending}>
      <label className="grid gap-2 sm:col-span-2">Assignment name
        <Input required maxLength={160} name="name" placeholder="Equipment checks · second pass" />
      </label>
      {sampleIds ? <input type="hidden" name="dataset" value={initialDataset ?? ''} /> :
      <label className="grid gap-2 min-w-0">Dataset
        <select name="dataset" defaultValue={initialDataset ?? undefined}>
          {datasets.data.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
        </select>
      </label>}
      <label className="grid gap-2 min-w-0">Assign to
        <select name="assignee" required defaultValue=""><option value="" disabled>Choose a member</option>{options}</select>
      </label>
      {!sampleIds && <>
        <label className="grid gap-2 min-w-0">Dataset status
          <select value={status} onChange={e => setStatus(e.target.value)}>
            <option value="pending">Pending</option>
            <option value="completed">Completed · review again</option>
            <option value="all">All samples</option>
          </select>
        </label>
        <label className="grid gap-2 min-w-0">Previous reviewer
          <select name="reviewer" key={status} disabled={status === 'pending'}>
            <option value="">Any reviewer</option>{options}
          </select>
        </label>
        <label className="grid gap-2 min-w-0">Label
          <select value={label} onChange={e => setLabel(e.target.value)}>
            <option value="">All labels</option>
            {labels.data.map(l => <option key={l} value={l}>{l}</option>)}
          </select>
        </label>
        <label className="grid gap-2 min-w-0">Exact value
          <Input name="value" key={label} disabled={!label} placeholder={label ? 'Any value' : 'Choose a label first'} />
        </label>
        <div className="grid gap-4 sm:col-span-2 sm:grid-cols-3">
          <label className="grid gap-2">First sample
            <Input name="first" type="number" min={1} max={2147483647} placeholder="1" />
          </label>
          <label className="grid gap-2">Last sample
            <Input name="last" type="number" min={1} max={2147483647} placeholder="End of dataset" />
          </label>
          <label className="grid gap-2">Maximum samples
            <Input name="count" type="number" min={1} max={2147483647} defaultValue={50} placeholder="All matches" />
          </label>
        </div>
      </>}
      <label className="flex items-center gap-2 sm:col-span-2">
        <input type="checkbox" name="includeAssigned" /> Include samples awaiting checks by other members
      </label>
    </fieldset>
    <p>{sampleIds ? 'Assign all ' + sampleIds.length + ' matched samples in number order.'
      : 'Samples are assigned in number order. Leave the maximum blank for all matches.'}
      {status !== 'pending' && ' Each sample needs a new check. Locked samples can be confirmed without editing.'}</p>
    {create.isError && <p role="alert" className="text-destructive">{formatSupabaseError(create.error)}</p>}
    <div className="flex gap-2">
      <Button type="button" variant="outline" disabled={create.isPending} onClick={() => open()}>Cancel</Button>
      <Button type="submit" disabled={create.isPending}>{create.isPending ? 'Assigning…' : 'Create assignment'}</Button>
    </div>
  </form>
}
