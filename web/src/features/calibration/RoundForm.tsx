import { useState, type FormEvent } from 'react'
import { skipToken, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase/client'
import { formatSupabaseError } from '@/lib/supabase/errors'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Empty, Failure, Loading } from '@/components/layout/Feedback'
import { useAssignmentMembers, useProjectLabels } from '../projects/queries'
import { useProject } from '../projects/useProject'
import { useDatasets } from '../datasets/queries'
import { resolveIds } from '../review/id-queue'
import type { Round } from './agreement'

function toggle(list: string[], value: string) {
  return list.includes(value) ? list.filter(v => v !== value) : [...list, value]
}

export function RoundForm({ round, dataset, userId, open }: {
  round?: Round; dataset: string | null; userId: string; open: (id?: string) => void
}) {
  const { id, names } = useProject()
  const datasets = useDatasets(id)
  const members = useAssignmentMembers(id, true)
  const labels = useProjectLabels(id)
  const client = useQueryClient()
  const [mode, setMode] = useState(round?.indices.length ? 'manual' : round?.labels.length ? 'labels' : 'random')
  const [selectedDataset, setSelectedDataset] = useState(round?.dataset_id ?? dataset)
  const datasetId = datasets.data?.find(d => d.id === selectedDataset)?.id ?? datasets.data?.[0]?.id
  const [upload, setUpload] = useState<{ file: File; key: string }>()
  const lookup = useQuery({
    queryKey: ['calibration-ids', datasetId, upload?.key],
    queryFn: datasetId && upload ? ({ signal }) => resolveIds(datasetId, upload.file, signal) : skipToken,
    retry: false,
    staleTime: Infinity,
    gcTime: 0,
  })
  const matches = lookup.data
  const batch = mode === 'batch'
  const byId = mode === 'ids' || batch
  const incomplete = byId && (!matches?.rows.length || matches.missing.length > 0 || matches.duplicates > 0
    || (batch && matches.rows.length !== 300))
  const [single, setSingle] = useState(round?.participants)
  const [teams, setTeams] = useState<string[][]>([[], [], []])
  const [blind, setBlind] = useState(round?.blind ?? false)
  const [blindTeams, setBlindTeams] = useState([false, false, false])
  const [filter, setFilter] = useState(round?.labels ?? [])
  const eligible = (members.data ?? []).filter(m => m.role !== 'viewer')
  const reviewers = eligible.map(m => m.user_id)
  const groups = (batch ? teams : [single]).map((selection, i) => ({
    name: batch ? 'Round ' + (i + 1) : 'Participants',
    participants: reviewers.filter(uid => !selection || selection.includes(uid)),
    select: (ids: string[]) => batch ? setTeams(teams.map((team, j) => i === j ? ids : team)) : setSingle(ids),
    blind: batch ? blindTeams[i] : blind,
    setBlind: (value: boolean) => batch ? setBlindTeams(blindTeams.map((b, j) => i === j ? value : b)) : setBlind(value),
  }))
  const missingTeam = groups.some(group => group.participants.length < 2)
  const save = useMutation({
    mutationFn: async ({ form, start }: { form: FormData; start: boolean }) => {
      const field = (name: string) => String(form.get(name) ?? '').trim()
      if (incomplete || field('dataset') !== datasetId) throw new Error('Check the selected dataset and sample IDs.')
      if (!field('name')) throw new Error('Enter a round name.')
      const settings = {
        p_dataset: field('dataset'), p_name: field('name'), p_instructions: field('instructions'),
        p_members: groups[0].participants, p_start: start,
      }
      if (batch) {
        // The ID map retains file order. The matched rows are sorted by dataset index.
        const { error } = await supabase.rpc('create_calibration_rounds_by_id', {
          ...settings, p_sample_ids: [...matches!.versions.keys()],
          p_members_2: groups[1].participants, p_members_3: groups[2].participants, p_blind: blindTeams,
        })
        if (error) throw error
        return
      }
      const indices = mode === 'ids' ? matches!.rows.map(row => row.sample_index)
        : mode === 'manual' ? field('samples').split(/[\s,]+/).map(n => Number(n.replace(/^#/, '')) - 1) : []
      if (indices.some(i => !Number.isSafeInteger(i) || i < 0 || i > 2147483647) || new Set(indices).size !== indices.length)
        throw new Error('Enter distinct sample numbers starting at 1.')
      const { data, error } = await supabase.rpc('configure_calibration', {
        ...settings, p_round: round?.id, p_blind: blind,
        p_size: indices.length || Number(field('size')), p_indices: indices, p_labels: mode === 'labels' ? filter : [],
      })
      if (error) throw error
      return start ? data : undefined
    },
    onSuccess: async rid => {
      await client.invalidateQueries({ queryKey: ['calibration', id] })
      open(rid)
    },
  })
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const button = (event.nativeEvent as SubmitEvent).submitter
    save.mutate({ form: new FormData(event.currentTarget), start: button?.getAttribute('value') === 'start' })
  }
  const failed = [members, datasets, labels].find(query => query.isError)
  if (failed) return <Failure error={failed.error} retry={failed.refetch} />
  if (!datasets.data || !members.data || !labels.data) return <Loading />
  if (!datasets.data.length) return <Empty title="No datasets">Import a dataset to start calibration.</Empty>
  const disabled = save.isPending || missingTeam || (mode === 'labels' && !filter.length) || incomplete
  return <form className="max-w-3xl space-y-6" onSubmit={submit}>
    <h2>{round ? 'Edit draft' : 'New round'}</h2>
    <label className="grid gap-2">Round name
      <Input required maxLength={batch ? 150 : 160} name="name" defaultValue={round?.name} placeholder="Initial calibration" />
    </label>
    <div className="grid gap-4 sm:grid-cols-2">
      <label className="grid gap-2 min-w-0">Dataset
        <select name="dataset" value={datasetId} onChange={e => setSelectedDataset(e.target.value)}>
          {datasets.data.map(d => <option value={d.id} key={d.id}>{d.name}</option>)}
        </select>
      </label>
      <label className="grid gap-2">Sampling
        <select value={mode} onChange={e => { setMode(e.target.value); setUpload(undefined) }}>
          <option value="random">Random</option><option value="labels">Random by label</option>
          <option value="manual">Manual selection</option>
          <option value="ids">Sample IDs</option>
          {!round && <option value="batch">3 rounds × 100 samples by ID</option>}
        </select>
      </label>
    </div>
    {mode === 'labels' && <fieldset>
      <legend>Include samples with any selected original label</legend>
      <div className="flex flex-wrap gap-3 mt-2 max-h-44 overflow-auto">
        {labels.data.map(l => <label key={l} className="flex gap-2 items-center">
          <input type="checkbox" checked={filter.includes(l)} onChange={() => setFilter(toggle(filter, l))} />{l}
        </label>)}
      </div>
    </fieldset>}
    {byId ? <div className="grid gap-2">
      {batch && <p>Upload 300 distinct IDs in order. Entries 1–100 go to Round 1, 101–200 to Round 2
        and 201–300 to Round 3. Choose participants for each round below.</p>}
      <label className="grid gap-2">Sample ID file
        <Input type="file" accept=".json,.jsonl,.csv" required disabled={save.isPending}
          onChange={event => {
            const file = event.target.files?.[0]
            setUpload(file ? { file, key: crypto.randomUUID() } : undefined)
          }} />
      </label>
      <p>Use a JSON list of UUIDs or JSON, JSONL or CSV rows with a sample_id field.
        Only IDs are used. Drafts reopen as manual selections.</p>
      {lookup.isFetching && <p role="status">Matching sample IDs…</p>}
      {lookup.isError && <p role="alert" className="text-destructive">{formatSupabaseError(lookup.error)}</p>}
      {matches && <>
        <p role="status">{matches.rows.length} of {matches.versions.size} unique IDs matched</p>
        {batch && matches.versions.size !== 300 &&
          <p role="alert" className="text-destructive">Choose exactly 300 unique IDs for three rounds.</p>}
        {!!matches.duplicates && <p role="alert" className="text-destructive">Remove duplicate IDs before saving this round.</p>}
        {!!matches.missing.length && <details className="text-destructive">
          <summary className="cursor-pointer">Some IDs are missing. Check the dataset or file.</summary>
          <pre className="max-h-40 overflow-auto text-sm">{matches.missing.join('\n')}</pre>
        </details>}
      </>}
    </div> : mode === 'manual' ? <label className="grid gap-2">Sample numbers, separated by commas or spaces
      <Textarea key={datasetId} required name="samples" placeholder="#00001, #00042"
        defaultValue={round?.dataset_id === datasetId ? round?.indices.map(i => i + 1).join(', ') : ''} />
    </label> : <label className="grid gap-2">Number of samples
      <Input className="max-w-40" required name="size" type="number" min={1} defaultValue={round?.size ?? 50} />
    </label>}
    <fieldset className="min-w-0 space-y-3" disabled={save.isPending}>
      <legend>Participants</legend>
      <Table aria-label="Round participants">
        <TableHeader><TableRow>
          <TableHead>Member</TableHead>
          {groups.map(group => <TableHead key={group.name} className="text-center">
            {batch && <span className="block">{group.name}</span>}
            <span className={group.participants.length < 2 ? 'text-destructive' : 'text-muted-foreground'}>
              {group.participants.length} selected
            </span>
          </TableHead>)}
        </TableRow></TableHeader>
        <TableBody>
          <TableRow>
            <TableCell>Select all</TableCell>
            {groups.map(group => <TableCell key={group.name} className="text-center">
              <input type="checkbox" className="size-4 accent-link" aria-label={batch ? 'Select all · ' + group.name : 'Select all'}
                checked={!!eligible.length && group.participants.length === eligible.length}
                onChange={e => group.select(e.target.checked ? reviewers : [])} />
            </TableCell>)}
          </TableRow>
          {eligible.map(m => {
            const name = names.get(m.user_id) ?? (m.user_id === userId ? 'You' : m.email ?? m.user_id)
            return <TableRow key={m.user_id}>
              <TableCell className="whitespace-normal wrap-anywhere" title={m.email ?? m.user_id}>
                {name} <span className="text-muted-foreground capitalize">· {m.role}</span>
              </TableCell>
              {groups.map(group => <TableCell key={group.name} className="text-center">
                <input type="checkbox" className="size-4 accent-link" aria-label={batch ? name + ' · ' + group.name : name}
                  checked={group.participants.includes(m.user_id)}
                  onChange={() => group.select(toggle(group.participants, m.user_id))} />
              </TableCell>)}
            </TableRow>
          })}
          <TableRow className="bg-muted">
            <TableCell className="whitespace-normal font-medium">Blind annotation</TableCell>
            {groups.map(group => <TableCell key={group.name} className="text-center">
              <input type="checkbox" className="size-4 accent-link" checked={group.blind}
                aria-label={batch ? 'Blind annotation · ' + group.name : 'Blind annotation'}
                onChange={e => group.setBlind(e.target.checked)} />
            </TableCell>)}
          </TableRow>
        </TableBody>
      </Table>
      {missingTeam && <p>Select at least two participants for each round.</p>}
      <p className="text-sm">In blind rounds, participants start with no tags. Original tags appear when discussion starts.</p>
    </fieldset>
    <label className="grid gap-2">Instructions (optional)
      <Textarea name="instructions" defaultValue={round?.instructions} />
    </label>
    <p>Everyone starts from the same imported snapshot. Edits stay in this round until an admin applies a final decision to the dataset.</p>
    {save.error && <p role="alert" className="text-destructive">{formatSupabaseError(save.error)}</p>}
    <div className="flex gap-2 flex-wrap">
      <Button variant="outline" type="button" disabled={save.isPending} onClick={() => open()}>Cancel</Button>
      <Button variant="outline" type="submit" value="draft" disabled={disabled}>{batch ? 'Save 3 drafts' : 'Save draft'}</Button>
      <Button type="submit" value="start" disabled={disabled}>{batch ? 'Start 3 rounds' : 'Start round'}</Button>
    </div>
  </form>
}
