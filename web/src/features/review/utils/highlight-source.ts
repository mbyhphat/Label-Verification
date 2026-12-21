import type { PrivacyMaskEntry, ReviewItem } from '@/types/domain'
import { resolveRange, reviewRange } from './mask-operations.ts'

const HIGHLIGHT_SELECTOR = '[data-review-highlight="true"]'

type HighlightRange = {
  start: number
  end: number
}

type HighlightSegment = HighlightRange & {
  label: string
  role: 'target' | 'related'
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function escapeAttribute(str: string): string {
  return escapeHtml(str).replace(/'/g, '&#39;')
}

function rangesOverlap(a: HighlightRange, b: HighlightRange): boolean {
  return a.start < b.end && b.start < a.end
}

function overlapsAny(range: HighlightRange, ranges: HighlightRange[]): boolean {
  return ranges.some((existing) => rangesOverlap(range, existing))
}

function renderMarkedText(sourceText: string, segment: HighlightSegment): string {
  const text = sourceText.slice(segment.start, segment.end)
  const label = escapeAttribute(segment.label)
  const value = escapeAttribute(text)
  const classes =
    segment.role === 'target'
      ? 'review-entity-mark review-entity-mark--target'
      : 'review-entity-mark review-entity-mark--related'

  return (
    `<mark class="${classes}" data-review-highlight="${segment.role === 'target'}"` +
    ` data-review-label="${label}" title="${label}" aria-label="${value}, ${label}">` +
    escapeHtml(text) +
    '</mark>'
  )
}

function buildHighlightSegments(
  sourceText: string,
  item: ReviewItem,
  privacyMask: PrivacyMaskEntry[],
): HighlightSegment[] {
  const segments: HighlightSegment[] = []
  const occupiedRanges: HighlightRange[] = []
  const targetRange = reviewRange(sourceText, item)

  if (targetRange) {
    segments.push({
      ...targetRange,
      label: item.entity_type,
      role: 'target',
    })
    occupiedRanges.push(targetRange)
  }

  for (const entry of privacyMask) {
    if (!entry.label) continue

    const range = resolveRange(sourceText, entry.value, entry.start, entry.end)
    if (!range || overlapsAny(range, occupiedRanges)) continue

    segments.push({
      ...range,
      label: entry.label,
      role: 'related',
    })
    occupiedRanges.push(range)
  }

  return segments.sort((a, b) => a.start - b.start || b.end - a.end)
}

export function buildHighlightedSourceHtml(
  sourceText: string,
  item: ReviewItem,
  privacyMask: PrivacyMaskEntry[] = [],
): string {
  const segments = buildHighlightSegments(sourceText, item, privacyMask)

  if (segments.length === 0) return escapeHtml(sourceText)

  let cursor = 0
  let html = ''

  for (const segment of segments) {
    html += escapeHtml(sourceText.slice(cursor, segment.start))
    html += renderMarkedText(sourceText, segment)
    cursor = segment.end
  }

  html += escapeHtml(sourceText.slice(cursor))
  return html
}

export function scrollHighlightedTextIntoView(container: HTMLElement | null): (() => void) | undefined {
  if (!container || typeof window === 'undefined') return undefined

  const frame = window.requestAnimationFrame(() => {
    const mark = container.querySelector<HTMLElement>(HIGHLIGHT_SELECTOR)
    const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches

    mark?.scrollIntoView({
      block: 'center',
      inline: 'nearest',
      behavior: prefersReducedMotion ? 'auto' : 'smooth',
    })
  })

  return () => window.cancelAnimationFrame(frame)
}
