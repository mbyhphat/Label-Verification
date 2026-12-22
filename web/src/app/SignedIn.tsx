import { useState } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import Workspace from './Workspace'
import { Invitation } from '@/features/auth/Invitation'

// Remount with the signed-in user so another account cannot see cached rows.
export default function SignedIn({ userId, email, invitation }: { userId: string; email: string; invitation: string | null }) {
  const [client] = useState(() => new QueryClient({
    defaultOptions: { queries: { staleTime: 60_000, retry: 1 } },
  }))
  return (
    <QueryClientProvider client={client}>
      {invitation ? <Invitation key={invitation} id={invitation} email={email} />
        : <Workspace userId={userId} email={email} />}
    </QueryClientProvider>
  )
}
