import { lazy, Suspense } from 'react'
import { useLocation, useSearchParams } from 'react-router-dom'
import { isConfigured } from '@/lib/supabase/client'
import { Brand, Loading } from '@/components/layout/Feedback'
import { useSession } from '@/features/auth/useSession'
import { LoginPage } from '@/features/auth/LoginPage'

const SignedIn = lazy(() => import('./SignedIn'))
const InviteLink = lazy(() => import('@/features/auth/InviteLink'))

function AuthGate() {
  const session = useSession()
  const [params] = useSearchParams()
  const token = new URLSearchParams(useLocation().hash.slice(1)).get('invite')
  const invitation = params.get('invitation')
  if (session === undefined) return <Loading title="Restoring session…" />
  if (token !== null) {
    return <Suspense fallback={<Loading />}>
      <InviteLink key={token} token={token} signedInEmail={session?.user.email} />
    </Suspense>
  }
  if (!session) return <LoginPage invited={Boolean(invitation)} />
  return (
    <Suspense fallback={<Loading />}>
      <SignedIn key={session.user.id} userId={session.user.id} email={session.user.email ?? session.user.id}
        invitation={invitation} />
    </Suspense>
  )
}

export function App() {
  if (!isConfigured) {
    return (
      <main className="center-screen">
        <section className="panel space-y-5 pl-3 py-4 sm:p-8">
          <Brand />
          <h1>Connect your workspace</h1>
          <p>Set these variables in <code>web/.env.local</code>, then restart the app.</p>
          <pre className="text-sm">VITE_SUPABASE_URL{'\n'}VITE_SUPABASE_PUBLISHABLE_KEY</pre>
        </section>
      </main>
    )
  }
  return <AuthGate />
}
