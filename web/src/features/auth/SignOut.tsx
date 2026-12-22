import { useState } from 'react'
import { LogOut } from 'lucide-react'
import { supabase } from '@/lib/supabase/client'
import { Button } from '@/components/ui/button'

export function SignOut() {
  const [pending, setPending] = useState(false)
  const [failed, setFailed] = useState(false)

  async function signOut() {
    setPending(true)
    setFailed(false)
    try {
      const { error } = await supabase.auth.signOut({ scope: 'local' })
      if (error) setFailed(true)
    } catch {
      setFailed(true)
    } finally {
      setPending(false)
    }
  }

  return (
    <div>
      <Button variant="ghost" size="sm" disabled={pending} onClick={signOut}>
        <LogOut />{pending ? 'Signing out…' : 'Sign out'}
      </Button>
      {failed && <p role="alert" className="text-xs text-destructive">Sign out failed. Try again.</p>}
    </div>
  )
}
