import { queryOptions, useQuery } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase/client'
import type { Project } from './access'

// Only load this user's role. The members policy also allows reading teammates.
export function membershipOptions(userId: string) {
  return queryOptions({
    queryKey: ['memberships', userId],
    queryFn: async ({ signal }): Promise<Project[]> => {
      const [projects, memberships] = await Promise.all([
        supabase.from('projects').select('id,name').is('archived_at', null).order('name').order('id').abortSignal(signal),
        supabase.from('project_members').select('project_id,role').eq('user_id', userId).abortSignal(signal),
      ])
      if (projects.error) throw projects.error
      if (memberships.error) throw memberships.error
      const roles = new Map(memberships.data.map(row => [row.project_id, row.role]))
      return projects.data.flatMap(project => {
        const role = roles.get(project.id)
        return role ? [{ ...project, role }] : []
      })
    },
    refetchOnWindowFocus: 'always',
    refetchInterval: 120_000,
  })
}

export function memberNameOptions(projectId: string) {
  return queryOptions({
    queryKey: ['member-names', projectId],
    queryFn: async ({ signal }) => {
      const { data, error } = await supabase.from('project_member_names').select('user_id,display_name')
        .eq('project_id', projectId).abortSignal(signal)
      if (error) throw error
      return new Map(data.map(row => [row.user_id, row.display_name]))
    },
    refetchOnWindowFocus: 'always',
  })
}

export function useProjectMembers(projectId: string, enabled = true) {
  return useQuery({
    queryKey: ['members', projectId],
    enabled,
    queryFn: async ({ signal }) => {
      const { data, error } = await supabase.from('project_members').select('user_id,role')
        .eq('project_id', projectId).order('role').order('user_id').abortSignal(signal)
      if (error) throw error
      return data
    },
  })
}

export function useAssignmentMembers(projectId: string, enabled: boolean) {
  return useQuery({
    queryKey: ['assignment-members', projectId],
    enabled,
    queryFn: async ({ signal }) => {
      const { data, error } = await supabase.rpc('list_project_members', { p_project: projectId }).abortSignal(signal)
      if (error) throw error
      return data
    },
    staleTime: 0,
  })
}

export function useProjectLabels(projectId: string) {
  return useQuery({
    queryKey: ['labels', projectId],
    queryFn: async ({ signal }) => {
      const { data, error } = await supabase.from('project_labels').select('label')
        .eq('project_id', projectId).order('label').abortSignal(signal)
      if (error) throw error
      return data.map(row => row.label)
    },
  })
}
