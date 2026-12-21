import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Session } from '@supabase/supabase-js'
import { formatSupabaseError } from '@/lib/supabase/errors'
import type {
  Dataset,
  Json,
  PrivacyMaskEntry,
  ReviewDecision,
  ReviewItem,
  ReviewSample,
} from '@/types/domain'
import {
  countLabeledReviewItemsFiltered,
  countReviewItemsFiltered,
  deleteReviewSample as deleteReviewSampleRpc,
  fetchLabeledReviewItemsPage,
  fetchReviewItemsBySampleIds,
  fetchReviewItemsPage,
  fetchReviewSamplesByIds,
  getReviewBundle,
  openSample,
  parseSampleIdSearch,
  releaseSampleLock,
  renewSampleLock,
  setSampleAdminApproval as setSampleAdminApprovalRpc,
  submitReviewDecision,
  updateReviewSampleMask,
} from '../api/review.api'
import type { DatasetReviewItemCounts } from '../api/review.api'
import { listDatasets } from '../api/dataset.api'
import { buildDecisionPreview } from '../utils/review.service'

const LAST_DATASET_KEY = 'pii-last-dataset-id'
const REVIEW_ITEMS_PAGE_SIZE = 250
const REVIEW_PAGE_POLL_INTERVAL_MS = 60_000
const REVIEW_COUNTS_POLL_INTERVAL_MS = 120_000

export type CountsStatus = 'idle' | 'loading' | 'ready' | 'error'
export type ReviewViewMode = 'review' | 'labeled'

function getLastDatasetId(): string | null {
  return localStorage.getItem(LAST_DATASET_KEY)
}

function saveLastDatasetId(id: string): void {
  localStorage.setItem(LAST_DATASET_KEY, id)
}

type ReviewStats = {
  pending: number
  completed: number
  total: number
  correct: number
  wrong_label: number
  unrealistic_value: number
}

export type ReviewPageInfo = {
  pageIndex: number
  pageSize: number
  currentCursor: Json | null
  nextCursor: Json | null
  hasMore: boolean
  previousCursors: Array<Json | null>
  filteredTotal: number | null
}

export type ReviewWorkspaceFilters = {
  verdict?: ReviewItem['verdict'] | null
  search?: string | null
  sampleIdSearch?: string | null
  modalOpen?: boolean
}

function belongsToQueue(item: ReviewItem, mode: ReviewViewMode) {
  return mode === 'review'
    ? item.status === 'pending' && item.decision == null
    : item.status === 'completed' && item.decision != null
}

type LoadItemsOptions = {
  cursor?: Json | null
  pageIndex?: number
  previousCursors?: Array<Json | null>
  showLoading?: boolean
  clearActive?: boolean
  showNotice?: boolean
}

export type ReviewWorkspaceState = {
  datasets: Dataset[]
  activeDataset: Dataset | null
  entityTypes: string[]
  activeEntityType: string | null
  items: ReviewItem[]
  samplesById: Map<string, ReviewSample>
  activeItem: ReviewItem | null
  activeSample: ReviewSample | null
  activeItemReadOnly: boolean
  viewMode: ReviewViewMode
  loadingDatasets: boolean
  loadingItems: boolean
  acquiringLock: boolean
  saving: boolean
  notice: string
  stats: ReviewStats
  pageInfo: ReviewPageInfo
  syncing: boolean
  lastSyncedAt: string | null
  countsStatus: CountsStatus
  selectDataset: (dataset: Dataset) => Promise<void>
  selectEntityType: (entityType: string | null) => void
  selectViewMode: (mode: ReviewViewMode) => void
  loadNextPage: () => Promise<ReviewItem[]>
  loadPreviousPage: () => Promise<ReviewItem[]>
  refreshCurrentPage: () => Promise<ReviewItem[]>
  refreshCounts: () => Promise<void>
  openItem: (item: ReviewItem) => Promise<void>
  closeItem: () => void
  submitDecision: (
    item: ReviewItem,
    sample: ReviewSample,
    decision: ReviewDecision,
    reviewerNote: string,
    projectLabels?: string[],
  ) => Promise<boolean>
  saveSampleMask: (
    item: ReviewItem,
    sample: ReviewSample,
    sourceText: string,
    privacyMask: PrivacyMaskEntry[],
  ) => Promise<boolean>
  setSampleAdminApproval: (sampleId: string, approved: boolean) => Promise<boolean>
  deleteSample: (sampleId: string) => Promise<boolean>
}

function createEmptyCounts(): DatasetReviewItemCounts {
  return {
    filtered_total: 0,
    total: 0,
    pending: 0,
    completed: 0,
    skipped: 0,
    correct: 0,
    wrong_label: 0,
    unrealistic_value: 0,
    entity_types: [],
  }
}

function createCountsFromItems(items: ReviewItem[]): DatasetReviewItemCounts {
  const entityTypes = Array.from(new Set(items.map((item) => item.entity_type))).sort()

  return {
    filtered_total: items.length,
    total: items.length,
    pending: items.filter((item) => item.status === 'pending').length,
    completed: items.filter((item) => item.status === 'completed').length,
    skipped: items.filter((item) => item.status === 'skipped').length,
    correct: items.filter((item) => item.verdict === 'CORRECT').length,
    wrong_label: items.filter((item) => item.verdict === 'WRONG_LABEL').length,
    unrealistic_value: items.filter((item) => item.verdict === 'UNREALISTIC_VALUE').length,
    entity_types: entityTypes,
  }
}

function createInitialPageInfo(): ReviewPageInfo {
  return {
    pageIndex: 1,
    pageSize: REVIEW_ITEMS_PAGE_SIZE,
    currentCursor: null,
    nextCursor: null,
    hasMore: false,
    previousCursors: [],
    filteredTotal: null,
  }
}

function patchReviewItems(items: ReviewItem[], updatedItems: ReviewItem[]): ReviewItem[] {
  if (updatedItems.length === 0) return items

  const updatedById = new Map(updatedItems.map((item) => [item.id, item]))
  let changed = false
  const nextItems = items.map((item) => {
    const updated = updatedById.get(item.id)
    if (!updated) return item
    changed = true
    return updated
  })

  return changed ? nextItems : items
}

function includeActiveEntityType(entityTypes: string[], activeEntityType: string | null): string[] {
  if (!activeEntityType || entityTypes.includes(activeEntityType)) return entityTypes
  return [activeEntityType, ...entityTypes]
}

export function useReviewWorkspace(
  session: Session,
  filters: ReviewWorkspaceFilters = {},
): ReviewWorkspaceState {
  const [datasets, setDatasets] = useState<Dataset[]>([])
  const [activeDataset, setActiveDataset] = useState<Dataset | null>(null)
  const [allItems, setAllItems] = useState<ReviewItem[]>([])
  const [activeEntityType, setActiveEntityType] = useState<string | null>(null)
  const [availableEntityTypes, setAvailableEntityTypes] = useState<string[]>([])
  const [viewMode, setViewMode] = useState<ReviewViewMode>('review')
  const [reviewCounts, setReviewCounts] = useState<DatasetReviewItemCounts>(() => createEmptyCounts())
  const [pageInfo, setPageInfo] = useState<ReviewPageInfo>(() => createInitialPageInfo())
  const [samplesById, setSamplesById] = useState<Map<string, ReviewSample>>(() => new Map())
  const [activeItem, setActiveItem] = useState<ReviewItem | null>(null)
  const [activeSample, setActiveSample] = useState<ReviewSample | null>(null)
  const [activeItemReadOnly, setActiveItemReadOnly] = useState(false)
  const [loadingDatasets, setLoadingDatasets] = useState(true)
  const [loadingItems, setLoadingItems] = useState(false)
  const [acquiringLock, setAcquiringLock] = useState(false)
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState('')
  const [syncing, setSyncing] = useState(false)
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null)
  const [countsStatus, setCountsStatus] = useState<CountsStatus>('idle')
  const activeDatasetIdRef = useRef<string | null>(null)
  const viewModeRef = useRef<ReviewViewMode>('review')
  const loadRequestIdRef = useRef(0)
  const countsRequestId = useRef(0)
  const pageRefreshInFlightRef = useRef(false)
  const allItemsRef = useRef<ReviewItem[]>([])
  const loadingItemsRef = useRef(false)
  const savingRef = useRef(false)
  const acquiringLockRef = useRef(false)
  const modalOpenRef = useRef(false)

  const verdictFilter = filters.verdict ?? null
  const searchFilter = filters.search?.trim() || null
  const sampleIdSearchFilter = filters.sampleIdSearch?.trim() || null
  const modalOpen = filters.modalOpen === true

  const entityTypes = availableEntityTypes
  const items = allItems

  const stats = useMemo(
    () => ({
      pending: reviewCounts.pending,
      completed: reviewCounts.completed,
      total: reviewCounts.filtered_total,
      correct: reviewCounts.correct,
      wrong_label: reviewCounts.wrong_label,
      unrealistic_value: reviewCounts.unrealistic_value,
    }),
    [
      reviewCounts.completed,
      reviewCounts.correct,
      reviewCounts.filtered_total,
      reviewCounts.pending,
      reviewCounts.unrealistic_value,
      reviewCounts.wrong_label,
    ],
  )

  useEffect(() => {
    activeDatasetIdRef.current = activeDataset?.id ?? null
  }, [activeDataset?.id])

  useEffect(() => {
    viewModeRef.current = viewMode
  }, [viewMode])

  useEffect(() => {
    allItemsRef.current = allItems
  }, [allItems])

  useEffect(() => {
    loadingItemsRef.current = loadingItems
  }, [loadingItems])

  useEffect(() => {
    savingRef.current = saving
  }, [saving])

  useEffect(() => {
    acquiringLockRef.current = acquiringLock
  }, [acquiringLock])

  useEffect(() => {
    modalOpenRef.current = modalOpen
  }, [modalOpen])

  const refreshCounts = useCallback(async () => {
    const datasetId = activeDatasetIdRef.current
    const mode = viewModeRef.current
    if (!datasetId) return
    const request = ++countsRequestId.current
    setCountsStatus('loading')

    try {
      if (sampleIdSearchFilter) {
        const nextCounts = createCountsFromItems(allItemsRef.current)
        setReviewCounts(nextCounts)
        setAvailableEntityTypes(includeActiveEntityType(nextCounts.entity_types, activeEntityType))
        setPageInfo((prev) => ({
          ...prev,
          filteredTotal: nextCounts.filtered_total,
          hasMore: false,
          nextCursor: null,
        }))
        setCountsStatus('ready')
        return
      }

      const countFiltered =
        mode === 'labeled' ? countLabeledReviewItemsFiltered : countReviewItemsFiltered
      const nextCounts = await countFiltered({
        datasetId,
        limit: REVIEW_ITEMS_PAGE_SIZE,
        entityType: activeEntityType,
        verdict: verdictFilter,
        search: searchFilter,
      })

      if (request !== countsRequestId.current || activeDatasetIdRef.current !== datasetId || viewModeRef.current !== mode) return
      setReviewCounts(nextCounts)
      setAvailableEntityTypes(includeActiveEntityType(nextCounts.entity_types, activeEntityType))
      setPageInfo((prev) => ({ ...prev, filteredTotal: nextCounts.filtered_total }))
      setCountsStatus('ready')
    } catch {
      if (request === countsRequestId.current && activeDatasetIdRef.current === datasetId && viewModeRef.current === mode) {
        setCountsStatus('error')
      }
    }
  }, [activeEntityType, sampleIdSearchFilter, searchFilter, verdictFilter])

  // ── Internal helpers ───────────────────────────────────────────────

  const loadItems = useCallback(
    async (dataset: Dataset, options: LoadItemsOptions = {}) => {
      const requestId = loadRequestIdRef.current + 1
      loadRequestIdRef.current = requestId
      const sampleIds = parseSampleIdSearch(sampleIdSearchFilter, dataset.source_key)
      const isSampleIdSearch = sampleIds.length > 0
      const cursor = isSampleIdSearch ? null : (options.cursor ?? null)
      const pageIndex = isSampleIdSearch ? 1 : (options.pageIndex ?? 1)
      const previousCursors = isSampleIdSearch ? [] : (options.previousCursors ?? [])
      const showLoading = options.showLoading ?? true
      const clearActive = options.clearActive ?? true
      const showNotice = options.showNotice ?? showLoading
      const mode = viewModeRef.current

      if (showLoading) {
        setLoadingItems(true)
        setNotice(
          isSampleIdSearch
            ? 'Loading sample IDs...'
            : mode === 'labeled'
              ? 'Loading labeled items...'
              : 'Loading review items...',
        )
      } else if (showNotice) {
        setNotice('Refreshing...')
      }

      try {
        const fetchPage = mode === 'labeled' ? fetchLabeledReviewItemsPage : fetchReviewItemsPage
        const nextPage = isSampleIdSearch
          ? await fetchReviewItemsBySampleIds({
              datasetId: dataset.id,
              sampleIds,
              entityType: activeEntityType,
              labeledOnly: mode === 'labeled',
            })
          : await fetchPage({
              datasetId: dataset.id,
              limit: REVIEW_ITEMS_PAGE_SIZE,
              after: cursor,
              entityType: activeEntityType,
              verdict: verdictFilter,
              search: searchFilter,
            })

        if (
          loadRequestIdRef.current !== requestId ||
          activeDatasetIdRef.current !== dataset.id ||
          viewModeRef.current !== mode
        ) {
          return []
        }

        const pageSamples = await fetchReviewSamplesByIds(
          nextPage.items.map((item) => item.sample_row_id),
        )

        if (
          loadRequestIdRef.current !== requestId ||
          activeDatasetIdRef.current !== dataset.id ||
          viewModeRef.current !== mode
        ) {
          return []
        }

        if (modalOpenRef.current && !showLoading && !showNotice) return allItemsRef.current
        nextPage.items = nextPage.items.filter((row) => belongsToQueue(row, mode))
        allItemsRef.current = nextPage.items
        setAllItems(nextPage.items)
        setPageInfo((prev) => ({
          pageIndex,
          pageSize: REVIEW_ITEMS_PAGE_SIZE,
          currentCursor: cursor,
          nextCursor: nextPage.next_after,
          hasMore: nextPage.has_more,
          previousCursors,
          filteredTotal: isSampleIdSearch
            ? nextPage.items.length
            : showLoading
              ? null
              : prev.filteredTotal,
        }))
        if (clearActive && !modalOpenRef.current) {
          setSamplesById(new Map(pageSamples.map((sample) => [sample.id, sample])))
          setActiveItem(null)
          setActiveSample(null)
          setActiveItemReadOnly(false)
        } else {
          setSamplesById((prev) => {
            const next = new Map(prev)
            for (const sample of pageSamples) next.set(sample.id, sample)
            return next
          })
        }
        setLastSyncedAt(new Date().toISOString())
        if (isSampleIdSearch) {
          const nextCounts = createCountsFromItems(nextPage.items)
          setReviewCounts(nextCounts)
          setAvailableEntityTypes(includeActiveEntityType(nextCounts.entity_types, activeEntityType))
          setCountsStatus('ready')
        } else {
          void refreshCounts()
        }
        if (showNotice) {
          setNotice(showLoading ? '' : 'Updated just now.')
        }
        return nextPage.items
      } catch (err) {
        if (
          loadRequestIdRef.current === requestId &&
          viewModeRef.current === mode &&
          showNotice
        ) {
          setNotice(formatSupabaseError(err))
        }
        return []
      } finally {
        if (loadRequestIdRef.current === requestId && showLoading) {
          setLoadingItems(false)
        }
      }
    },
    [activeEntityType, refreshCounts, sampleIdSearchFilter, searchFilter, verdictFilter],
  )

  const refreshCurrentPageInternal = useCallback(
    async (showNotice: boolean) => {
      if (!activeDataset) return []
      if (pageRefreshInFlightRef.current) return allItemsRef.current

      pageRefreshInFlightRef.current = true
      setSyncing(true)

      try {
        const rows = await loadItems(activeDataset, {
          cursor: pageInfo.currentCursor,
          pageIndex: pageInfo.pageIndex,
          previousCursors: pageInfo.previousCursors,
          showLoading: false,
          clearActive: false,
          showNotice,
        })

        if (rows.length === 0 && pageInfo.pageIndex > 1) {
          const nextPreviousCursors = pageInfo.previousCursors.slice(0, -1)
          const previousCursor = pageInfo.previousCursors[pageInfo.previousCursors.length - 1] ?? null

          return loadItems(activeDataset, {
            cursor: previousCursor,
            pageIndex: Math.max(pageInfo.pageIndex - 1, 1),
            previousCursors: nextPreviousCursors,
            showLoading: false,
            clearActive: false,
            showNotice,
          })
        }

        return rows
      } finally {
        pageRefreshInFlightRef.current = false
        setSyncing(false)
      }
    },
    [activeDataset, loadItems, pageInfo],
  )

  const refreshCurrentPage = useCallback(
    () => refreshCurrentPageInternal(true),
    [refreshCurrentPageInternal],
  )

  const canPollPage = useCallback(() => {
    return (
      activeDatasetIdRef.current !== null &&
      document.visibilityState === 'visible' &&
      !modalOpenRef.current &&
      !loadingItemsRef.current &&
      !savingRef.current &&
      !acquiringLockRef.current
    )
  }, [])

  const heldLock = useRef<string | null>(null)
  const openRequest = useRef(0)
  const pendingReleases = useRef(new Map<string, Promise<void>>())

  const releaseHeldLock = useCallback(() => {
    const id = heldLock.current
    if (!id) return
    heldLock.current = null
    const releases = pendingReleases.current
    const done = releaseSampleLock(id)
      .catch((err) => setNotice(formatSupabaseError(err)))
      .finally(() => releases.delete(id))
    releases.set(id, done)
    setSamplesById((prev) => {
      const cached = prev.get(id)
      if (!cached || cached.locked_by !== session.user.id) return prev
      return new Map(prev).set(id, { ...cached, locked_by: null, locked_until: null })
    })
  }, [session.user.id])

  const closeItem = useCallback(() => {
    openRequest.current++
    releaseHeldLock()
    setActiveItem(null)
    setActiveSample(null)
    setActiveItemReadOnly(false)
    setAcquiringLock(false)
  }, [releaseHeldLock])

  useEffect(() => () => {
    openRequest.current++
    const id = heldLock.current
    heldLock.current = null
    if (id) void releaseSampleLock(id).catch(() => {})
  }, [])

  // ── Bootstrap datasets; page loading is handled by the dataset/filter effect.

  useEffect(() => {
    let cancelled = false

    async function init() {
      const lastId = getLastDatasetId()
      setLoadingDatasets(true)

      try {
        const list = await listDatasets()
        if (cancelled) return

        setDatasets(list)

        if (list.length === 0) {
          activeDatasetIdRef.current = null
          setActiveDataset(null)
          setAllItems([])
          setAvailableEntityTypes([])
          setReviewCounts(createEmptyCounts())
          setSamplesById(new Map())
          setActiveItem(null)
          setActiveSample(null)
          setActiveItemReadOnly(false)
          setPageInfo(createInitialPageInfo())
          setCountsStatus('idle')
          setLastSyncedAt(null)
          return
        }

        const target = list.find((d) => d.id === lastId) ?? list[0]
        activeDatasetIdRef.current = target.id
        setActiveDataset(target)
        saveLastDatasetId(target.id)
      } catch (err) {
        if (!cancelled) setNotice(formatSupabaseError(err))
      } finally {
        if (!cancelled) setLoadingDatasets(false)
      }
    }

    void init()

    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    if (!activeDataset) return undefined

    const timer = window.setTimeout(() => {
      void loadItems(activeDataset)
    }, 0)

    return () => window.clearTimeout(timer)
  }, [activeDataset, loadItems, viewMode])

  useEffect(() => {
    if (!activeDataset) return undefined

    const timer = window.setInterval(() => {
      if (canPollPage()) void refreshCurrentPageInternal(false)
    }, REVIEW_PAGE_POLL_INTERVAL_MS)

    return () => window.clearInterval(timer)
  }, [activeDataset, canPollPage, refreshCurrentPageInternal])

  useEffect(() => {
    if (!activeDataset) return undefined

    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void refreshCounts()
    }, REVIEW_COUNTS_POLL_INTERVAL_MS)

    return () => window.clearInterval(timer)
  }, [activeDataset, refreshCounts])

  useEffect(() => {
    function refreshWhenVisible() {
      if (document.visibilityState !== 'visible') return
      void refreshCounts()
      if (canPollPage()) void refreshCurrentPageInternal(false)
    }

    window.addEventListener('focus', refreshWhenVisible)
    document.addEventListener('visibilitychange', refreshWhenVisible)

    return () => {
      window.removeEventListener('focus', refreshWhenVisible)
      document.removeEventListener('visibilitychange', refreshWhenVisible)
    }
  }, [canPollPage, refreshCounts, refreshCurrentPageInternal])

  // A heartbeat may extend an existing lock only. Never replace the sample
  // (and its text/version) with a response from an earlier editor session.
  useEffect(() => {
    if (!modalOpen || activeItemReadOnly || acquiringLock || saving || !activeSample ||
        activeSample.locked_by !== session.user.id || !activeSample.locked_until) return

    const { id, version, locked_until } = activeSample
    let cancelled = false
    const expire = () => {
      if (cancelled || heldLock.current !== id) return
      setActiveSample((current) => current?.id === id && current.version === version
        ? { ...current, locked_until: null, locked_by: null } : current)
      setNotice('Lock expired. Reopen this sample before saving.')
    }
    const expiry = window.setTimeout(expire, Math.max(0, Date.parse(locked_until) - Date.now()))
    let renewing = false
    const timer = window.setInterval(async () => {
      if (cancelled || renewing || heldLock.current !== id || Date.parse(locked_until) <= Date.now()) return
      renewing = true
      try {
        const until = await renewSampleLock(activeSample, 120)
        if (cancelled || heldLock.current !== id) return
        setActiveSample((current) => current?.id === id && current.version === version
          ? { ...current, locked_until: until } : current)
      } catch (err) {
        if (cancelled || heldLock.current !== id) return
        if (typeof err === 'object' && err && 'message' in err && err.message === 'lock_conflict_or_stale_version') {
          expire()
        } else {
          setNotice(formatSupabaseError(err))
        }
      } finally {
        renewing = false
      }
    }, 30_000)

    return () => {
      cancelled = true
      window.clearInterval(timer)
      window.clearTimeout(expiry)
    }
  }, [activeItemReadOnly, activeSample, acquiringLock, modalOpen, saving, session.user.id])

  // ── Public actions ─────────────────────────────────────────────────

  const selectDataset = useCallback(
    async (dataset: Dataset) => {
      closeItem()
      saveLastDatasetId(dataset.id)
      activeDatasetIdRef.current = dataset.id
      setActiveDataset(dataset)
      setActiveEntityType(null)
      setAllItems([])
      setAvailableEntityTypes([])
      setReviewCounts(createEmptyCounts())
      setSamplesById(new Map())
      setPageInfo(createInitialPageInfo())
      setCountsStatus('idle')
      setLastSyncedAt(null)
    },
    [closeItem],
  )

  const selectEntityType = useCallback(
    (entityType: string | null) => {
      closeItem()
      setActiveEntityType(entityType)
      setAllItems([])
      setReviewCounts({ ...createEmptyCounts(), entity_types: availableEntityTypes })
      setPageInfo(createInitialPageInfo())
      setCountsStatus('idle')
      setLastSyncedAt(null)
    },
    [availableEntityTypes, closeItem],
  )

  const selectViewMode = useCallback(
    (mode: ReviewViewMode) => {
      if (viewModeRef.current === mode) return

      closeItem()

      viewModeRef.current = mode
      setViewMode(mode)
      setAllItems([])
      setReviewCounts({ ...createEmptyCounts(), entity_types: availableEntityTypes })
      setSamplesById(new Map())
      setPageInfo(createInitialPageInfo())
      setCountsStatus('idle')
      setLastSyncedAt(null)
      setNotice('')
    },
    [availableEntityTypes, closeItem],
  )

  const loadNextPage = useCallback(async () => {
    if (!activeDataset || !pageInfo.hasMore || !pageInfo.nextCursor) return []

    return loadItems(activeDataset, {
      cursor: pageInfo.nextCursor,
      pageIndex: pageInfo.pageIndex + 1,
      previousCursors: [...pageInfo.previousCursors, pageInfo.currentCursor],
    })
  }, [activeDataset, loadItems, pageInfo])

  const loadPreviousPage = useCallback(async () => {
    if (!activeDataset || pageInfo.pageIndex <= 1) return []

    const nextPreviousCursors = pageInfo.previousCursors.slice(0, -1)
    const previousCursor = pageInfo.previousCursors[pageInfo.previousCursors.length - 1] ?? null

    return loadItems(activeDataset, {
      cursor: previousCursor,
      pageIndex: Math.max(pageInfo.pageIndex - 1, 1),
      previousCursors: nextPreviousCursors,
    })
  }, [activeDataset, loadItems, pageInfo])

  const openItem = useCallback(
    async (item: ReviewItem) => {
      const request = ++openRequest.current
      const sampleId = item.sample_row_id
      const cached = samplesById.get(sampleId)
      const mode = viewModeRef.current
      const readOnly = mode === 'labeled' || cached?.admin_approved_at != null
      setNotice('')
      setActiveItem(item)
      setActiveItemReadOnly(readOnly)
      setActiveSample(cached ?? null)
      setAcquiringLock(true)
      try {
        if (heldLock.current !== sampleId || readOnly) releaseHeldLock()
        // A rapid close and reopen must not let the previous release win.
        const releasing = pendingReleases.current.get(sampleId)
        if (releasing) await releasing
        if (request !== openRequest.current) return

        const bundle = readOnly ? await getReviewBundle(sampleId) : await openSample(sampleId, 120)
        if (request !== openRequest.current) {
          if (!readOnly) await releaseSampleLock(sampleId)
          return
        }
        if (!readOnly) heldLock.current = sampleId
        const fresh = bundle.items.find((row) => row.id === item.id)
        setSamplesById((prev) => new Map(prev).set(sampleId, bundle.sample))
        setActiveSample(bundle.sample)
        const rows = patchReviewItems(allItemsRef.current, bundle.items)
          .filter((row) => belongsToQueue(row, mode) && (row.id !== item.id || fresh != null))
        const countChanged = rows.length !== allItemsRef.current.length
        allItemsRef.current = rows
        setAllItems(rows)
        if (countChanged) void refreshCounts()
        if (!fresh || !belongsToQueue(fresh, mode)) {
          setActiveItem(fresh ?? null)
          setActiveItemReadOnly(true)
          releaseHeldLock()
          setNotice('This item is no longer in this queue. Close it to refresh the list.')
          return
        }
        setActiveItem(fresh)
        if (bundle.sample.admin_approved_at != null) {
          setActiveItemReadOnly(true)
          releaseHeldLock()
        }
      } catch (err) {
        if (request !== openRequest.current) return
        releaseHeldLock()
        setActiveItemReadOnly(true)
        setNotice(formatSupabaseError(err))
      } finally {
        if (request === openRequest.current) setAcquiringLock(false)
      }
    },
    [refreshCounts, releaseHeldLock, samplesById],
  )

  const submitDecision = useCallback(
    async (
      item: ReviewItem,
      sample: ReviewSample,
      decision: ReviewDecision,
      reviewerNote: string,
      projectLabels?: string[],
    ) => {
      setSaving(true)
      setNotice('')
      try {
        const preview = buildDecisionPreview(sample, item, decision, { projectLabels })
        const result = await submitReviewDecision({
          item,
          sample,
          decision,
          reviewerNote,
          sourceText: preview.sourceText,
          privacyMask: preview.privacyMask,
        })
        // submit_review_decision releases the lock in the same transaction.
        heldLock.current = null
        const nextItems = allItemsRef.current.filter((row) => row.id !== result.item.id)
        allItemsRef.current = nextItems
        setAllItems(nextItems)
        setActiveItem((prev) => (prev?.id === result.item.id ? result.item : prev))
        setSamplesById((prev) => new Map(prev).set(result.sample.id, result.sample))
        setActiveSample((prev) => (prev?.id === result.sample.id ? result.sample : prev))
        if (sampleIdSearchFilter) {
          const nextCounts = createCountsFromItems(nextItems)
          setReviewCounts(nextCounts)
          setAvailableEntityTypes(includeActiveEntityType(nextCounts.entity_types, activeEntityType))
          setPageInfo((prev) => ({ ...prev, filteredTotal: nextCounts.filtered_total }))
          setCountsStatus('ready')
        } else {
          void refreshCounts()
        }
        setNotice('Saved. Lock released automatically.')
        return true
      } catch (err) {
        setNotice(formatSupabaseError(err))
        return false
      } finally {
        setSaving(false)
      }
    },
    [activeEntityType, refreshCounts, sampleIdSearchFilter],
  )

  const saveSampleMask = useCallback(
    async (
      item: ReviewItem,
      sample: ReviewSample,
      sourceText: string,
      privacyMask: PrivacyMaskEntry[],
    ) => {
      setSaving(true)
      setNotice('')
      try {
        const updated = await updateReviewSampleMask({ item, sample, sourceText, privacyMask })
        setSamplesById((prev) => new Map(prev).set(updated.id, updated))
        setActiveSample((prev) => (prev?.id === updated.id ? updated : prev))
        // A manual text edit can move multiple items, including the one being
        // submitted. Use their actual positions and versions for the next save.
        const bundle = await getReviewBundle(updated.id).catch(() => null)
        const currentItem = bundle?.items.find((row) => row.id === item.id)
        if (!bundle || !currentItem || bundle.sample.version !== updated.version) {
          setActiveItem(null)
          setNotice('Changes saved. Reopen the sample to refresh the review positions.')
          return true
        }
        const nextItems = patchReviewItems(allItemsRef.current, bundle.items)
          .filter((row) => belongsToQueue(row, 'review'))
        allItemsRef.current = nextItems
        setAllItems(nextItems)
        setActiveItem(currentItem)
        if (sampleIdSearchFilter) {
          const nextCounts = createCountsFromItems(nextItems)
          setReviewCounts(nextCounts)
          setAvailableEntityTypes(includeActiveEntityType(nextCounts.entity_types, activeEntityType))
          setPageInfo((prev) => ({ ...prev, filteredTotal: nextCounts.filtered_total }))
          setCountsStatus('ready')
        } else {
          void refreshCounts()
        }
        setNotice('Sample text and labels updated.')
        return !belongsToQueue(currentItem, 'review')
      } catch (err) {
        setNotice(formatSupabaseError(err))
        return false
      } finally {
        setSaving(false)
      }
    },
    [activeEntityType, refreshCounts, sampleIdSearchFilter],
  )

  const setSampleAdminApproval = useCallback(
    async (sampleId: string, approved: boolean) => {
      setSaving(true)
      setNotice('')
      try {
        const result = await setSampleAdminApprovalRpc({ sampleId, approved })
        const nextItems = patchReviewItems(allItemsRef.current, result.items)
          .filter((row) => belongsToQueue(row, viewModeRef.current))
        if (approved && heldLock.current === sampleId) releaseHeldLock()
        allItemsRef.current = nextItems
        setAllItems(nextItems)
        setSamplesById((prev) => new Map(prev).set(result.sample.id, result.sample))
        setActiveSample((prev) => (prev?.id === result.sample.id ? result.sample : prev))
        setActiveItem((prev) => {
          if (!prev) return prev
          return result.items.find((item) => item.id === prev.id) ?? prev
        })
        if (sampleIdSearchFilter) {
          const nextCounts = createCountsFromItems(nextItems)
          setReviewCounts(nextCounts)
          setAvailableEntityTypes(includeActiveEntityType(nextCounts.entity_types, activeEntityType))
          setPageInfo((prev) => ({ ...prev, filteredTotal: nextCounts.filtered_total }))
          setCountsStatus('ready')
        } else {
          void refreshCounts()
        }
        setNotice(approved ? 'Sample marked 100% OK by admin.' : 'Sample admin approval cleared.')
        return true
      } catch (err) {
        setNotice(formatSupabaseError(err))
        return false
      } finally {
        setSaving(false)
      }
    },
    [activeEntityType, refreshCounts, releaseHeldLock, sampleIdSearchFilter],
  )

  const deleteSample = useCallback(
    async (sampleId: string) => {
      setSaving(true)
      setNotice('')
      try {
        const result = await deleteReviewSampleRpc(sampleId)
        if (heldLock.current === sampleId) heldLock.current = null
        const deletedItemIds = new Set(result.deletedItemIds)
        const nextItems = allItemsRef.current.filter((current) => !deletedItemIds.has(current.id))
        allItemsRef.current = nextItems
        setAllItems(nextItems)
        setSamplesById((prev) => {
          if (!prev.has(result.sampleId)) return prev
          const next = new Map(prev)
          next.delete(result.sampleId)
          return next
        })
        setActiveItem((prev) => (prev && deletedItemIds.has(prev.id) ? null : prev))
        setActiveSample((prev) => (prev?.id === result.sampleId ? null : prev))
        if (sampleIdSearchFilter) {
          const nextCounts = createCountsFromItems(nextItems)
          setReviewCounts(nextCounts)
          setAvailableEntityTypes(includeActiveEntityType(nextCounts.entity_types, activeEntityType))
          setPageInfo((prev) => ({ ...prev, filteredTotal: nextCounts.filtered_total }))
          setCountsStatus('ready')
        } else {
          void refreshCounts()
        }
        setNotice('Sample deleted.')
        return true
      } catch (err) {
        setNotice(formatSupabaseError(err))
        return false
      } finally {
        setSaving(false)
      }
    },
    [activeEntityType, refreshCounts, sampleIdSearchFilter],
  )

  return {
    datasets,
    activeDataset,
    entityTypes,
    activeEntityType,
    items,
    samplesById,
    activeItem,
    activeSample,
    activeItemReadOnly,
    viewMode,
    loadingDatasets,
    loadingItems,
    acquiringLock,
    saving,
    notice,
    stats,
    pageInfo,
    syncing,
    lastSyncedAt,
    countsStatus,
    selectDataset,
    selectEntityType,
    selectViewMode,
    loadNextPage,
    loadPreviousPage,
    refreshCurrentPage,
    refreshCounts,
    openItem,
    submitDecision,
    saveSampleMask,
    setSampleAdminApproval,
    deleteSample,
    closeItem,
  }
}
