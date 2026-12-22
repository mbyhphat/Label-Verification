import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { createBrowserRouter, RouterProvider } from 'react-router-dom'
import { Loading } from './components/layout/Feedback'
import './styles/globals.css'

const router = createBrowserRouter([{
  path: '*',
  lazy: async () => ({ Component: (await import('./app/App')).App }),
  HydrateFallback: Loading,
}])

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <RouterProvider router={router} />
  </StrictMode>,
)
