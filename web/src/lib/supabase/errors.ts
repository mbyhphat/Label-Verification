const hints: Record<string, string> = {
  not_allowed: 'Your account does not have access to this project.',
  sample_unavailable: 'This sample is locked or no longer available.',
  lock_required: 'Your editing session has expired. Reopen the sample to continue.',
  stale_version: 'This sample has changed. Reload it to see the latest version.',
  invalid_credentials: 'Check your email address and password.',
  PGRST205: 'The workspace schema is unavailable. Check the Supabase project and V2 migrations.',
}

export function formatSupabaseError(error: unknown) {
  if (error && typeof error === 'object' && 'message' in error) {
    const message = String(error.message)
    const code = 'code' in error ? String(error.code) : ''
    return hints[code] ?? hints[message] ?? message
  }
  return 'Unable to reach the workspace. Please try again.'
}
