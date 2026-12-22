import type { ReactNode } from 'react'
import { CircleAlert, LoaderCircle } from 'lucide-react'
import { formatSupabaseError } from '@/lib/supabase/errors'
import { Button } from '@/components/ui/button'

export function Loading({ title = 'Loading workspace…' }: { title?: string }) {
  return <div className="state" role="status"><LoaderCircle className="animate-spin" />{title}</div>
}

export function Failure({ error, retry }: { error: unknown; retry: () => void }) {
  return (
    <div className="state" role="alert">
      <CircleAlert className="text-destructive" />
      <p>{formatSupabaseError(error)}</p>
      <Button variant="outline" onClick={() => retry()}>Try again</Button>
    </div>
  )
}

export function Empty({ title, children }: { title: string; children: ReactNode }) {
  return <div className="state empty"><h2>{title}</h2><p>{children}</p></div>
}

export function Brand() {
  return (
    <div className="brand">
      <svg viewBox="0 0 36 36" width="32" height="32" fill="none" aria-hidden="true">
        <path d="M11 4H3v28h8m14-28h8v28h-8" stroke="currentColor" strokeWidth="3" />
        <path d="m11 25 7-16 7 16m-11-5h8" stroke="currentColor" strokeWidth="3" />
      </svg>
      <span>Annotation <strong>Workspace</strong></span>
    </div>
  )
}
