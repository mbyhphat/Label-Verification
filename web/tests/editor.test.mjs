import test from 'node:test'
import assert from 'node:assert/strict'
import { saveArgs } from '../src/features/review/model.ts'
import { checkSelection, commit, editText, redo, sameDraft, setTag, tagAuthor, undo, validText } from '../src/features/annotations/editor.ts'

const tag = { id: 'a', start: 3, end: 5, value: 'An', label: 'NAME', tagged_by: null }
const sample = { id: 's', text: '🌿 An An', version: 3, lock_token: 'token', annotations: [tag] }

test('exact UTF-16 selections reject overlaps, whitespace, out-of-bounds and split emoji', () => {
  for (const [start, end] of [[0, 1], [2, 3], [4, 8], [3, 5], [-1, 3], [2, 18]]) {
    assert.ok(checkSelection(sample, { start, end }))
  }
  assert.equal(checkSelection(sample, { start: 0, end: 3 }), undefined)
  assert.equal(checkSelection(sample, { start: 3, end: 5 }, tag.id), undefined)
  assert.throws(() => setTag(sample, { start: 3, end: 4 }, 'NAME', 'new'), /overlaps/)
})

test('only existing IDs are sent, and preview attribution follows the saved label and value', () => {
  const next = setTag(sample, { start: 6, end: 8 }, 'NAME', 'local')
  const relabeled = setTag(next, tag, 'PERSON', tag.id)
  assert.equal(tagAuthor(sample, next.annotations[1], 'me'), 'me')
  assert.equal(tagAuthor(sample, relabeled.annotations[0], 'me'), 'me')
  const original = setTag(relabeled, tag, 'NAME', tag.id)
  assert.equal(tagAuthor(sample, original.annotations[0], 'me'), null)
  assert.deepEqual(saveArgs(sample, 'draft', next).p_annotations, [
    { id: 'a', start: 3, end: 5, value: 'An', label: 'NAME' },
    { start: 6, end: 8, value: 'An', label: 'NAME' },
  ])
})

test('an insertion at either boundary stays outside the tag, edits inside update its value', () => {
  const before = editText(sample, '🌿 !An An', 4)
  assert.deepEqual(before.annotations, [{ ...tag, start: 4, end: 6 }])
  assert.equal(tagAuthor(sample, before.annotations[0], 'me'), null)
  assert.deepEqual(editText(sample, '🌿 An! An', 6).annotations, [tag])
  const inside = editText(sample, '🌿 A🌳n An', 6)
  assert.deepEqual(inside.annotations, [{ ...tag, end: 7, value: 'A🌳n' }])
  assert.equal(tagAuthor(sample, inside.annotations[0], 'me'), 'me')
  assert.equal(saveArgs(sample, 'completed', inside).p_text, inside.text)
})

test('caret disambiguates deletion and insertion in repeated substrings', () => {
  const repeated = { text: 'AnAn', annotations: [{ ...tag, start: 2, end: 4 }] }
  assert.equal(editText(repeated, 'An', 0).annotations[0].start, 0)
  assert.equal(editText(repeated, 'An', 2).annotations.length, 0)
  assert.equal(editText(repeated, 'AnAnAn', 2).annotations[0].start, 4)
})

test('cross-boundary edits drop only the affected tags and retain original CRLF offsets', () => {
  const next = setTag(sample, { start: 6, end: 8 }, 'NAME', 'b')
  const changed = editText(next, '🌿n An', 2)
  assert.deepEqual(changed.annotations, [{ ...tag, id: 'b', start: 4, end: 6 }])
  const multiline = { text: 'x\r\nAn', annotations: [tag] }
  const updated = editText(multiline, 'y\nAn', 1)
  assert.equal(updated.text, 'y\r\nAn')
  assert.deepEqual(updated.annotations, [tag])
  assert.equal(editText(multiline, 'x\nAn', 2), multiline)
  for (const value of ['', ' ', 'a\0b', '\ud800']) assert.equal(validText(value), false)
})

test('undo/redo restores text and tags atomically and a new branch clears redo', () => {
  const original = { current: sample, past: [], future: [] }
  const text = editText(sample, '🌿 An', 5)
  const history = commit(original, text)
  assert.equal(sameDraft(undo(history).current, sample), true)
  assert.equal(redo(undo(history)).current, text)
  assert.equal(commit(history, text), history)
  const deleted = commit(undo(history), { ...sample, annotations: [] })
  assert.equal(deleted.future.length, 0)
  assert.deepEqual(undo(deleted).current.annotations, [tag])
})
