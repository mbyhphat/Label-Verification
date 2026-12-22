import { useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { ArrowRight, ChevronRight, FileJson, Pause, Upload } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { supabase } from '@/lib/supabase/client'
import { formatSupabaseError } from '@/lib/supabase/errors'
import type { Database } from '@/lib/supabase/database.types'
import { projectPath } from '../projects/access'
import { useProject } from '../projects/useProject'
import { useProjectLabels } from '../projects/queries'
import { formatCount } from '../statistics/model'
import { readTrainingFile, uploadBatches, validText, type TrainingFile } from './training'

type Run = Database['public']['Tables']['import_runs']['Row']
type Checkpoint = Pick<Run, 'dataset_id' | 'next_index' | 'completed_at'>

export function ImportForm() {
  const project = useProject()
  const labels = useProjectLabels(project.id)
  const client = useQueryClient()
  const [file, setFile] = useState<TrainingFile>()
  const [name, setName] = useState('')
  const [run, setRun] = useState<Checkpoint>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const active = useRef<AbortController | null>(null)

  useEffect(() => () => { active.current?.abort() }, [])

  async function choose(field: HTMLInputElement, input: File) {
    setBusy(true)
    setFile(undefined)
    setRun(undefined)
    setError('')
    const controller = new AbortController()
    active.current = controller
    try {
      const checked = await readTrainingFile(input)
      controller.signal.throwIfAborted()
      const { data, error } = await supabase.from('import_runs')
        .select('dataset_id,next_index,completed_at,datasets(name)')
        .eq('project_id', project.id).eq('file_sha256', checked.sha256)
        .abortSignal(controller.signal).maybeSingle()
      if (error) throw error
      setName(data?.datasets?.name ?? input.name.replace(/\.json$/i, ''))
      setRun(data ?? undefined)
      setFile(checked)
    } catch (reason) {
      field.value = ''
      setError(formatSupabaseError(reason))
    } finally {
      setBusy(false)
    }
  }

  async function upload(input: TrainingFile) {
    setError('')
    setBusy(true)
    const controller = new AbortController()
    active.current = controller
    const { signal } = controller
    try {
      const started = await supabase.rpc('begin_dataset_import', {
        p_project_id: project.id, p_name: name.trim(), p_count: input.rows.length, p_sha256: input.sha256,
      }).abortSignal(signal).single<Run>()
      if (started.error) throw started.error
      const saved = started.data
      setRun(saved)
      await uploadBatches(input.rows, saved.next_index, signal, async (offset, batch) => {
        const { data, error } = await supabase.rpc('import_sample_batch', {
          p_run_id: saved.id, p_sha256: input.sha256, p_offset: offset, p_rows: batch,
        }).abortSignal(signal).single<Run>()
        if (error) throw error
        setRun(data)
        return data.next_index
      })
    } catch (reason) {
      if (!signal.aborted) setError(formatSupabaseError(reason))
    } finally {
      setBusy(false)
      for (const key of ['imports', 'datasets', 'labels']) {
        void client.invalidateQueries({ queryKey: [key, project.id] })
      }
    }
  }

  const known = new Set(labels.data)
  const added = file?.labels.filter(([label]) => !known.has(label)).length
  return (
    <section className="panel padded">
      <h2>Import dataset</h2>
      <p>Choose a training JSON file. To resume an import, select the same file again.</p>
      <label className="file-picker">
        <FileJson size={20} />
        <input type="file" accept=".json,application/json" aria-label="Training JSON" disabled={busy}
          onChange={event => {
            const input = event.target.files?.[0]
            if (input) void choose(event.currentTarget, input)
          }} />
      </label>
      {busy && !file && <p role="status">Checking file…</p>}
      {file && <form className="space-y-4" onSubmit={event => {
        event.preventDefault()
        if (!busy && !run?.completed_at && validText(name)) void upload(file)
      }}>
        <label className="block max-w-lg space-y-2">
          <span className="font-medium">Dataset name</span>
          <Input required value={name} disabled={busy || !!run} onChange={event => setName(event.target.value)} />
        </label>
        <div className="flex flex-wrap gap-x-5 gap-y-1">
          <span>{formatCount(file.rows.length)} samples</span>
          <span>{formatCount(file.tags)} tags</span>
          <span className="break-all">Language · {file.languages.join(', ')}</span>
        </div>
        <details className="label-summary">
          <summary><ChevronRight size={16} />{formatCount(file.labels.length)} labels
            {labels.data && !!added && !run?.completed_at && <span> · {added} new to this project</span>}
          </summary>
          <ul>{file.labels.map(([label, count]) => (
            <li key={label}>
              <span className="break-all">{label}</span>
              {labels.data && !known.has(label) && !run?.completed_at && <small>New</small>}
              <strong>{formatCount(count)}</strong>
            </li>
          ))}</ul>
        </details>
        {run?.completed_at ? <div role="status" className="flex flex-wrap items-center gap-3">
          <strong>Imported · {formatCount(run.next_index)} samples</strong>
          <Link className="text-link inline-flex items-center gap-2 underline" to={projectPath(project.id) + '?dataset=' + run.dataset_id}>
            Open dataset <ArrowRight size={16} />
          </Link>
        </div> : <>
          {(busy || run) && <div role="status">
            <progress className="w-full accent-link" aria-label="Import progress" max={file.rows.length} value={run?.next_index ?? 0} />
            <p>{formatCount(run?.next_index ?? 0)} of {formatCount(file.rows.length)} samples confirmed</p>
          </div>}
          <div className="flex items-center flex-wrap gap-3">
            {busy ? <Button key="pause" type="button" variant="outline" onClick={event => {
              event.preventDefault()
              active.current?.abort()
            }}><Pause /> Pause</Button>
              : <Button key="upload" type="submit" disabled={!validText(name)}><Upload />{run ? 'Resume import' : 'Import dataset'}</Button>}
            <p className="text-sm">{busy ? 'Leaving this page pauses the import.' : 'New labels are added when the import finishes.'}</p>
          </div>
        </>}
      </form>}
      {error && <p role="alert" className="text-destructive">{error}</p>}
    </section>
  )
}
