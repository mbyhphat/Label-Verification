import { useEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import type { Span } from './editor'

export type SelectionTarget = Span & { id?: string; anchor: DOMRect }

export function LabelPicker({ target, value, labels, onPick, dismiss }: {
  target: SelectionTarget
  value: string
  labels: string[]
  onPick: (label: string) => void
  dismiss: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [search, setSearch] = useState('')
  const [index, setIndex] = useState(0)
  const options = labels.filter(label => label.toLowerCase().includes(search.trim().toLowerCase()))
  useEffect(() => {
    const element = dialog.current!
    element.showModal()
    element.querySelector('input')?.focus({ preventScroll: true })
    return () => element.close()
  }, [])
  const { left, top, bottom } = target.anchor
  const y = bottom + 344 <= window.innerHeight ? bottom + 6 : Math.max(8, top - 344)
  return (
    <dialog ref={dialog} aria-label="Choose label" className="label-picker"
      style={{ left: Math.max(8, Math.min(left, window.innerWidth - 344)), top: y }}
      onCancel={event => { event.stopPropagation(); event.preventDefault(); dismiss() }}
      onClick={event => { if (event.target === event.currentTarget) dismiss() }}
      onKeyDown={event => {
        event.stopPropagation()
        if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') event.preventDefault()
        if (event.nativeEvent.isComposing || event.keyCode === 229 || event.ctrlKey || event.metaKey || event.altKey) return
        if (event.target instanceof HTMLInputElement) {
          if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
            event.preventDefault()
            const next = Math.max(0, Math.min(options.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1)))
            setIndex(next)
            dialog.current?.querySelectorAll('[role=option]')[next]?.scrollIntoView({ block: 'nearest' })
          } else if (event.key === 'Enter' || (!search && /^[1-9]$/.test(event.key))) {
            event.preventDefault()
            const label = options[event.key === 'Enter' ? index : Number(event.key) - 1]
            if (label) onPick(label)
          }
        }
      }}>
      <div className="flex gap-2 items-center px-3 py-2">
        <strong className="truncate flex-1" title={value}>{value}</strong>
        <Button variant="ghost" size="icon-sm" aria-label="Cancel label" onClick={dismiss}><X /></Button>
      </div>
      <Input role="combobox" aria-label="Find label" aria-expanded aria-controls="label-options"
        aria-activedescendant={options[index] && 'label-' + index} autoComplete="off"
        placeholder="Find label" value={search} onChange={event => {
          setSearch(event.target.value)
          setIndex(0)
          dialog.current?.querySelector('[role=listbox]')?.scrollTo(0, 0)
        }} />
      <div role="listbox" id="label-options" aria-label="Project labels">
        {!options.length && <p className="p-3">{labels.length ? 'No matching labels.' : 'No labels available. Check project settings.'}</p>}
        {options.map((label, i) => (
          <button key={label} id={'label-' + i} role="option" aria-selected={i === index} tabIndex={-1}
            onClick={() => onPick(label)}>
            {label}{!search && i < 9 && <kbd>{i + 1}</kbd>}
          </button>
        ))}
      </div>
    </dialog>
  )
}
