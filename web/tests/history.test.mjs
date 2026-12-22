import assert from 'node:assert/strict'
import { test } from 'node:test'
import { describeChanges } from '../src/features/review/history.ts'

const completed = { from_status: 'completed', to_status: 'completed' }
const tag = { id: 'a', label: 'NAME', value: 'An', start: 3 }

test('hide empty repeated completions but keep first completion and administrative actions', () => {
  assert.deepEqual(describeChanges('completed', completed), [])
  assert.deepEqual(describeChanges('completed', { ...completed, from_status: 'pending' }), [{ title: 'Completed review' }])
  assert.deepEqual(describeChanges('approved', completed), [{ title: 'Approved and locked' }])
  assert.deepEqual(describeChanges('unlocked', completed), [{ title: 'Unlocked' }])
})

test('match relabeled tags by identity even with repeated text', () => {
  const items = describeChanges('completed', {
    ...completed, removed: [tag, { ...tag, id: 'b', start: 6 }],
    added: [{ ...tag, id: 'c', start: 9 }, { ...tag, label: 'PERSON' }],
  })
  assert.deepEqual(items, [
    { title: 'Changed label', before: 'NAME', after: 'PERSON', value: 'An' },
    { title: 'Removed tag', before: 'NAME', value: 'An' },
    { title: 'Added tag', after: 'NAME', value: 'An' },
  ])
})

test('text edits explain automatic UTF-16 offset shifts, explicit tag moves remain visible', () => {
  const moved = { ...completed, removed: [tag], added: [{ ...tag, start: 5 }] }
  assert.deepEqual(describeChanges('completed', { ...moved, start: 0, added_text: '🌿' }),
    [{ title: 'Edited text', before: '', after: '🌿' }])
  assert.equal(describeChanges('completed', moved)[0].title, 'Moved tag')
})
