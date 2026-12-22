import type { Annotation, Draft } from '../review/model.ts'
import { resolveRange } from './range.ts'

export type Span = { start: number; end: number }
export type History = { past: Draft[]; current: Draft; future: Draft[] }

export function commit(history: History, next: Draft): History {
  if (sameDraft(history.current, next)) return history
  return { past: [...history.past.slice(-49), history.current], current: next, future: [] }
}

export function undo({ past, current, future }: History): History {
  if (!past.length) return { past, current, future }
  return { past: past.slice(0, -1), current: past[past.length - 1], future: [current, ...future] }
}

export function redo({ past, current, future }: History): History {
  if (!future.length) return { past, current, future }
  return { past: [...past, current], current: future[0], future: future.slice(1) }
}

export function sameDraft(a: Draft, b: Draft) {
  return a.text === b.text && a.annotations.length === b.annotations.length && a.annotations.every((tag, i) => {
    const other = b.annotations[i]
    return tag.id === other.id && tag.label === other.label && tag.start === other.start && tag.end === other.end
  })
}

export function tagAuthor(original: Draft, tag: Annotation, userId: string) {
  const prior = original.annotations.find(item => item.id === tag.id)
  return prior && prior.value === tag.value && prior.label === tag.label ? prior.tagged_by : userId
}

export function checkSelection(draft: Draft, span: Span, editingId?: string) {
  const { start, end } = span
  if (!resolveRange(draft.text, undefined, start, end) || !draft.text.slice(start, end).trim()) {
    return 'Select a non-empty range of complete characters.'
  }
  const overlap = draft.annotations.find(tag => tag.id !== editingId && tag.start < end && tag.end > start)
  if (overlap) return 'Selection overlaps ' + overlap.label + '. Select a different range or edit that tag.'
}

export function setTag(draft: Draft, span: Span, label: string, id: string): Draft {
  const error = checkSelection(draft, span, id)
  if (error) throw new Error(error)
  const tag = { id, label, start: span.start, end: span.end, value: draft.text.slice(span.start, span.end), tagged_by: null }
  const index = draft.annotations.findIndex(item => item.id === id)
  const annotations = [...draft.annotations]
  annotations[index === -1 ? annotations.length : index] = tag
  return { ...draft, annotations }
}

export function validText(text: string) {
  return !!text.trim() && !text.includes('\0') && !/[\uD800-\uDFFF]/u.test(text)
}

// Textarea offsets use LF. Map them back to the original UTF-16 text so edits
// don't silently change CRLF or shift all following tags by an extra unit.
function sourceOffset(text: string, position: number) {
  let index = 0
  while (position-- > 0) {
    if (text[index] === '\r' && text[index + 1] === '\n') index++
    index++
  }
  return index
}

export function editText(draft: Draft, value: string, caret: number): Draft {
  const before = draft.text.replace(/\r\n?/g, '\n')
  if (value === before) return draft
  // Start with the untouched suffix after the caret. A plain prefix diff
  // would move the wrong occurrence when inserting or deleting repeated text.
  let end = value.length
  let oldEnd = before.length
  while (end > caret && oldEnd > 0 && before[oldEnd - 1] === value[end - 1]) {
    end--
    oldEnd--
  }
  let start = 0
  while (start < end && start < oldEnd && before[start] === value[start]) start++
  while (end > start && oldEnd > start && before[oldEnd - 1] === value[end - 1]) {
    end--
    oldEnd--
  }
  const a = sourceOffset(draft.text, start)
  const b = sourceOffset(draft.text, oldEnd)
  const text = draft.text.slice(0, a) + value.slice(start, end) + draft.text.slice(b)
  const delta = text.length - draft.text.length
  const annotations: Annotation[] = []
  for (const tag of draft.annotations) {
    if (tag.end <= a) {
      annotations.push(tag)
    } else if (tag.start >= b) {
      annotations.push({ ...tag, start: tag.start + delta, end: tag.end + delta })
    } else if (tag.start <= a && b <= tag.end) {
      const updated = text.slice(tag.start, tag.end + delta)
      if (updated.trim()) annotations.push({ ...tag, value: updated, end: tag.end + delta })
    }
    // A replacement across a boundary has no unambiguous assignment. The
    // text editor lists these removals before the reviewer can apply them.
  }
  return { text, annotations }
}
