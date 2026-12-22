import type { Database, Json } from '@/lib/supabase/database.types'
import { resolveRange } from '../annotations/range.ts'

type Schema = Database['public']
export type Status = Schema['Enums']['review_status']
export type SaveStatus = Exclude<Status, 'pending'>
export type Summary = Schema['Functions']['list_samples']['Returns'][number]
export type Annotation = {
  id: string
  label: string
  value: string
  start: number
  end: number
  tagged_by: string | null
}
export type Sample = Pick<Summary, 'id' | 'sample_index' | 'review_status' | 'version' | 'language'
  | 'approved_at' | 'completed_by' | 'updated_by'> & {
  text: string
  annotations: Annotation[]
  lock_token: string | null
}

export type Draft = Pick<Sample, 'text' | 'annotations'>

export const statuses = ['pending', 'draft', 'completed'] as const
export const sampleNumber = (index: number) => '#' + String(index + 1).padStart(5, '0')

function object(value: Json | undefined): value is Record<string, Json | undefined> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

export function parseSample(raw: Json, dataset: string, editing: boolean): Sample {
  const invalid = new Error('Invalid sample data. Reopen the sample or refresh the workspace.')
  if (!object(raw) || raw.dataset_id !== dataset || typeof raw.id !== 'string' ||
    typeof raw.text !== 'string' || typeof raw.language !== 'string' || !Array.isArray(raw.annotations)
    || typeof raw.sample_index !== 'number' || !Number.isSafeInteger(raw.sample_index)
    || typeof raw.version !== 'number' || !Number.isSafeInteger(raw.version)
    || !statuses.some(status => status === raw.review_status)
    || (editing && (typeof raw.lock_token !== 'string' || !raw.lock_token || raw.approved_at !== null))) {
    throw invalid
  }
  const text = raw.text
  const annotations = raw.annotations.map(span => {
    if (!object(span) || typeof span.id !== 'string' || typeof span.label !== 'string'
      || typeof span.value !== 'string' || typeof span.start !== 'number' || typeof span.end !== 'number'
      || !resolveRange(text, span.value, span.start, span.end)
      || (span.tagged_by !== null && typeof span.tagged_by !== 'string')) throw invalid
    return span as Annotation
  })
  const sorted = [...annotations].sort((a, b) => a.start - b.start)
  if (sorted.some((tag, index) => index > 0 && tag.start < sorted[index - 1].end)) throw invalid
  return {
    id: raw.id, sample_index: raw.sample_index, version: raw.version, language: raw.language, text, annotations,
    review_status: raw.review_status as Status,
    lock_token: editing ? raw.lock_token as string : null,
    approved_at: typeof raw.approved_at === 'string' ? raw.approved_at : null,
    completed_by: typeof raw.completed_by === 'string' ? raw.completed_by : null,
    updated_by: typeof raw.updated_by === 'string' ? raw.updated_by : null,
  }
}

export function saveArgs(sample: Sample, status: SaveStatus, draft: Draft = sample): Schema['Functions']['save_sample']['Args'] {
  if (!sample.lock_token || sample.approved_at) throw new Error('This sample is read-only.')
  const existing = new Set(sample.annotations.map(tag => tag.id))
  return {
    p_sample_id: sample.id, p_token: sample.lock_token, p_version: sample.version,
    p_text: draft.text, p_status: status,
    // Preserve the original order and let the server resolve authorship by tag ID.
    p_annotations: draft.annotations.map(({ id, start, end, value, label }) => ({
      ...(existing.has(id) ? { id } : {}), start, end, value, label,
    })),
  }
}
