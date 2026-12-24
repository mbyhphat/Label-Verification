import test from 'node:test'
import assert from 'node:assert/strict'
import { parseSampleIds } from '../src/features/review/sample-ids.ts'

const a = 'abcdef01-1111-2222-3333-444444444444'
const b = 'abcdef02-1111-2222-3333-444444444444'

test('read shuffled export rows or UUIDs, deduplicate and retain supplied versions', () => {
  const list = [b, { sample_id: a, sample_index: 3, version: 2, source_text: 'ignored' }, a.toUpperCase()]
  const result = parseSampleIds('\uFEFF' + JSON.stringify(list))
  assert.deepEqual([...result.versions], [[b, undefined], [a, 2]])
  assert.equal(result.duplicates, 1)
})

test('read CSV by header, including quoted fields, or a single UUID per line', () => {
  const csv = 'fold,"sample_id",note,version\r\n3,"' + a + '","x,\r\n""y""",2\r\n3,' + b + ',z,1'
  assert.deepEqual([...parseSampleIds(csv).versions], [[a, 2], [b, 1]])
  assert.deepEqual([...parseSampleIds(a + '\n\n' + b).versions.keys()], [a, b])
  assert.deepEqual([...parseSampleIds('sample_id\n' + a).versions.keys()], [a])
})

test('read prediction JSONL by sample_id and report malformed lines', () => {
  const first = JSON.stringify({ sample_id: b, gt: [], predictions: [{ label: 'ignored' }] })
  const second = JSON.stringify({ sample_id: a })
  assert.deepEqual([...parseSampleIds(first + '\r\n\n' + second).versions.keys()], [b, a])
  assert.throws(() => parseSampleIds(first + '\n{'), /line 2/)
  assert.throws(() => parseSampleIds(first + '\n{}'), /item 2/)
})

test('reject empty lists, broken rows, display numbers and ambiguous versions', () => {
  for (const input of ['', '[]', '[', '[null]', '#00001', 'sample_id', 'sample_id\n' + a + '\nbad',
    'sample_id,version\n' + a + ',0', 'sample_id,version\n' + a + ',1\n' + a + ',2',
    'sample_id,sample_id\n' + a + ',' + b, 'sample_id\n"' + a, 'sample_id,fold\n' + a]) {
    assert.throws(() => parseSampleIds(input))
  }
})
