import { useQuery } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase/client'
import { parseStatistics } from './model'

export function useStatistics(datasetId: string) {
  return useQuery({
    queryKey: ['statistics', datasetId],
    queryFn: async ({ signal }) => {
      const { data, error } = await supabase.rpc('dataset_statistics', { p_dataset_id: datasetId }).abortSignal(signal)
      if (error) throw error
      return parseStatistics(data)
    },
  })
}
