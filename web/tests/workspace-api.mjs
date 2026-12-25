import { freshDatabase } from './database.mjs'

const id = '11111111-1111-1111-1111-111111111111'
export const user = { id, email: 'review@example.org', app_metadata: {}, user_metadata: {}, role: 'authenticated' }
export const api = 'http://127.0.0.1:54326'

// Replace Auth and the HTTP transport. The same migrations, policies and RPCs run as in the app.
export async function installApi(page, t) {
  const db = await freshDatabase(t)
  await db.exec(`
    insert into auth.users(id,email,email_confirmed_at) values ('${id}', '${user.email}', now());
    set "request.jwt.claim.sub" = '${id}';
    select private.bootstrap_project('${id}', 'Review team');
    set role authenticated;
  `)
  const rows = async (sql, args = []) => (await db.query(sql, args)).rows
  const first = async (...args) => (await rows(...args))[0]
  const scalar = async (...args) => Object.values(await first(...args))[0]
  const calls = []
  const errors = []
  let current = user

  async function respond(key, param, body) {
    const project = param('project_id')
    const dataset = param('dataset_id')
    switch (key) {
      case 'logout': return {}
      case 'token': {
        const account = await db.transaction(async tx => {
          await tx.exec('reset role')
          return (await tx.query('select id,email from auth.users where email=$1', [body.email])).rows[0]
        })
        if (!account) throw new Error('Unknown account')
        current = { ...user, ...account }
        await rows("select set_config('request.jwt.claim.sub', $1, false)", [current.id])
        await db.exec('set role authenticated')
        return { access_token: 'test.only.token', refresh_token: 'test', expires_in: 3600, token_type: 'bearer', user: current }
      }
      case 'user': return current
      case 'list_project_members': return rows('select * from list_project_members($1)', [body.p_project])
      case 'list_assignments': return rows('select * from list_assignments($1)', [body.p_project])
      case 'create_assignment':
        return scalar('select create_assignment($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)', [
          body.p_dataset, body.p_name, body.p_assignee, body.p_status ?? null, body.p_first, body.p_last ?? null,
          body.p_count ?? null, body.p_label ?? null, body.p_value ?? null, body.p_reviewer ?? null, body.p_include_assigned,
          body.p_sample_ids ?? null,
        ])
      case 'list_assignment_samples':
        return rows('select * from list_assignment_samples($1,$2,$3,$4,$5)', [
          body.p_assignment, body.p_checked, body.p_cursor, body.p_backward, body.p_limit,
        ])
      case 'complete_assignment_sample':
        return scalar('select complete_assignment_sample($1,$2,$3,$4,$5,$6)', [
          body.p_assignment, body.p_sample_id, body.p_version, body.p_token ?? null,
          body.p_text ?? null, body.p_annotations ? JSON.stringify(body.p_annotations) : null,
        ])
      case 'project_member_names':
        return rows('select user_id, display_name from project_member_names where project_id=$1', [project])
      case 'set_project_member_name':
        await rows('select set_project_member_name($1,$2,$3)', [body.p_project, body.p_user, body.p_name])
        return null
      case 'project_invitations': return rows('select id,email,role,expires_at from project_invitations where project_id=$1', [project])
      case 'create_invite_link':
        return scalar('select create_invite_link($1,$2,$3)', [body.p_project, body.p_email, body.p_role])
      case 'inspect_invite_link': return rows('select * from inspect_invite_link($1)', [body.p_token])
      case 'invite-member': {
        const invite = await first('select * from inspect_invite_link($1)', [body.token])
        if (!invite || invite.account_exists || !body.password) throw new Error('Unexpected signup')
        await existingUser(invite.email)
        return { created: true }
      }
      case 'accept_invite_link': return scalar('select accept_invite_link($1)', [body.p_token])
      case 'projects': return rows('select id, name from projects')
      case 'project_members': return rows('select * from project_members where $1::uuid is null or user_id=$1', [param('user_id')])
      case 'project_labels': return rows('select label from project_labels where project_id=$1 order by label', [project])
      case 'datasets':
        return rows('select id, name, ready_at from datasets where project_id=$1 and ($2 or ready_at is not null) order by ready_at desc nulls last',
          [project, !param('ready_at')])
      case 'delete_dataset':
        await rows('select delete_dataset($1)', [body.p_dataset_id])
        return null
      case 'rename_dataset':
        await rows('select rename_dataset($1,$2)', [body.p_dataset_id, body.p_name])
        return null
      case 'dataset_statistics': return scalar('select dataset_statistics($1)', [body.p_dataset_id])
      case 'label_values':
        return rows('select * from label_values($1,$2,$3,$4,$5)', [
          body.p_dataset_id, body.p_label, body.p_search ?? null, body.p_offset, body.p_limit,
        ])
      case 'calibration_rounds': return scalar('select calibration_rounds($1)', [body.p_project])
      case 'calibration_items': return scalar('select calibration_items($1)', [body.p_round])
      case 'create_calibration_rounds_by_id':
        await rows('select create_calibration_rounds_by_id($1,$2,$3,$4,$5,$6,$7,$8,$9)', [
          body.p_dataset, body.p_name, body.p_instructions, body.p_sample_ids, body.p_members, body.p_start,
          body.p_members_2, body.p_members_3, body.p_blind,
        ])
        return null
      case 'configure_calibration':
        return scalar('select configure_calibration($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)', [
          body.p_dataset, body.p_name, body.p_instructions, body.p_size, body.p_labels, body.p_indices,
          body.p_members, body.p_start, body.p_round ?? null, body.p_blind,
        ])
      case 'save_calibration':
        return scalar('select save_calibration($1,$2,$3,$4,$5,$6,$7)', [
          body.p_round, body.p_index, JSON.stringify(body.p_annotations), body.p_version, body.p_decision, body.p_note, body.p_text,
        ])
      case 'apply_calibration_decision':
        return scalar('select apply_calibration_decision($1,$2,$3)', [body.p_round, body.p_index, body.p_version])
      case 'advance_calibration':
        await rows('select advance_calibration($1,$2)', [body.p_round, body.p_action])
        return null
      case 'audit_events':
        if (dataset) {
          if (param('select') === 'id') return rows('select id from audit_events where dataset_id=$1 order by id desc limit 1', [dataset])
          return rows('select * from audit_events where dataset_id=$1 and id>$2 order by id limit 500', [dataset, param('id')])
        }
        return rows(`select id, action, actor_id, changes, created_at from audit_events
          where sample_id=$1 and ($2::bigint is null or id < $2) order by id desc limit 21`,
          [param('sample_id'), param('id')])
      case 'import_runs':
        return rows(`select r.*, json_build_object('name', d.name) as datasets
          from import_runs r join datasets d on r.dataset_id=d.id
          where r.project_id=$1 and ($2::text is null or r.file_sha256=$2)`, [project, param('file_sha256')])
      case 'begin_dataset_import':
        return first('select * from begin_dataset_import($1,$2,$3,$4)',
          [body.p_project_id, body.p_name, body.p_sha256, body.p_count])
      case 'import_sample_batch':
        return first('select * from import_sample_batch($1,$2,$3,$4)',
          [body.p_run_id, body.p_sha256, body.p_offset, JSON.stringify(body.p_rows)])
      case 'list_value_samples':
        return rows('select * from list_value_samples($1,$2,$3,$4,$5,$6)', [
          body.p_dataset_id, body.p_label, body.p_value, body.p_cursor, body.p_backward, body.p_limit,
        ])
      case 'list_id_samples':
        return rows('select * from list_id_samples($1,$2)', [body.p_dataset_id, body.p_ids])
      case 'list_samples':
        return rows('select * from list_samples($1,$2,$3,$4,$5,$6,$7)', [
          body.p_dataset_id, body.p_status ?? null, body.p_label ?? null, body.p_search ?? null,
          body.p_reviewer ?? null, body.p_after, body.p_limit,
        ])
      case 'samples': {
        if (param('id')) {
          return first(`select id,dataset_id,sample_index,text,annotations,language,version,review_status,approved_at,updated_by,completed_by
            from samples where dataset_id=$1 and id=$2`, [dataset, param('id')])
        }
        const next = param('order') === 'sample_index.asc'
        return rows(`select id, approved_at from samples where dataset_id=$1
          and sample_index ${next ? '>' : '<'} $2 order by sample_index ${next ? 'asc' : 'desc'} limit 1`,
          [dataset, param('sample_index')])
      }
      case 'open_sample': return scalar('select open_sample($1,$2)', [body.p_dataset_id, body.p_sample_id ?? null])
      case 'release_sample_lock': return scalar('select release_sample_lock($1,$2)', [body.p_sample_id, body.p_token])
      case 'renew_sample_lock': return scalar('select renew_sample_lock($1,$2)', [body.p_sample_id, body.p_token])
      case 'save_sample':
      case 'save_and_reopen_sample':
        return scalar('select ' + key + '($1,$2,$3,$4,$5)', [
          body.p_sample_id, body.p_token, body.p_version, body.p_text, JSON.stringify(body.p_annotations),
        ])
      case 'manage_open_sample':
        return scalar('select manage_open_sample($1,$2,$3,$4)',
          [body.p_sample_id, body.p_token, body.p_version, body.p_action])
      case 'export_batches': return rows('select * from export_batches where dataset_id=$1', [dataset])
      case 'create_export_batch':
        return rows('select * from create_export_batch($1,$2)', [body.p_dataset_id, body.p_selection])
      case 'export_batch_items':
        return rows('select sample_index from export_batch_items where batch_id=$1 order by sample_index desc limit 1',
          [param('batch_id')])
      case 'read_export_page':
        return rows('select * from read_export_page($1,$2,$3)', [body.p_batch_id, body.p_after, body.p_limit])
      default: throw new Error('Unhandled request ' + key)
    }
  }

  page.on('pageerror', error => errors.push(error.message))
  await page.route(api + '/**', async route => {
    const request = route.request()
    const url = new URL(request.url())
    const key = url.pathname.split('/').at(-1)
    const headers = {
      'access-control-allow-origin': '*',
      'access-control-allow-headers': '*',
      'access-control-allow-methods': 'GET, POST, PUT, OPTIONS',
    }
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers })
    calls.push(key)
    try {
      const json = await respond(key, name => url.searchParams.get(name)?.replace(/^(eq|gt|lt)\./, '') ?? null, request.postDataJSON())
      if (key === 'audit_events' && url.searchParams.get('select') === 'id') {
        const count = await scalar('select count(*) from audit_events where dataset_id=$1',
          [url.searchParams.get('dataset_id').slice(3)])
        headers['content-range'] = '0-0/' + count
        headers['access-control-expose-headers'] = 'content-range'
      }
      await route.fulfill({ headers, json })
    } catch (error) {
      errors.push(key + ': ' + error.message)
      await route.fulfill({ status: 400, headers, json: { message: error.message } })
    }
  })
  async function importAnotherDataset(sample) {
    const data = Array.isArray(sample) ? sample : [sample]
    const run = await first("select * from begin_dataset_import((select id from projects), 'New dataset', $1, $2)",
      ['b'.repeat(64), data.length])
    await rows('select import_sample_batch($1,$2,0,$3)', [run.id, run.file_sha256, JSON.stringify(data)])
  }
  async function addReviewer() {
    await db.exec(`
      reset role;
      insert into auth.users values ('22222222-2222-2222-2222-222222222222');
      set role authenticated;
      select set_project_member((select id from projects), '22222222-2222-2222-2222-222222222222', 'reviewer');
    `)
  }
  async function submitReviewerAnswer(round) {
    await db.transaction(async tx => {
      await tx.exec("set local request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222'")
      await tx.query("select save_calibration($1,0,'[]',0)", [round])
      await tx.query("select advance_calibration($1,'submit')", [round])
    })
  }
  async function existingUser(email, role) {
    await db.exec('reset role')
    const account = await first('insert into auth.users(id,email,email_confirmed_at) values(gen_random_uuid(),$1,now()) returning id', [email])
    await db.exec('set role authenticated')
    if (role) await rows('select set_project_member((select id from projects),$1,$2)', [account.id, role])
  }
  return { calls, errors, importAnotherDataset, addReviewer, submitReviewerAnswer, existingUser }
}
