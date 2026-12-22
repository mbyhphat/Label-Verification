import { useState } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import Workspace from './Workspace'

// Remount with the signed-in user so another account cannot see cached rows.
export default function SignedIn({ userId, email }: { userId: string; email: string }) {
  const [client] = useState(() => new QueryClient({
    defaultOptions: { queries: { staleTime: 60_000, retry: 1 } },
  }))
  return (
    <QueryClientProvider client={client}>
      <Workspace userId={userId} email={email} />
    </QueryClientProvider>
  )
}
