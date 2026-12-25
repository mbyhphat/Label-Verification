import { test } from 'node:test'
import assert from 'node:assert/strict'
import { report } from '../src/features/calibration/agreement.ts'

const tag = (start, end, label = 'NAME') => ({ start, end, label })
const original = [tag(0, 2), tag(3, 6)]
const item = (...sets) => ({ original, answers: sets.map(annotations => ({ annotations })) })
const compare = (...sets) => report([item(...sets)], sets.map((_, i) => String(i)))

test('agreement ignores tag order, ids and attribution, without rewarding zero corrections', () => {
  const result = compare(original, [{ ...original[1], id: 'other' }, original[0]])
  assert.equal(result.annotation, 1)
  assert.equal(result.correction, null)
  assert.equal(result.rows[0].groups.length, 1)
  assert.deepEqual(result.rows[0].conflicts, [])
  assert.equal(compare([], []).annotation, 1)
  assert.equal(compare([], []).correction, 1)
})

test('different edits to the same source are not a shared deletion', () => {
  const result = compare([tag(0, 1), original[1]], [tag(0, 2, 'ORG'), original[1]])
  assert.equal(result.annotation, 0.5)
  assert.equal(result.correction, 0)
  assert.deepEqual(result.rows[0].conflicts, ['Mixed'])
  assert.deepEqual(result.labels, [{ label: 'NAME', agreement: 2/3 }, { label: 'ORG', agreement: 0 }])
  assert.equal(result.counts[0].edited, 1)
})

test('split, boundary, label, missing and added tags', () => {
  const split = [tag(0, 1), tag(1, 2), original[1]]
  assert.equal(compare(split, split).correction, 1)
  assert.deepEqual(compare(split, original).rows[0].conflicts, ['Split / merge'])
  const changed = [tag(0, 1), tag(3, 6, 'ORG'), tag(7, 9)]
  const result = compare(original, changed, changed)
  assert.deepEqual(result.rows[0].conflicts, ['Boundary', 'Label', 'Missing / extra'])
  assert.equal(result.correction, 1/3)
  assert.equal(result.pairs.length, 3)
  assert.deepEqual(result.rows[0].groups[1].reviewers, ['1', '2'])
  assert.deepEqual(result.counts[1], { kept: 0, added: 1, removed: 0, edited: 2 })
})

test('pool spans per pair before averaging, never match across samples', () => {
  const result = report([item(original, original), item([original[0]], []), item([], [original[0]])], ['0','1'])
  assert.equal(result.annotation, 2/3)
  assert.equal(result.correction, 2/3)
  assert.equal(result.counts[0].removed, 3)
})

test('compare text per pair and count repeated label/value matches only once per occurrence', () => {
  const name = start => ({ ...tag(start, start + 2), value: 'An' })
  const answer = { edited_text: 'Hi An An', annotations: [name(3), name(6)] }
  const sample = {
    text: 'An', original: [name(0)],
    answers: { a: answer, b: answer, c: { annotations: [name(0)] } },
  }
  const result = report([sample], ['a', 'b', 'c'])
  assert.equal(result.annotation, 1)
  assert.equal(result.correction, null)
  assert.equal(result.value, 2/3)
  assert.equal(result.rows[0].different, true)
  assert.equal(result.rows[0].groups.length, 2)
  assert.deepEqual(result.rows[0].conflicts, ['Different texts'])
  assert.equal(result.pairs[1].annotation, null)
  assert.equal(result.pairs[0].value, null)
  assert.equal(result.counts.a.removed, 0)
  assert.equal(report([sample], ['a', 'b']).rows[0].different, false)
  assert.equal(report([sample], ['a', 'b']).rows[0].edited, true)
})

test('same offsets on different texts do not imply agreement or a correction', () => {
  const answer = (text, label = 'NAME') => ({ edited_text: text, annotations: [{ ...tag(0, 2, label), value: text }] })
  const sample = { text: 'An', original: [], answers: { a: answer('An'), b: answer('Bo') } }
  const result = report([sample], ['a', 'b'])
  assert.equal(result.annotation, null)
  assert.equal(result.correction, null)
  assert.equal(result.value, 0)
  assert.equal(result.rows[0].agreement, null)
  assert.equal(result.rows[0].groups.length, 2)
  assert.deepEqual(result.labels, [])
  sample.answers.b = { edited_text: 'An!', annotations: answer('An', 'ORG').annotations }
  assert.equal(report([sample], ['a', 'b']).value, 0)
  sample.answers.b = { edited_text: 'An!', annotations: answer('An').annotations }
  assert.equal(report([sample], ['a', 'b']).value, 1)
})

test('different texts with no entities are flagged without a label/value score', () => {
  const sample = { text: 'Hi', original: [], answers: { a: { annotations: [] }, b: { edited_text: 'Hi!', annotations: [] } } }
  const result = report([sample], ['a', 'b'])
  assert.equal(result.rows[0].different, true)
  assert.equal(result.value, null)
  assert.equal(result.pairs[0].different, 0)
})
