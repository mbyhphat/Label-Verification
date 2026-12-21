import type {
  PrivacyMaskEntry,
  ReviewDecision,
  ReviewItem,
  ReviewSample,
} from '@/types/domain'
import { editSpan } from './mask-operations.ts'

export type DecisionPreview = {
  decision: ReviewDecision
  sourceText: string
  privacyMask: PrivacyMaskEntry[]
}

type DecisionPreviewOptions = {
  projectLabels?: string[]
}

export function isProjectLabelList(labels: unknown): labels is string[] {
  return Array.isArray(labels) && labels.length > 0 &&
    labels.every((label) => typeof label === 'string' && /^[A-Z0-9_]+$/.test(label))
}

function getAllowedProjectLabel(
  label: string | null | undefined,
  projectLabels: string[],
): string | null {
  if (!label) return null
  const normalizedLabel = label.trim().toUpperCase()
  return projectLabels.includes(normalizedLabel) ? normalizedLabel : null
}

// Explicit removal is independent of the project config. Only accepting
// WRONG_LABEL uses the project's allowed labels to choose relabel vs removal.
export function buildDecisionPreview(
  sample: ReviewSample,
  item: ReviewItem,
  decision: ReviewDecision,
  options: DecisionPreviewOptions = {},
): DecisionPreview {
  const text = sample.current_source_text
  const mask = sample.current_privacy_mask
  const unchanged = { decision, sourceText: text, privacyMask: mask }

  if (item.verdict === 'WRONG_LABEL' && decision === 'accept') {
    if (!isProjectLabelList(options.projectLabels)) {
      throw new Error('Load the project PII config before accepting.')
    }
    const label = getAllowedProjectLabel(item.suggested_label, options.projectLabels)
    return { decision, ...editSpan(text, mask, item, label ? { kind: 'label', label } : { kind: 'remove' }) }
  }
  if (item.verdict === 'UNREALISTIC_VALUE' && decision === 'accept' && item.replacement_value) {
    return { decision, ...editSpan(text, mask, item, { kind: 'replace', value: item.replacement_value }) }
  }
  if (decision === 'deny_remove' || (item.verdict === 'CORRECT' && decision === 'deny')) {
    return { decision, ...editSpan(text, mask, item, { kind: 'remove' }) }
  }
  return unchanged
}

export function recommendedDecision(
  item: ReviewItem,
  projectLabels: string[] = [],
): ReviewDecision {
  if (item.verdict === 'CORRECT') return 'accept'
  if (item.verdict === 'WRONG_LABEL') {
    if (!isProjectLabelList(projectLabels)) return 'deny'
    return getAllowedProjectLabel(item.suggested_label, projectLabels) ? 'accept' : 'deny_remove'
  }
  return 'deny_remove'
}
