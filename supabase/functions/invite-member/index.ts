import 'jsr:@supabase/functions-js/edge-runtime.d.ts'
import { createClient } from 'npm:@supabase/supabase-js@2.105.4'

const headers = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
function reply(status: number, error?: string) {
  return Response.json(error ? { error } : { sent: true }, { status, headers })
}

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response(null, { headers })
  if (req.method !== 'POST') return reply(405, 'method_not_allowed')
  const token = req.headers.get('Authorization')?.match(/^Bearer (\S+)$/i)?.[1]
  if (!token) return reply(401, 'not_allowed')
  const body = await req.json().catch(() => null)
  const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : ''
  const role = body?.role ?? 'reviewer'
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || email.length > 254) return reply(400, 'invalid_email')
  if (typeof body.projectId !== 'string' || !/^[a-f\d]{8}(-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(body.projectId)
    || !['viewer', 'reviewer', 'admin'].includes(role)) return reply(400, 'invalid_invitation')

  // Never use a caller-supplied origin for links that deliver Auth sessions.
  const site = Deno.env.get('WORKSPACE_URL')
  if (!site || !URL.canParse(site)) return reply(500, 'invite_configuration')
  const redirect = new URL('/', site)
  if (redirect.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(redirect.hostname)) {
    return reply(500, 'invite_configuration')
  }

  const url = Deno.env.get('SUPABASE_URL')!
  const options = { auth: { persistSession: false, autoRefreshToken: false } }
  const auth = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, options).auth
  const { data: { user }, error: authError } = await auth.getUser(token)
  if (authError || !user) return reply(401, 'not_allowed')
  const service = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, options)
  const { data, error } = await service.rpc('reserve_project_invitation', {
    p_actor: user.id, p_project: body.projectId, p_email: email, p_role: role,
  })
  if (error) {
    if (error.message === 'not_allowed') return reply(403, error.message)
    if (['already_member', 'already_invited', 'invalid_email'].includes(error.message)) return reply(409, error.message)
    return reply(500, 'invite_configuration')
  }

  redirect.searchParams.set('invitation', data.id)
  try {
    const { error: deliveryError } = data.confirmed
      ? await auth.signInWithOtp({ email, options: { shouldCreateUser: false, emailRedirectTo: redirect.href } })
      : await service.auth.admin.inviteUserByEmail(email, { redirectTo: redirect.href })
    if (!deliveryError) return reply(200)
  } catch {
    // A network failure must also release the reservation so an admin can retry.
  }
  await service.from('project_invitations').delete().eq('id', data.id)
  return reply(502, 'invite_delivery')
})
