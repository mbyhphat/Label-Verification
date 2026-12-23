import { useQuery } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase/client'

export function useDatasets(projectId: string, includeIncomplete = false) {
  return useQuery({
    queryKey: ['datasets', projectId, includeIncomplete],
    queryFn: async ({ signal }) => {
      const request = supabase.from('datasets').select('id,name,ready_at').eq('project_id', projectId)
      if (!includeIncomplete) request.not('ready_at', 'is', null)
      const { data, error } = await request.order('ready_at', { ascending: false, nullsFirst: false })
        .order('id').abortSignal(signal)
      if (error) throw error
      return data
    },
  })
}
