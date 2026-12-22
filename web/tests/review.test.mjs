import test from 'node:test'
import assert from 'node:assert/strict'
import { isAdmin, selectProject, projectPath } from '../src/features/projects/access.ts'
import { parseStatistics, percent, completionPercent } from '../src/features/statistics/model.ts'
import { resolveRange } from '../src/features/annotations/range.ts'
import { collectExportRows } from '../src/features/exports/export-pages.ts'

const projects = [{ id: 'one', role: 'admin' }, { id: 'two', role: 'reviewer' }]

test('the URL wins over the saved project and explicit unknown project ids fail closed', () => {
  assert.equal(selectProject(projects, 'two', 'one'), projects[1])
  assert.equal(selectProject(projects, 'old', 'one'), undefined)
  assert.equal(selectProject(projects, undefined, 'two'), projects[1])
  assert.equal(selectProject(projects, undefined, 'old'), projects[0])
  assert.equal(selectProject([]), undefined)
  assert.equal(projectPath('two'), '/projects/two/overview')
})

test('admin access follows the selected membership', () => {
  assert.equal(isAdmin(selectProject(projects, 'one').role), true)
  assert.equal(isAdmin(selectProject(projects, 'two').role), false)
  assert.equal(isAdmin('viewer'), false)
  assert.equal(isAdmin('owner'), true)
  assert.equal(isAdmin(undefined), false)
})

const stats = { total: 7, pending: 1, draft: 1, completed: 5, approved: 2,
  labels: { PRESSURE: 3 }, reviewers: [{ reviewer_id: 'abc', drafts: 1, completed: 5, approved: 2 }] }

test('approval is a subset of completion and does not add to total', () => {
  const parsed = parseStatistics(stats)
  assert.equal(parsed.reviewers[0].id, 'abc')
  assert.equal(percent(parsed.completed, parsed.total), 71.4)
  assert.equal(percent(0, 0), 0)
  assert.equal(completionPercent(12134, 12135), 99.9)
  assert.equal(completionPercent(12135, 12135), 100)
})

test('reject missing statistics, invalid counts and malformed RPC rows', () => {
  assert.throws(() => parseStatistics(null))
  for (const patch of [{ total: 9 }, { approved: 6 }, { labels: { X: -1 } }, { reviewers: [null] }]) {
    assert.throws(() => parseStatistics({ ...stats, ...patch }))
  }
})

test('ranges distinguish repeated values and reject ambiguous or invalid offsets', () => {
  assert.deepEqual(resolveRange('An va An', 'An', 6, 8), { start: 6, end: 8 })
  assert.equal(resolveRange('An va An', 'An'), null)
  assert.equal(resolveRange('An va An', 'An', 1, 3), null)
  assert.equal(resolveRange('An va An', 'An', 6, null), null)
  assert.deepEqual(resolveRange('An va Bo', 'Bo'), { start: 6, end: 8 })
})

test('UTF-16 offsets never split surrogate pairs', () => {
  assert.equal(resolveRange('🌿An', undefined, 0, 1), null)
  assert.deepEqual(resolveRange('🌿An', 'An', 2, 4), { start: 2, end: 4 })
})

test('exports tolerate short pages and gaps in sample indices', async () => {
  const rows = Array.from({ length: 2305 }, (_, i) => 2 * i)
  const result = await collectExportRows(rows.length, rows.at(-1), i => i, async (after, upper) =>
    rows.filter(id => (after == null || id > after) && id <= upper).slice(0, 137))
  assert.deepEqual(result, rows)
  assert.deepEqual(await collectExportRows(0, undefined, (id) => id, assert.fail), [])
})

test('exports reject missing, duplicate and out-of-order rows', async () => {
  for (const rows of [[], [1], [1, 1], [2, 1], [1, 2], [1, 4], [1, 2, 3]]) {
    await assert.rejects(collectExportRows(2, 3, i => i, async () => rows), /incomplete/)
  }
})
