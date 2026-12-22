import { useEffect, useState } from 'react'
import type { Session } from '@supabase/supabase-js'
import { supabase } from '@/lib/supabase/client'

export function useSession() {
  const [session, setSession] = useState<Session | null>()
  useEffect(() => {
    // INITIAL_SESSION and subsequent updates come from the same subscription.
    const { data } = supabase.auth.onAuthStateChange((_event, current) => setSession(current))
    return () => data.subscription.unsubscribe()
  }, [])
  return session
}
