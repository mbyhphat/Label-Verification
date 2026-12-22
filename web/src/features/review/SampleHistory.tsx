import { useInfiniteQuery } from '@tanstack/react-query'
import { Button } from '@/components/ui/button'
import { Failure, Loading } from '@/components/layout/Feedback'
import { supabase } from '@/lib/supabase/client'
import { describeChanges } from './history'
import { ReviewerId } from './ReviewerId'

const timestamp = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })

export function SampleHistory({ sampleId, userId }: { sampleId: string; userId: string }) {
  const history = useInfiniteQuery({
    queryKey: ['history', sampleId],
    staleTime: 0,
    initialPageParam: null as number | null,
    queryFn: async ({ pageParam, signal }) => {
      let cursor = pageParam
      // Skip whole pages of legacy completions without losing the pagination cursor.
      while (true) {
        let request = supabase.from('audit_events').select('id,action,actor_id,changes,created_at')
          .eq('sample_id', sampleId).order('id', { ascending: false }).limit(21)
        if (cursor !== null) request = request.lt('id', cursor)
        const { data, error } = await request.abortSignal(signal)
        if (error) throw error
        const events = data.slice(0, 20).map(event => ({
          ...event, items: describeChanges(event.action, event.changes),
        })).filter(event => event.items.length)
        cursor = data.length > 20 ? data[19].id : null
        if (events.length || cursor === null) return { events, cursor }
      }
    },
    getNextPageParam: page => page.cursor,
  })

  return (
    <section className="sample-history" aria-label="Sample history">
      <h3>History</h3>
      {history.isPending ? <Loading title="Loading history…" />
        : history.isError ? <Failure error={history.error} retry={history.refetch} />
        : !history.data.pages[0].events.length ? <p className="px-4 py-3 text-sm">No changes yet.</p>
        : <ol>
          {history.data.pages.flatMap(page => page.events).map(event => (
            <li key={event.id}>
              <div className="flex flex-wrap justify-between gap-x-2 text-sm text-muted-foreground">
                <span>{event.actor_id === userId ? 'You' : <ReviewerId id={event.actor_id} userId={userId} />}</span>
                <time dateTime={event.created_at}>{timestamp.format(new Date(event.created_at))}</time>
              </div>
              {event.items.map(({ title, before, after, value }, i) => (
                <div className="mt-1 text-sm" key={i}>
                  <strong>{title}</strong>
                  {(before || after) && <div className="mt-1">
                    {before && <del>{before}</del>}
                    {before && after && <span aria-hidden="true"> → </span>}
                    {after && <ins>{after}</ins>}
                  </div>}
                  {value && <div className="whitespace-pre-wrap">{value}</div>}
                </div>
              ))}
            </li>
          ))}
        </ol>}
      {history.hasNextPage && <Button size="sm" variant="outline" className="mx-4 mb-4" disabled={history.isFetchingNextPage}
        onClick={() => history.fetchNextPage()}>Older changes</Button>}
    </section>
  )
}
