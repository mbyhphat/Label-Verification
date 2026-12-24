import { supabase } from '@/lib/supabase/client'
import type { Summary } from './model'
import { parseSampleIds } from './sample-ids'

export type IdQueue = Awaited<ReturnType<typeof resolveIds>>

export async function resolveIds(datasetId: string, file: File, signal: AbortSignal) {
  const { versions, duplicates } = parseSampleIds(await file.text())
  const ids = [...versions.keys()]
  const rows: Pick<Summary, 'id' | 'sample_index' | 'version'>[] = []
  // Resolve membership once. Only load previews for the page being reviewed.
  for (let i = 0; i < ids.length; i += 500) {
    const { data, error, count } = await supabase.rpc('list_id_samples', {
      p_dataset_id: datasetId, p_ids: ids.slice(i, i + 500),
    }, { count: 'exact' }).select('id,sample_index,version').abortSignal(signal)
    if (error) throw error
    if (count != null && count !== data.length) throw new Error('Incomplete ID lookup. Check the API row limit.')
    rows.push(...data)
  }
  rows.sort((a, b) => a.sample_index - b.sample_index)
  const matched = new Set(rows.map(row => row.id))
  const missing = ids.filter(id => !matched.has(id))
  const changed = rows.filter(row => versionChanged(versions, row)).length
  return { key: crypto.randomUUID(), rows, versions, duplicates, missing, changed }
}

export function versionChanged(versions: Map<string, number | undefined> | undefined, row: Pick<Summary, 'id' | 'version'>) {
  const expected = versions?.get(row.id)
  return expected !== undefined && expected !== row.version
}

export async function idSamples(datasetId: string, queue: IdQueue, cursor: number, limit: number,
  signal: AbortSignal, backward = false) {
  const rows = queue.rows
  let index = backward ? rows.findLastIndex(r => r.sample_index < cursor) : rows.findIndex(r => r.sample_index > cursor)
  const page: Summary[] = []
  // A sample may have been deleted since the file was selected.
  while (index >= 0 && index < rows.length && page.length < limit) {
    const count = limit - page.length
    const batch = backward ? rows.slice(Math.max(0, index - count + 1), index + 1) : rows.slice(index, index + count)
    const { data, error } = await supabase.rpc('list_id_samples', {
      p_dataset_id: datasetId, p_ids: batch.map(row => row.id),
    }).abortSignal(signal)
    if (error) throw error
    page.push(...(backward ? data.reverse() : data))
    index += backward ? -count : count
  }
  return page
}
