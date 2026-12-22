import 'jsr:@supabase/functions-js/edge-runtime.d.ts'
import { createClient } from 'npm:@supabase/supabase-js@2.105.4'

const headers = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Cache-Control': 'no-store',
}
function reply(status: number, error?: string) {
  return Response.json(error ? { error } : { created: true }, { status, headers })
}

// New recipients have no session yet. The private link authorizes only the
// creation of its assigned account. Membership still requires a signed-in RPC.
Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response(null, { headers })
  if (req.method !== 'POST') return reply(405, 'method_not_allowed')
  const body = await req.json().catch(() => null)
  if (typeof body?.token !== 'string' || !/^[a-f\d]{8}(-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(body.token)) {
    return reply(400, 'invitation_unavailable')
  }
  if (typeof body.password !== 'string' || body.password.length < 8 || body.password.length > 256) {
    return reply(400, 'invalid_password')
  }

  const url = Deno.env.get('SUPABASE_URL')
  const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  if (!url || !key) return reply(500, 'invite_configuration')
  const service = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
  const { data, error } = await service.rpc('inspect_invite_link', { p_token: body.token })
    .maybeSingle<{ email: string; account_exists: boolean }>()
  if (error) return reply(500, 'invite_configuration')
  if (!data) return reply(403, 'invitation_unavailable')
  if (data.account_exists) return reply(409, 'account_exists')

  // Never reset an existing password, even if another request wins the race.
  const { error: failure } = await service.auth.admin.createUser({
    email: data.email, password: body.password, email_confirm: true,
  })
  if (!failure) return reply(201)
  if (failure.code === 'email_exists' || failure.code === 'user_already_exists') return reply(409, 'account_exists')
  if (failure.code === 'weak_password') return reply(400, 'weak_password')
  return reply(500, 'signup_failed')
})
