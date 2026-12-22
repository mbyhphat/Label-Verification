import type { Json } from '@/lib/supabase/database.types'

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

export function parseStatistics(input: Json) {
  if (input && typeof input === 'object' && !Array.isArray(input)) {
    const { total, completed, pending, draft, approved, labels, reviewers } = input
    if (isCount(total) && isCount(pending) && isCount(draft) && isCount(completed) && isCount(approved)
      && total === pending + draft + completed && approved <= completed
      && labels && typeof labels === 'object' && !Array.isArray(labels)
      && Object.values(labels).every(isCount) && Array.isArray(reviewers)) {
      return {
        total, completed, pending, draft, approved, labels: labels as Record<string, number>,
        reviewers: reviewers.map(row => {
          if (!row || typeof row !== 'object' || Array.isArray(row) || typeof row.reviewer_id !== 'string' ||
            !isCount(row.completed) || !isCount(row.drafts) || !isCount(row.approved)) {
            throw new Error('Invalid reviewer statistics.')
          }
          return { id: row.reviewer_id, completed: row.completed, drafts: row.drafts, approved: row.approved }
        }),
      }
    }
  }
  throw new Error('Dataset statistics are unavailable.')
}

export type DatasetStats = ReturnType<typeof parseStatistics>
export const formatCount = (n: number) => n.toLocaleString('en-US')
export const percent = (n: number, total: number) => total ? Math.round(n / total * 1000) / 10 : 0

export function completionPercent(completed: number, total: number) {
  const value = percent(completed, total)
  return completed < total ? Math.min(99.9, value) : value
}
