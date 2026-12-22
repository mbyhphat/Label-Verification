import type { Database } from '@/lib/supabase/database.types'

type Schema = Database['public']
export type Role = Schema['Enums']['project_role']
export type Project = Pick<Schema['Tables']['projects']['Row'], 'id' | 'name'> & { role: Role }

export function isAdmin(role: Role) {
  return role === 'admin' || role === 'owner'
}

export function selectProject(projects: Project[], requested?: string, remembered?: string | null) {
  if (requested) return projects.find(project => project.id === requested)
  return projects.find(project => project.id === remembered) ?? projects[0]
}

export function projectPath(id: string, section = 'overview') {
  return '/projects/' + encodeURIComponent(id) + '/' + section
}
