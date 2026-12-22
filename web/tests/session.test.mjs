import test from 'node:test'
import assert from 'node:assert/strict'
import { parseSample, sampleNumber, saveArgs } from '../src/features/review/model.ts'

const annotation = {
  id: 't1', label: 'NAME', value: 'An', start: 3, end: 5,
  origin: 'import', tagged_by: null, tagged_at: null,
}
const input = {
  id: 's', dataset_id: 'd', sample_index: 0, review_status: 'pending', version: 4, language: 'vi',
  text: '🌿 An An', lock_token: 'lease', approved_at: null, annotations: [
    { ...annotation, id: 't2', start: 6, end: 8, origin: 'manual', tagged_by: 'reviewer' },
    annotation,
  ],
}

test('sample numbers are one-based and never truncated', () => {
  assert.equal(sampleNumber(0), '#00001')
  assert.equal(sampleNumber(100000), '#100001')
})

test('a review saves the exact version, token and ordered spans without author metadata', () => {
  const sample = parseSample(input, 'd', true)
  assert.equal(sample.annotations[0].tagged_by, 'reviewer')
  assert.deepEqual(saveArgs(sample, 'completed'), {
    p_sample_id: 's', p_version: 4, p_token: 'lease', p_text: input.text, p_status: 'completed',
    p_annotations: [
      { id: 't2', label: 'NAME', value: 'An', start: 6, end: 8 },
      { id: 't1', label: 'NAME', value: 'An', start: 3, end: 5 },
    ],
  })
  assert.equal(saveArgs(parseSample({ ...input, review_status: 'completed' }, 'd', true), 'draft').p_status, 'draft')
})

test('read-only sessions drop tokens and cannot submit, even when a stale response includes a token', () => {
  const preview = parseSample(input, 'd', false)
  assert.equal(preview.lock_token, null)
  assert.throws(() => saveArgs(preview, 'draft'), /read-only/)
  assert.throws(() => saveArgs({ ...preview, approved_at: 'now', lock_token: 'lease' }, 'completed'), /read-only/)
})

test('invalid or cross-dataset claims fail closed before review', () => {
  assert.throws(() => parseSample(null, 'd', true))
  for (const patch of [{ dataset_id: 'other' }, { version: null }, { review_status: 'other' },
    { lock_token: null }, { approved_at: 'now' }, { annotations: {} }, { annotations: [annotation, annotation] }, { annotations: [{ ...annotation, end: 4 }] }]) {
    assert.throws(() => parseSample({ ...input, ...patch }, 'd', true), /Invalid sample/)
  }
  assert.deepEqual(saveArgs(parseSample({ ...input, annotations: [] }, 'd', true), 'completed').p_annotations, [])
})
