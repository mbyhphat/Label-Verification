const hints: Record<string, string> = {
  invalid_member_name: 'Use a single line of up to 80 characters for the display name.',
  invalid_email: 'Enter a valid email address.',
  already_member: 'This user is already a member.',
  already_invited: 'An invitation is already pending for this email.',
  invite_configuration: 'Ask your admin to check the invite-member function and database migrations.',
  invalid_password: 'Choose a password with 8 to 256 characters.',
  weak_password: 'Choose a stronger password and try again.',
  account_exists: 'This account already exists. Sign in with your password.',
  signup_failed: 'Account creation failed. Try again or contact your admin.',
  invitation_unavailable: 'This invitation has expired, was canceled or belongs to another account. Ask for a new invitation if needed.',
  password_required: 'Create a password before joining this project.',
  not_allowed: 'Your account does not have access to this project.',
  dataset_name_taken: 'This dataset name is already in use. Choose a different name.',
  source_changed: 'The file changed. Choose the original file to resume.',
  '23503': 'The selected record was not found. Check the ID and try again.',
  sample_busy: 'Another session has this sample open. Try again after it is released.',
  invalid_sample_action: 'That action is no longer available. Reopen this sample.',
  sample_approved: 'An admin has locked this sample.',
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
