import type { Annotation } from '../review/model.ts'

export type Round = {
  id: string
  dataset_id: string
  dataset: string
  name: string
  phase: 'draft' | 'active' | 'discussion' | 'closed'
  instructions: string
  size: number
  indices: number[]
  labels: string[]
  participants: string[]
  blind: boolean
  submitted: string[]
  progress: Record<string, number> | null
}

export type Item = {
  sample_index: number
  language: string
  text: string
  original: Annotation[]
  answers: Record<string, { annotations: Annotation[]; version: number }>
  decision: Annotation[] | null
  note: string | null
}

export function key(tag: Annotation) {
  return JSON.stringify([tag.start, tag.end, tag.label])
}

function ordered(tags: Annotation[]) {
  return [...tags].sort((a, b) => a.start - b.start)
}

// Connected overlaps pair a resize or relabel with its source. A split/merge
// counts as one correction, matched only if both before and after sets match.
function regions(left: Annotation[], right: Annotation[]) {
  const blocks: { a: Annotation[]; b: Annotation[]; end: number }[] = []
  const entries = [...left.map(tag => ({ tag, side: 'a' as const })), ...right.map(tag => ({ tag, side: 'b' as const }))]
  for (const { tag, side } of entries.sort((a, b) => a.tag.start - b.tag.start)) {
    let block = blocks.at(-1)
    if (!block || block.end <= tag.start) {
      block = { a: [], b: [], end: tag.end }
      blocks.push(block)
    }
    block[side].push(tag)
    block.end = Math.max(tag.end, block.end)
  }
  return blocks
}

function corrections(original: Annotation[], answer: Annotation[]) {
  const edits = new Set<string>()
  const counts = { kept: 0, added: 0, removed: 0, edited: 0 }
  for (const { a, b } of regions(original, answer)) {
    if (a.length === 1 && b.length === 1 && key(a[0]) === key(b[0])) {
      counts.kept++
      continue
    }
    edits.add(JSON.stringify([a.map(key), b.map(key)]))
    counts.edited += Math.min(a.length, b.length)
    counts.added += Math.max(0, b.length - a.length)
    counts.removed += Math.max(0, a.length - b.length)
  }
  return { edits, counts }
}

function conflict(a: Annotation[], b: Annotation[]) {
  if (!a.length || !b.length) return 'Missing / extra'
  if (a.length > 1 || b.length > 1) return 'Split / merge'
  if (a[0].start === b[0].start && a[0].end === b[0].end) return 'Label'
  return a[0].label === b[0].label ? 'Boundary' : 'Mixed'
}

function tally() {
  return { matches: 0, total: 0 }
}

function score(t: ReturnType<typeof tally>) {
  return t.total ? 2 * t.matches / t.total : null
}

function mean(values: (number | null)[]) {
  const valid = values.filter(v => v !== null)
  return valid.length ? valid.reduce((sum, v) => sum + v, 0) / valid.length : null
}

export function report(items: Item[], members: string[]) {
  const pairs = members.flatMap((a, i) => members.slice(i + 1).map(b => ({
    a, b, annotations: tally(), changes: tally(), labels: new Map<string, ReturnType<typeof tally>>(),
  })))
  const counts = Object.fromEntries(members.map(id => [id, { kept: 0, added: 0, removed: 0, edited: 0 }]))
  const allLabels = new Set<string>()
  const rows = items.map(item => {
    const groups: { tags: Annotation[]; reviewers: string[] }[] = []
    const answers = new Map<string, { tags: Annotation[]; keys: Set<string>; edits: Set<string> }>()
    for (const id of members) {
      const tags = ordered(item.answers[id].annotations)
      const keys = new Set(tags.map(key))
      const group = groups.find(g => g.tags.length === tags.length && g.tags.every(tag => keys.has(key(tag))))
      if (group) group.reviewers.push(id)
      else groups.push({ tags, reviewers: [id] })
      const { edits, counts: c } = corrections(item.original, tags)
      for (const field of ['kept', 'added', 'removed', 'edited'] as const) counts[id][field] += c[field]
      answers.set(id, { tags, keys, edits })
    }
    const conflicts = new Set<string>()
    const labels = new Set<string>()
    const common = new Set(groups[0].tags.map(key).filter(k => [...answers.values()].every(answer => answer.keys.has(k))))
    const scores = pairs.map(pair => {
      const a = answers.get(pair.a)!
      const b = answers.get(pair.b)!
      const total = a.tags.length + b.tags.length
      const matches = a.tags.filter(tag => b.keys.has(key(tag))).length
      pair.annotations.matches += matches
      pair.annotations.total += total
      pair.changes.matches += [...a.edits].filter(edit => b.edits.has(edit)).length
      pair.changes.total += a.edits.size + b.edits.size
      for (const tag of [...a.tags, ...b.tags]) {
        allLabels.add(tag.label)
        const counter = pair.labels.get(tag.label) ?? tally()
        counter.total++
        if (a.keys.has(key(tag)) && b.keys.has(key(tag))) counter.matches += 0.5
        pair.labels.set(tag.label, counter)
      }
      if (matches * 2 !== total) {
        for (const block of regions(a.tags, b.tags)) {
          if (block.a.length === 1 && block.b.length === 1 && key(block.a[0]) === key(block.b[0])) continue
          conflicts.add(conflict(block.a, block.b))
          for (const tag of [...block.a, ...block.b]) labels.add(tag.label)
        }
      }
      return score({ total, matches }) ?? 1
    })
    if (groups.length === 1) for (const tag of groups[0].tags) labels.add(tag.label)
    return { item, groups, common, conflicts: [...conflicts], labels: [...labels], agreement: mean(scores)! }
  })
  return {
    rows, counts,
    pairs: pairs.map(p => ({ a: p.a, b: p.b, annotation: score(p.annotations) ?? 1, correction: score(p.changes) })),
    annotation: mean(pairs.map(p => score(p.annotations) ?? 1)),
    correction: mean(pairs.map(p => score(p.changes))),
    labels: [...allLabels].sort().map(label => ({
      label, agreement: mean(pairs.map(pair => score(pair.labels.get(label) ?? tally()))),
    })),
  }
}

export type Report = ReturnType<typeof report>
export type Row = Report['rows'][number]
