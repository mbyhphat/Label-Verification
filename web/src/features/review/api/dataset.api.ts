import { supabase } from '@/lib/supabase/client'
import type { Dataset } from '@/types/domain'

export async function listDatasets(): Promise<Dataset[]> {
  const { data, error } = await supabase
    .from('datasets')
    .select('id,project_id,source_key,entity_type,language,folder,created_by,created_at')
    .order('language', { ascending: true })
    .order('folder', { ascending: true })
    .order('source_key', { ascending: true })

  if (error) throw error
  return data
}
