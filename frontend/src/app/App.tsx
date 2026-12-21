import { lazy, Suspense } from 'react'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { AppShell } from '../components/layout/AppShell'
import { HomePage } from '../pages/HomePage'
import { SettingsPage } from '../pages/SettingsPage'
import { VenueDetailPage } from '../features/venues/pages/VenueDetailPage'
import { UploadPage } from '../features/upload/UploadPage'
import { WebsiteAssistant } from '../features/assistant/WebsiteAssistant'
import { LocationWizard } from '../features/locations/LocationWizard'

const StudioPage = lazy(() => import('../pages/StudioPage').then((module) => ({ default: module.StudioPage })))

export function AppRoutes() {
  return (
    <Routes>
      <Route element={<AppShell />}>
        <Route index element={<HomePage />} />
        <Route path="venues/:venueId" element={<VenueDetailPage />} />
        <Route path="upload" element={<UploadPage />} />
        <Route path="locations" element={<LocationWizard />} />
        <Route path="studio" element={<Suspense fallback={<main className="mx-auto max-w-7xl px-[var(--space-page)] py-12 text-sm text-brand-navy" role="status">Opening Venue Studio…</main>}><StudioPage /></Suspense>} />
        <Route path="settings" element={<SettingsPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  )
}

export function App() {
  return (
    <BrowserRouter>
      <AppRoutes />
      <WebsiteAssistant />
    </BrowserRouter>
  )
}
