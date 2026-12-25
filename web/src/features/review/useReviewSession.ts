import { useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase/client'
import { formatSupabaseError } from '@/lib/supabase/errors'
import { sameDraft } from '../annotations/editor'
import { idSamples, type IdQueue } from './id-queue'
import { parseSample, sampleNumber, saveArgs, type Draft, type Sample, type Summary } from './model'

type SampleRow = Pick<Summary, 'id' | 'approved_at'>
export type ValueMatch = { label: string; value: string }
export type AssignmentQueue = { id: string; assignee: string; checked: boolean }

export async function assignmentSamples(queue: AssignmentQueue, cursor: number, limit: number,
  signal: AbortSignal, backward = false) {
  const { data, error } = await supabase.rpc('list_assignment_samples', {
    p_assignment: queue.id, p_checked: queue.checked, p_cursor: cursor, p_limit: limit, p_backward: backward,
  }).abortSignal(signal)
  if (error) throw error
  return data
}

export async function valueSamples(datasetId: string, match: ValueMatch, cursor: number, limit: number,
  signal: AbortSignal, backward = false) {
  const { data, error } = await supabase.rpc('list_value_samples', {
    p_dataset_id: datasetId, p_label: match.label, p_value: match.value,
    p_cursor: cursor, p_limit: limit, p_backward: backward,
  }).abortSignal(signal)
  if (error) throw error
  return data
}

async function release(sample: Pick<Sample, 'id' | 'lock_token'>) {
  if (!sample.lock_token) return
  const { error } = await supabase.rpc('release_sample_lock', {
    p_sample_id: sample.id, p_token: sample.lock_token,
  }).abortSignal(AbortSignal.timeout(8000))
  return error
}

async function open(datasetId: string, viewer: boolean, row?: SampleRow) {
  if (!viewer && !row?.approved_at) {
    const { data, error } = await supabase.rpc('open_sample', {
      p_dataset_id: datasetId, p_sample_id: row?.id,
    }).abortSignal(AbortSignal.timeout(20000))
    if (!error) {
      if (data === null) return null
      try {
        return parseSample(data, datasetId, true)
      } catch (reason) {
        if (typeof data === 'object' && !Array.isArray(data) &&
          typeof data.id === 'string' && typeof data.lock_token === 'string') {
          await release({ id: data.id, lock_token: data.lock_token })
        }
        throw reason
      }
    }
    if (!row || error.message !== 'sample_unavailable') throw error
  }
  if (!row) return null
  const { data, error } = await supabase.from('samples')
    .select('id,dataset_id,sample_index,text,annotations,language,version,review_status,approved_at,updated_by,completed_by')
    .eq('dataset_id', datasetId).eq('id', row.id).abortSignal(AbortSignal.timeout(20000)).maybeSingle()
  if (error) throw error
  if (!data) throw new Error('Sample no longer available. Refresh the list.')
  return parseSample(data, datasetId, false)
}

export function useReviewSession(datasetId: string, viewer: boolean, match?: ValueMatch, assignment?: AssignmentQueue, ids?: IdQueue) {
  const client = useQueryClient()
  const [sample, setSample] = useState<Sample | null>(null)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [lock, setLock] = useState<'active' | 'checking' | 'lost'>('active')
  const held = useRef<Sample | null>(null)
  const mounted = useRef(false)

  function refresh(saved = false, deferList = false) {
    const refetchType = deferList ? 'none' : 'active'
    void client.invalidateQueries({ queryKey: ['samples', datasetId], refetchType })
    if (assignment || saved) void client.invalidateQueries({ queryKey: ['assignments'], refetchType })
    if (saved) void client.invalidateQueries({ queryKey: ['statistics', datasetId] })
  }

  // The claim is made once by the click handler, never by a query retry or effect.
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      if (held.current) void release(held.current)
    }
  }, [])

  useEffect(() => {
    if (!sample?.lock_token || busy || lock === 'lost') return
    const args = { p_sample_id: sample.id, p_token: sample.lock_token }
    let stopped = false
    let renewing = false
    let timer = window.setTimeout(renew, lock === 'checking' ? 10000 : 45000)
    async function renew() {
      if (stopped || renewing || document.hidden) return
      renewing = true
      window.clearTimeout(timer)
      const { error } = await supabase.rpc('renew_sample_lock', args).abortSignal(AbortSignal.timeout(10000))
      renewing = false
      if (stopped) return
      if (error && ['lock_required', 'not_allowed'].includes(error.message)) {
        setLock('lost')
        return
      }
      setLock(error ? 'checking' : 'active')
      timer = window.setTimeout(renew, error ? 10000 : 45000)
    }
    function resume() {
      if (!document.hidden) void renew()
    }
    function offline() {
      setLock('checking')
    }
    window.addEventListener('offline', offline)
    window.addEventListener('online', renew)
    document.addEventListener('visibilitychange', resume)
    return () => {
      stopped = true
      window.clearTimeout(timer)
      window.removeEventListener('offline', offline)
      window.removeEventListener('online', renew)
      document.removeEventListener('visibilitychange', resume)
    }
  }, [sample, busy, lock])

  async function start(row?: SampleRow, previous = '') {
    setError('')
    setNotice(previous)
    setBusy(true)
    try {
      const opened = await open(datasetId, viewer, row)
      if (!mounted.current) {
        if (opened) await release(opened)
        return
      }
      if (opened && match && !opened.annotations.some(a => a.label === match.label && a.value === match.value)) {
        await release(opened)
        refresh(true)
        throw new Error('This sample no longer contains the selected value.')
      }
      if (!opened) {
        setNotice(previous + ' No pending samples are available in this dataset.')
        refresh()
        return
      }
      // Keep the current sample reserved until its replacement opens successfully.
      const leaving = held.current
      held.current = opened
      if (leaving && await release(leaving)) {
        setError('Could not confirm release of the previous sample. Its lock expires automatically.')
      }
      setLock('active')
      setSample(opened)
    } catch (reason) {
      setError(formatSupabaseError(reason))
      if (previous) refresh()
    } finally {
      setBusy(false)
    }
  }

  async function move(direction: -1 | 1, completed = '') {
    if (!sample || busy) return
    setBusy(true)
    setError('')
    try {
      if (match || assignment || ids) {
        const signal = AbortSignal.timeout(20000)
        const [row] = ids ? await idSamples(datasetId, ids, sample.sample_index, 1, signal, direction < 0)
          : match ? await valueSamples(datasetId, match, sample.sample_index, 1, signal, direction < 0)
          : await assignmentSamples(assignment!, sample.sample_index, 1, signal, direction < 0)
        if (!mounted.current) return
        if (row) await start(row, completed)
        else {
          setNotice(completed + (direction > 0 ? ' No more matching samples.' : ' No earlier matching samples.'))
          if (completed) refresh()
        }
        return
      }
      const query = supabase.from('samples').select('id,approved_at').eq('dataset_id', datasetId)
      const adjacent = direction === 1
        ? query.gt('sample_index', sample.sample_index)
        : query.lt('sample_index', sample.sample_index)
      const { data, error } = await adjacent.order('sample_index', { ascending: direction === 1 })
        .limit(1).abortSignal(AbortSignal.timeout(20000)).maybeSingle()
      if (error) throw error
      if (data && mounted.current) await start(data)
    } catch (reason) {
      setError(formatSupabaseError(reason))
      if (completed) refresh()
    } finally {
      setBusy(false)
    }
  }

  async function close() {
    if (!sample || busy) return
    setBusy(true)
    setError('')
    setNotice('')
    held.current = null
    const failed = await release(sample)
    setSample(null)
    setBusy(false)
    if (failed) setError('Could not confirm release. The temporary lock expires automatically.')
    if (!viewer) refresh()
  }

  async function reconnect() {
    if (!sample || busy || lock !== 'lost' || viewer) return
    setBusy(true)
    try {
      const reopened = await open(datasetId, false, sample)
      if (!reopened?.lock_token) throw new Error('This sample is still unavailable. Your changes are kept here.')
      if (!mounted.current || reopened.version !== sample.version) {
        await release(reopened)
        throw new Error('A newer version exists. Copy your changes before reopening this sample.')
      }
      held.current = reopened
      setSample(reopened)
      setLock('active')
      setError('')
    } catch (reason) {
      setError(formatSupabaseError(reason))
    } finally {
      setBusy(false)
    }
  }

  async function advance(message: string) {
    held.current = null
    setSample(null)
    if (!mounted.current) return
    setNotice(message)
    if (match || assignment || ids) await move(1, message)
    else await start(undefined, message)
  }

  async function manage(action: 'approve' | 'unlock' | 'delete') {
    if (!sample || viewer || busy || lock !== 'active') return
    const number = sampleNumber(sample.sample_index)
    if (action === 'delete' && !window.confirm('Delete sample ' + number +
      '? It will be removed from review, statistics and future exports. Existing exports will stay unchanged.')) return
    setError('')
    setBusy(true)
    const args = { p_sample_id: sample.id, p_version: sample.version, p_action: action }
    const request = sample.lock_token
      ? supabase.rpc('manage_open_sample', { ...args, p_token: sample.lock_token })
      : supabase.rpc('manage_sample', args)
    const { error } = await request.abortSignal(AbortSignal.timeout(20000))
    if (error) {
      if (sample.lock_token && ['lock_required', 'stale_version', 'not_allowed'].includes(error.message)) setLock('lost')
      setError(formatSupabaseError(error))
    } else if (action === 'approve') {
      refresh(true, mounted.current)
      return advance(number + ' approved and locked.')
    } else {
      held.current = null
      setSample(null)
      const messages = { unlock: ' unlocked.', delete: ' deleted.' }
      setNotice(number + messages[action])
    }
    setBusy(false)
    refresh(true)
  }

  async function complete(draft: Draft, after: 'next' | 'stay' = 'next') {
    if (!sample || viewer || busy || lock !== 'active') return
    if (!sample.lock_token && !(assignment && sample.approved_at)) return
    setError('')
    setBusy(true)
    const unchanged = sample.review_status === 'completed' && sameDraft(sample, draft)
    const stay = after === 'stay' && !assignment
    let result
    if (assignment) {
      const args = sample.lock_token ? saveArgs(sample, draft) : { p_sample_id: sample.id, p_version: sample.version }
      result = await supabase.rpc('complete_assignment_sample', {
        p_assignment: assignment.id, ...args,
      }).abortSignal(AbortSignal.timeout(20000))
    } else if (unchanged && !stay) {
      result = { error: await release(sample) }
    } else {
      result = await supabase.rpc(stay ? 'save_and_reopen_sample' : 'save_sample', saveArgs(sample, draft))
        .abortSignal(AbortSignal.timeout(20000))
    }
    const { error } = result
    if (error || ('data' in result && !result.data)) {
      if (sample.lock_token) {
        const lost = error && ['lock_required', 'stale_version', 'sample_approved', 'not_allowed'].includes(error.message)
        setLock(lost ? 'lost' : 'checking')
      }
      setError(formatSupabaseError(error))
      setBusy(false)
      refresh(!unchanged)
      return
    }
    // Refresh the queue once when the reviewer returns.
    refresh(!unchanged, mounted.current)
    const message = sampleNumber(sample.sample_index) + (assignment ? ' checked.' : unchanged ? ' unchanged.' : ' completed.')
    if (stay && 'data' in result) {
      try {
        const saved = parseSample(result.data, datasetId, true)
        if (!mounted.current) {
          await release(saved)
          return
        }
        held.current = saved
        setSample(saved)
        setNotice(message)
      } catch (reason) {
        setLock('lost')
        setError(formatSupabaseError(reason))
      } finally {
        setBusy(false)
      }
      return
    }
    return advance(message)
  }

  return { sample, busy, error, notice, lock, start, close, move, complete, reconnect, manage, match, assignment, ids }
}
