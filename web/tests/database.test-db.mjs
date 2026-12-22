import { test } from 'node:test'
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
