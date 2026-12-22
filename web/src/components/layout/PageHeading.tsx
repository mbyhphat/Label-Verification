import type { ReactNode } from 'react'
import { useIsFetching, useQueryClient } from '@tanstack/react-query'
import { RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'

export function PageHeading({ title, children }: { title: string; children?: ReactNode }) {
  const client = useQueryClient()
  const loading = useIsFetching() > 0
  return (
    <header className="page-heading">
      <h1>{title}</h1>
      {children}
      <Button size="icon-lg" variant="outline" aria-label="Refresh workspace" title="Refresh workspace"
        disabled={loading} onClick={() => client.invalidateQueries()}>
        <RefreshCw className={loading ? 'animate-spin' : ''} />
      </Button>
    </header>
  )
}
