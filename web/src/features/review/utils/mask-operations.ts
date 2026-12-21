import type { PrivacyMaskEntry, ReviewItem } from '@/types/domain'

// Offsets are half-open UTF-16 positions, as in String.slice and the editor.
export function resolveRange(text: string, value?: string, start?: number | null, end?: number | null) {
  if (start == null && end == null && value) {
    const index = text.indexOf(value)
    if (index !== -1 && index === text.lastIndexOf(value)) {
      return { start: index, end: index + value.length }
    }
  }
  if (
    start == null || end == null || !Number.isInteger(start) || !Number.isInteger(end) ||
    start < 0 || start >= end || end > text.length ||
    (value != null && text.slice(start, end) !== value) ||
    /[\uDC00-\uDFFF]/.test(text[start]) || /[\uDC00-\uDFFF]/.test(text[end] ?? '')
  ) return null
  return { start, end }
}

export function reviewRange(text: string, item: ReviewItem) {
  if (item.needs_reanchor || !item.value) return null
  return resolveRange(text, item.value, item.start_offset, item.end_offset)
}

export function editSpan(
  text: string,
  mask: PrivacyMaskEntry[],
  item: ReviewItem,
  change: { kind: 'remove' } | { kind: 'label'; label: string } | { kind: 'replace'; value: string },
) {
  const error = new Error('Cannot identify the exact span. Select it manually in the mask editor.')
  const range = reviewRange(text, item)
  if (!range) throw error
  const { start, end } = range
  let target = -1
  const entries = mask.map((entry, index) => {
    const span = resolveRange(text, entry.value, entry.start, entry.end)
    if (!span) throw error
    if (span.start < end && start < span.end) {
      if (target !== -1 || start !== span.start || end !== span.end) throw error
      target = index
    }
    return { ...entry, ...span, value: text.slice(span.start, span.end) }
  })

  if (change.kind === 'label') {
    if (target === -1) entries.push({ start, end, label: change.label, value: item.value })
    else entries[target].label = change.label
    return { sourceText: text, privacyMask: entries }
  }
  if (target === -1) throw error
  if (change.kind === 'remove') {
    entries.splice(target, 1)
    return { sourceText: text, privacyMask: entries }
  }

  const delta = change.value.length - (end - start)
  return {
    sourceText: text.slice(0, start) + change.value + text.slice(end),
    privacyMask: entries.map((entry, index) => {
      if (index === target) return { ...entry, value: change.value, end: end + delta }
      if (entry.start < end) return entry
      return { ...entry, start: entry.start + delta, end: entry.end + delta }
    }),
  }
}
