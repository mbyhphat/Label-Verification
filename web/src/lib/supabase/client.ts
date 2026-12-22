import { createClient } from '@supabase/supabase-js'
import type { Database } from './database.types'

const url = import.meta.env.VITE_SUPABASE_URL?.trim()
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim()
export const isConfigured = Boolean(
  url && /^https?:\/\//.test(url) && URL.canParse(url) && !url.includes('<project-ref>') &&
  key && !key.includes('...'),
)

// An unconfigured installation renders setup instructions without starting Auth.
export const supabase = createClient<Database>(
  isConfigured ? url : 'http://localhost:54321',
  isConfigured ? key : 'unconfigured',
  { auth: { autoRefreshToken: isConfigured, persistSession: isConfigured, detectSessionInUrl: isConfigured } },
)
