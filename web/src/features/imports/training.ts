import { resolveRange } from '../annotations/range.ts'

type Span = { start: number; end: number; label: string; value: string }
export type TrainingRow = { source_text: string; language: string; privacy_mask: Span[] }

function record(value: unknown, fields: string[]): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    && Object.keys(value).length === fields.length && fields.every(key => Object.hasOwn(value, key))
}

// PostgreSQL text cannot store NUL or unpaired UTF-16 surrogates.
export function validText(value: unknown): value is string {
  return typeof value === 'string' && !!value.trim() && !value.includes('\0') && !/[\uD800-\uDFFF]/u.test(value)
}

export function validLabel(value: unknown): value is string {
  return validText(value) && value === value.trim() && Array.from(value).length <= 128
}

export function checkTrainingRows(input: unknown) {
  if (!Array.isArray(input) || !input.length) throw new Error('Expected a non-empty JSON array of samples.')
  const labels = new Map<string, number>()
  const languages = new Set<string>()
  let tags = 0
  for (const [i, row] of input.entries()) {
    const sample = 'Sample ' + (i + 1)
    if (!record(row, ['source_text', 'language', 'privacy_mask']) || !validText(row.source_text)
      || !validText(row.language) || !Array.isArray(row.privacy_mask)) {
      throw new Error(sample + ' must contain only source_text, language and a privacy_mask array.')
    }
    languages.add(row.language)
    const ranges = []
    for (const [j, span] of row.privacy_mask.entries()) {
      const at = sample + ', tag ' + (j + 1)
      if (!record(span, ['start', 'end', 'label', 'value']) || !validLabel(span.label)
        || typeof span.value !== 'string' || typeof span.start !== 'number' || typeof span.end !== 'number') {
        throw new Error(at + ' requires start, end, label (1–128 characters) and value only.')
      }
      const range = resolveRange(row.source_text, span.value, span.start, span.end)
      if (!range) throw new Error(at + ' does not match source_text at the given UTF-16 offsets.')
      ranges.push({ ...range, index: j + 1 })
      labels.set(span.label, (labels.get(span.label) ?? 0) + 1)
      tags++
    }
    // Sort a copy of the ranges so the original annotation order survives export.
    ranges.sort((a, b) => a.start - b.start)
    for (let j = 1; j < ranges.length; j++) {
      if (ranges[j].start < ranges[j - 1].end) {
        throw new Error(sample + ' has overlapping tags ' + ranges[j - 1].index + ' and ' + ranges[j].index + '.')
      }
    }
  }
  return { rows: input as TrainingRow[], languages: [...languages], tags, labels: [...labels].sort((a, b) => b[1] - a[1]) }
}

export async function readTrainingFile(file: File) {
  const bytes = await file.arrayBuffer()
  let input: unknown
  try {
    input = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
  } catch {
    throw new Error('Choose a valid UTF-8 JSON file.')
  }
  const checked = checkTrainingRows(input)
  if (!crypto.subtle) throw new Error('Use HTTPS or localhost to verify the file before importing.')
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  const sha256 = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
  return { ...checked, sha256 }
}

export type TrainingFile = Awaited<ReturnType<typeof readTrainingFile>>

export async function uploadBatches(
  rows: TrainingRow[], offset: number, signal: AbortSignal,
  send: (offset: number, batch: TrainingRow[]) => Promise<number>,
) {
  while (offset < rows.length) {
    signal.throwIfAborted()
    const batch = rows.slice(offset, offset + 250)
    const next = await send(offset, batch)
    if (!Number.isSafeInteger(next) || next < offset + batch.length || next > rows.length) {
      throw new Error('Unexpected import progress. Reopen the file to check the saved position.')
    }
    offset = next
  }
}
