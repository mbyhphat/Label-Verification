import { useMemo, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Table, TableHeader, TableHead, TableBody, TableRow, TableCell } from '@/components/ui/table'
import { ReviewerId } from '../review/ReviewerId'
import { sampleNumber } from '../review/model'
import { report, type Report, type Row } from './agreement'
import { Comparison, type DecisionProps } from './Comparison'

export function Results(props: DecisionProps & { items: Row['item'][]; members: string[]; close: () => void }) {
  const { items, members, userId, editable, busy, close } = props
  const [tab, setTab] = useState('Overview')
  const [index, select] = useState<number>()
  const [conflict, setConflict] = useState('')
  const [label, setLabel] = useState('')
  const [status, setStatus] = useState('')
  const [sort, setSort] = useState('Agreement')
  const summary = useMemo(() => report(items, members), [items, members])
  const disputes = summary.rows.filter(row => row.groups.length > 1)
  const unresolved = disputes.filter(row => !row.item.decision)
  const source = tab === 'Disagreements' ? disputes : summary.rows
  const rows = source.filter(row => (!label || row.labels.includes(label)) &&
    (!conflict || row.conflicts.includes(conflict)) && (!status || state(row) === status))
  if (sort === 'Agreement') rows.sort((a, b) => a.agreement - b.agreement)
  const row = rows.find(r => r.item.sample_index === index)
  function changeTab(next: string) {
    setTab(next)
    select(undefined)
    setConflict('')
    setLabel('')
    setStatus('')
    setSort(next === 'Disagreements' ? 'Agreement' : 'Sample')
  }
  if (row) {
    return <Comparison {...props} row={row} rows={rows} key={index} select={i => {
      props.reset()
      select(i)
      window.scrollTo(0, 0)
    }} />
  }
  return <>
    <div className="segmented overflow-x-auto" role="group" aria-label="Results">
      {['Overview', 'Disagreements', 'Samples'].map(t =>
        <button key={t} aria-pressed={tab === t} onClick={() => changeTab(t)}>{t}</button>)}
    </div>
    {tab === 'Overview' ? <>
      <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
        <Metric title="Annotation agreement" value={percent(summary.annotation)} />
        <Metric title="Correction agreement" value={percent(summary.correction)} />
        <Metric title="Fully agreed" value={String(items.length - disputes.length) + ' / ' + items.length} />
        <Metric title="Unresolved" value={String(unresolved.length) + ' / ' + disputes.length} />
      </div>
      <p className="text-sm">Mean pairwise F1 across submitted answers. Annotations match by exact range and label.
        Corrections match by the same original and replacement spans, including additions and deletions.
        Pairs with no corrections are excluded from correction agreement (—). Final decisions never affect scores.</p>
      <div className="flex gap-3 flex-wrap">
        <Button onClick={() => changeTab('Disagreements')}>Review disagreements ({disputes.length})</Button>
        {editable && <Button variant="outline" disabled={busy || !!unresolved.length}
          onClick={() => { if (window.confirm('Close this round and lock decisions?')) close() }}>Close round</Button>}
      </div>
      <Statistics summary={summary} userId={userId} />
      <section className="space-y-3">
        <h2>Decision summary</h2>
        {!summary.rows.some(r => r.item.decision) && <p>No decisions recorded yet.</p>}
        {summary.rows.filter(r => r.item.decision).map(r =>
          <div key={r.item.sample_index} className="border-t pt-3 space-y-1 wrap-anywhere">
            <button className="text-primary font-medium hover:underline" onClick={() => {
              changeTab('Samples')
              select(r.item.sample_index)
            }}>{sampleNumber(r.item.sample_index)} · {r.labels.join(', ')}</button>
            <p className="whitespace-pre-wrap">{r.item.note || 'No note'}</p>
          </div>)}
      </section>
    </> : <>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <select aria-label="Filter label" value={label} onChange={e => setLabel(e.target.value)}>
          <option value="">All labels</option>
          {[...new Set(source.flatMap(r => r.labels))].sort().map(l => <option key={l}>{l}</option>)}
        </select>
        <select aria-label="Filter conflict" value={conflict} onChange={e => setConflict(e.target.value)}>
          <option value="">All conflicts</option>
          {[...new Set(disputes.flatMap(r => r.conflicts))].map(c => <option key={c}>{c}</option>)}
        </select>
        <select aria-label="Filter resolution" value={status} onChange={e => setStatus(e.target.value)}>
          <option value="">All statuses</option>
          <option>Unresolved</option><option>Resolved</option>{tab === 'Samples' && <option>Agreed</option>}
        </select>
        <select aria-label="Sort by" value={sort} onChange={e => setSort(e.target.value)}>
          <option value="Agreement">Lowest agreement first</option><option value="Sample">Sample number</option>
        </select>
      </div>
      {!rows.length ? <p>No matching samples.</p> :
        <Table>
          <Head columns={['Sample', 'Agreement', 'Conflict', 'Status']} />
          <TableBody>{rows.map(r => <TableRow key={r.item.sample_index}>
            <TableCell><button className="font-medium text-primary underline underline-offset-4"
              onClick={() => select(r.item.sample_index)}>{sampleNumber(r.item.sample_index)}</button></TableCell>
            <TableCell>{percent(r.agreement)}</TableCell>
            <TableCell className="whitespace-normal">{r.conflicts.join(', ') || '—'}</TableCell>
            <TableCell className={state(r) === 'Unresolved' ? 'text-amber-800' : 'text-primary'}>{state(r)}</TableCell>
          </TableRow>)}</TableBody>
        </Table>}
    </>}
  </>
}

function state(row: Row) {
  return row.item.decision ? 'Resolved' : row.groups.length === 1 ? 'Agreed' : 'Unresolved'
}

function percent(value: number | null) {
  return value === null ? '—' : Number((value * 100).toFixed(1)) + '%'
}

function Metric({ title, value }: { title: string; value: string }) {
  return <div className="border-l-2 border-primary pl-4">
    <p>{title}</p><strong className="text-3xl">{value}</strong>
  </div>
}

function Head({ columns }: { columns: string[] }) {
  return <TableHeader><TableRow>{columns.map(c => <TableHead key={c}>{c}</TableHead>)}</TableRow></TableHeader>
}

function Statistics({ summary, userId }: { summary: Report; userId: string }) {
  return <>
    <section className="space-y-4">
      <h2>Agreement by label</h2>
      {!summary.labels.length && <p>No tags in submitted answers.</p>}
      {summary.labels.map(({ label, agreement }) => <div className="flex gap-4 items-center" key={label}>
        <span className="w-2/5 wrap-anywhere">{label}</span>
        <div className="flex-1 h-2 bg-muted"><div className="bg-primary h-full" style={{ width: percent(agreement) }} /></div>
        <span className="w-16 text-right">{percent(agreement)}</span>
      </div>)}
    </section>
    <section className="space-y-4">
      <h2>Pairwise agreement</h2>
      <Table>
        <Head columns={['Reviewers', 'Annotation', 'Correction']} />
        <TableBody>{summary.pairs.map(p => <TableRow key={p.a + p.b}>
          <TableCell><ReviewerId id={p.a} userId={userId} /> · <ReviewerId id={p.b} userId={userId} /></TableCell>
          <TableCell>{percent(p.annotation)}</TableCell><TableCell>{percent(p.correction)}</TableCell>
        </TableRow>)}</TableBody>
      </Table>
    </section>
    <section className="space-y-4">
      <h2>Changes from original</h2>
      <Table>
        <Head columns={['Reviewer', 'Kept', 'Added', 'Removed', 'Edited']} />
        <TableBody>{Object.entries(summary.counts).map(([id, c]) => <TableRow key={id}>
          <TableCell><ReviewerId id={id} userId={userId} /></TableCell>
          <TableCell>{c.kept}</TableCell><TableCell>{c.added}</TableCell>
          <TableCell>{c.removed}</TableCell><TableCell>{c.edited}</TableCell>
        </TableRow>)}</TableBody>
      </Table>
    </section>
  </>
}
