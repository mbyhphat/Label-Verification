import { PGlite } from '@electric-sql/pglite'
import { readdir, readFile } from 'node:fs/promises'

const root = new URL('../../supabase/', import.meta.url)

export async function sqlFiles(directory) {
  const dir = new URL(directory + '/', root)
  return (await readdir(dir)).filter(name => name.endsWith('.sql')).sort()
    .map(name => ({ name, url: new URL(name, dir) }))
}

export async function freshDatabase(t, migrations) {
  const db = new PGlite()
  t.after(() => db.close())

  // Only the roles and auth primitives are supplied by the hosting platform.
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role bypassrls;
    create schema auth;
    grant usage on schema auth to authenticated;
    create table auth.users(
      id uuid primary key, email text, email_confirmed_at timestamptz,
      invited_at timestamptz, encrypted_password text
    );
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
    $$;
  `)
  for (const { url } of migrations ?? await sqlFiles('migrations')) {
    await db.exec(await readFile(url, 'utf8'))
  }
  return db
}
