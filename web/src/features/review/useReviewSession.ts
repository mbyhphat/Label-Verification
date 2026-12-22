import { useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase/client'
import { formatSupabaseError } from '@/lib/supabase/errors'
import { sameDraft } from '../annotations/editor'
import { parseSample, sampleNumber, saveArgs, type Draft, type Sample, type Summary } from './model'

type SampleRow = Pick<Summary, 'id' | 'approved_at'>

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

export function useReviewSession(datasetId: string, viewer: boolean) {
  const client = useQueryClient()
  const [sample, setSample] = useState<Sample | null>(null)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [lock, setLock] = useState<'active' | 'checking' | 'lost'>('active')
  const held = useRef<Sample | null>(null)
  const mounted = useRef(false)

  function refresh(saved = false, deferList = false) {
    void client.invalidateQueries({ queryKey: ['samples', datasetId], refetchType: deferList ? 'none' : 'active' })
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

  async function move(direction: -1 | 1) {
    if (!sample || busy) return
    setBusy(true)
    setError('')
    try {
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
    } else {
      held.current = null
      setSample(null)
      const messages = { approve: ' approved and locked.', unlock: ' unlocked.', delete: ' deleted.' }
      setNotice(number + messages[action])
    }
    setBusy(false)
    refresh(true)
  }

  async function complete(draft: Draft) {
    if (!sample || !sample.lock_token || busy || lock !== 'active') return
    setError('')
    setBusy(true)
    const unchanged = sample.review_status === 'completed' && sameDraft(sample, draft)
    const result = unchanged
      ? { error: await release(sample) }
      : await supabase.rpc('save_sample', saveArgs(sample, 'completed', draft)).abortSignal(AbortSignal.timeout(20000))
    const { error } = result
    if (error || ('data' in result && !result.data)) {
      if (error && ['lock_required', 'stale_version', 'sample_approved', 'not_allowed'].includes(error.message)) {
        setLock('lost')
      } else {
        setLock('checking')
      }
      setError(formatSupabaseError(error))
      setBusy(false)
      refresh(!unchanged)
      return
    }
    held.current = null
    setSample(null)
    // Refresh the queue once when the reviewer returns.
    refresh(!unchanged, mounted.current)
    const message = sampleNumber(sample.sample_index) + (unchanged ? ' unchanged.' : ' completed.')
    if (mounted.current) await start(undefined, message)
  }

  return { sample, busy, error, notice, lock, start, close, move, complete, reconnect, manage }
}
