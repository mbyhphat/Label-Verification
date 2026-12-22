import { useQuery } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase/client'

export function useDatasets(projectId: string) {
  return useQuery({
    queryKey: ['datasets', projectId],
    queryFn: async ({ signal }) => {
      const { data, error } = await supabase.from('datasets').select('id,name,ready_at')
        .eq('project_id', projectId).not('ready_at', 'is', null)
        .order('ready_at', { ascending: false }).order('id').abortSignal(signal)
      if (error) throw error
      return data
    },
  })
}
