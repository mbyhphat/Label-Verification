import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { checkTrainingRows, readTrainingFile, uploadBatches } from '../src/features/imports/training.ts'

const tag = { label: 'NAME', value: 'An', start: 3, end: 5 }
const row = { source_text: '🌿 An An', language: 'vi', privacy_mask: [tag] }
const check = (...privacy_mask) => checkTrainingRows([{ ...row, privacy_mask }])

test('validate the entire file before import and preserve label and sample order', () => {
  const second = { ...tag, start: 6, end: 8 }
  const data = check(second, tag)
  assert.deepEqual(data.labels, [['NAME', 2]])
  assert.equal(data.rows[0].privacy_mask[0].start, 6)
  assert.deepEqual(check().labels, [])
  assert.throws(() => checkTrainingRows([row, { ...row, language: '' }]), /Sample 2/)
  for (const input of [[], null, {}, [{ ...row, extra: 1 }], [{ ...row, source_text: 'a\u0000' }]]) {
    assert.throws(() => checkTrainingRows(input))
  }
})

test('reject invalid annotation boundaries, provenance, overlaps and labels', () => {
  for (const patch of [{ value: 'an' }, { start: -1 }, { end: null }, { start: 3.1 }, { origin: 'manual' },
    { start: 0, end: 1, value: '\ud83c' }, { label: ' ' }, { label: ' X' }, { label: 'z'.repeat(129) }]) {
    assert.throws(() => check({ ...tag, ...patch }), /Sample 1, tag 1/)
  }
  assert.throws(() => check(tag, tag), /overlapping/)
})

test('hash original bytes including BOM, reject broken UTF-8 and malformed JSON', async () => {
  const raw = '\uFEFF' + JSON.stringify([row])
  const file = await readTrainingFile(new File([raw], 'input.json'))
  assert.equal(file.sha256, createHash('sha256').update(raw).digest('hex'))
  for (const bytes of ['{', new Uint8Array([255])]) {
    await assert.rejects(readTrainingFile(new File([bytes], 'input.json')), /UTF-8 JSON/)
  }
})

test('resume at the server checkpoint, accept concurrent progress and skip completed files', async () => {
  const rows = Array(813).fill(row)
  const calls = []
  const send = async (offset, batch) => {
    calls.push([offset, batch.length])
    return Math.min(offset + 500, rows.length)
  }
  const signal = new AbortController().signal
  await uploadBatches(rows, 250, signal, send)
  await uploadBatches(rows, rows.length, signal, send)
  assert.deepEqual(calls, [[250, 250], [750, 63]])
  await assert.rejects(uploadBatches(rows, 0, signal, async () => 0), /progress/)
})

test('pause between requests, propagate network errors and never advance locally', async () => {
  const controller = new AbortController()
  const rows = Array(501).fill(row)
  await assert.rejects(uploadBatches(rows, 0, controller.signal, async (offset, batch) => {
    assert.equal(offset, 0)
    controller.abort()
    return batch.length
  }), { name: 'AbortError' })
  await assert.rejects(uploadBatches(rows, 0, new AbortController().signal, async () => {
    throw new Error('offline')
  }), /offline/)
})
