import { useState } from 'react'

export function ReviewerId({ id, userId }: { id: string; userId: string }) {
  const [expanded, setExpanded] = useState(false)
  if (id === userId) return 'you'
  return (
    <button type="button" className="text-link underline decoration-dotted underline-offset-2"
      title={id} aria-label={'Reviewer ID ' + id} aria-expanded={expanded}
      onClick={() => setExpanded(!expanded)}>
      {expanded ? id : id.slice(0, 8)}
    </button>
  )
}
