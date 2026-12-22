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

test('existing drafts enter the pending queue with their edits and history intact', async t => {
  const migrations = await sqlFiles('migrations')
  const index = migrations.findIndex(file => file.name === '20261222000200_merge_drafts_into_pending.sql')
  assert.ok(index > 0)
  const db = await freshDatabase(t, migrations.slice(0, index))
  await db.exec(`
    do $$
    declare
      actor uuid := gen_random_uuid();
      project uuid;
      run public.import_runs;
      item jsonb;
    begin
      insert into auth.users values (actor);
      project := private.bootstrap_project(actor, 'Migration');
      perform set_config('request.jwt.claim.sub', actor::text, false);
      run := public.begin_dataset_import(project, 'test', repeat('a',64), 2);
      perform public.import_sample_batch(run.id, run.file_sha256, 0, '[
        {"language":"en","source_text":"An","privacy_mask":[{"start":0,"end":2,"value":"An","label":"NAME"}]},
        {"language":"en","source_text":"Other","privacy_mask":[]}
      ]');
      item := public.open_sample(run.dataset_id);
      perform public.save_sample((item->>'id')::uuid, (item->>'lock_token')::uuid, 1,
        'An edited', item->'annotations', 'draft');
      item := public.open_sample(run.dataset_id);
      perform public.save_sample((item->>'id')::uuid, (item->>'lock_token')::uuid, 1, 'Other', '[]', 'completed');
    end $$;
  `)
  const samples = async () => (await db.query('select * from samples order by sample_index')).rows
  const audit = async () => (await db.query('select * from audit_events order by id')).rows
  const before = await samples()
  const history = await audit()
  assert.equal(before[0].review_status, 'draft')
  await db.exec(await readFile(migrations[index].url, 'utf8'))
  assert.deepEqual(await samples(), [{ ...before[0], review_status: 'pending' }, before[1]])
  assert.deepEqual(await audit(), history)
  await db.exec(`
    set role authenticated;
    do $$
    declare
      dataset uuid := (select id from datasets);
      stats jsonb := dataset_statistics(dataset);
    begin
      assert enum_range(null::review_status)::text = '{pending,completed}';
      assert stats ->> 'pending' = '1' and stats ->> 'completed' = '1' and not (stats ? 'draft');
      assert (select count(*) from list_samples(dataset, 'pending')) = 1;
      assert open_sample(dataset) ->> 'text' = 'An edited';
    end $$;
  `)
})
