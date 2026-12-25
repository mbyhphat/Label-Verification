import { useEffect, useRef, useState } from 'react'
import { useBlocker } from 'react-router-dom'
import { ArrowLeft, ArrowRight, Check, History as HistoryIcon, Keyboard, LockKeyhole, LockOpen, Trash2, PencilLine, Redo2, Undo2, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { AnnotatedText, SourceEditor } from '../annotations/AnnotatedText'
import { LabelPicker, type SelectionTarget } from '../annotations/LabelPicker'
import { commit, redo, sameDraft, setTag, undo, type History } from '../annotations/editor'
import { sampleNumber, type Draft, type Sample } from './model'
import { isAdmin } from '../projects/access'
import { useProject } from '../projects/useProject'
import { ReviewerId } from './ReviewerId'
import { SampleHistory } from './SampleHistory'
import { versionChanged } from './id-queue'
import type { useReviewSession } from './useReviewSession'

function SampleActions({ sample, manage, disabled }: {
  sample: Sample
  manage: ReturnType<typeof useReviewSession>['manage']
  disabled: boolean
}) {
  if (sample.approved_at) {
    return <Button size="sm" variant="outline" disabled={disabled} onClick={() => manage('unlock')}><LockOpen />Unlock</Button>
  }
  if (!sample.lock_token) return null
  return (
    <>
      {sample.review_status === 'completed' &&
        <Button size="sm" variant="outline" disabled={disabled} onClick={() => manage('approve')}>
          <LockKeyhole />Approve &amp; lock
        </Button>}
      <Button variant="ghost" size="icon-sm" disabled={disabled} className="text-destructive"
        aria-label="Delete sample" title="Delete sample" onClick={() => manage('delete')}><Trash2 /></Button>
    </>
  )
}

const shortcuts = [
  ['Previous sample', '←'],
  ['Next sample', '→'],
  ['Complete & next', 'Enter'],
  ['Undo', 'Ctrl Z'],
  ['Redo', 'Ctrl Shift Z'],
  ['Remove selected tag', 'Delete'],
  ['Choose a label in the picker', '1–9'],
  ['Cancel selection or close', 'Esc'],
]

const discard = 'Discard unsaved changes to this sample?'

type CalibrationSession = {
  blind?: boolean
  original: Draft
  action: string
  notice: string
  error: string
  busy: boolean
  close: () => void
  move: (direction: -1 | 1) => void
  complete: (draft: Draft) => void
}

type DialogProps = {
  userId: string
  labels: string[]
  onLabel?: (label: string) => void
} & ({
  session: ReturnType<typeof useReviewSession>
  sample: Sample
  viewer: boolean
} | {
  calibration: CalibrationSession
  sample: Draft & Pick<Sample, 'language' | 'sample_index' | 'review_status'>
})

export function SampleDialog(props: DialogProps) {
  const { sample, userId, labels, onLabel } = props
  const review = 'session' in props ? props : undefined
  const match = review?.session.match
  const assignment = review?.session.assignment
  const ids = review?.session.ids
  const calibration = 'calibration' in props ? props.calibration : undefined
  const admin = isAdmin(useProject().role)
  const canStay = review && admin && !assignment
  const [showHistory, setShowHistory] = useState(false)
  const [showLabels, setShowLabels] = useState(() => localStorage.getItem('workspace.showLabels') !== 'false')
  const dialog = useRef<HTMLDialogElement>(null)
  const help = useRef<HTMLDialogElement>(null)
  const nextTag = useRef(0)
  const { close, complete, move, error, busy, notice } = 'session' in props ? props.session : props.calibration
  const lock = review?.session.lock ?? 'active'
  const [history, setHistory] = useState<History>({ past: [], current: sample, future: [] })
  const [preview, setPreview] = useState<Draft>()
  const [selected, select] = useState<string>()
  const [resizing, resize] = useState<string>()
  const [target, setTarget] = useState<SelectionTarget>()
  const [copyStatus, setCopyStatus] = useState('')
  const [warning, warn] = useState('')
  const draft = history.current
  const dirty = !sameDraft(sample, draft) || (!!preview && !sameDraft(preview, draft))
  const readOnly = review?.sample.approved_at ? 'Locked by an admin.' : review?.viewer ? (assignment ? 'Assignment preview.' : 'Viewer access.')
    : review && !review.sample.lock_token ? 'Unavailable for editing. Another session may be active.' : ''
  const reviewer = review?.sample.completed_by ?? review?.sample.updated_by
  const disabled = showHistory || !!readOnly || busy || lock !== 'active' || !!preview || !!target || !!resizing

  useBlocker(() => dirty && !window.confirm(discard))
  useEffect(() => {
    if (!dirty) return
    function protect(event: BeforeUnloadEvent) {
      event.preventDefault()
      event.returnValue = true
    }
    window.addEventListener('beforeunload', protect)
    return () => window.removeEventListener('beforeunload', protect)
  }, [dirty])
  useEffect(() => {
    const element = dialog.current!
    element.showModal()
    element.focus({ preventScroll: true })
    // Scroll once per sample, without selecting a tag for keyboard editing.
    const first = element.querySelector('mark[data-match="true"]')
    if (first) {
      first.scrollIntoView({ block: 'center' })
      if (window.matchMedia('(min-width: 761px)').matches) {
        element.querySelector('li[data-match="true"]')?.scrollIntoView({ block: 'center' })
      }
    }
    return () => element.close()
  }, [])

  function reset() {
    setTarget(undefined)
    setCopyStatus('')
    select(undefined)
    resize(undefined)
    warn('')
    window.getSelection()?.removeAllRanges()
  }

  function update(next: History) {
    if (busy || readOnly) return
    setHistory(next)
    setPreview(undefined)
    reset()
  }

  function pick(span: SelectionTarget) {
    if (busy || readOnly) return
    warn('')
    if (resizing) {
      const current = draft.annotations.find(tag => tag.id === resizing)!
      update(commit(history, setTag(draft, span, current.label, current.id)))
      select(current.id)
    } else {
      setTarget(span)
    }
  }

  function choose(label: string) {
    if (!target || !labels.includes(label) || busy) return
    const id = target.id ?? 'local-' + ++nextTag.current
    update(commit(history, setTag(draft, target, label, id)))
    select(id)
    onLabel?.(label)
  }

  function remove(id: string) {
    update(commit(history, { ...draft, annotations: draft.annotations.filter(tag => tag.id !== id) }))
  }

  async function copyChanges() {
    const { text, annotations } = preview ?? draft
    try {
      await navigator.clipboard.writeText(JSON.stringify({
        source_text: text,
        language: sample.language,
        privacy_mask: annotations.map(({ start, end, label, value }) => ({ start, end, label, value })),
      }, null, 2))
      setCopyStatus('Copied to clipboard.')
    } catch {
      setCopyStatus('Clipboard unavailable. Select and copy your changes manually.')
    }
  }

  function canLeave() {
    return !busy && (!dirty || window.confirm(discard))
  }

  function requestClose() {
    if (canLeave()) void close()
  }

  function shortcut(event: KeyboardEvent) {
    if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || event.altKey || target || showHistory) return
    const key = event.key.toLowerCase()
    const command = event.ctrlKey || event.metaKey
    if (help.current?.open || busy || preview || resizing) return
    if (event.target instanceof HTMLElement && (event.target.isContentEditable || event.target.matches('input, textarea, select'))) return
    if (!command && !event.shiftKey && (key === 'arrowleft' || key === 'arrowright')) {
      event.preventDefault()
      if (!event.repeat && canLeave()) void move(key === 'arrowleft' ? -1 : 1)
      return
    }
    if (readOnly) return
    if (!command && key === '?') help.current?.showModal()
    else if (key === 'enter' && !event.shiftKey) {
      if (!command && event.target instanceof HTMLElement && event.target.closest('button, a, [role="button"]')) return
      event.preventDefault()
      if (!event.repeat && !disabled) void complete(draft)
    } else if (command && key === 'z') {
      event.preventDefault()
      update(event.shiftKey ? redo(history) : undo(history))
    } else if (!command && key === 'delete' && selected && !event.repeat) {
      event.preventDefault()
      remove(selected)
    }
  }

  // A closing native dialog or a removed tag can leave focus on the body.
  useEffect(() => {
    window.addEventListener('keydown', shortcut)
    return () => window.removeEventListener('keydown', shortcut)
  })

  return (
    <dialog ref={dialog} aria-labelledby="sample-title" className="sample-dialog"
      onCancel={event => {
        event.preventDefault()
        if (showHistory) setShowHistory(false)
        else if (target || resizing || selected || warning || !window.getSelection()?.isCollapsed) reset()
        else if (preview) {
          if (sameDraft(preview, draft) || window.confirm('Discard text edits?')) setPreview(undefined)
        } else requestClose()
      }}>
      <header>
        <div>
          <div className="flex flex-wrap items-center gap-3">
            <h2 id="sample-title">Sample {sampleNumber(sample.sample_index)}</h2>
            <span className={'status capitalize ' + sample.review_status}>{sample.review_status}</span>
            {!preview && <label className="flex items-center gap-1.5 text-sm cursor-pointer">
              <input type="checkbox" className="size-4 accent-link" checked={showLabels}
                onChange={event => {
                  setShowLabels(event.target.checked)
                  localStorage.setItem('workspace.showLabels', String(event.target.checked))
                }} />
              Show labels
            </label>}
          </div>
          <p className="text-sm mt-1">
            {sample.language}
            {review && versionChanged(ids?.versions, review.sample) &&
              <strong className="text-destructive"> · File v{ids?.versions.get(review.sample.id)} · Current v{review.sample.version}</strong>}
            {reviewer && <> · Last reviewed by <ReviewerId id={reviewer} userId={userId} /></>}
          </p>
        </div>
        <div className="sample-controls">
          {(match || assignment || ids) && !showHistory && !preview && <>
            <Button size="sm" variant="outline" disabled={busy || !!target || !!resizing}
              onClick={() => { if (canLeave()) void move(-1) }}><ArrowLeft />Previous</Button>
            <Button size="sm" variant="outline" disabled={busy || !!target || !!resizing || dirty}
              title={dirty ? 'Use Complete & next to save changes' : 'Next matching sample'}
              onClick={() => void move(1)}>Next<ArrowRight /></Button>
          </>}
          {review && <Button size="sm" variant="outline" disabled={busy || !!preview} aria-pressed={showHistory}
            onClick={() => { reset(); setShowHistory(!showHistory) }}>
            <HistoryIcon />{showHistory ? 'Back to tags' : 'History'}
          </Button>}
          {canStay && !showHistory && <SampleActions sample={review.sample} manage={review.session.manage}
            disabled={busy || lock !== 'active' || dirty || !!preview || !!resizing} />}
          <Button variant="ghost" size="icon-lg" aria-label="Close sample" disabled={busy} onClick={requestClose}><X /></Button>
        </div>
      </header>
      <>
        {!showHistory && !readOnly && !preview && <div className="editor-tools">
          {calibration && <Button variant="outline" size="sm" disabled={busy}
            onClick={() => update(commit(history, calibration.original))}>
            {calibration.blind ? draft.text === calibration.original.text ? 'Clear tags' : 'Reset text & clear tags' : 'Reset to original'}
          </Button>}
          <Button variant="outline" size="sm" disabled={busy} onClick={() => { reset(); setPreview(draft) }}>
            <PencilLine />Edit text
          </Button>
          {calibration && draft.text !== calibration.original.text && <strong className="text-sm text-primary">Text edited</strong>}
          <Button variant="ghost" size="icon-sm" disabled={busy || !history.past.length} onClick={() => update(undo(history))}
            title="Undo (Ctrl+Z)" aria-label="Undo"><Undo2 /></Button>
          <Button variant="ghost" size="icon-sm" disabled={busy || !history.future.length} onClick={() => update(redo(history))}
            title="Redo (Ctrl+Shift+Z)" aria-label="Redo"><Redo2 /></Button>
          {resizing ? <>
            <span>Choose a new text range for this tag.</span>
            <Button size="sm" variant="outline" onClick={reset}>Cancel reselection</Button>
          </> : <span className="selection-hint">Select text to add or update a tag.</span>}
          <Button variant="ghost" size="icon-sm" className="ml-auto" aria-label="Keyboard shortcuts"
            title="Keyboard shortcuts (?)" onClick={() => help.current?.showModal()}><Keyboard /></Button>
          <dialog ref={help} className="shortcut-guide" aria-labelledby="shortcuts-title"
            onCancel={event => event.stopPropagation()}>
            <div className="flex items-center justify-between mb-3">
              <h3 id="shortcuts-title" className="text-lg font-medium">Keyboard shortcuts</h3>
              <Button variant="ghost" size="icon-sm" aria-label="Close shortcuts" onClick={() => help.current?.close()}><X /></Button>
            </div>
            <dl>
              {shortcuts.map(([action, keys]) => (
                <div key={action} className="flex justify-between gap-2 py-2 border-t">
                  <dt>{calibration && keys === 'Enter' ? calibration.action : action}</dt>
                  <dd className="flex gap-1">{keys.split(' ').map(key => <kbd key={key}>{key}</kbd>)}</dd>
                </div>
              ))}
            </dl>
            <p className="mt-3">On Mac, use ⌘ instead of Ctrl.</p>
          </dialog>
        </div>}
        {warning && <p role="alert" className="review-alert text-destructive">{warning}</p>}
        {preview ? <SourceEditor draft={draft} preview={preview} change={setPreview}
          apply={() => update(commit(history, preview))} cancel={() => setPreview(undefined)} />
          : <AnnotatedText original={sample} draft={draft} userId={userId} showLabels={showLabels} match={match} editable={!showHistory && !readOnly && !busy}
            historyPanel={review && showHistory ? <SampleHistory sampleId={review.sample.id} userId={userId} /> : null}
            selected={selected} resizing={resizing} select={select} resize={resize} remove={remove} pick={pick} warn={warn} />}
        {target && <LabelPicker target={target} value={draft.text.slice(target.start, target.end)}
          labels={labels} onPick={choose} dismiss={reset} />}
      </>
      {error && <p role="alert" className="review-alert text-destructive">{error}</p>}
      {(!showHistory || dirty || lock !== 'active') && <footer>
        {readOnly ? <>
          <p className="flex items-center gap-2 mr-auto"><LockKeyhole size={16} />Read only. {readOnly} {notice}</p>
          {assignment && review?.sample.approved_at && !review.viewer &&
            <Button disabled={busy} onClick={() => complete(draft)}><Check />Confirm &amp; next</Button>}
        </> : <>
          <p role="status" className="text-sm mr-auto">
            {dirty && <strong>Unsaved changes · </strong>}
            {lock === 'lost' ? 'Session ended.'
              : lock === 'checking' ? 'Checking your session. Saving is paused.'
              : notice || 'Reserved for you'}
          </p>
          {lock === 'lost' ? <>
            {dirty && <Button variant="ghost" onClick={copyChanges}>Copy changes</Button>}
            {copyStatus && <span role="status">{copyStatus}</span>}
            <Button variant="outline" disabled={busy} onClick={review?.session.reconnect}>Resume review</Button>
          </> : !preview && !showHistory && <>
            <Button variant="outline" onClick={requestClose} disabled={busy}>Cancel</Button>
            {canStay && <Button variant="outline" onClick={() => review.session.complete(draft, 'stay')}
              disabled={disabled || (sample.review_status === 'completed' && !dirty)}
              title="Complete and stay on this sample">
              <Check />Complete
            </Button>}
            <Button onClick={() => complete(draft)} disabled={disabled}
              title={calibration?.action ?? (assignment ? 'Save and check off this assignment item (Enter)'
                : match || ids ? 'Complete and open the next matching sample (Enter)' : 'Complete and open the next pending sample (Enter)')}>
              <Check />{calibration?.action ?? (assignment ? 'Check & next' : canStay || match || ids ? 'Complete & next' : 'Complete')}
            </Button>
          </>}
        </>}
      </footer>}
    </dialog>
  )
}
