import { useQuery } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase/client'
import { parseStatistics } from './model'

export function useStatistics(datasetId: string, enabled = true) {
  return useQuery({
    queryKey: ['statistics', datasetId],
    enabled,
    queryFn: async ({ signal }) => {
      const { data, error } = await supabase.rpc('dataset_statistics', { p_dataset_id: datasetId }).abortSignal(signal)
      if (error) throw error
      return parseStatistics(data)
    },
  })
}
