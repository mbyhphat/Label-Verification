import { Fragment, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { SampleDialog } from '../review/SampleDialog'
import { ReviewerId } from '../review/ReviewerId'
import { sampleNumber, type Annotation, type Draft } from '../review/model'
import { key, type Row, type Item } from './agreement'

export type DecisionProps = {
  userId: string
  labels: string[]
  editable: boolean
  busy: boolean
  error: string
  reset: () => void
  apply?: (item: Item) => void
  resolve: (item: Item, draft: Draft, note: string, done?: () => void) => void
}

function TaggedText({ text, tags, common }: { text: string; tags: Annotation[]; common?: Set<string> }) {
  const sorted = [...tags].sort((a, b) => a.start - b.start)
  return <article className="text-lg leading-loose whitespace-pre-wrap wrap-anywhere">
    {sorted.map((tag, i) => <Fragment key={key(tag)}>
      {text.slice(sorted[i - 1]?.end ?? 0, tag.start)}
      {common?.has(key(tag)) ? <span className="text-muted-foreground">{tag.value}</span> :
        <mark className="border-b-2 border-teal-600 bg-teal-50 text-teal-950">{tag.value}
          <sup className="ml-1 text-xs font-semibold text-teal-800">{tag.label}</sup>
        </mark>}
    </Fragment>)}
    {text.slice(sorted.at(-1)?.end ?? 0)}
  </article>
}

function TextChange({ before, after }: { before: string; after: string }) {
  if (before === after) return null
  const a = Array.from(before)
  const b = Array.from(after)
  let start = 0
  let end = 0
  while (start < a.length && a[start] === b[start]) start++
  while (end < Math.min(a.length, b.length) - start && a.at(-1 - end) === b.at(-1 - end)) end++
  return <p className="text-sm wrap-anywhere whitespace-pre-wrap">
    <strong>Text edited</strong> · {start > 16 && '…'}{a.slice(Math.max(0, start - 16), start).join('')}
    <del className="bg-red-100 text-red-900">{a.slice(start, a.length - end).join('')}</del>
    <ins className="bg-green-100 text-green-900">{b.slice(start, b.length - end).join('')}</ins>
    {a.slice(a.length - end, a.length - end + 16).join('')}{end > 16 && '…'}
  </p>
}

export function Comparison({ row, rows, select, userId, labels, editable, busy, error, resolve, apply }: DecisionProps & {
  row: Row; rows: Row[]; select: (index?: number) => void
}) {
  const { item } = row
  const [group, setGroup] = useState(true)
  const [diff, setDiff] = useState(false)
  const [note, setNote] = useState('')
  const [choice, choose] = useState<Draft>()
  const [editing, edit] = useState(false)
  const position = rows.indexOf(row)
  const options = group ? row.groups : row.groups.flatMap(g => g.reviewers.map(id => ({ ...g, reviewers: [id] })))
  const original = { text: item.text, annotations: item.original }
  const final = item.decision ? { text: item.decision_text ?? item.text, annotations: item.decision } : choice
  const canResolve = editable && !item.decision
  const common = diff ? row.common : undefined
  function leave(next?: Row) {
    if (!busy && (!canResolve || (!choice && !note) || window.confirm('Discard your unsaved decision?')))
      select(next?.item.sample_index)
  }
  return <section className="space-y-5">
    <div className="flex gap-2 flex-wrap items-center">
      <Button variant="outline" disabled={busy} onClick={() => leave()}>Back to list</Button>
      <h2 className="mr-auto">Sample {sampleNumber(item.sample_index)}</h2>
      <Button variant="outline" disabled={busy || !position} onClick={() => leave(rows[position - 1])}>Previous</Button>
      {position + 1} / {rows.length}
      <Button variant="outline" disabled={busy || position === rows.length - 1} onClick={() => leave(rows[position + 1])}>Next</Button>
    </div>
    <p>{row.agreement !== null && <>{Number((row.agreement * 100).toFixed(1))}% annotation agreement · </>}
      {row.value !== null && <>{Number((row.value * 100).toFixed(1))}% label + value F1 · </>}
      {row.conflicts.join(' · ') || 'Agreed'}</p>
    <div className="flex flex-wrap gap-4">
      <label><input type="checkbox" checked={group} onChange={() => setGroup(!group)} /> Group identical answers</label>
      {!row.different && <label><input type="checkbox" checked={diff} onChange={() => setDiff(!diff)} /> Show differences only</label>}
    </div>
    <div className="border-y divide-y">
      <div className="space-y-2 bg-muted/60 p-4">
        <div className="flex items-center justify-between">
          <strong>Original</strong>
          {canResolve && <Button variant="outline" disabled={busy} size="sm" onClick={() => choose(original)}>Use original</Button>}
        </div>
        <TaggedText text={item.text} tags={item.original} common={row.edited ? undefined : common} />
      </div>
      {options.map(({ text, tags, reviewers }, i) => <div key={reviewers[0]} className="space-y-2 p-4">
        <div className="flex gap-3 items-center flex-wrap">
          <strong>Option {i + 1} · {reviewers.length}/{Object.keys(item.answers).length}</strong>
          {reviewers.map(id => <span className="text-sm text-muted-foreground wrap-anywhere" key={id}>
            <ReviewerId id={id} userId={userId} /></span>)}
          {canResolve && <Button variant="outline" className="ml-auto" disabled={busy} size="sm"
            onClick={() => choose({ text, annotations: tags })}>Use option {i + 1}</Button>}
        </div>
        <TextChange before={item.text} after={text} />
        <TaggedText text={text} tags={tags} common={common} />
      </div>)}
    </div>
    {(canResolve || item.decision) && <div className="space-y-4">
      <h2>Final decision</h2>
      {final ? <>
        <TextChange before={item.text} after={final.text} />
        <TaggedText text={final.text} tags={final.annotations} />
      </> : <p>Choose an answer above or edit the original.</p>}
      {item.decision && <p className="whitespace-pre-wrap wrap-anywhere">{item.note || 'Resolved without a note.'}</p>}
      {error && <p role="alert" className="text-destructive">{error}</p>}
      {item.applied_version != null ? <p role="status">Applied to dataset · v{item.applied_version}</p>
        : item.decision && apply && (item.current_sample ? <div className="space-y-3 rounded-lg border p-4">
          <h3>Current dataset · v{item.current_sample.version}</h3>
          <TaggedText text={item.current_sample.text} tags={item.current_sample.annotations} />
          <p>This will replace the current text and tags with the final decision and mark this sample completed.</p>
          <Button disabled={busy} onClick={() => {
            if (window.confirm('Replace dataset sample ' + sampleNumber(item.sample_index) + ' (v' + item.current_sample!.version +
              ') with this final decision and mark it completed?')) apply(item)
          }}>Apply to dataset</Button>
        </div> : <p>Dataset sample unavailable.</p>)}
      {canResolve && <>
        <label className="grid gap-2">Decision note
          <Textarea disabled={busy} value={note} placeholder="What should the team do in similar cases?"
            onChange={event => setNote(event.target.value)} />
        </label>
        <p>Saving locks this decision. You can then preview the dataset and choose whether to apply it.</p>
        <div className="flex gap-3 flex-wrap">
          <Button variant="outline" disabled={busy} onClick={() => edit(true)}>Edit decision</Button>
          <Button variant="outline" disabled={busy || !choice} onClick={() => {
            if (choice) resolve(item, choice, note)
          }}>Save decision</Button>
          <Button disabled={busy || !choice} onClick={() => {
            if (!choice) return
            const remaining = [...rows.slice(position + 1), ...rows.slice(0, position)]
              .find(r => r.groups.length > 1 && !r.item.decision)
            resolve(item, choice, note, () => select(remaining?.item.sample_index))
          }}>Resolve &amp; next</Button>
        </div>
        {editing && <SampleDialog userId={userId} labels={labels}
          sample={{ ...item, ...(choice ?? original), review_status: 'pending' }}
          calibration={{
            action: 'Use edited version', notice: 'Calibration · final decision', original,
            error: '', busy, close: () => edit(false), move: () => {},
            complete: draft => { choose(draft); edit(false) },
          }} />}
      </>}
    </div>}
  </section>
}
