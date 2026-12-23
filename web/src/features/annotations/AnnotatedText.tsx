import { Fragment, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { Pencil, ScanText, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { checkSelection, editText, tagAuthor, validText } from './editor'
import type { SelectionTarget } from './LabelPicker'
import { ReviewerId } from '../review/ReviewerId'
import { useProject } from '../projects/useProject'
import type { Annotation, Draft } from '../review/model'
import type { ValueMatch } from '../review/useReviewSession'

function color(label: string) {
  let hash = 0
  for (const char of label) hash = (hash * 53 + char.charCodeAt(0)) | 0
  return { '--hue': Math.abs(hash) % 360 } as CSSProperties
}

export function SourceEditor({ draft, preview, change, apply, cancel }: {
  draft: Draft
  preview: Draft
  change: (draft: Draft) => void
  apply: () => void
  cancel: () => void
}) {
  const removed = draft.annotations.filter(tag => !preview.annotations.some(item => item.id === tag.id))
  const valid = validText(preview.text)
  return (
    <div className="source-editor">
      <textarea autoFocus aria-label="Source text" spellCheck={false} value={preview.text}
        onChange={event => {
          const { value, selectionStart } = event.target
          change(value === draft.text.replace(/\r\n?/g, '\n') ? draft : editText(preview, value, selectionStart))
        }} />
      {!valid && <p role="alert">Enter valid, non-empty text.</p>}
      {!!removed.length && <p role="alert" className="text-destructive">
        This edit removes {removed.length} {removed.length === 1 ? 'tag' : 'tags'} — {removed.map(tag => tag.label + ' (' + tag.value + ')').join(', ')}
      </p>}
      <div className="flex gap-2">
        <Button onClick={apply} disabled={!valid}>{removed.length ? 'Apply and remove tags' : 'Apply text'}</Button>
        <Button variant="outline" onClick={cancel}>Cancel</Button>
      </div>
    </div>
  )
}

type Props = {
  original: Draft
  draft: Draft
  userId: string
  editable: boolean
  showLabels: boolean
  match?: ValueMatch
  historyPanel?: ReactNode
  selected?: string
  resizing?: string
  select: (id: string) => void
  resize: (id: string) => void
  remove: (id: string) => void
  pick: (target: SelectionTarget) => void
  warn: (message: string) => void
}

export function AnnotatedText({ original, draft, userId, editable, showLabels, match, historyPanel, selected, resizing, select, resize, remove, pick, warn }: Props) {
  const text = useRef<HTMLElement>(null)
  const { names } = useProject()
  const [hover, setHover] = useState<{ id: string; anchor?: DOMRect }>()
  const tags = [...draft.annotations].sort((a, b) => a.start - b.start)
  const active = hover?.id ?? selected
  const hovered = hover?.anchor && tags.find(tag => tag.id === hover.id)
  const authorId = hovered && tagAuthor(original, hovered, userId)

  function matches(tag: Annotation) {
    return match && tag.label === match.label && tag.value === match.value
  }

  function readSelection() {
    const root = text.current
    const selection = window.getSelection()
    if (!editable || !root || !selection?.rangeCount || selection.isCollapsed) return
    const range = selection.getRangeAt(0)
    if (!root.contains(range.commonAncestorContainer)) return
    // Only source text contributes to Range offsets. Labels come from CSS.
    const prefix = range.cloneRange()
    prefix.selectNodeContents(root)
    prefix.setEnd(range.startContainer, range.startOffset)
    const start = prefix.toString().length
    const end = start + range.toString().length
    const overlaps = tags.filter(tag => tag.start < end && tag.end > start)
    if (overlaps.length > 1) return warn('Selection overlaps multiple tags. Select only one tag to update it.')
    const id = resizing ?? overlaps[0]?.id
    const error = checkSelection(draft, { start, end }, id)
    if (error) return warn(error)
    pick({ id, start, end, anchor: range.getBoundingClientRect() })
  }

  function highlight(tag: Annotation, target: 'row' | 'mark') {
    select(tag.id)
    document.getElementById(target + '-' + tag.id)?.scrollIntoView({ block: 'nearest' })
  }

  function inspect(tag: Annotation, element: HTMLElement) {
    setHover({ id: tag.id, anchor: element.getBoundingClientRect() })
    // On narrow screens the text and tags share one scroll area.
    if (window.matchMedia('(min-width: 761px)').matches) {
      document.getElementById('row-' + tag.id)?.scrollIntoView({ block: 'nearest' })
    }
  }

  function activate(tag: Annotation, element: HTMLElement) {
    setHover(undefined)
    if (resizing) return
    if (!editable) return highlight(tag, 'row')
    select(tag.id)
    pick({ ...tag, anchor: element.getBoundingClientRect() })
  }

  return (
    <div className="review-body" onScroll={() => setHover(undefined)}>
      <article ref={text} className="review-text" data-labels={showLabels} aria-label="Sample text" tabIndex={0}
        onPointerDown={() => setHover(undefined)} onScroll={() => setHover(undefined)}
        onMouseUp={readSelection} onKeyUp={event => {
          if (event.key === 'Shift') readSelection()
        }} onTouchEnd={() => window.setTimeout(readSelection, 0)}>
        {tags.map((tag, index) => (
          <Fragment key={tag.id}>
            {draft.text.slice(tags[index - 1]?.end ?? 0, tag.start)}
            {historyPanel ? <mark style={color(tag.label)} data-label={tag.label} data-match={matches(tag)} title={tag.label}>{tag.value}</mark>
              : <mark id={'mark-' + tag.id} style={color(tag.label)} data-label={tag.label} data-active={active === tag.id} data-match={matches(tag)}
              tabIndex={0} role="button" aria-label={tag.label + ' — ' + tag.value}
              onPointerEnter={event => {
                if (event.pointerType !== 'touch' && !event.buttons) inspect(tag, event.currentTarget)
              }}
              onPointerLeave={() => setHover(undefined)}
              onFocus={event => {
                if (event.currentTarget.matches(':focus-visible')) inspect(tag, event.currentTarget)
              }}
              onBlur={() => setHover(undefined)}
              onClick={event => { if (window.getSelection()?.isCollapsed) activate(tag, event.currentTarget) }}
              onKeyDown={event => {
                if (['Enter', ' '].includes(event.key) && !event.ctrlKey && !event.metaKey) {
                  event.preventDefault()
                  activate(tag, event.currentTarget)
                }
              }}>{tag.value}</mark>}
          </Fragment>
        ))}
        {draft.text.slice(tags.at(-1)?.end ?? 0)}
      </article>
      {historyPanel ?? <section className="review-tags">
        <h3>Tags <span>{tags.length}</span></h3>
        {!tags.length && <p>No tags in this sample.</p>}
        <ol>
          {tags.map((tag, index) => {
            const author = tagAuthor(original, tag, userId)
            return (
              <li key={tag.id} id={'row-' + tag.id} style={color(tag.label)} data-active={active === tag.id} data-match={matches(tag)}
                onPointerEnter={() => setHover({ id: tag.id })} onPointerLeave={() => setHover(undefined)}
                onFocus={() => setHover({ id: tag.id })} onBlur={() => setHover(undefined)}>
                <button className="tag-details" aria-pressed={selected === tag.id} onClick={() => highlight(tag, 'mark')}>
                  <strong>{tag.label}</strong>
                  <span className="whitespace-pre-wrap">{tag.value}</span>
                </button>
                <small>
                  {author ? <>Tagged by <ReviewerId id={author} userId={userId} /></> : 'Default'}
                </small>
                {editable && <div className="tag-actions">
                  <Button size="icon-sm" variant="ghost" title="Change label" aria-label={'Change label for tag ' + (index + 1)}
                    onClick={event => pick({ ...tag, anchor: event.currentTarget.getBoundingClientRect() })}><Pencil /></Button>
                  <Button size="icon-sm" variant="ghost" title="Reselect text" aria-label={'Reselect text for tag ' + (index + 1)}
                    onClick={() => { highlight(tag, 'mark'); resize(tag.id) }}><ScanText /></Button>
                  <Button size="icon-sm" variant="ghost" title="Remove tag" aria-label={'Remove tag ' + (index + 1)}
                    onClick={() => remove(tag.id)}><Trash2 /></Button>
                </div>}
              </li>
            )
          })}
        </ol>
      </section>}
      {hovered && hover?.anchor && <div key={hovered.id} role="tooltip" className="tag-tooltip" style={{
        left: Math.max(12, Math.min(hover.anchor.left, window.innerWidth - 308)),
        ...(hover.anchor.top > window.innerHeight / 2
          ? { bottom: window.innerHeight - hover.anchor.top + 8 }
          : { top: hover.anchor.bottom + 8 }),
      }}>
        <strong>{hovered.label}</strong>
        <span>{hovered.value}</span>
        <small>{authorId ? 'Tagged by ' + (names.get(authorId) ?? (authorId === userId ? 'you' : authorId.slice(0, 8))) : 'Default'}</small>
      </div>}
    </div>
  )
}
