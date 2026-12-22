import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { freshDatabase, sqlFiles } from './database.mjs'

test('Fresh database', async t => {
  const db = await freshDatabase(t)
  for (const { name, url } of await sqlFiles('tests')) {
    await t.test(name, async () => {
      await db.exec(await readFile(url, 'utf8'))
    })
  }
})

test('The optional seed assigns the first owner only once', async t => {
  const db = await freshDatabase(t)
  const seed = await readFile(new URL('../../supabase/seed.sql', import.meta.url), 'utf8')
  const owner = '11111111-1111-1111-1111-111111111111'
  await db.query('insert into auth.users(id) values ($1)', [owner])
  await db.query("select set_config('workspace.owner_id', $1, false)", [owner])
  await db.exec(seed)
  await db.exec(seed)
  const { rows } = await db.query('select user_id, role from project_members')
  assert.deepEqual(rows, [{ user_id: owner, role: 'owner' }])
})
