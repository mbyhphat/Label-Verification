import { useOutletContext } from 'react-router-dom'
import type { Project } from './access'

export function useProject() {
  return useOutletContext<Project & { names: ReadonlyMap<string, string> }>()
}
