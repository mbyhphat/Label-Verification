import { useState } from 'react'
import { useProject } from '../projects/useProject'

export function ReviewerId({ id, userId }: { id: string; userId?: string }) {
  const [expanded, setExpanded] = useState(false)
  const name = useProject().names.get(id)
  if (id === userId && !name) return 'you'
  const label = name ? name + (id === userId ? ' (you)' : '') : id.slice(0, 8)
  return (
    <button type="button" className="text-link break-words underline decoration-dotted underline-offset-2"
      title={id} aria-label={label + ' · User ID ' + id} aria-expanded={expanded}
      onClick={() => setExpanded(!expanded)}>
      {expanded ? id : label}
    </button>
  )
}
