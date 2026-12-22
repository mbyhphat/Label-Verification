import { useInfiniteQuery } from '@tanstack/react-query'
import { Button } from '@/components/ui/button'
import { Empty, Failure, Loading } from '@/components/layout/Feedback'
import { supabase } from '@/lib/supabase/client'
import type { Json } from '@/lib/supabase/database.types'

const actions: Record<string, string> = {
  completed: 'Completed', draft_saved: 'Saved draft', approved: 'Approved and locked',
  unlocked: 'Unlocked', deleted: 'Deleted',
}

function TagChanges({ tags, kind }: { tags?: Json; kind: string }) {
  if (!Array.isArray(tags) || !tags.length) return null
  return (
    <div>
      <strong>{kind}</strong>
      <ul>{tags.map((tag, index) => {
        if (!tag || typeof tag !== 'object' || Array.isArray(tag)) return null
        return (
          <li key={index}>
            <code>{String(tag.label)}</code> “{String(tag.value)}” <small>[{String(tag.start)}, {String(tag.end)})</small>
          </li>
        )
      })}</ul>
    </div>
  )
}

function Changes({ changes }: { changes: Json }) {
  if (!changes || typeof changes !== 'object' || Array.isArray(changes)) return null
  return (
    <>
      <p className="text-sm">Version {String(changes.version)} · {String(changes.from_status)} → {String(changes.to_status)}</p>
      {typeof changes.start === 'number' && <div>
        <strong>Text at offset {changes.start}</strong>
        {!!changes.removed_text && <del>{String(changes.removed_text)}</del>}
        {!!changes.added_text && <ins>{String(changes.added_text)}</ins>}
      </div>}
      <div className="tag-comparison">
        <TagChanges tags={changes.removed} kind="Previous tags" />
        <TagChanges tags={changes.added} kind="Updated tags" />
      </div>
    </>
  )
}

export function SampleHistory({ sampleId, userId }: { sampleId: string; userId: string }) {
  const history = useInfiniteQuery({
    queryKey: ['history', sampleId],
    staleTime: 0,
    initialPageParam: null as number | null,
    queryFn: async ({ pageParam, signal }) => {
      let request = supabase.from('audit_events').select('id,action,actor_id,changes,created_at')
        .eq('sample_id', sampleId).order('id', { ascending: false }).limit(21)
      if (pageParam !== null) request = request.lt('id', pageParam)
      const { data, error } = await request.abortSignal(signal)
      if (error) throw error
      return data
    },
    getNextPageParam: page => page.length > 20 ? page[19].id : undefined,
  })
  if (history.isPending) return <Loading title="Loading history…" />
  if (history.isError) return <Failure error={history.error} retry={history.refetch} />
  if (!history.data.pages[0].length) return <Empty title="No changes yet">This sample is still at its imported version.</Empty>
  return (
    <section className="sample-history" aria-label="Sample history">
      {history.data.pages.map(page => page.slice(0, 20).map(event => (
        <article key={event.id}>
          <div className="flex justify-between gap-2 flex-wrap">
            <strong>{actions[event.action] ?? event.action}</strong>
            <time dateTime={event.created_at}>{new Date(event.created_at).toLocaleString()}</time>
          </div>
          <p className="text-sm">By {event.actor_id === userId ? 'you' : event.actor_id}</p>
          <Changes changes={event.changes} />
        </article>
      )))}
      {history.hasNextPage && <Button variant="outline" disabled={history.isFetchingNextPage}
        onClick={() => history.fetchNextPage()}>Older changes</Button>}
    </section>
  )
}
