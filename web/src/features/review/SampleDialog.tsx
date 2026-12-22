import { useEffect, useRef } from 'react'
import { ArrowRight, Check, LockKeyhole, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { sampleNumber, type Sample } from './model'
import type { useReviewSession } from './useReviewSession'

function AnnotatedText({ sample, userId }: { sample: Sample; userId: string }) {
  const tags = [...sample.annotations].sort((a, b) => a.start - b.start)
  return (
    <div className="review-body">
      <article className="review-text" aria-label="Sample text">
        {tags.map((tag, index) => (
          <span key={tag.id}>
            {sample.text.slice(tags[index - 1]?.end ?? 0, tag.start)}
            <mark title={tag.label}>{tag.value}<sup aria-hidden="true">{index + 1}</sup></mark>
          </span>
        ))}
        {sample.text.slice(tags.at(-1)?.end ?? 0)}
      </article>
      <section className="review-tags">
        <h3>Tags ({tags.length})</h3>
        {!tags.length && <p>No tags in this sample.</p>}
        <ol>
          {tags.map(tag => (
            <li key={tag.id}>
              <strong>{tag.label}</strong>
              <div className="whitespace-pre-wrap">{tag.value}</div>
              <small title={tag.tagged_by ?? undefined}>
                {tag.tagged_by ? 'Tagged by ' + (tag.tagged_by === userId ? 'you' : tag.tagged_by) : 'Default'}
              </small>
            </li>
          ))}
        </ol>
      </section>
    </div>
  )
}

export function SampleDialog({ session, userId, viewer }: {
  session: ReturnType<typeof useReviewSession>
  userId: string
  viewer: boolean
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const { sample, close, save, lock, error, busy, notice } = session
  useEffect(() => {
    const element = dialog.current
    if (!element) return
    element.showModal()
    return () => element.close()
  }, [])
  if (!sample) return null
  const readOnly = sample.approved_at ? 'Locked by an admin.' : viewer ? 'Viewer access.'
    : !sample.lock_token ? 'Unavailable for editing. Another session may be active.' : ''
  const reviewer = sample.completed_by ?? sample.updated_by
  const disabled = busy || lock !== 'active'
  return (
    <dialog ref={dialog} aria-labelledby="sample-title" className="sample-dialog" onCancel={event => {
      event.preventDefault()
      void close()
    }}>
      <header>
        <div>
          <div className="flex flex-wrap items-center gap-3">
            <h2 id="sample-title">Sample {sampleNumber(sample.sample_index)}</h2>
            <span className={'status capitalize ' + sample.review_status}>{sample.review_status}</span>
          </div>
          <p className="text-sm mt-1">
            {sample.language} · Version {sample.version}
            {reviewer && ' · Last reviewed by ' + (reviewer === userId ? 'you' : reviewer)}
          </p>
        </div>
        <Button variant="ghost" size="icon-lg" aria-label="Close sample" disabled={busy} onClick={close}><X /></Button>
      </header>
      <AnnotatedText sample={sample} userId={userId} />
      {error && <p role="alert" className="review-alert text-destructive">{error}</p>}
      <footer>
        {readOnly ? <p className="flex items-center gap-2"><LockKeyhole size={16} />Read only. {readOnly}</p> : <>
          <p role="status" className="text-sm mr-auto">
            {lock === 'lost' ? 'Session ended. Close and reopen to get the latest version.'
              : lock === 'checking' ? 'Checking your session. Saving is paused.'
              : notice || 'Reserved for you'}
          </p>
          <Button variant="outline" onClick={() => save('draft')} disabled={disabled}>Save draft</Button>
          <Button variant="outline" onClick={() => save('completed')} disabled={disabled}><Check />Complete</Button>
          <Button onClick={() => save('completed', true)} disabled={disabled}
            title="Complete and open the next available pending sample in this dataset">
            Complete &amp; next <ArrowRight />
          </Button>
        </>}
      </footer>
    </dialog>
  )
}
