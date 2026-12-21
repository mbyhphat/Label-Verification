import test from 'node:test'
import assert from 'node:assert/strict'
import { collectExportRows } from '../src/features/review/utils/export-pages.ts'
import { buildHighlightedSourceHtml } from '../src/features/review/utils/highlight-source.ts'
import { resolveRange } from '../src/features/review/utils/mask-operations.ts'
import { buildDecisionPreview } from '../src/features/review/utils/review.service.ts'

test('export keeps reading below the requested page size and excludes later inserts', async () => {
  const data = Array.from({ length: 2305 }, (_, index) => index * 2)
  const last = data.at(-1)
  const count = data.length
  data.push(last + 1)
  const result = await collectExportRows(count, last, (id) => id, async (after, upper) =>
    data.filter((id) => (after == null || id > after) && id <= upper).slice(0, 137))
  assert.deepEqual(result, data.slice(0, count))
  assert.deepEqual(await collectExportRows(0, undefined, (id) => id, assert.fail), [])
})

test('export rejects missing, duplicate, out-of-order and incomplete pages', async () => {
  for (const page of [[], [1], [1, 1], [2, 1], [1, 2], [1, 4], [1, 2, 3]]) {
    await assert.rejects(collectExportRows(2, 3, (id) => id, async () => page), /incomplete/)
  }
  await assert.rejects(collectExportRows(null, 3, (id) => id, assert.fail), /incomplete/)
})

const first = { label: 'NAME', value: 'An', start: 0, end: 2 }
const second = { ...first, start: 6, end: 8 }
const sample = { current_source_text: 'An va An', current_privacy_mask: [first, second] }
const item = { verdict: 'WRONG_LABEL', value: 'An', start_offset: 0, end_offset: 2, suggested_label: 'PERSON' }
const config = { projectLabels: ['PERSON'] }
const replace = { ...item, verdict: 'UNREALISTIC_VALUE', replacement_value: 'Minh' }
const missing = { start_offset: null, end_offset: null }

test('only the chosen occurrence changes, even when both names are identical', () => {
  assert.deepEqual(buildDecisionPreview(sample, item, 'deny_remove').privacyMask, [second])
  assert.deepEqual(buildDecisionPreview(sample, item, 'accept', config).privacyMask,
    [{ ...first, label: 'PERSON' }, second])
  assert.deepEqual(buildDecisionPreview(sample, { ...item, start_offset: 6, end_offset: 8 }, 'deny_remove').privacyMask, [first])
})

test('absent config cannot turn accept into deletion, but loaded config keeps the project rule', () => {
  assert.throws(() => buildDecisionPreview(sample, item, 'accept'), /config/i)
  for (const projectLabels of [[], null, [''], [' '], [42]]) {
    assert.throws(() => buildDecisionPreview(sample, item, 'accept', { projectLabels }), /config/i)
  }
  assert.deepEqual(buildDecisionPreview(sample, item, 'accept', { projectLabels: ['EMAIL'] }).privacyMask, [second])
  assert.deepEqual(buildDecisionPreview(sample, item, 'deny').privacyMask, [first, second])
})

test('stale, ambiguous or partial positions never guess an occurrence', () => {
  for (const position of [missing, { start_offset: 1, end_offset: 3 }, { start_offset: null }, { needs_reanchor: true }]) {
    assert.throws(() => buildDecisionPreview(sample, { ...replace, ...position }, 'accept'))
    assert.throws(() => buildDecisionPreview(sample, { ...item, ...position }, 'deny_remove'))
  }
})

test('missing offsets may use an unambiguous value, updating mask and text together', () => {
  const single = { current_source_text: 'An va Bo', current_privacy_mask: [first, { ...second, value: 'Bo' }] }
  const result = buildDecisionPreview(single, { ...replace, ...missing }, 'accept')
  assert.equal(result.sourceText, 'Minh va Bo')
  assert.deepEqual(result.privacyMask, [
    { ...first, value: 'Minh', end: 4 }, { ...second, value: 'Bo', start: 8, end: 10 },
  ])
})

test('length changes including emoji keep each mask anchored, and literal $ stays literal', () => {
  for (const replacement_value of ['X', 'Minh', '🌿An', '$&']) {
    const result = buildDecisionPreview(sample, { ...replace, replacement_value }, 'accept')
    assert.equal(result.sourceText, replacement_value + ' va An')
    for (const span of result.privacyMask) assert.equal(result.sourceText.slice(span.start, span.end), span.value)
  }
})

test('highlight and edits reject the same ambiguous, stale and split-emoji ranges', () => {
  for (const position of [missing, { start_offset: 2, end_offset: 4 }, { needs_reanchor: true }]) {
    const html = buildHighlightedSourceHtml(sample.current_source_text, { ...item, ...position })
    assert.equal(html, sample.current_source_text)
  }
  assert.equal(resolveRange('🌿An', undefined, 0, 1), null)
  assert.deepEqual(resolveRange('🌿An', 'An', 2, 4), { start: 2, end: 4 })
})

test('a missing target can be added without relabeling a different occurrence', () => {
  const onlySecond = { ...sample, current_privacy_mask: [second] }
  const result = buildDecisionPreview(onlySecond, item, 'accept', config)
  assert.deepEqual(result.privacyMask, [second, { ...first, label: 'PERSON' }])
  assert.throws(() => buildDecisionPreview(onlySecond, item, 'deny_remove'))
})

test('do not change a stale mask even when the item position is valid', () => {
  const stale = { ...sample, current_privacy_mask: [{ ...first, value: 'Bo' }, second] }
  assert.throws(() => buildDecisionPreview(stale, item, 'accept', config))
})
