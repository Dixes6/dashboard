import React from 'react'
import { BrowserRouter, Routes, Route, Navigate, Outlet } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { AuthProvider } from './api'
import { ToastProvider } from './components/ui'
import { ProtectedRoute } from './components/layout/ProtectedRoute'
import { HomePage, FinancePage, ClientsPage, ServicesPage, LoginPage } from './pages'

const ClientMiniAppPage = React.lazy(() => import('./pages/ClientMiniAppPage'))

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
})

const MasterAppLayout: React.FC = () => (
  <AuthProvider>
    <Outlet />
  </AuthProvider>
)

export const App: React.FC = () => {
  return (
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <BrowserRouter>
          <Routes>
            {/* Isolated client Telegram Mini App routes (outside master AuthProvider) */}
            <Route
              path="/book/*"
              element={
                <React.Suspense fallback={null}>
                  <ClientMiniAppPage />
                </React.Suspense>
              }
            />

            {/* Master dashboard routes */}
            <Route element={<MasterAppLayout />}>
              <Route path="/login" element={<LoginPage />} />

              {/* Protected app routes */}
              <Route element={<ProtectedRoute />}>
                <Route path="/" element={<HomePage />} />
                <Route path="/finance" element={<FinancePage />} />
                <Route path="/clients" element={<ClientsPage />} />
                <Route path="/services" element={<ServicesPage />} />
              </Route>

              {/* Fallback */}
              <Route path="*" element={<Navigate to="/" replace />} />
            </Route>
          </Routes>
        </BrowserRouter>
      </ToastProvider>
    </QueryClientProvider>
  )
}

export default App
