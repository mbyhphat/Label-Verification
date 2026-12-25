import type { Annotation, Draft } from '../review/model.ts'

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
  answers: Record<string, { annotations: Annotation[]; version: number; edited_text: string | null }>
  decision: Annotation[] | null
  decision_text: string | null
  current_sample: (Draft & { version: number }) | null
  applied_version: number | null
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

function valueMatches(left: Annotation[], right: Annotation[]) {
  const counts = new Map<string, number>()
  const identity = (tag: Annotation) => JSON.stringify([tag.label, tag.value])
  for (const tag of left) {
    const k = identity(tag)
    counts.set(k, (counts.get(k) ?? 0) + 1)
  }
  let matches = 0
  for (const tag of right) {
    const k = identity(tag)
    const remaining = counts.get(k) ?? 0
    if (remaining) {
      counts.set(k, remaining - 1)
      matches++
    }
  }
  return matches
}

export function report(items: Item[], members: string[]) {
  const pairs = members.flatMap((a, i) => members.slice(i + 1).map(b => ({
    a, b, annotations: tally(), changes: tally(), values: tally(), labels: new Map<string, ReturnType<typeof tally>>(),
    sameText: 0, corrections: 0, different: 0,
  })))
  const counts = Object.fromEntries(members.map(id => [id, { kept: 0, added: 0, removed: 0, edited: 0 }]))
  const allLabels = new Set<string>()
  const rows = items.map(item => {
    const groups: { text: string; tags: Annotation[]; reviewers: string[] }[] = []
    const answers = new Map<string, { text: string; tags: Annotation[]; keys: Set<string>; edits?: Set<string> }>()
    for (const id of members) {
      const text = item.answers[id].edited_text ?? item.text
      const tags = ordered(item.answers[id].annotations)
      const keys = new Set(tags.map(key))
      const group = groups.find(g => g.text === text && g.tags.length === tags.length && g.tags.every(tag => keys.has(key(tag))))
      if (group) group.reviewers.push(id)
      else groups.push({ text, tags, reviewers: [id] })
      const changes = text === item.text ? corrections(item.original, tags) : undefined
      if (changes) {
        for (const field of ['kept', 'added', 'removed', 'edited'] as const) counts[id][field] += changes.counts[field]
      }
      answers.set(id, { text, tags, keys, edits: changes?.edits })
    }
    const edited = groups.some(g => g.text !== item.text)
    const different = groups.some(g => g.text !== groups[0].text)
    const conflicts = new Set<string>()
    const labels = new Set<string>()
    const common = new Set(different ? [] : groups[0].tags.map(key).filter(k => [...answers.values()].every(answer => answer.keys.has(k))))
    const values: (number | null)[] = []
    let hasCorrections = false
    const scores = pairs.map(pair => {
      const a = answers.get(pair.a)!
      const b = answers.get(pair.b)!
      const total = a.tags.length + b.tags.length
      if (a.text !== b.text) {
        const matches = valueMatches(a.tags, b.tags)
        if (total) pair.different++
        pair.values.matches += matches
        pair.values.total += total
        values.push(score({ matches, total }))
        conflicts.add('Different texts')
        for (const tag of [...a.tags, ...b.tags]) labels.add(tag.label)
        return null
      }
      pair.sameText++
      const matches = a.tags.filter(tag => b.keys.has(key(tag))).length
      pair.annotations.matches += matches
      pair.annotations.total += total
      if (a.edits && b.edits && (a.edits.size || b.edits.size)) {
        hasCorrections = true
        pair.corrections++
        for (const edit of a.edits) if (b.edits.has(edit)) pair.changes.matches++
        pair.changes.total += a.edits.size + b.edits.size
      }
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
    return { item, groups, common, conflicts: [...conflicts], labels: [...labels], edited, different,
      hasCorrections, agreement: mean(scores), value: mean(values) }
  })
  const pairScores = pairs.map(p => ({
    a: p.a, b: p.b, annotation: p.sameText ? score(p.annotations) ?? 1 : null,
    correction: score(p.changes), value: score(p.values),
    sameText: p.sameText, corrections: p.corrections, different: p.different,
  }))
  return {
    rows, counts, pairs: pairScores,
    annotation: mean(pairScores.map(p => p.annotation)),
    correction: mean(pairScores.map(p => p.correction)),
    value: mean(pairScores.map(p => p.value)),
    labels: [...allLabels].sort().map(label => ({
      label, agreement: mean(pairs.map(pair => score(pair.labels.get(label) ?? tally()))),
    })),
  }
}

export type Report = ReturnType<typeof report>
export type Row = Report['rows'][number]
