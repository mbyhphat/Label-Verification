import { useState } from 'react'
import { DownloadIcon, FileClockIcon } from 'lucide-react'
import { formatSupabaseError } from '@/lib/supabase/errors'
import type { Dataset } from '@/types/domain'
import {
  exportReviewAudit,
  exportReviewedDataset,
  exportReviewedDatasetPartition,
  getLatestApprovedExportBatch,
} from '../api/review.api'
import type { ReviewedDatasetExportPartition } from '../api/review.api'
import { Button } from '@/components/ui/button'

type ExportButtonProps = {
  dataset: Dataset | null
  canExportPartitions?: boolean
}

type ExportAction = 'dataset' | 'audit' | ReviewedDatasetExportPartition | 'latest-approved'

function downloadJson(filename: string, payload: unknown) {
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  anchor.click()
  URL.revokeObjectURL(url)
}

function safeFilenamePart(value: string) {
  return value.replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/^_+|_+$/g, '')
}

function buildExportFilename(dataset: Dataset, suffix: string) {
  return [
    safeFilenamePart(dataset.source_key),
    dataset.language,
    dataset.folder || 'dataset',
    suffix,
  ].join('_') + '.json'
}

function buildApprovedBatchSuffix(batchId: string | null) {
  return batchId ? `approved_${batchId.slice(0, 8)}` : 'approved'
}

export function ExportButton({ dataset, canExportPartitions = false }: ExportButtonProps) {
  const [loading, setLoading] = useState<ExportAction | null>(null)
  const [error, setError] = useState('')

  async function handleExportDataset() {
    if (!dataset) return

    setLoading('dataset')
    setError('')
    try {
      const payload = await exportReviewedDataset(dataset)
      downloadJson(buildExportFilename(dataset, 'reviewed'), payload)
    } catch (caught) {
      setError(formatSupabaseError(caught))
    } finally {
      setLoading(null)
    }
  }

  async function handleExportPartition(partition: ReviewedDatasetExportPartition) {
    if (!dataset) return

    setLoading(partition)
    setError('')
    try {
      const result = await exportReviewedDatasetPartition(dataset, partition)
      if (result.sampleCount === 0) {
        setError(
          partition === 'approved'
            ? 'No new approved samples to export.'
            : 'No remaining samples to export.',
        )
        return
      }

      const suffix =
        partition === 'approved' ? buildApprovedBatchSuffix(result.batchId) : 'remaining'
      downloadJson(buildExportFilename(dataset, suffix), result.samples)
    } catch (caught) {
      setError(formatSupabaseError(caught))
    } finally {
      setLoading(null)
    }
  }

  async function handleDownloadLatestApprovedBatch() {
    if (!dataset) return

    setLoading('latest-approved')
    setError('')
    try {
      const result = await getLatestApprovedExportBatch(dataset)
      if (!result.batchId || result.sampleCount === 0) {
        setError('No approved export batch found.')
        return
      }

      downloadJson(buildExportFilename(dataset, buildApprovedBatchSuffix(result.batchId)), result.samples)
    } catch (caught) {
      setError(formatSupabaseError(caught))
    } finally {
      setLoading(null)
    }
  }

  async function handleExportAudit() {
    if (!dataset) return

    setLoading('audit')
    setError('')
    try {
      const payload = await exportReviewAudit(dataset)
      downloadJson(buildExportFilename(dataset, 'audit'), payload)
    } catch (caught) {
      setError(formatSupabaseError(caught))
    } finally {
      setLoading(null)
    }
  }

  return (
    <div className="flex flex-col items-end gap-1">
      <div className="flex items-center gap-1.5">
        {canExportPartitions ? (
          <>
            <Button
              variant="outline"
              size="sm"
              disabled={!dataset || loading !== null}
              onClick={() => handleExportPartition('approved')}
              type="button"
            >
              <DownloadIcon aria-hidden="true" />
              {loading === 'approved' ? 'Exporting…' : 'Export New Approved'}
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={!dataset || loading !== null}
              onClick={() => handleExportPartition('remaining')}
              type="button"
            >
              <DownloadIcon aria-hidden="true" />
              {loading === 'remaining' ? 'Exporting…' : 'Export Remaining'}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              disabled={!dataset || loading !== null}
              onClick={handleDownloadLatestApprovedBatch}
              type="button"
            >
              <DownloadIcon aria-hidden="true" />
              {loading === 'latest-approved' ? 'Loading…' : 'Last Approved Batch'}
            </Button>
          </>
        ) : (
          <Button
            variant="outline"
            size="sm"
            disabled={!dataset || loading !== null}
            onClick={handleExportDataset}
            type="button"
          >
            <DownloadIcon aria-hidden="true" />
            {loading === 'dataset' ? 'Exporting…' : 'Export JSON'}
          </Button>
        )}
        <Button
          variant="ghost"
          size="sm"
          disabled={!dataset || loading !== null}
          onClick={handleExportAudit}
          type="button"
        >
          <FileClockIcon aria-hidden="true" />
          {loading === 'audit' ? 'Exporting…' : 'Audit'}
        </Button>
      </div>
      {error ? (
        <span className="text-[11px] text-destructive max-w-40 text-right">{error}</span>
      ) : null}
    </div>
  )
}
