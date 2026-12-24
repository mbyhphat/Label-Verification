import type { Database } from '@/lib/supabase/database.types'
import { supabase } from '@/lib/supabase/client'
import { checkTrainingRows } from '../imports/training'
import { collectExportRows } from './export-pages'

export type Selection = Database['public']['Enums']['export_selection']
export type Batch = Database['public']['Tables']['export_batches']['Row']
type Progress = (count: number, total: number) => void

export const selections: Record<Selection, { title: string; description: string }> = {
  completed: { title: 'Completed', description: 'All completed samples, including those locked by an admin.' },
  all: { title: 'All samples', description: 'Pending and completed samples.' },
  approved: { title: 'Approved', description: 'All samples currently locked by an admin.' },
  new_approved: { title: 'New approved', description: 'Locked versions not yet included in an Approved or New approved batch.' },
  remaining: { title: 'Remaining', description: 'All unlocked samples, including completed ones.' },
}

export async function createBatch(dataset: string, selection: Selection, signal: AbortSignal) {
  const { data, error } = await supabase.rpc('create_export_batch', {
    p_dataset_id: dataset, p_selection: selection,
  }).abortSignal(signal).maybeSingle<Batch>()
  if (error) throw error
  return data?.id ? data : null
}

export async function trainingData(batch: Batch, signal: AbortSignal, progress: Progress) {
  const { data, error } = await supabase.from('export_batch_items').select('sample_index')
    .eq('batch_id', batch.id).order('sample_index', { ascending: false }).limit(1).abortSignal(signal)
  if (error) throw error
  const total = batch.sample_count
  let downloaded = 0
  const rows = await collectExportRows<Database['public']['Functions']['read_export_page']['Returns'][number]>(total, data[0]?.sample_index,
    row => row.sample_index, async after => {
      const page = await supabase.rpc('read_export_page', {
        p_batch_id: batch.id, p_after: after ?? -1, p_limit: 500,
      }).abortSignal(signal)
      if (page.error) throw page.error
      downloaded += page.data.length
      progress(downloaded, total)
      return page.data
    })
  const training = checkTrainingRows(rows.map(row => row.payload)).rows
  return rows.map(({ sample_id, sample_index, version }, i) => {
    if (!sample_id || !Number.isSafeInteger(version) || version < 1) {
      throw new Error('Missing export IDs or versions. Check the workspace migrations.')
    }
    return { sample_id, sample_index, version, ...training[i] }
  })
}

export async function auditData(dataset: string, signal: AbortSignal, progress: Progress) {
  const { data, count, error } = await supabase.from('audit_events').select('id', { count: 'exact' })
    .eq('dataset_id', dataset).order('id', { ascending: false }).limit(1).abortSignal(signal)
  if (error) throw error
  let downloaded = 0
  return collectExportRows<Database['public']['Tables']['audit_events']['Row']>(count, data[0]?.id, row => row.id, async (after, upper) => {
    const page = await supabase.from('audit_events')
      .select('id,dataset_id,sample_id,actor_id,action,changes,created_at')
      .eq('dataset_id', dataset).gt('id', after ?? 0).lte('id', upper)
      .order('id').limit(500).abortSignal(signal)
    if (page.error) throw page.error
    downloaded += page.data.length
    progress(downloaded, count ?? 0)
    return page.data
  })
}

export function downloadJson(filename: string, rows: unknown[]) {
  const blob = new Blob([JSON.stringify(rows, null, 2)], { type: 'application/json;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 30000)
}
